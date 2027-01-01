
export const DEFAULT_CORRELATION_WINDOW_MS = 15 * 60 * 1000;

export const MAX_CORRELATION_WINDOW_MS = 24 * 60 * 60 * 1000;

// -----------------------------------------------------------------------------
// Input contracts
// -----------------------------------------------------------------------------

export interface IncidentForCorrelation {
  id: number;
  endpointId: number;
  startedAt: Date;
}

export interface DeploymentSourceForCorrelation {
  id: number;
  endpointId: number;

  // Internal ID of the verified GitHub App installation.
  // NULL is retained for historical mappings created before provenance
  // tracking and must never qualify as verified deployment evidence.
  installationRecordId: string | null;

  repositoryId: string;
  repositoryFullName: string;
  environment: string;
  createdAt: Date;
  retiredAt: Date | null;
}

export interface DeploymentStatusForCorrelation {
  id: number;

  // Internal ID of the installation that authorized event persistence.
  // NULL identifies legacy or otherwise unverified event evidence.
  installationRecordId: string | null;

  repositoryId: string;
  repositoryFullName: string;
  sourceEventId: string | null;
  deploymentId: string | null;
  deploymentEnvironment: string | null;
  deploymentState: string | null;

  // Timestamp when the GitHub deployment itself was created.
  deploymentCreatedAt: Date | null;

  commitSha: string | null;

  // Timestamp of this individual deployment-status event.
  occurredAt: Date | null;
}

// -----------------------------------------------------------------------------
// Output contracts
// -----------------------------------------------------------------------------

export interface CorrelatedDeployment {
  mappingId: number;
  deploymentId: string;
  deploymentStatusId: string;
  repositoryId: string;
  repositoryFullName: string;
  deploymentCreatedAt: Date;
  environment: string;
  commitSha: string | null;
  successfulStatusAt: Date;
}

export type IncidentCorrelationResult =
  | {
      outcome: "associated";
      ruleVersion: "deployment-window-v1";
      correlationWindowMs: number;
      deployment: CorrelatedDeployment;
    }
  | {
      outcome: "ambiguous";
      reason:
        | "multiple_successful_deployments"
        | "conflicting_status_order"
        | "conflicting_deployment_metadata"
        | "overlapping_mapping_history";
      deploymentIds: string[];
    }
  | {
      outcome: "unmatched";
      reason:
        | "no_deployment_mapping"
        | "no_verified_deployment_mapping"
        | "no_active_mapping_at_deployment_time"
        | "no_successful_deployment_in_window";
    }
  | {
      outcome: "insufficient_evidence";
      reason: "deployment_status_missing_timestamp_or_identity";
      affectedEventIds: number[];
    };

export type DeploymentCheckName =
  // It targeted an environment mapped for its repository.
  | "environment"
  // It arrived through the GitHub App installation of that mapping.
  | "github_access"
  // Its identity and source times are recorded and possible.
  | "recorded"
  // Its events agree on when it was created and where it went.
  | "records_agree"
  // Its latest known status was success.
  | "succeeded"
  // That status falls inside the correlation window.
  | "in_window"
  // Exactly one mapping was active when it was created.
  | "linked";

/** unknown: the evidence does not settle it. It is never guessed. */
export type DeploymentCheckOutcome = "passed" | "failed" | "unknown";

/**
 * fits: every check passed.
 * ruled_out: it cannot be associated, whatever is still unknown about it.
 * unclear: it might fit, so no other deployment can be singled out either.
 */
export type DeploymentVerdict = "fits" | "ruled_out" | "unclear";

export interface DeploymentCandidate {
  // NULL when the event did not identify its deployment.
  deploymentId: string | null;
  repositoryFullName: string;
  environment: string | null;
  commitSha: string | null;
  createdAt: Date | null;

  // The status the checks were made against, and when it occurred.
  state: string | null;
  reportedAt: Date | null;

  verdict: DeploymentVerdict;
  checks: Array<{
    check: DeploymentCheckName;
    outcome: DeploymentCheckOutcome;
  }>;
}

export interface DeploymentEvaluation {
  correlation: IncidentCorrelationResult;

  // Every deployment that was considered, those that fit first and then by
  // distance from the start of the incident.
  candidates: DeploymentCandidate[];
}

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

