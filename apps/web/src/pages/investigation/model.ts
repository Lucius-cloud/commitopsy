import type {
  HealthCheck,
  Investigation,
  WorkflowRun
} from "../../api/contracts";

type Status = Investigation["deploymentStatuses"][number];

export interface DeploymentLink {
  runKey: string;
  detail: WorkflowRun["deployments"][number];
}

export interface RunRow {
  kind: "run";
  key: string;
  start: number;
  /** Null when no completion was observed. */
  end: number | null;
  run: WorkflowRun;
}

export interface DeploymentRow {
  kind: "deployment";
  key: string;
  start: number | null;
  end: number | null;
  deploymentId: string;
  environment: string | null;
  commitSha: string | null;
  repositoryFullName: string;
  createdAt: string | null;
  statuses: Status[];
  links: DeploymentLink[];
}

export type EvidenceRow = RunRow | DeploymentRow;

export interface Connector {
  from: number;
  to: number;
  at: number;
  exact: boolean;
}

const time = (value: string) => Date.parse(value);

export const runKey = (run: { runId: string; runAttempt: number }) =>
  `run-${run.runId}-${run.runAttempt}`;
export const deploymentKey = (id: string) => `deployment-${id}`;

/**
 * Lists runs and deployments by start time, with each deployment directly
 * below the first run it is linked to.
 */
export function buildRows(investigation: Investigation): EvidenceRow[] {
  const deployments = new Map<string, DeploymentRow>();

  const deployment = (id: string, repositoryFullName: string) => {
    const key = deploymentKey(id);
    let row = deployments.get(key);

    if (!row) {
      row = {
        kind: "deployment",
        key,
        start: null,
        end: null,
        deploymentId: id,
        environment: null,
        commitSha: null,
        repositoryFullName,
        createdAt: null,
        statuses: [],
        links: []
      };
      deployments.set(key, row);
    }

    return row;
  };

  for (const status of investigation.deploymentStatuses) {
    if (status.deploymentId === null) continue;

    const row = deployment(status.deploymentId, status.repositoryFullName);
    row.statuses.push(status);
    row.environment ??= status.environment;
    row.commitSha ??= status.commitSha;
    row.createdAt ??= status.deploymentCreatedAt;
  }

  const runs = investigation.workflowEvidence.runs
    .map(
      (run): RunRow => ({
        kind: "run",
        key: runKey(run),
        start: time(run.startedAt),
        end: run.completedAt === null ? null : time(run.completedAt),
        run
      })
    )
    .sort((left, right) => left.start - right.start);

  for (const { key, run } of runs) {
    for (const detail of run.deployments) {
      const row = deployment(detail.deploymentId, run.repositoryFullName);
      row.environment ??= detail.environment;
      row.createdAt ??= detail.createdAt;
      row.links.push({ runKey: key, detail });
    }
  }

  for (const row of deployments.values()) {
    const times = [
      row.createdAt,
      ...row.statuses.map((status) => status.occurredAt)
    ]
      .filter((value) => value !== null)
      .map(time);

    if (times.length > 0) {
      row.start = Math.min(...times);
      row.end = Math.max(...times);
    }
  }

  const byStart = (left: EvidenceRow, right: EvidenceRow) =>
    (left.start ?? Infinity) - (right.start ?? Infinity);

  const linkedTo = (key: string) =>
    [...deployments.values()]
      .filter((row) => row.links[0]?.runKey === key)
      .sort(byStart);

  const groups: EvidenceRow[][] = [
    ...runs.map((run) => [run, ...linkedTo(run.key)]),
    ...[...deployments.values()]
      .filter((row) => row.links.length === 0)
      .map((row) => [row])
  ];

  return groups.sort((left, right) => byStart(left[0]!, right[0]!)).flat();
}

