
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

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

interface StatusGroup {
  repositoryId: string;
  installationRecordId: string;
  deploymentId: string;
  statuses: DeploymentStatusForCorrelation[];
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
 */
function statusGroupKey(
  repositoryId: string,
  installationRecordId: string,
  deploymentId: string
): string {
  return `${repositoryId}:${installationRecordId}:${deploymentId}`;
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

// -----------------------------------------------------------------------------
// Deterministic correlation engine
// -----------------------------------------------------------------------------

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
 */
export function correlateIncident(
  input: {
    incident: IncidentForCorrelation;
    mappings: DeploymentSourceForCorrelation[];
    deploymentStatuses: DeploymentStatusForCorrelation[];
    windowMs?: number;
  }
): IncidentCorrelationResult {
  const {
    incident,
    mappings,
    deploymentStatuses,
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
      outcome: "unmatched",
      reason: "no_deployment_mapping"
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
      outcome: "unmatched",
      reason: "no_verified_deployment_mapping"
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

  // ---------------------------------------------------------------------------
  // 3. Identify relevant, installation-verified deployment-status evidence
  // ---------------------------------------------------------------------------

  const relevantStatuses = deploymentStatuses.filter(
    (status) => {
      // Legacy events without verified provenance are never evidence.
      if (
        status.installationRecordId === null ||
        !verifiedInstallationIds.has(
          status.installationRecordId
        )
      ) {
        return false;
      }

      if (!repositoryIds.has(status.repositoryId)) {
        return false;
      }

      // A missing environment is potentially relevant because it
      // cannot safely be mapped to a particular endpoint environment.
      if (status.deploymentEnvironment === null) {
        return true;
      }

      return mappingKeys.has(
        `${status.repositoryId}:${status.deploymentEnvironment}`
      );
    }
  );

  // ---------------------------------------------------------------------------
  // 4. Validate deployment-status identities and timestamps
  // ---------------------------------------------------------------------------

  /**
   * Never substitute webhook receipt time for source occurrence time.
   *
   * Missing deployment creation timestamps are also insufficient,
   * because mapping history must be evaluated at deployment creation.
   *
   * Installation provenance has already been checked above.
   */
  const incompleteEvidence = relevantStatuses.filter(
    (status) =>
      !Number.isSafeInteger(status.id) ||
      status.id <= 0 ||
      status.deploymentId === null ||
      status.deploymentId.length === 0 ||
      status.sourceEventId === null ||
      status.sourceEventId.length === 0 ||
      status.deploymentEnvironment === null ||
      status.deploymentEnvironment.length === 0 ||
      status.deploymentState === null ||
      status.deploymentState.length === 0 ||
      status.occurredAt === null ||
      !isValidDate(status.occurredAt) ||
      status.deploymentCreatedAt === null ||
      !isValidDate(status.deploymentCreatedAt) ||
      (
        status.occurredAt !== null &&
        status.deploymentCreatedAt !== null &&
        isValidDate(status.occurredAt) &&
        isValidDate(status.deploymentCreatedAt) &&
        status.deploymentCreatedAt.getTime() >
          status.occurredAt.getTime()
      )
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
  // 5. Apply the correlation time window
  // ---------------------------------------------------------------------------

  const incidentTime = incident.startedAt.getTime();

  const windowStart = incidentTime - windowMs;

  // Include only status events inside the configured window
  // that occurred at or before the incident started.
  //
  // Delayed webhook delivery is supported because this compares
  // source occurrence timestamps, not receivedAt.
  const statusesInWindow = relevantStatuses.filter(
    (status) => {
      const timestamp = status.occurredAt!.getTime();

      return (
        timestamp >= windowStart &&
        timestamp <= incidentTime
      );
    }
  );

  // ---------------------------------------------------------------------------
  // 6. Group status history by repository, installation and deployment
  // ---------------------------------------------------------------------------

  const groups = new Map<string, StatusGroup>();

  for (const status of statusesInWindow) {
    const installationRecordId =
      status.installationRecordId;

    // Installation provenance was checked in step 3.
    if (installationRecordId === null) {
      continue;
    }

    const deploymentId = status.deploymentId!;

    const key = statusGroupKey(
      status.repositoryId,
      installationRecordId,
      deploymentId
    );

    let group = groups.get(key);

    if (!group) {
      group = {
        repositoryId: status.repositoryId,
        installationRecordId,
        deploymentId,
        statuses: []
      };

      groups.set(key, group);
    }

    group.statuses.push(status);
  }

  // ---------------------------------------------------------------------------
  // 7. Determine latest status and deployment metadata
  // ---------------------------------------------------------------------------

  const candidates: CorrelatedDeployment[] = [];

  const conflictingStatusIds = new Set<string>();

  const conflictingMetadataIds = new Set<string>();

  const overlappingMappingIds = new Set<string>();

  let successfulStatusWithoutActiveMapping = false;

  for (const group of groups.values()) {
    const orderedStatuses = [...group.statuses].sort(
      compareStatuses
    );

    const latestStatus = orderedStatuses[
      orderedStatuses.length - 1
    ];

    if (
      !latestStatus ||
      !latestStatus.occurredAt ||
      !latestStatus.deploymentCreatedAt
    ) {
      continue;
    }

    // -------------------------------------------------------------------------
    // 7A. Check that deployment metadata is consistent
    // -------------------------------------------------------------------------

    const creationTimestamps = new Set(
      orderedStatuses.map(
        (status) =>
          status.deploymentCreatedAt!.getTime()
      )
    );

    const environments = new Set(
      orderedStatuses.map(
        (status) => status.deploymentEnvironment
      )
    );

    if (
      creationTimestamps.size !== 1 ||
      environments.size !== 1
    ) {
      conflictingMetadataIds.add(group.deploymentId);
      continue;
    }

    // -------------------------------------------------------------------------
    // 7B. Check the latest status timestamp
    // -------------------------------------------------------------------------

    const latestTimestamp =
      latestStatus.occurredAt.getTime();

    const latestTimestampStatuses = orderedStatuses.filter(
      (status) =>
        status.occurredAt!.getTime() === latestTimestamp
    );

    const latestStates = new Set(
      latestTimestampStatuses.map(
        (status) => status.deploymentState
      )
    );

    if (latestStates.size > 1) {
      conflictingStatusIds.add(group.deploymentId);
      continue;
    }

    // A deployment whose latest status is not success
    // must not be considered a successful candidate.
    if (latestStatus.deploymentState !== "success") {
      continue;
    }

    // -------------------------------------------------------------------------
    // 7C. Evaluate historical mapping at DEPLOYMENT CREATION time
    // -------------------------------------------------------------------------

    successfulStatusWithoutActiveMapping = true;

    const deploymentCreatedAt =
      latestStatus.deploymentCreatedAt;

    const activeMappings = verifiedMappings.filter(
      (mapping) =>
        mapping.installationRecordId ===
          group.installationRecordId &&
        mapping.repositoryId === group.repositoryId &&
        mapping.environment ===
          latestStatus.deploymentEnvironment &&
        isMappingActiveAt(
          mapping,
          deploymentCreatedAt
        )
    );

    if (activeMappings.length === 0) {
      continue;
    }

    if (activeMappings.length > 1) {
      overlappingMappingIds.add(group.deploymentId);
      continue;
    }

    const activeMapping = activeMappings[0];

    if (!activeMapping) {
      continue;
    }

    // The selected latest status must retain its own immutable source identity.
    if (!latestStatus.sourceEventId) {
      continue;
    }

    // -------------------------------------------------------------------------
    // 7D. Add the evidence-backed candidate
    // -------------------------------------------------------------------------

    candidates.push({
      mappingId: activeMapping.id,

      deploymentId: group.deploymentId,

      deploymentStatusId:
        latestStatus.sourceEventId,

      repositoryId: latestStatus.repositoryId,

      repositoryFullName:
        latestStatus.repositoryFullName,

      deploymentCreatedAt,

      environment:
        latestStatus.deploymentEnvironment!,

      commitSha: latestStatus.commitSha,

      // This is the status timestamp, not the deployment creation time.
      successfulStatusAt: latestStatus.occurredAt
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Handle ambiguous evidence
  // ---------------------------------------------------------------------------

  if (conflictingMetadataIds.size > 0) {
    return {
      outcome: "ambiguous",
      reason: "conflicting_deployment_metadata",
      deploymentIds: uniqueSortedDeploymentIds(
        conflictingMetadataIds
      )
    };
  }

  if (conflictingStatusIds.size > 0) {
    return {
      outcome: "ambiguous",
      reason: "conflicting_status_order",
      deploymentIds: uniqueSortedDeploymentIds(
        conflictingStatusIds
      )
    };
  }

  if (overlappingMappingIds.size > 0) {
    return {
      outcome: "ambiguous",
      reason: "overlapping_mapping_history",
      deploymentIds: uniqueSortedDeploymentIds(
        overlappingMappingIds
      )
    };
  }

  // ---------------------------------------------------------------------------
  // 9. Determine the final correlation result
  // ---------------------------------------------------------------------------

  candidates.sort((left, right) => {
    const timeDifference =
      left.successfulStatusAt.getTime() -
      right.successfulStatusAt.getTime();

    if (timeDifference !== 0) {
      return timeDifference;
    }

    return left.deploymentId.localeCompare(
      right.deploymentId
    );
  });

  if (candidates.length === 0) {
    return {
      outcome: "unmatched",
      reason: successfulStatusWithoutActiveMapping
        ? "no_active_mapping_at_deployment_time"
        : "no_successful_deployment_in_window"
    };
  }

  if (candidates.length > 1) {
    return {
      outcome: "ambiguous",
      reason: "multiple_successful_deployments",
      deploymentIds: candidates.map(
        (candidate) => candidate.deploymentId
      )
    };
  }

  const candidate = candidates[0];

  if (!candidate) {
    return {
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    };
  }

  // Exactly one deployment qualifies.
  // This represents temporal association, not proof of causation.
  return {
    outcome: "associated",
    ruleVersion: "deployment-window-v1",
    correlationWindowMs: windowMs,
    deployment: candidate
  };
}