interface EvaluatedDeployment {
  candidate: DeploymentCandidate;
  checks: Record<DeploymentCheckName, DeploymentCheckOutcome>;

  // Set only when every check passed.
  deployment: CorrelatedDeployment | null;

  // Makes the order of candidates independent of the order of events.
  firstEventId: number;
}

function isValidDate(value: Date): boolean {
  return (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  );
}

/**
 * A mapping is active during the half-open interval:
 *
 * [createdAt, retiredAt)
 *
 * A mapping is active at its creation timestamp.
 * It is no longer active at its retirement timestamp.
 */
function isMappingActiveAt(
  mapping: DeploymentSourceForCorrelation,
  timestamp: Date
): boolean {
  const time = timestamp.getTime();

  return (
    mapping.createdAt.getTime() <= time &&
    (
      mapping.retiredAt === null ||
      time < mapping.retiredAt.getTime()
    )
  );
}

/**
 * A deployment identity is installation-scoped.
 *
 * Status events from different GitHub App installations must never
 * be combined into one deployment status history.
 *
 * An event that does not name its deployment stands on its own.
 */
function statusGroupKey(
  status: DeploymentStatusForCorrelation
): string {
  return JSON.stringify(
    status.deploymentId
      ? [
          status.repositoryId,
          status.installationRecordId,
          status.deploymentId
        ]
      : [status.id]
  );
}

function groupStatuses(
  statuses: DeploymentStatusForCorrelation[]
): Map<string, DeploymentStatusForCorrelation[]> {
  const groups = new Map<
    string,
    DeploymentStatusForCorrelation[]
  >();

  for (const status of statuses) {
    const key = statusGroupKey(status);
    const group = groups.get(key);

    if (group) {
      group.push(status);
    } else {
      groups.set(key, [status]);
    }
  }

  return groups;
}

/**
 * Never substitute webhook receipt time for source occurrence time.
 *
 * Missing deployment creation timestamps are also insufficient,
 * because mapping history must be evaluated at deployment creation.
 */
function isCompletelyRecorded(
  status: DeploymentStatusForCorrelation
): boolean {
  return (
    Number.isSafeInteger(status.id) &&
    status.id > 0 &&
    Boolean(status.deploymentId) &&
    Boolean(status.sourceEventId) &&
    Boolean(status.deploymentEnvironment) &&
    Boolean(status.deploymentState) &&
    status.occurredAt !== null &&
    isValidDate(status.occurredAt) &&
    status.deploymentCreatedAt !== null &&
    isValidDate(status.deploymentCreatedAt) &&
    status.deploymentCreatedAt.getTime() <=
      status.occurredAt.getTime()
  );
}

/**
 * Orders deployment status events by their source occurrence timestamp.
 *
 * Database row ID is used only as a deterministic tie-breaker.
 * Different states at the same timestamp are handled as ambiguous.
 */
function compareStatuses(
  left: DeploymentStatusForCorrelation,
  right: DeploymentStatusForCorrelation
): number {
  const leftTime = left.occurredAt!.getTime();
  const rightTime = right.occurredAt!.getTime();

  if (leftTime !== rightTime) {
    return leftTime - rightTime;
  }

  return left.id - right.id;
}

function uniqueSortedDeploymentIds(
  ids: Iterable<string>
): string[] {
  return [...new Set(ids)].sort();
}

function passedIf(
  condition: boolean
): DeploymentCheckOutcome {
  return condition ? "passed" : "failed";
}

// -----------------------------------------------------------------------------
// Checks for one deployment
// -----------------------------------------------------------------------------

/**
 * Makes every check for one deployment.
 *
 * The correlation result is derived from these outcomes, so an explanation
 * can never disagree with the decision it explains.
 *
 * decides: the events are evidence for the result. Otherwise the deployment
 * is only explained, and has already been ruled out by the caller.
 */
