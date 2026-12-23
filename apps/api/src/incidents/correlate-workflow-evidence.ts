import {
  DEFAULT_CORRELATION_WINDOW_MS,
  MAX_CORRELATION_WINDOW_MS,
  type DeploymentSourceForCorrelation,
  type IncidentForCorrelation
} from "./correlate-incident.js";

/**
 * How long a run may have been going before the correlation window opened
 * when its completion was never observed.
 *
 * Without a bound, one lost "completed" webhook would leave a run looking
 * active forever. Runs whose completion was observed do not need it.
 */
export const MAX_UNCONFIRMED_RUN_LOOKBACK_MS = 24 * 60 * 60 * 1000;

// -----------------------------------------------------------------------------
// Input contracts
//
// Webhook receipt time is deliberately absent from every contract so that it
// cannot be used in place of a GitHub event time.
// -----------------------------------------------------------------------------

export interface WorkflowMappingForCorrelation
  extends DeploymentSourceForCorrelation {
  // NULL for mappings created before workflow attribution.
  productionWorkflowId: string | null;
}

export interface WorkflowRunEventForCorrelation {
  id: number;

  // NULL identifies events without verified installation provenance.
  installationRecordId: string | null;

  repositoryId: string;
  repositoryFullName: string;

  runId: string | null;
  runAttempt: number | null;

  // Persisted webhook summaries hold the workflow ID as a JSON number.
  workflowId: string | number | null;
  workflowName: string | null;

  action: string | null;
  status: string | null;
  conclusion: string | null;

  // Start of this attempt. GitHub resets it when a run is re-run.
  runStartedAt: Date | null;

  // Completion time when the event reports completion.
  runUpdatedAt: Date | null;

  headSha: string | null;
  branch: string | null;
  triggeringEvent: string | null;
  htmlUrl: string | null;
}

/** A persisted deployment or deployment_status event. */
export interface DeploymentEventForCorrelation {
  id: number;
  installationRecordId: string | null;
  repositoryId: string;
  deploymentId: string | null;
  deploymentCreatedAt: Date | null;
  environment: string | null;
  commitSha: string | null;
  workflowRunId: string | null;
  workflowRunAttempt: number | null;
}

/** Push payloads carry no event time, so none is accepted here. */
export interface PushEventForCorrelation {
  id: number;
  installationRecordId: string | null;
  repositoryId: string;
  ref: string | null;
  commitSha: string | null;
}

// -----------------------------------------------------------------------------
// Output contracts
// -----------------------------------------------------------------------------

export type WorkflowRunPhase =
  | "requested"
  | "in_progress"
  | "completed";

/**
 * active:
 *   It started by the incident and is known to have ended afterwards.
 *
 * completed:
 *   It is known to have ended by the incident.
 *
 * unconfirmed:
 *   The evidence does not settle which. An old in_progress event alone does
 *   not show that a run was still going.
 */
export type WorkflowRunStateAtIncident =
  | "active"
  | "completed"
  | "unconfirmed";

export type WorkflowRunTrigger =
  | "push"
  | "manual"
  | "pull_request"
  | "upstream_workflow"
  | "other"
  | "unknown";

export type WorkflowRunConflict =
  | "conflicting_run_metadata"
  | "conflicting_conclusion"
  | "conflicting_completion_time"
  | "conflicting_mapping_version"
  | "overlapping_mapping_history"
  | "conflicting_deployment_link"
  | "deployment_linked_to_skipped_run";

export interface LinkedDeployment {
  deploymentId: string;

  // workflow_run_id: GitHub named this exact run attempt.
  // same_commit: only the commit matches. This is a weaker link.
  basis: "workflow_run_id" | "same_commit";

  eventIds: number[];
  createdAt: Date | null;
  environment: string | null;
  matchesMappedEnvironment: boolean;

  // GitHub can name a run whose commit differs from the deployed one. NULL
  // when either commit is unknown.
  matchesRunCommit: boolean | null;

  // NULL when either mapping version could not be determined.
  sameMappingVersion: boolean | null;
}

export interface LinkedPush {
  eventId: number;

  // triggering_push: commit and ref match a run triggered by a push.
  // same_commit: only the commit matches. This is a weaker link.
  basis: "triggering_push" | "same_commit";

  ref: string | null;
}

export interface WorkflowRunEvidence {
  mappingId: number | null;
  repositoryId: string;
  repositoryFullName: string;
  workflowId: string;
  workflowName: string | null;
  runId: string;
  runAttempt: number;
  eventIds: number[];

  startedAt: Date;
  completedAt: Date | null;

  headSha: string | null;
  branch: string | null;
  // The original GitHub event name, and the category derived from it.
  triggeringEvent: string | null;
  trigger: WorkflowRunTrigger;
  htmlUrl: string | null;

  // Set when the run is shown as evidence but can never be associated.
  //
  // unverified_upstream_origin: another workflow started it. GitHub does not
  // say which run, so it may have begun with a pull request.
  associationExclusion:
    | "pull_request_trigger"
    | "workflow_run_skipped"
    | "unverified_upstream_origin"
    | null;

  // unconfirmed: it started before the window and its completion was not
  // observed, so it may have ended before the window opened.
  windowOverlap: "confirmed" | "unconfirmed";

  // Whether any event reported that this attempt completed.
  completionEvidence: "observed" | "unconfirmed";

  stateAtIncident: WorkflowRunStateAtIncident;
  conclusionAtIncident: string | null;

