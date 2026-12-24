import type { HealthCheck } from "../api/contracts";
import type { Axis, Connector, EvidenceRow } from "../pages/investigation/model";
import type { SignalWindow } from "../pages/overview-model";

/** What stands on the stage. Positions run from 0 to 1, left to right. */
export interface StageModel {
  /** Row 0 is nearest. */
  lanes: number;
  marks: Mark[];
  /** Stretches of ground lit red. */
  bands: Array<{ lane: number; from: number; to: number }>;
  beams: Beam[];
  /** Evidence that ties one beam to another. */
  links: Array<{ from: number; to: number; at: number; exact: boolean }>;
  /** Where the first failure was seen. */
  failure: number | null;
  /** Something is failing now, so the horizon is red. */
  alarm: boolean;
}

export interface Mark {
  lane: number;
  at: number;
  /** 0 to 1, from the response time. */
  height: number;
  failed: boolean;
}

export interface Beam {
  lane: number;
  from: number;
  to: number;
  tone: "trail" | "fail";
  /** The end isn't known, so it has no end point. */
  open: boolean;
}

export const emptyStage: StageModel = {
  lanes: 0,
  marks: [],
  bands: [],
  beams: [],
  links: [],
  failure: null,
  alarm: false
};

function marksOf(
  checks: HealthCheck[],
  lane: number,
  place: (check: HealthCheck, index: number) => number
): Mark[] {
  const slowest = Math.max(
    1,
    ...checks
      .filter(({ outcome }) => outcome === "healthy")
      .map(({ latencyMs }) => latencyMs)
  );

  return checks
    .map((check, index) => ({
      lane,
      at: place(check, index),
      height: Math.min(check.latencyMs / slowest, 1),
      failed: check.outcome === "unhealthy"
    }))
    .filter(({ at }) => at >= 0 && at <= 1);
}

interface Outage {
  status: string;
  startedAt: string;
  recoveredAt: string | null;
  endpoint: { id: number };
}

/** Endpoints on one clock, in the order given. */
export function signalStage(
  lanes: Array<{ endpointId: number; checks: HealthCheck[] }>,
  incidents: Outage[],
  { start, end }: SignalWindow
): StageModel {
  const place = (moment: string) =>
    (Date.parse(moment) - start) / (end - start);

  return {
    ...emptyStage,
    lanes: lanes.length,
    marks: lanes.flatMap(({ checks }, lane) =>
      marksOf(checks, lane, ({ checkedAt }) => place(checkedAt))
    ),
    bands: incidents.flatMap(({ endpoint, startedAt, recoveredAt }) => {
      const lane = lanes.findIndex(({ endpointId }) => endpointId === endpoint.id);
      const from = Math.max(place(startedAt), 0);
      const to = recoveredAt ? Math.min(place(recoveredAt), 1) : 1;
      return lane < 0 || to <= from ? [] : [{ lane, from, to }];
    }),
    alarm: incidents.some(({ status }) => status === "open")
  };
}

/** One endpoint's checks, oldest first and evenly spaced. */
export function historyStage(newestFirst: HealthCheck[], limit: number): StageModel {
  const checks = newestFirst.slice(0, limit).reverse();

  return {
    ...emptyStage,
    lanes: 1,
    marks: marksOf(checks, 0, (_, index) =>
      checks.length > 1 ? index / (checks.length - 1) : 0.5
    ),
    alarm: checks.at(-1)?.outcome === "unhealthy"
  };
}

/** Each outage as a light as long as it lasted. */
export function outageStage(incidents: Outage[], limit: number): StageModel {
  const shown = incidents.slice(0, limit).map((incident) => ({
    open: incident.status === "open",
    length: incident.recoveredAt
      ? Date.parse(incident.recoveredAt) - Date.parse(incident.startedAt)
      : 0
  }));
  const longest = Math.max(1, ...shown.map(({ length }) => length));

  return {
    ...emptyStage,
    lanes: shown.length,
    beams: shown.map(({ open, length }, lane) => ({
      lane,
      from: 0,
      // An open one runs off the edge of the page.
      to: open ? 1.6 : Math.max((length / longest) * 0.85, 0.01),
      tone: "fail",
      open
    })),
    alarm: shown.some(({ open }) => open)
  };
}

/** Which endpoints have a repository to be compared with. */
export const sourceStage = (linked: boolean[]): StageModel => ({
  ...emptyStage,
  lanes: linked.length,
  beams: linked.flatMap((has, lane) =>
    has ? [{ lane, from: 0, to: 1, tone: "trail" as const, open: false }] : []
  )
});

/** The evidence before one failure, in front of the health checks. */
export function evidenceStage(
  rows: EvidenceRow[],
  connectors: Connector[],
  checks: HealthCheck[],
  axis: Axis,
  open: boolean
): StageModel {
  const place = (moment: number) => axis.position(moment) / 100;

  return {
    ...emptyStage,
    lanes: rows.length + 1,
    marks: marksOf(
      checks.filter(({ checkedAt }) => axis.contains(Date.parse(checkedAt))),
      rows.length,
      ({ checkedAt }) => place(Date.parse(checkedAt))
    ),
    bands: [{ lane: rows.length, from: place(axis.failure), to: 1 }],
    beams: rows.flatMap((row, lane) => {
      if (row.start === null || row.start > axis.end) return [];
      const from = place(row.start);
      return [
        {
          lane,
          from,
          // Without a recorded end, only a short dashed start is drawn.
          to: row.end === null ? Math.min(from + 0.06, 1) : place(row.end),
          tone: "trail" as const,
          open: row.end === null
        }
      ];
    }),
    links: connectors.map(({ from, to, at, exact }) => ({
      from,
      to,
      at: place(at),
      exact
    })),
    failure: place(axis.failure),
    alarm: open
  };
}