function evaluateDeployment(
  statuses: DeploymentStatusForCorrelation[],
  context: {
    verifiedMappings: DeploymentSourceForCorrelation[];
    windowStart: number;
    incidentTime: number;
    decides: boolean;
  }
): EvaluatedDeployment {
  const {
    verifiedMappings,
    windowStart,
    incidentTime,
    decides
  } = context;

  const dated = statuses
    .filter(
      (status) =>
        status.occurredAt !== null &&
        isValidDate(status.occurredAt)
    )
    .sort(compareStatuses);

  const timeOf = (status: DeploymentStatusForCorrelation) =>
    status.occurredAt!.getTime();

  const before = dated.filter(
    (status) => timeOf(status) <= incidentTime
  );
  const inWindow = before.filter(
    (status) => timeOf(status) >= windowStart
  );

  // What counts is what was known about it when the incident began. Later
  // statuses matter only for a deployment that reported nothing until then.
  const history =
    inWindow.length > 0
      ? inWindow
      : before.length > 0
        ? before
        : dated;

  const latest = history[history.length - 1];
  const described =
    latest ??
    statuses.reduce((left, right) =>
      left.id > right.id ? left : right
    );

  const createdAt =
    described.deploymentCreatedAt !== null &&
    isValidDate(described.deploymentCreatedAt)
      ? described.deploymentCreatedAt
      : null;

  // Identity and times
  const recorded: DeploymentCheckOutcome =
    statuses.every(isCompletelyRecorded)
      ? "passed"
      : "unknown";

  // Consistent metadata
  const createdOnce =
    new Set(
      history.map(
        (status) =>
          status.deploymentCreatedAt?.getTime() ?? null
      )
    ).size <= 1;
  const oneEnvironment =
    new Set(
      history.map((status) => status.deploymentEnvironment)
    ).size <= 1;
  const recordsAgree: DeploymentCheckOutcome =
    createdOnce && oneEnvironment ? "passed" : "unknown";

  // Mapped environment
  let mappings = verifiedMappings.filter(
    (mapping) =>
      mapping.repositoryId === described.repositoryId
  );
  const inEnvironment = mappings.filter(
    (mapping) =>
      mapping.environment === described.deploymentEnvironment
  );
  const environment: DeploymentCheckOutcome =
    !oneEnvironment || !described.deploymentEnvironment
      ? "unknown"
      : passedIf(inEnvironment.length > 0);

  // Each mapping check looks only at mappings that passed the one before, or
  // at all of them when none did. That way every failure stands for itself.
  if (inEnvironment.length > 0) {
    mappings = inEnvironment;
  }

  // Installation of that mapping
  const throughInstallation = mappings.filter(
    (mapping) =>
      mapping.installationRecordId ===
      described.installationRecordId
  );
  const githubAccess = passedIf(
    throughInstallation.length > 0
  );

  if (throughInstallation.length > 0) {
    mappings = throughInstallation;
  }

  // Historical mapping at DEPLOYMENT CREATION time
  const activeMappings =
    createdAt === null
      ? []
      : mappings.filter((mapping) =>
          isMappingActiveAt(mapping, createdAt)
        );
  const linked: DeploymentCheckOutcome =
    createdAt === null ||
    !createdOnce ||
    activeMappings.length > 1
      ? "unknown"
      : passedIf(activeMappings.length === 1);

  // Latest status. Different states at the same moment settle nothing.
  const latestStates = new Set(
    latest
      ? history
          .filter(
            (status) => timeOf(status) === timeOf(latest)
          )
          .map((status) => status.deploymentState)
      : []
  );
  const succeeded: DeploymentCheckOutcome =
    latestStates.size !== 1 || !latest?.deploymentState
      ? "unknown"
      : passedIf(latest.deploymentState === "success");

  const checks: EvaluatedDeployment["checks"] = {
    environment,
    github_access: githubAccess,
    recorded,
    records_agree: recordsAgree,
    succeeded,
    in_window: latest
      ? passedIf(inWindow.length > 0)
      : "unknown",
    linked
  };

  // Contradictory or missing records inside the window leave the whole result
  // open, even if something else about the deployment would rule it out.
  const leavesResultOpen =
    decides &&
    (
      recorded === "unknown" ||
      (
        checks.in_window === "passed" &&
        (
          recordsAgree === "unknown" ||
          succeeded === "unknown"
        )
      )
    );

  const outcomes = Object.values(checks);

  const verdict: DeploymentVerdict = leavesResultOpen
    ? "unclear"
    : outcomes.includes("failed")
      ? "ruled_out"
      : outcomes.includes("unknown")
        ? "unclear"
        : "fits";

  const activeMapping = activeMappings[0];

  return {
    checks,

    firstEventId: Math.min(
      ...statuses.map((status) => status.id)
    ),

    candidate: {
      deploymentId: described.deploymentId || null,
      repositoryFullName: described.repositoryFullName,
      environment: described.deploymentEnvironment || null,
      commitSha: described.commitSha,
      createdAt,
      state: described.deploymentState || null,
      reportedAt: latest?.occurredAt ?? null,
      verdict,
      checks: (
        Object.keys(checks) as DeploymentCheckName[]
      ).map((check) => ({
        check,
        outcome: checks[check]
      }))
    },

    deployment:
      verdict === "fits" && activeMapping && latest
        ? {
            mappingId: activeMapping.id,
            deploymentId: latest.deploymentId!,
            deploymentStatusId: latest.sourceEventId!,
            repositoryId: latest.repositoryId,
            repositoryFullName: latest.repositoryFullName,
            deploymentCreatedAt: latest.deploymentCreatedAt!,
            environment: latest.deploymentEnvironment!,
            commitSha: latest.commitSha,

            // This is the status timestamp, not the deployment creation time.
            successfulStatusAt: latest.occurredAt!
          }
        : null
  };
}