  // Latest known state, which may postdate the incident start.
  latestPhase: WorkflowRunPhase | null;
  latestConclusion: string | null;

  conflicts: WorkflowRunConflict[];

  deployments: LinkedDeployment[];

  push: {
    status:
      | "triggering_push"
      | "same_commit"
      | "ambiguous"
      | "not_observed"
      | "commit_unavailable";
    links: LinkedPush[];
  };
}

export type WorkflowEvidenceExclusionReason =
  | "unverified_provenance"
  | "incomplete_run_evidence"
  | "run_timing_not_established"
  | "no_active_mapping_at_run_start"
  | "installation_or_repository_mismatch"
  | "workflow_not_selected_at_run_start"
  | "incomplete_deployment_link"
  | "conflicting_deployment_link";

export interface ExcludedWorkflowEvidence {
  evidence: "workflow_run" | "deployment" | "push";
  reason: WorkflowEvidenceExclusionReason;
  eventCount: number;

  // Empty for unverified events, whose workspace is unknown.
  eventIds: number[];
}

/**
 * What the evidence supports about one production run attempt.
 *
 * deployment_linked:
 *   GitHub names this exact attempt as the source of a deployment to the
 *   mapped environment, created before the incident.
 *
 * commit_associated:
 *   Such a deployment shares only the run's commit. This is weaker.
 *
 * run_observed:
 *   The selected workflow ran near the incident. Nothing ties it to a
 *   deployment, so this must not be presented as one.
 *
 * None of these say that the run or deployment succeeded, or that either
 * caused the incident.
 */
export type WorkflowAssociation =
  | {
      outcome: "deployment_linked" | "commit_associated";
      runId: string;
      runAttempt: number;
      deploymentIds: string[];
    }
  | {
      outcome: "run_observed";
      runId: string;
      runAttempt: number;
    }
  | {
      outcome: "ambiguous";
      reason:
        | "conflicting_evidence"
        | "multiple_eligible_runs"
        | "unconfirmed_concurrent_run"
        | "unidentified_concurrent_run";
    }
  | {
      outcome: "unmatched";
      reason:
        | "no_deployment_mapping"
        | "no_verified_deployment_mapping"
        | "no_production_workflow_configured"
        | "no_eligible_production_run";
    }
  | {
      outcome: "insufficient_evidence";
      reason:
        | "run_completion_not_observed"
        | "incomplete_run_evidence"
        | "unverified_upstream_origin"
        | "unverified_provenance"
        | "evidence_truncated";
    };

/** Evidence types for which a query limit was reached. */
export interface WorkflowEvidenceTruncation {
  workflowRuns: boolean;
  deployments: boolean;
  pushes: boolean;
}

export interface WorkflowEvidenceResult {
  ruleVersion: "workflow-evidence-v1";
  correlationWindowMs: number;
  causation: "not_established";
  association: WorkflowAssociation;
  runs: WorkflowRunEvidence[];
  excluded: ExcludedWorkflowEvidence[];
  truncation: WorkflowEvidenceTruncation;
}

// -----------------------------------------------------------------------------
// Identity helpers
// -----------------------------------------------------------------------------

/**
 * Returns a GitHub numeric ID as canonical text, or null when its identity
 * cannot be trusted.
 *
 * Numbers beyond the safe integer range may already have been rounded.
 * Text is never converted to a number.
 */
export function normalizeGithubNumericId(
  value: unknown
): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0
      ? String(value)
      : null;
  }

  return typeof value === "string" &&
    /^[1-9]\d{0,29}$/.test(value)
    ? value
    : null;
}

/** Accepts only complete SHA-1 or SHA-256 commit IDs. */
function normalizeCommitSha(value: string | null): string | null {
  const sha = value?.toLowerCase() ?? "";

  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) &&
    !/^0+$/.test(sha)
    ? sha
    : null;
}

function validAttempt(value: number | null): number | null {
  return value !== null &&
    Number.isSafeInteger(value) &&
    value > 0
    ? value
    : null;
}

function validDate(value: Date | null): Date | null {
  return value !== null && Number.isFinite(value.getTime())
    ? value
    : null;
}

// JSON avoids collisions between adjacent key parts.
function keyOf(...parts: Array<string | number | null>): string {
  return JSON.stringify(parts);
}

function distinct<T>(values: Array<T | null>): T[] {
  return [
    ...new Set(
      values.filter((value): value is T => value !== null)
    )
  ];
}

function distinctTimes(values: Array<Date | null>): number[] {
  return distinct(
    values.map((value) => validDate(value)?.getTime() ?? null)
  ).sort((left, right) => left - right);
}

function groupBy<T>(
  items: T[],
  key: (item: T) => string
): T[][] {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const group = groups.get(key(item));

    if (group) {
      group.push(item);
    } else {
      groups.set(key(item), [item]);
    }
  }

  return [...groups.values()];
}

function byId(left: { id: number }, right: { id: number }) {
  return left.id - right.id;
}

// Numeric order for canonical decimal text, without number conversion.
function compareNumericText(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length;
  }

  return left < right ? -1 : left > right ? 1 : 0;
}

// -----------------------------------------------------------------------------
// Lifecycle helpers
// -----------------------------------------------------------------------------

const PHASE_RANK: Record<WorkflowRunPhase, number> = {
  requested: 0,
  in_progress: 1,
  completed: 2
};

function phaseOf(
  event: WorkflowRunEventForCorrelation
): WorkflowRunPhase | null {
  for (const value of [event.action, event.status]) {
    if (
      value === "requested" ||
      value === "in_progress" ||
      value === "completed"
    ) {
      return value;
    }
  }

  return event.status === "queued" ? "requested" : null;
}

