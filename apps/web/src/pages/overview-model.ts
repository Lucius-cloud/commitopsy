import type {
  Endpoint,
  GithubInstallation,
  HealthCheck,
  IncidentPage
} from "../api/contracts";
import type { FieldShape } from "../field/scene";

export interface Lane {
  /** gap: this kind of evidence is not being recorded. */
  state: "recorded" | "gap" | "quiet" | "failing";
  title: string;
  detail: string;
}

const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString()} ${value === 1 ? one : many}`;

/** Null means this server has no GitHub App configured. */
export function describeChanges(
  installations: GithubInstallation[] | null
): Lane {
  if (installations === null) {
    return {
      state: "gap",
      title: "GitHub isn’t set up on this server",
      detail:
        "Whoever runs this server needs to configure the GitHub App before a workspace can connect."
    };
  }

  const active = installations.filter(({ status }) => status === "active");

  if (active.length === 0) {
    return installations.some(({ status }) => status === "suspended")
      ? {
          state: "gap",
          title: "GitHub access is suspended",
          detail:
            "Changes aren’t being recorded. Restore it on GitHub, then refresh the connection."
        }
      : {
          state: "gap",
          title: "GitHub isn’t connected",
          detail:
            "Incidents can be detected, but not compared with workflow runs, deployments or commits."
        };
  }

  const accounts = active.map(({ accountLogin }) => accountLogin).join(", ");

  if (active.every(({ repositoriesSyncedAt }) => !repositoriesSyncedAt)) {
    return {
      state: "gap",
      title: `Connected to ${accounts}`,
      detail: "Its repositories haven’t been loaded yet."
    };
  }

  const repositories = active.reduce(
    (total, installation) => total + installation.repositories.length,
    0
  );

  return {
    state: "recorded",
    title: `Connected to ${accounts}`,
    detail: `${count(repositories, "repository", "repositories")} available to link to endpoints.`
  };
}

export function describeHealth(endpoints: Endpoint[]): Lane {
  const enabled = endpoints.filter((endpoint) => endpoint.enabled).length;
  const paused = endpoints.length - enabled;

  if (enabled === 0) {
    return {
      state: "gap",
      title: paused > 0 ? "All checks are paused" : "No endpoints are monitored",
      detail: "Without health checks, incidents can’t be detected."
    };
  }

  return {
    state: "recorded",
    title: `Checking ${count(enabled, "endpoint")}`,
    detail:
      paused > 0
        ? `${count(paused, "more is", "more are")} paused.`
        : "Two failed checks in a row open an incident."
  };
}

export function describeIncidents({ incidents, page }: IncidentPage): Lane {
  const open = incidents.filter(({ status }) => status === "open").length;
  // Older open incidents may be on pages that were not loaded.
  const scope = page.hasMore
    ? `Among the latest ${count(incidents.length, "incident")}.`
    : null;

  if (open > 0) {
    return {
      state: "failing",
      title: count(open, "open incident"),
      detail: scope ?? "Each closes after two healthy checks in a row."
    };
  }

  return {
    state: "quiet",
    title: "No open incidents",
    detail:
      scope ??
      (incidents.length === 0
        ? "None have been recorded in this workspace."
        : `${count(incidents.length, "past incident")} on record.`)
  };
}

/** One dry line under the headline. Says only what the records support. */
export function remark(
  endpoints: Endpoint[] | undefined,
  incidents: Lane | undefined
): string | null {
  if (!endpoints || !incidents) return null;
  if (incidents.state === "failing")
    return "Start with what arrived last. Then try to prove yourself wrong.";
  if (endpoints.length === 0)
    return "Nothing to watch yet. I’m good, not psychic.";
  if (!endpoints.some(({ enabled }) => enabled))
    return "Every check is paused. Bold strategy.";
  return "No open incidents. I’ll stay suspicious.";
}

export function headline(
  changes: Lane | undefined,
  health: Lane | undefined,
  incidents: Lane | undefined
): string {
  if (incidents?.state === "failing") return incidents.title;
  if (!changes || !health) return "What’s being recorded";

  if (health.state === "gap") {
    return changes.state === "gap"
      ? "Nothing is being recorded yet"
      : "Changes are recorded, but health isn’t";
  }

  return changes.state === "gap"
    ? "Health is recorded, but changes aren’t"
    : "Health and changes are both being recorded";
}

export const SIGNAL_MINUTES = 45;

export interface SignalWindow {
  start: number;
  end: number;
  /** False when nothing was checked recently, so older checks are shown. */
  live: boolean;
}

/** One stretch of time for every endpoint. */
export function signalWindow(latest: string[], now: number): SignalWindow {
  const span = SIGNAL_MINUTES * 60_000;
  const newest = Math.max(0, ...latest.map((value) => Date.parse(value)));
  const live = newest > 0 && newest >= now - span;
  const end = live ? Math.max(now, newest) : newest;

  return { start: end - span, end, live };
}

/** The check closest to a moment, unless none was close to it. */
export function nearestCheck(
  checks: HealthCheck[],
  moment: number,
  { start, end }: SignalWindow
): HealthCheck | null {
  const distance = ({ checkedAt }: HealthCheck) =>
    Math.abs(Date.parse(checkedAt) - moment);
  const [first, ...rest] = checks;
  if (!first) return null;

  const nearest = rest.reduce(
    (best, check) => (distance(check) < distance(best) ? check : best),
    first
  );
  return distance(nearest) < (end - start) / 20 ? nearest : null;
}

/**
 * A row of posts for each endpoint, with time across. Taller ones took longer
 * to answer, and a red one failed.
 */
export function healthShape(
  endpoints: HealthCheck[][],
  { start, end }: SignalWindow,
  columns: number,
  rows: number
): FieldShape {
  // Below the ground, where nothing was checked.
  const heights = new Float32Array(columns * rows).fill(-0.4);
  const tones = new Float32Array(columns * rows);
  const slowest = Math.max(
    1,
    ...endpoints.flat().map(({ latencyMs }) => latencyMs)
  );

  endpoints.slice(0, rows).forEach((checks, row) => {
    for (const { checkedAt, latencyMs, outcome } of checks) {
      const share = (Date.parse(checkedAt) - start) / (end - start);
      if (!(share >= 0 && share <= 1)) continue;

      const index =
        row * columns + Math.min(Math.floor(share * columns), columns - 1);
      if (outcome !== "healthy") tones[index] = -1;
      heights[index] = tones[index]
        ? 0.14
        : Math.max(heights[index]!, 0.2 + 1.7 * (latencyMs / slowest));
    }
  });

  return { heights, tones };
}