const VERDICT_ORDER: Record<DeploymentVerdict, number> = {
  fits: 0,
  unclear: 1,
  ruled_out: 2
};

function describeCandidates(
  evaluated: EvaluatedDeployment[],
  incidentTime: number
): DeploymentCandidate[] {
  const distance = ({ candidate }: EvaluatedDeployment) =>
    candidate.reportedAt === null
      ? Number.MAX_SAFE_INTEGER
      : Math.abs(
          candidate.reportedAt.getTime() - incidentTime
        );

  return [...evaluated]
    .sort(
      (left, right) =>
        VERDICT_ORDER[left.candidate.verdict] -
          VERDICT_ORDER[right.candidate.verdict] ||
        distance(left) - distance(right) ||
        left.firstEventId - right.firstEventId
    )
    .map(({ candidate }) => candidate);
}

// -----------------------------------------------------------------------------
// Deterministic correlation engine
// -----------------------------------------------------------------------------

interface CorrelationInput {
  incident: IncidentForCorrelation;
  mappings: DeploymentSourceForCorrelation[];
  deploymentStatuses: DeploymentStatusForCorrelation[];
  windowMs?: number;
}

/** Returns only the result of evaluateDeployments. */
export function correlateIncident(
  input: CorrelationInput
): IncidentCorrelationResult {
  return evaluateDeployments(input).correlation;
}

/**
 * Determines whether a confirmed health incident can be temporally
 * associated with exactly one successful GitHub deployment.
 *
 * This function does not perform database access or mutate records.
 *
 * Correlation rules:
 *
 * 1. The deployment source must belong to the incident endpoint.
 * 2. The mapping must contain verified installation provenance.
 * 3. The event installation must match the mapping installation.
 * 4. Repository identity is matched using the stable repository ID.
 * 5. Deployment environment must match the configured mapping.
 * 6. Only deployment statuses occurring at or before incident start
 *    are considered.
 * 7. The latest known status for a deployment must be success.
 * 8. The successful status timestamp must be inside the correlation window.
 * 9. The endpoint mapping must have been active when the deployment
 *    itself was created, not when the success notification arrived.
 * 10. Exactly one eligible deployment is required.
 *
 * Legacy mappings and events without installation provenance are
 * deliberately excluded from verified evidence.
 *
 * This establishes temporal association, not causation.
 *
 * Every deployment considered is returned with the outcome of each rule.
 * nearbyStatuses are events the rules already exclude, such as earlier
 * deployments. They are explained too, but never change the result.
 */
