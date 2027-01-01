import type {
  Endpoint,
  GithubInstallation,
  HealthCheck,
  IncidentPage
} from "../api/contracts";

/** The colour of the overview. Nothing is claimed before it has loaded. */
export const overviewArea = (recent: IncidentPage | undefined) =>
  recent &&
  (recent.incidents.some(({ status }) => status === "open")
    ? "trouble"
    : "calm");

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
      title:
        paused > 0 ? "All checks are paused" : "No endpoints are monitored",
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

/** Dry lines under the headline. They say only what the records support. */
export function remarks(
  endpoints: Endpoint[] | undefined,
  incidents: Lane | undefined
): string[] {
  if (!endpoints || !incidents) return [];
  if (incidents.state === "failing") {
    return [
      "Start with what arrived last. Then try to prove yourself wrong.",
      "Everyone will say it wasn’t them. Check the times.",
      "Coincidence is a theory. So is DNS."
    ];
  }
  if (endpoints.length === 0) {
    return [
      "Nothing to watch yet. I’m good, not psychic.",
      "Give me an address. I’ll do the staring.",
      "Right now I’m a detective without a city."
    ];
  }
  if (!endpoints.some(({ enabled }) => enabled)) {
    return [
      "Every check is paused. Bold strategy.",
      "Eyes closed. What could go wrong?"
    ];
  }
  return [
    "No open incidents. I’ll stay suspicious.",
    "Quiet. Too quiet. Kidding, quiet is good.",
    "Nothing open. Go on, deploy on a Friday."
  ];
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