/** Keys of the evidence that the API's own two results point to. */
export function associatedKeys({
  correlation,
  workflowEvidence: { association }
}: Investigation): Set<string> {
  const keys = new Set<string>();

  if (association.runId && association.runAttempt !== undefined) {
    keys.add(
      runKey({ runId: association.runId, runAttempt: association.runAttempt })
    );
  }
  for (const id of association.deploymentIds ?? []) keys.add(deploymentKey(id));
  for (const id of correlation.deploymentIds ?? []) keys.add(deploymentKey(id));
  if (correlation.deployment) {
    keys.add(deploymentKey(correlation.deployment.deploymentId));
  }

  return keys;
}

/** Keeps the rows nearest the failure, and always the associated ones. */
export function limitRows(
  rows: EvidenceRow[],
  keep: Set<string>,
  limit: number
): EvidenceRow[] {
  if (rows.length <= limit) return rows;

  const nearest = new Set(rows.slice(-limit));
  return rows.filter((row) => nearest.has(row) || keep.has(row.key));
}

export interface Axis {
  start: number;
  failure: number;
  end: number;
  /** True when the incident went on past the end of the axis. */
  continues: boolean;
  ticks: number[];
  /** Position from 0 to 100, limited to the axis. */
  position: (moment: number) => number;
  contains: (moment: number) => boolean;
}

const MINUTE = 60_000;

/**
 * One linear scale over the correlation window and the start of the failure.
 * Long incidents are cut short so the lead-up stays readable.
 */
export function buildAxis(investigation: Investigation, now: number): Axis {
  const { incident, workflowEvidence } = investigation;
  const windowMs = workflowEvidence.correlationWindowMs;
  const failure = time(incident.startedAt);
  const last = incident.resolvedAt ? time(incident.resolvedAt) : now;
  const start = failure - windowMs;
  const end =
    failure + Math.min(Math.max(last - failure, 2 * MINUTE), windowMs / 2);

  const step = windowMs / 3;
  const ticks = [];
  for (let tick = start; tick <= end; tick += step) ticks.push(tick);

  return {
    start,
    failure,
    end,
    continues: last > end,
    ticks,
    position: (moment) =>
      ((Math.min(Math.max(moment, start), end) - start) / (end - start)) * 100,
    contains: (moment) => moment >= start && moment <= end
  };
}

/** Lines between rows, drawn where a deployment was created. */
export function buildConnectors(rows: EvidenceRow[], axis: Axis): Connector[] {
  const indexes = new Map(rows.map((row, index) => [row.key, index]));

  return rows.flatMap((row, to) => {
    if (row.kind !== "deployment" || row.createdAt === null) return [];

    const at = time(row.createdAt);
    if (!axis.contains(at)) return [];

    return row.links.flatMap(({ runKey: key, detail }) => {
      const from = indexes.get(key);
      return from === undefined
        ? []
        : [{ from, to, at, exact: detail.basis === "workflow_run_id" }];
    });
  });
}

/** The deployment source in effect when the failure began. */
export function sourceAtFailure({ incident, deploymentSources }: Investigation) {
  const failure = time(incident.startedAt);

  return deploymentSources.findLast(
    (source) =>
      time(source.createdAt) <= failure &&
      (source.retiredAt === null || time(source.retiredAt) > failure)
  );
}

export type HealthRole =
  | "First failure"
  | "Confirmed the incident"
  | "First recovery"
  | "Confirmed recovery";

export function healthRoles({
  healthCheckEvidence: evidence
}: Investigation): Map<HealthCheck["id"], HealthRole> {
  const roles: Array<[number | null, HealthRole]> = [
    [evidence.firstFailureResultId, "First failure"],
    [evidence.confirmingFailureResultId, "Confirmed the incident"],
    [evidence.firstRecoveryResultId, "First recovery"],
    [evidence.confirmingRecoveryResultId, "Confirmed recovery"]
  ];

  return new Map(
    roles.filter((entry): entry is [number, HealthRole] => entry[0] !== null)
  );
}