/**
 * An attempt only moves forward: requested, in_progress, completed.
 *
 * Ranking phases, rather than sorting timestamps, gives the same answer when
 * webhooks arrive out of order, when events share a timestamp, and when
 * phases are missing. GitHub sends no "requested" event for a re-run.
 */
function latestPhaseOf(
  events: WorkflowRunEventForCorrelation[]
): WorkflowRunPhase | null {
  return distinct(events.map(phaseOf)).sort(
    (left, right) => PHASE_RANK[right] - PHASE_RANK[left]
  )[0] ?? null;
}

/**
 * Places run events that cannot be tied to one attempt relative to the
 * window.
 *
 * established: they show a run overlapping the window.
 * possible: the one time they give allows it.
 * outside: they show it did not, or are too old to be plausible.
 * undated: they give no time. Such events are reported but must not decide
 * the outcome, or one of them would affect every incident.
 */
function classifyTiming(
  events: WorkflowRunEventForCorrelation[],
  windowStart: number,
  incidentTime: number
): "established" | "possible" | "outside" | "undated" {
  const start = distinctTimes(
    events.map((event) => event.runStartedAt)
  )[0];

  const ends = distinctTimes(
    events
      .filter((event) => phaseOf(event) === "completed")
      .map((event) => event.runUpdatedAt)
  ).filter((end) => start === undefined || end >= start);

  const end = ends[ends.length - 1];

  if (
    (start !== undefined && start > incidentTime) ||
    (end !== undefined && end < windowStart)
  ) {
    return "outside";
  }

  if (start !== undefined) {
    if (start >= windowStart || end !== undefined) {
      return "established";
    }

    return start < windowStart - MAX_UNCONFIRMED_RUN_LOOKBACK_MS
      ? "outside"
      : "possible";
  }

  if (end !== undefined) {
    if (end <= incidentTime) {
      return "established";
    }

    return end > incidentTime + MAX_UNCONFIRMED_RUN_LOOKBACK_MS
      ? "outside"
      : "possible";
  }

  return "undated";
}

// -----------------------------------------------------------------------------
// Trigger and link helpers
// -----------------------------------------------------------------------------

function triggerOf(event: string | null): WorkflowRunTrigger {
  switch (event) {
    case null:
      return "unknown";
    case "push":
      return "push";
    case "workflow_dispatch":
      return "manual";
    case "pull_request":
    case "pull_request_target":
    case "pull_request_review":
    case "pull_request_review_comment":
      return "pull_request";
    case "workflow_run":
      return "upstream_workflow";
    default:
      return "other";
  }
}

/** Whether every known trigger is a pull request. */
function isPullRequestRun(triggers: string[]): boolean {
  return (
    triggers.length > 0 &&
    triggers.every((event) => triggerOf(event) === "pull_request")
  );
}

/**
 * Whether a run could be the production run that preceded the incident.
 *
 * Pull request runs could not. Neither could a skipped run, unless GitHub
 * names it as the source of a deployment, which contradicts the skip.
 */
function competes(run: WorkflowRunEvidence): boolean {
  switch (run.associationExclusion) {
    case "pull_request_trigger":
      return false;
    case "workflow_run_skipped":
      return run.conflicts.includes(
        "deployment_linked_to_skipped_run"
      );
    default:
      return true;
  }
}

/**
 * Whether a displayed deployment link is strong enough to describe the run
 * as the source of a relevant deployment.
 */
function isRelevantDeployment(
  link: LinkedDeployment,
  run: WorkflowRunEvidence,
  incidentTime: number
): boolean {
  const createdTime = link.createdAt?.getTime();

  return (
    link.matchesMappedEnvironment &&
    link.sameMappingVersion === true &&
    createdTime !== undefined &&
    createdTime >= run.startedAt.getTime() &&
    createdTime <= incidentTime
  );
}

// -----------------------------------------------------------------------------
// Mapping history
// -----------------------------------------------------------------------------

/** A mapping is active during [createdAt, retiredAt). */
function mappingsActiveAt(
  mappings: WorkflowMappingForCorrelation[],
  time: number
): WorkflowMappingForCorrelation[] {
  return mappings.filter(
    (mapping) =>
      mapping.createdAt.getTime() <= time &&
      (
        mapping.retiredAt === null ||
        time < mapping.retiredAt.getTime()
      )
  );
}

// -----------------------------------------------------------------------------
// Rules engine
// -----------------------------------------------------------------------------

/**
 * Finds production workflow run attempts relevant to an incident and links
 * them to deployments and pushes.
 *
 * This function performs no database access and does not depend on the order
 * of its inputs.
 *
 * Rules:
 * 1. An attempt is identified by installation, repository, run ID and
 *    attempt number. Attempts are never merged.
 * 2. An attempt is relevant when its execution overlaps the correlation
 *    window, even when it started before the window.
 * 3. The mapping version active when the attempt started must name the same
 *    installation, repository and workflow ID.
 * 4. Any conclusion qualifies as observed evidence. Success is neither
 *    required nor treated as proof of a deployment.
 * 5. Pull request and skipped runs are shown but never associated, and do
 *    not compete with other runs.
 * 6. A run started by another workflow has an unverified origin. It is never
 *    associated, but does compete, because it may be a production run.
 * 7. Exactly one eligible attempt is required, with no sign of another that
 *    could not be identified. Overlapping the window makes it observed; only
 *    a deployment link makes it more than that.
 * 8. Contradictory deployment evidence is ambiguous, never resolved by
 *    choosing the part that matches.
 * 9. Truncated evidence never yields a definite result.
 *
 * Callers must only supply events whose installation is unverified or
 * belongs to the incident's workspace. Events from an installation missing
 * from the mapping history are ignored without being reported, because
 * reporting them could disclose another workspace's activity.
 */