export function evaluateDeployments(
  input: CorrelationInput & {
    nearbyStatuses?: DeploymentStatusForCorrelation[];
  }
): DeploymentEvaluation {
  const {
    incident,
    mappings,
    deploymentStatuses,
    nearbyStatuses = [],
    windowMs = DEFAULT_CORRELATION_WINDOW_MS
  } = input;

  // ---------------------------------------------------------------------------
  // 1. Validate incident and correlation window
  // ---------------------------------------------------------------------------

  if (
    !Number.isSafeInteger(incident.id) ||
    incident.id <= 0 ||
    !Number.isSafeInteger(incident.endpointId) ||
    incident.endpointId <= 0
  ) {
    throw new RangeError(
      "Incident ID and endpoint ID must be positive safe integers"
    );
  }

  if (!isValidDate(incident.startedAt)) {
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

  // ---------------------------------------------------------------------------
  // 2. Find mapping history belonging to this endpoint
  // ---------------------------------------------------------------------------

  const endpointMappings = mappings.filter(
    (mapping) =>
      mapping.endpointId === incident.endpointId
  );

  if (endpointMappings.length === 0) {
    return {
      correlation: {
        outcome: "unmatched",
        reason: "no_deployment_mapping"
      },
      candidates: []
    };
  }

  // Validate mapping identity and effective timestamps.
  for (const mapping of endpointMappings) {
    if (
      !Number.isSafeInteger(mapping.id) ||
      mapping.id <= 0 ||
      !mapping.repositoryId.trim() ||
      !mapping.repositoryFullName.trim() ||
      !mapping.environment.trim() ||
      (
        mapping.installationRecordId !== null &&
        (
          typeof mapping.installationRecordId !== "string" ||
          mapping.installationRecordId.trim().length === 0
        )
      ) ||
      !isValidDate(mapping.createdAt) ||
      (
        mapping.retiredAt !== null &&
        !isValidDate(mapping.retiredAt)
      ) ||
      (
        mapping.retiredAt !== null &&
        mapping.retiredAt.getTime() <
          mapping.createdAt.getTime()
      )
    ) {
      throw new TypeError(
        "Deployment mapping contains invalid identity or effective timestamps"
      );
    }
  }

  // Legacy mappings are deliberately excluded.
  const verifiedMappings = endpointMappings.filter(
    (mapping) =>
      mapping.installationRecordId !== null
  );

  if (verifiedMappings.length === 0) {
    return {
      correlation: {
        outcome: "unmatched",
        reason: "no_verified_deployment_mapping"
      },
      candidates: []
    };
  }

  const verifiedInstallationIds = new Set(
    verifiedMappings.map(
      (mapping) => mapping.installationRecordId!
    )
  );

  const mappingKeys = new Set(
    verifiedMappings.map(
      (mapping) =>
        `${mapping.repositoryId}:${mapping.environment}`
    )
  );

  const repositoryIds = new Set(
    verifiedMappings.map(
      (mapping) => mapping.repositoryId
    )
  );

  const incidentTime = incident.startedAt.getTime();
  const windowStart = incidentTime - windowMs;

  // ---------------------------------------------------------------------------
  // 3. Identify installation-verified deployment-status evidence
  // ---------------------------------------------------------------------------

  // Legacy events without verified provenance are never evidence, and neither
  // are events from other repositories. They are not listed as candidates,
  // because nothing shows that they belong to this workspace.
  const isVerified = (
    status: DeploymentStatusForCorrelation
  ) =>
    status.installationRecordId !== null &&
    verifiedInstallationIds.has(
      status.installationRecordId
    ) &&
    repositoryIds.has(status.repositoryId);

  // A missing environment is potentially relevant because it
  // cannot safely be mapped to a particular endpoint environment.
  const isRelevant = (
    status: DeploymentStatusForCorrelation
  ) =>
    status.deploymentEnvironment === null ||
    mappingKeys.has(
      `${status.repositoryId}:${status.deploymentEnvironment}`
    );

  const verifiedStatuses =
    deploymentStatuses.filter(isVerified);

  const relevantStatuses =
    verifiedStatuses.filter(isRelevant);

  // Events that could decide the result must be passed as such. One that
  // arrives here anyway is left out rather than explained incorrectly.
  const excludedStatuses = nearbyStatuses.filter(
    (status) =>
      isVerified(status) &&
      status.occurredAt !== null &&
      isValidDate(status.occurredAt) &&
      (
        !isRelevant(status) ||
        status.occurredAt.getTime() < windowStart ||
        status.occurredAt.getTime() > incidentTime
      )
  );

  // ---------------------------------------------------------------------------
  // 4. Check every deployment
  //
  // Delayed webhook delivery is supported because the checks compare source
  // occurrence timestamps, not receivedAt.
  // ---------------------------------------------------------------------------

  const relevantGroups = groupStatuses(relevantStatuses);

  const evaluated = [...relevantGroups.values()].map(
    (statuses) =>
      evaluateDeployment(statuses, {
        verifiedMappings,
        windowStart,
        incidentTime,
        decides: true
      })
  );

  // A deployment already evaluated above is not listed a second time.
  const excluded = [
    ...groupStatuses([
      ...verifiedStatuses.filter(
        (status) => !isRelevant(status)
      ),
      ...excludedStatuses
    ])
  ]
    .filter(([key]) => !relevantGroups.has(key))
    .map(([, statuses]) =>
      evaluateDeployment(statuses, {
        verifiedMappings,
        windowStart,
        incidentTime,
        decides: false
      })
    );

  return {
    correlation: decide(
      evaluated,
      relevantStatuses,
      windowMs
    ),
    candidates: describeCandidates(
      [...evaluated, ...excluded],
      incidentTime
    )
  };
}

/** Derives the result from the checks. It looks at nothing else. */
function decide(
  evaluated: EvaluatedDeployment[],
  relevantStatuses: DeploymentStatusForCorrelation[],
  windowMs: number
): IncidentCorrelationResult {
  // ---------------------------------------------------------------------------
  // 1. Incomplete evidence
  // ---------------------------------------------------------------------------

  const incompleteEvidence = relevantStatuses.filter(
    (status) => !isCompletelyRecorded(status)
  );

  if (incompleteEvidence.length > 0) {
    return {
      outcome: "insufficient_evidence",
      reason: "deployment_status_missing_timestamp_or_identity",
      affectedEventIds: incompleteEvidence.map(
        (status) => status.id
      )
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Ambiguous evidence
  // ---------------------------------------------------------------------------

  const inWindow = evaluated.filter(
    ({ checks }) => checks.in_window === "passed"
  );
  const consistent = inWindow.filter(
    ({ checks }) => checks.records_agree === "passed"
  );
  const successful = consistent.filter(
    ({ checks }) => checks.succeeded === "passed"
  );

  const ambiguities = [
    [
      "conflicting_deployment_metadata",
      inWindow.filter(
        ({ checks }) => checks.records_agree === "unknown"
      )
    ],
    [
      "conflicting_status_order",
      consistent.filter(
        ({ checks }) => checks.succeeded === "unknown"
      )
    ],
    [
      "overlapping_mapping_history",
      successful.filter(
        ({ checks }) =>
          checks.github_access === "passed" &&
          checks.linked === "unknown"
      )
    ]
  ] as const;

  for (const [reason, conflicting] of ambiguities) {
    if (conflicting.length > 0) {
      return {
        outcome: "ambiguous",
        reason,
        deploymentIds: uniqueSortedDeploymentIds(
          conflicting.map(
            ({ candidate }) => candidate.deploymentId!
          )
        )
      };
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Final correlation result
  // ---------------------------------------------------------------------------

  const fitting = evaluated
    .flatMap(({ deployment }) => deployment ?? [])
    .sort(
      (left, right) =>
        left.successfulStatusAt.getTime() -
          right.successfulStatusAt.getTime() ||
        left.deploymentId.localeCompare(right.deploymentId)
    );

  const [deployment] = fitting;

  if (!deployment) {
    return {
      outcome: "unmatched",
      reason:
        successful.length > 0
          ? "no_active_mapping_at_deployment_time"
          : "no_successful_deployment_in_window"
    };
  }

  if (fitting.length > 1) {
    return {
      outcome: "ambiguous",
      reason: "multiple_successful_deployments",
      deploymentIds: fitting.map(
        ({ deploymentId }) => deploymentId
      )
    };
  }

  // Exactly one deployment qualifies.
  // This represents temporal association, not proof of causation.
  return {
    outcome: "associated",
    ruleVersion: "deployment-window-v1",
    correlationWindowMs: windowMs,
    deployment
  };
}