export function correlateWorkflowEvidence(input: {
  incident: IncidentForCorrelation;
  mappings: WorkflowMappingForCorrelation[];
  workflowRunEvents: WorkflowRunEventForCorrelation[];
  deploymentEvents: DeploymentEventForCorrelation[];
  pushEvents: PushEventForCorrelation[];
  windowMs?: number;
  truncation?: Partial<WorkflowEvidenceTruncation>;
}): WorkflowEvidenceResult {
  const {
    incident,
    windowMs = DEFAULT_CORRELATION_WINDOW_MS
  } = input;

  // ---------------------------------------------------------------------------
  // 1. Validate input
  // ---------------------------------------------------------------------------

  if (!validDate(incident.startedAt)) {
    throw new TypeError(
      "Incident startedAt must be a valid Date"
    );
  }

  if (
    !Number.isSafeInteger(windowMs) ||
    windowMs <= 0 ||
    windowMs > MAX_CORRELATION_WINDOW_MS
  ) {
    throw new RangeError(
      "Correlation window must be between 1 millisecond and 24 hours"
    );
  }

  const endpointMappings = input.mappings.filter(
    (mapping) => mapping.endpointId === incident.endpointId
  );

  for (const mapping of endpointMappings) {
    if (
      !validDate(mapping.createdAt) ||
      (
        mapping.retiredAt !== null &&
        !(
          mapping.retiredAt.getTime() >=
          mapping.createdAt.getTime()
        )
      )
    ) {
      throw new TypeError(
        "Deployment mapping contains invalid effective timestamps"
      );
    }
  }

  const truncation: WorkflowEvidenceTruncation = {
    workflowRuns: input.truncation?.workflowRuns ?? false,
    deployments: input.truncation?.deployments ?? false,
    pushes: input.truncation?.pushes ?? false
  };

  const incidentTime = incident.startedAt.getTime();
  const windowStart = incidentTime - windowMs;

  const runs: WorkflowRunEvidence[] = [];
  const exclusions = new Map<string, ExcludedWorkflowEvidence>();

  function exclude(
    evidence: ExcludedWorkflowEvidence["evidence"],
    reason: WorkflowEvidenceExclusionReason,
    events: Array<{ id: number }>
  ): void {
    const key = keyOf(evidence, reason);

    const entry = exclusions.get(key) ?? {
      evidence,
      reason,
      eventCount: 0,
      eventIds: []
    };

    entry.eventCount += events.length;

    if (reason !== "unverified_provenance") {
      entry.eventIds.push(...events.map((event) => event.id));
      entry.eventIds.sort((left, right) => left - right);
    }

    exclusions.set(key, entry);
  }

  function finish(
    association: WorkflowAssociation
  ): WorkflowEvidenceResult {
    // Missing evidence could change any result except an ambiguity.
    const isTruncated =
      Object.values(truncation).includes(true) &&
      association.outcome !== "ambiguous";

    return {
      ruleVersion: "workflow-evidence-v1",
      correlationWindowMs: windowMs,
      causation: "not_established",
      association: isTruncated
        ? {
            outcome: "insufficient_evidence",
            reason: "evidence_truncated"
          }
        : association,
      runs,
      excluded: [...exclusions.entries()]
        .sort(([left], [right]) => (left < right ? -1 : 1))
        .map(([, entry]) => entry),
      truncation
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Establish what the endpoint has ever been configured to use
  // ---------------------------------------------------------------------------

  if (endpointMappings.length === 0) {
    return finish({
      outcome: "unmatched",
      reason: "no_deployment_mapping"
    });
  }

  const verifiedMappings = endpointMappings.filter(
    (mapping) => mapping.installationRecordId !== null
  );

  if (verifiedMappings.length === 0) {
    return finish({
      outcome: "unmatched",
      reason: "no_verified_deployment_mapping"
    });
  }

  const configuredWorkflowIds = new Set(
    distinct(
      verifiedMappings.map((mapping) =>
        normalizeGithubNumericId(mapping.productionWorkflowId)
      )
    )
  );

  if (configuredWorkflowIds.size === 0) {
    return finish({
      outcome: "unmatched",
      reason: "no_production_workflow_configured"
    });
  }

  const repositoryIds = new Set(
    verifiedMappings.map((mapping) => mapping.repositoryId)
  );

  const installationIds = new Set(
    verifiedMappings.map(
      (mapping) => mapping.installationRecordId
    )
  );

  // Unverified events stay in scope only so they can be counted.
  const inScope = (event: {
    installationRecordId: string | null;
    repositoryId: string;
  }) =>
    repositoryIds.has(event.repositoryId) &&
    (
      event.installationRecordId === null ||
      installationIds.has(event.installationRecordId)
    );

  // ---------------------------------------------------------------------------
  // 3. Group run events into attempts
  // ---------------------------------------------------------------------------

  const runEvents = input.workflowRunEvents
    .filter(inScope)
    .sort(byId);

  const identifiable = runEvents.filter(
    (event) =>
      normalizeGithubNumericId(event.runId) !== null &&
      validAttempt(event.runAttempt) !== null
  );

  const attempts = groupBy(identifiable, (event) =>
    keyOf(
      event.installationRecordId,
      event.repositoryId,
      event.runId,
      event.runAttempt
    )
  ).map((events) => {
    const first = events[0]!;

    return {
      events,
      installationRecordId: first.installationRecordId,
      repositoryId: first.repositoryId,
      repositoryFullName: first.repositoryFullName,
      runId: first.runId!,
      runAttempt: first.runAttempt!,
      workflowIds: distinct(
        events.map((event) =>
          normalizeGithubNumericId(event.workflowId)
        )
      ),
      startTimes: distinctTimes(
        events.map((event) => event.runStartedAt)
      )
    };
  });

  // Run evidence that could not be tied to an attempt but might be another
  // production run.
  const unidentified: Array<{
    installationRecordId: string;
    repositoryId: string;
    runId: string | null;
    runAttempt: number | null;
    startTime: number | undefined;
    timing: "established" | "possible";
  }> = [];

  // Whether a production run may be missing from the verified evidence only
  // because its events have no recorded installation.
  let unverifiedRunSeen = false;

  /** Whether the events could describe a run of the selected workflow. */
  function couldBeProductionRun(
    events: WorkflowRunEventForCorrelation[]
  ): boolean {
    const { installationRecordId, repositoryId } = events[0]!;

    if (
      isPullRequestRun(
        distinct(events.map((event) => event.triggeringEvent))
      ) ||
      events.some((event) => event.conclusion === "skipped")
    ) {
      return false;
    }

    const workflowIds = distinct(
      events.map((event) =>
        normalizeGithubNumericId(event.workflowId)
      )
    );

    const startTime = distinctTimes(
      events.map((event) => event.runStartedAt)
    )[0];

    return (
      startTime === undefined
        ? verifiedMappings
        : mappingsActiveAt(verifiedMappings, startTime)
    ).some((mapping) => {
      const selectedId = normalizeGithubNumericId(
        mapping.productionWorkflowId
      );

      return (
        mapping.repositoryId === repositoryId &&
        (
          installationRecordId === null ||
          mapping.installationRecordId === installationRecordId
        ) &&
        selectedId !== null &&
        (
          workflowIds.length === 0 ||
          workflowIds.includes(selectedId)
        )
      );
    });
  }

  /**
   * Reports events that cannot be tied to one attempt, when they could
   * belong to a configured workflow. Other workflows are not evidence.
   */
  function excludeIncomplete(
    events: WorkflowRunEventForCorrelation[]
  ): void {
    const workflowIds = distinct(
      events.map((event) =>
        normalizeGithubNumericId(event.workflowId)
      )
    );

    if (
      workflowIds.length > 0 &&
      !workflowIds.some((id) => configuredWorkflowIds.has(id))
    ) {
      return;
    }

    const timing = classifyTiming(
      events,
      windowStart,
      incidentTime
    );

    if (timing === "outside") {
      return;
    }

    const first = events[0]!;

    if (first.installationRecordId === null) {
      exclude("workflow_run", "unverified_provenance", events);

      if (timing === "established" && couldBeProductionRun(events)) {
        unverifiedRunSeen = true;
      }

      return;
    }

    if (timing !== "undated" && couldBeProductionRun(events)) {
      unidentified.push({
        installationRecordId: first.installationRecordId,
        repositoryId: first.repositoryId,
        runId: normalizeGithubNumericId(first.runId),
        runAttempt: validAttempt(first.runAttempt),
        startTime: distinctTimes(
          events.map((event) => event.runStartedAt)
        )[0],
        timing
      });
    }

    exclude(
      "workflow_run",
      timing === "established"
        ? "incomplete_run_evidence"
        : "run_timing_not_established",
      events
    );
  }

  for (const event of runEvents) {
    if (!identifiable.includes(event)) {
      excludeIncomplete([event]);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Evaluate each attempt
  // ---------------------------------------------------------------------------

  // Kept beside the public result for use when linking.
  const installationOf =
    new Map<WorkflowRunEvidence, string>();

  for (const attempt of attempts) {
    const { events, workflowIds, startTimes } = attempt;

    // Another workflow in the same repository is not evidence.
    if (
      workflowIds.length > 0 &&
      !workflowIds.some((id) => configuredWorkflowIds.has(id))
    ) {
      continue;
    }

    const startTime = startTimes[0];

    if (workflowIds.length === 0 || startTime === undefined) {
      excludeIncomplete(events);
      continue;
    }

    // -------------------------------------------------------------------------
    // 4A. Execution interval
    // -------------------------------------------------------------------------

    const completions = events.filter(
      (event) => phaseOf(event) === "completed"
    );

    const reportedCompletionTimes = distinctTimes(
      completions.map((event) => event.runUpdatedAt)
    );

    // A completion before the start is impossible. It is flagged as a
    // conflict below and never used to place the run in time.
    const completionTimes = reportedCompletionTimes.filter(
      (time) => time >= startTime
    );

    const completionTime = completionTimes[0];

    // A run can only be re-run after the previous attempt ended, so the next
    // attempt's start is the latest time this one can have ended.
    const nextAttemptStart = attempts
      .filter(
        (other) =>
          other.installationRecordId ===
            attempt.installationRecordId &&
          other.repositoryId === attempt.repositoryId &&
          other.runId === attempt.runId &&
          other.runAttempt > attempt.runAttempt
      )
      .flatMap((other) => other.startTimes)
      .filter((time) => time >= startTime)
      .sort((left, right) => left - right)[0];

    // Every time at which the evidence says the attempt may have ended. The
    // next attempt's start is included when it contradicts or replaces the
    // reported completion.
    const possibleEnds = [
      ...completionTimes,
      ...(
        nextAttemptStart !== undefined &&
        completionTimes.every((time) => time > nextAttemptStart)
          ? [nextAttemptStart]
          : []
      )
    ].sort((left, right) => left - right);

    const earliestEnd = possibleEnds[0];
    const latestEnd = possibleEnds[possibleEnds.length - 1];

    // It started after the incident, or ended before the window.
    if (
      startTime > incidentTime ||
      (latestEnd !== undefined && latestEnd < windowStart)
    ) {
      continue;
    }

    const overlapConfirmed =
      startTime >= windowStart ||
      (
        completionTime !== undefined &&
        earliestEnd !== undefined &&
        earliestEnd >= windowStart
      );

    if (
      !overlapConfirmed &&
      completionTime === undefined &&
      startTime < windowStart - MAX_UNCONFIRMED_RUN_LOOKBACK_MS
    ) {
      continue;
    }

    // Differing end times matter only when they disagree about whether the
    // attempt reached the window or was still active at the incident.
    const endsOnBothSidesOf = (isBefore: (end: number) => boolean) =>
      completionTime !== undefined &&
      possibleEnds.some(isBefore) &&
      !possibleEnds.every(isBefore);

    const endTimeConflict =
      endsOnBothSidesOf((end) => end < windowStart) ||
      endsOnBothSidesOf((end) => end <= incidentTime);

    // -------------------------------------------------------------------------
    // 4B. Provenance
    // -------------------------------------------------------------------------

    if (attempt.installationRecordId === null) {
      exclude("workflow_run", "unverified_provenance", events);
      unverifiedRunSeen ||= couldBeProductionRun(events);
      continue;
    }

    // -------------------------------------------------------------------------
    // 4C. Consistency within the attempt
    // -------------------------------------------------------------------------

    const conflicts = new Set<WorkflowRunConflict>();

    const headShas = distinct(
      events.map((event) => normalizeCommitSha(event.headSha))
    );

    const branches = distinct(
      events.map((event) => event.branch)
    );

    const triggers = distinct(
      events.map((event) => event.triggeringEvent)
    );

    if (
      workflowIds.length > 1 ||
      headShas.length > 1 ||
      branches.length > 1 ||
      triggers.length > 1 ||
      reportedCompletionTimes.length > completionTimes.length ||
      // Events disagree about whether it had started by the incident.
      startTimes.some((time) => time > incidentTime)
    ) {
      conflicts.add("conflicting_run_metadata");
    }

    if (endTimeConflict) {
      conflicts.add("conflicting_completion_time");
    }

    const conclusions = distinct(
      completions.map((event) => event.conclusion)
    );

    if (conclusions.length > 1) {
      conflicts.add("conflicting_conclusion");
    }

    // -------------------------------------------------------------------------
    // 4D. Mapping version at the attempt's start
    // -------------------------------------------------------------------------

    // Events of one attempt should agree on its start. If they do not, the
    // difference only matters when it changes the applicable mapping.
    const activeByStart = startTimes.map((time) =>
      mappingsActiveAt(verifiedMappings, time)
    );

    const activeIds = new Set(
      activeByStart.map((active) =>
        keyOf(...active.map((mapping) => mapping.id))
      )
    );

    const candidates = [...new Set(activeByStart.flat())];

    const sameSource = candidates.filter(
      (mapping) =>
        mapping.installationRecordId ===
          attempt.installationRecordId &&
        mapping.repositoryId === attempt.repositoryId
    );

    const selecting = sameSource.filter((mapping) => {
      const selectedId = normalizeGithubNumericId(
        mapping.productionWorkflowId
      );

      return (
        selectedId !== null && workflowIds.includes(selectedId)
      );
    });

    const selectingMapping = selecting[0];

    if (!selectingMapping) {
      exclude(
        "workflow_run",
        candidates.length === 0
          ? "no_active_mapping_at_run_start"
          : sameSource.length === 0
            ? "installation_or_repository_mismatch"
            : "workflow_not_selected_at_run_start",
        events
      );
      continue;
    }

    if (activeIds.size > 1) {
      conflicts.add("conflicting_mapping_version");
    } else if (candidates.length > 1) {
      conflicts.add("overlapping_mapping_history");
    }

    // Without exactly one applicable version, none is reported.
    const mapping =
      activeIds.size === 1 && candidates.length === 1
        ? selectingMapping
        : null;

    // -------------------------------------------------------------------------
    // 4E. State when the incident started
    // -------------------------------------------------------------------------

    const latestConclusion =
      conclusions.length === 1 ? conclusions[0]! : null;

    let stateAtIncident: WorkflowRunStateAtIncident;

    if (
      endTimeConflict ||
      completionTime === undefined ||
      earliestEnd === undefined
    ) {
      stateAtIncident = "unconfirmed";
    } else {
      stateAtIncident =
        earliestEnd <= incidentTime ? "completed" : "active";
    }

    const triggeringEvent =
      triggers.length === 1 ? triggers[0]! : null;

    const run: WorkflowRunEvidence = {
      mappingId: mapping?.id ?? null,
      repositoryId: attempt.repositoryId,
      repositoryFullName: attempt.repositoryFullName,
      // Checked against workflowIds when the mapping was selected.
      workflowId: selectingMapping.productionWorkflowId!,
      workflowName:
        distinct(events.map((event) => event.workflowName))[0] ??
        null,
      runId: attempt.runId,
      runAttempt: attempt.runAttempt,
      eventIds: events.map((event) => event.id),

      startedAt: new Date(startTime),
      completedAt:
        completionTime === undefined
          ? null
          : new Date(completionTime),

      headSha: headShas.length === 1 ? headShas[0]! : null,
      branch: branches.length === 1 ? branches[0]! : null,
      triggeringEvent,
      trigger: triggerOf(triggeringEvent),
      htmlUrl:
        distinct(events.map((event) => event.htmlUrl))[0] ?? null,

      associationExclusion: isPullRequestRun(triggers)
        ? "pull_request_trigger"
        : latestConclusion === "skipped"
          ? "workflow_run_skipped"
          : triggerOf(triggeringEvent) === "upstream_workflow"
            ? "unverified_upstream_origin"
            : null,

      windowOverlap: overlapConfirmed
        ? "confirmed"
        : "unconfirmed",

      completionEvidence:
        completions.length > 0 ? "observed" : "unconfirmed",

      stateAtIncident,
      conclusionAtIncident:
        stateAtIncident === "completed" ? latestConclusion : null,

      latestPhase: latestPhaseOf(events),
      latestConclusion,

      conflicts: [...conflicts].sort(),

      deployments: [],
      push: { status: "not_observed", links: [] }
    };

    installationOf.set(run, attempt.installationRecordId);
    runs.push(run);
  }

  runs.sort(
    (left, right) =>
      left.startedAt.getTime() - right.startedAt.getTime() ||
      compareNumericText(left.runId, right.runId) ||
      left.runAttempt - right.runAttempt
  );

  // ---------------------------------------------------------------------------
  // 5. Link deployments
  // ---------------------------------------------------------------------------

  const deploymentGroups = groupBy(
    input.deploymentEvents
      .filter(
        (event) =>
          inScope(event) &&
          event.deploymentId !== null &&
          event.deploymentId.length > 0
      )
      .sort(byId),
    (event) =>
      keyOf(
        event.installationRecordId,
        event.repositoryId,
        event.deploymentId
      )
  );

  for (const events of deploymentGroups) {
    const first = events[0]!;

    const namedRunIds = distinct(
      events.map((event) => event.workflowRunId)
    );

    const namedAttempts = distinct(
      events.map((event) => validAttempt(event.workflowRunAttempt))
    );

    const shas = distinct(
      events.map((event) => normalizeCommitSha(event.commitSha))
    );

    const sameRepositoryRuns = runs.filter(
      (run) => run.repositoryId === first.repositoryId
    );

    const createdTimes = distinctTimes(
      events.map((event) => event.deploymentCreatedAt)
    );

    const environments = distinct(
      events.map((event) => event.environment)
    );

    const isContradictory =
      namedRunIds.length > 1 ||
      namedAttempts.length > 1 ||
      shas.length > 1 ||
      createdTimes.length > 1 ||
      environments.length > 1;

    // Runs this deployment refers to by ID, or else by commit. When its
    // events disagree, a run is involved if any one of them refers to it.
    const referencedRuns = sameRepositoryRuns.filter((run) =>
      isContradictory
        ? events.some((event) =>
            event.workflowRunId === null
              ? run.headSha !== null &&
                normalizeCommitSha(event.commitSha) === run.headSha
              : event.workflowRunId === run.runId &&
                [null, run.runAttempt].includes(
                  validAttempt(event.workflowRunAttempt)
                )
          )
        : namedRunIds.length > 0
          ? namedRunIds.includes(run.runId)
          : run.headSha !== null && shas.includes(run.headSha)
    );

    if (referencedRuns.length === 0) {
      continue;
    }

    if (first.installationRecordId === null) {
      exclude("deployment", "unverified_provenance", events);
      continue;
    }

    if (isContradictory) {
      exclude(
        "deployment",
        "conflicting_deployment_link",
        events
      );

      for (const run of referencedRuns) {
        if (
          installationOf.get(run) === first.installationRecordId &&
          !run.conflicts.includes("conflicting_deployment_link")
        ) {
          run.conflicts.push("conflicting_deployment_link");
        }
      }

      continue;
    }

    // A run ID without its attempt cannot distinguish re-runs.
    if (namedRunIds.length === 1 && namedAttempts.length === 0) {
      exclude(
        "deployment",
        "incomplete_deployment_link",
        events
      );
      continue;
    }

    const createdTime = createdTimes[0];
    const environment = environments[0] ?? null;

    const deploymentMappings =
      createdTime === undefined
        ? []
        : mappingsActiveAt(verifiedMappings, createdTime);

    for (const run of referencedRuns) {
      if (
        installationOf.get(run) !== first.installationRecordId
      ) {
        continue;
      }

      const exact = namedRunIds.length === 1;

      if (exact && namedAttempts[0] !== run.runAttempt) {
        continue;
      }

      const sameMappingVersion =
        createdTime === undefined || run.mappingId === null
          ? null
          : deploymentMappings.length === 1 &&
            deploymentMappings[0]!.id === run.mappingId;

      // A commit match is too weak to cross mapping versions.
      if (!exact && sameMappingVersion !== true) {
        continue;
      }

      // No job ran, so a shared commit says nothing about a deployment. An
      // explicit link is kept, and flagged because it contradicts the skip.
      if (run.latestConclusion === "skipped") {
        if (!exact) {
          continue;
        }

        if (
          !run.conflicts.includes("deployment_linked_to_skipped_run")
        ) {
          run.conflicts.push("deployment_linked_to_skipped_run");
        }
      }

      run.deployments.push({
        deploymentId: first.deploymentId!,
        basis: exact ? "workflow_run_id" : "same_commit",
        eventIds: events.map((event) => event.id),
        createdAt:
          createdTime === undefined
            ? null
            : new Date(createdTime),
        environment,
        matchesMappedEnvironment:
          environment !== null &&
          verifiedMappings.some(
            (mapping) =>
              mapping.id === run.mappingId &&
              mapping.environment === environment
          ),
        matchesRunCommit:
          shas.length === 0 || run.headSha === null
            ? null
            : shas[0] === run.headSha,
        sameMappingVersion
      });
    }
  }

  for (const run of runs) {
    run.conflicts.sort();
    run.deployments.sort((left, right) =>
      compareNumericText(left.deploymentId, right.deploymentId)
    );
  }

  // ---------------------------------------------------------------------------
  // 6. Link pushes by exact commit
  // ---------------------------------------------------------------------------

  const pushEvents = input.pushEvents
    .filter(inScope)
    .sort(byId);

  const unverifiedPushes = pushEvents.filter(
    (event) =>
      event.installationRecordId === null &&
      runs.some(
        (run) =>
          run.headSha !== null &&
          run.repositoryId === event.repositoryId &&
          run.headSha === normalizeCommitSha(event.commitSha)
      )
  );

  if (unverifiedPushes.length > 0) {
    exclude("push", "unverified_provenance", unverifiedPushes);
  }

  for (const run of runs) {
    if (run.headSha === null) {
      run.push.status = "commit_unavailable";
      continue;
    }

    run.push.links = pushEvents
      .filter(
        (event) =>
          event.installationRecordId ===
            installationOf.get(run) &&
          event.repositoryId === run.repositoryId &&
          normalizeCommitSha(event.commitSha) === run.headSha
      )
      .map((event) => ({
        eventId: event.id,
        basis:
          run.triggeringEvent === "push" &&
          run.branch !== null &&
          (
            event.ref === `refs/heads/${run.branch}` ||
            event.ref === `refs/tags/${run.branch}`
          )
            ? "triggering_push" as const
            : "same_commit" as const,
        ref: event.ref
      }));

    const triggeringCount = run.push.links.filter(
      (link) => link.basis === "triggering_push"
    ).length;

    if (triggeringCount > 1) {
      run.push.status = "ambiguous";
    } else if (triggeringCount === 1) {
      run.push.status = "triggering_push";
    } else if (run.push.links.length > 0) {
      run.push.status = "same_commit";
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Decide the association
  // ---------------------------------------------------------------------------

  const candidates = runs.filter(competes);

  if (candidates.some((run) => run.conflicts.length > 0)) {
    return finish({
      outcome: "ambiguous",
      reason: "conflicting_evidence"
    });
  }

  const eligible = candidates.filter(
    (run) => run.windowOverlap === "confirmed"
  );

  if (eligible.length > 1) {
    return finish({
      outcome: "ambiguous",
      reason: "multiple_eligible_runs"
    });
  }

  const run = eligible[0];

  if (run && candidates.length > 1) {
    return finish({
      outcome: "ambiguous",
      reason: "unconfirmed_concurrent_run"
    });
  }

  // An event of a listed attempt that merely lacks its attempt number is not
  // a sign of another run. A different start time is, as is a different run.
  const otherRuns = unidentified.filter(
    (other) =>
      !runs.some(
        (known) =>
          other.runAttempt === null &&
          other.runId === known.runId &&
          other.repositoryId === known.repositoryId &&
          other.installationRecordId === installationOf.get(known) &&
          (
            other.startTime === undefined ||
            other.startTime === known.startedAt.getTime()
          )
      )
  );

  if (run && otherRuns.length > 0) {
    return finish({
      outcome: "ambiguous",
      reason: "unidentified_concurrent_run"
    });
  }

  if (run && run.associationExclusion !== null) {
    return finish({
      outcome: "insufficient_evidence",
      reason: "unverified_upstream_origin"
    });
  }

  if (run) {
    const identity = {
      runId: run.runId,
      runAttempt: run.runAttempt
    };

    const relevant = run.deployments.filter((link) =>
      isRelevantDeployment(link, run, incidentTime)
    );

    const exact = relevant.filter(
      (link) => link.basis === "workflow_run_id"
    );

    if (relevant.length === 0) {
      return finish({ outcome: "run_observed", ...identity });
    }

    return finish({
      outcome:
        exact.length > 0
          ? "deployment_linked"
          : "commit_associated",
      ...identity,
      deploymentIds: (exact.length > 0 ? exact : relevant).map(
        (link) => link.deploymentId
      )
    });
  }

  if (candidates.length > 0) {
    return finish({
      outcome: "insufficient_evidence",
      reason: "run_completion_not_observed"
    });
  }

  if (otherRuns.some((other) => other.timing === "established")) {
    return finish({
      outcome: "insufficient_evidence",
      reason: "incomplete_run_evidence"
    });
  }

  // Unverified events cannot show that a run is relevant, but they do mean
  // that its absence is not established.
  if (unverifiedRunSeen) {
    return finish({
      outcome: "insufficient_evidence",
      reason: "unverified_provenance"
    });
  }

  return finish({
    outcome: "unmatched",
    reason: "no_eligible_production_run"
  });
}
