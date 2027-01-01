import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  endpointDeploymentSources,
  githubEvents,
  healthCheckResults,
  incidents,
  monitoredEndpoints
} from "./schema.js";

import {
  DrizzleIncidentCorrelationRepository
} from "./incident-correlation-repository.js";

import {
  DrizzleWorkflowEvidenceRepository
} from "./workflow-evidence-repository.js";

import {
  DEFAULT_CORRELATION_WINDOW_MS
} from "../incidents/correlate-incident.js";

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface GetIncidentInvestigationInput {
  incidentId: number;
  workspaceId: string;
}

const MAX_INVESTIGATION_HEALTH_CHECKS = 500;
const MAX_INVESTIGATION_DEPLOYMENT_STATUSES = 500;

// -----------------------------------------------------------------------------
// Persisted deployment metadata
// -----------------------------------------------------------------------------

function readDeploymentCreatedAt(
  summary: unknown
): Date | null {
  if (
    summary === null ||
    typeof summary !== "object" ||
    Array.isArray(summary)
  ) {
    return null;
  }

  const value = (
    summary as Record<string, unknown>
  ).deploymentCreatedAt;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value;
  }

  if (
    typeof value !== "string" ||
    value.trim().length === 0
  ) {
    return null;
  }

  const parsed = new Date(value);

  return Number.isNaN(parsed.getTime())
    ? null
    : parsed;
}

// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

/**
 * Builds a read-only investigation from persisted incident evidence.
 *
 * Workspace isolation:
 * - The incident is joined to its monitored endpoint.
 * - The endpoint workspace must match the requested workspace.
 * - Missing and inaccessible incidents both return null.
 *
 * Evidence:
 * - Incident lifecycle and endpoint configuration.
 * - Health-check observations around the incident.
 * - The incident's four lifecycle evidence references.
 * - Complete deployment-source mapping history.
 * - Installation-attributed deployment-status events.
 * - The existing deterministic deployment correlation result, with the
 *   outcome of every rule for each deployment near the incident.
 * - Production workflow evidence, evaluated separately from that result.
 *
 * Histories are bounded to protect the API from unbounded responses.
 * Truncation is explicitly reported to the caller.
 *
 * This repository never creates or updates database records.
 *

*/
export interface ListWorkspaceIncidentsInput {
  workspaceId: string;
  limit: number;
  cursor?: number;
}

export class DrizzleIncidentInvestigationRepository {
  private readonly correlationRepository:
    DrizzleIncidentCorrelationRepository;

  private readonly workflowEvidenceRepository:
    DrizzleWorkflowEvidenceRepository;

  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {
    this.correlationRepository =
      new DrizzleIncidentCorrelationRepository(db);

    this.workflowEvidenceRepository =
      new DrizzleWorkflowEvidenceRepository(db);
  }

  /**
   * Returns an investigation visible within the requested workspace.
   *
   * Returns null when the incident does not exist in that workspace.
   */
     /**
   * Lists incidents belonging to endpoints in the requested workspace.
   *
   * Pagination:
   * - Newest incident IDs first.
   * - Cursor is the last incident ID from the previous page.
   * - Fetches one additional row to determine whether another page exists.
   *
   * Workspace ownership is enforced in the database query.
   */
  async listForWorkspace(
    input: ListWorkspaceIncidentsInput
  ) {
    const {
      workspaceId,
      limit,
      cursor
    } = input;

    if (
      typeof workspaceId !== "string" ||
      workspaceId.trim().length === 0
    ) {
      throw new TypeError(
        "workspaceId must be a non-empty string"
      );
    }

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new RangeError(
        "limit must be an integer between 1 and 100"
      );
    }

    if (
      cursor !== undefined &&
      (
        !Number.isSafeInteger(cursor) ||
        cursor <= 0
      )
    ) {
      throw new RangeError(
        "cursor must be a positive safe integer"
      );
    }

    const conditions = [
      eq(
        monitoredEndpoints.workspaceId,
        workspaceId
      ),
      ...(cursor === undefined
        ? []
        : [lt(incidents.id, cursor)])
    ];

    const rows = await this.db
      .select({
        id: incidents.id,
        status: incidents.status,
        endpointId: incidents.endpointId,

        startedAt: incidents.startedAt,
        detectedAt: incidents.detectedAt,
        recoveredAt: incidents.recoveredAt,
        resolvedAt: incidents.resolvedAt,

        createdAt: incidents.createdAt,
        updatedAt: incidents.updatedAt,

        endpointName: monitoredEndpoints.name,
        endpointUrl: monitoredEndpoints.url,
        endpointEnabled: monitoredEndpoints.enabled
      })
      .from(incidents)
      .innerJoin(
        monitoredEndpoints,
        eq(
          incidents.endpointId,
          monitoredEndpoints.id
        )
      )
      .where(and(...conditions))
      .orderBy(
        desc(incidents.id)
      )
      .limit(limit + 1);

    const hasMore = rows.length > limit;

    const pageRows = rows.slice(0, limit);

    const listedIncidents = pageRows.map(
      ({
        endpointId,
        endpointName,
        endpointUrl,
        endpointEnabled,
        ...incident
      }) => ({
        ...incident,

        endpoint: {
          id: endpointId,
          name: endpointName,
          url: endpointUrl,
          enabled: endpointEnabled
        }
      })
    );

    const lastIncident =
      listedIncidents[listedIncidents.length - 1];

    return {
      incidents: listedIncidents,

      page: {
        limit,

        hasMore,

        nextCursor:
          hasMore && lastIncident
            ? String(lastIncident.id)
            : null
      }
    };
  }



  async getForWorkspace(
    input: GetIncidentInvestigationInput
  ) {
    const {
      incidentId,
      workspaceId
    } = input;

    // -------------------------------------------------------------------------
    // 1. Validate repository input
    // -------------------------------------------------------------------------

    if (
      !Number.isSafeInteger(incidentId) ||
      incidentId <= 0
    ) {
      throw new RangeError(
        "incidentId must be a positive safe integer"
      );
    }

    if (
      typeof workspaceId !== "string" ||
      workspaceId.trim().length === 0
    ) {
      throw new TypeError(
        "workspaceId must be a non-empty string"
      );
    }

    // -------------------------------------------------------------------------
    // 2. Load incident and endpoint under workspace ownership
    // -------------------------------------------------------------------------

    const [record] = await this.db
      .select({
        incidentId: incidents.id,
        incidentStatus: incidents.status,
        endpointId: incidents.endpointId,

        firstFailureResultId:
          incidents.firstFailureResultId,

        confirmingFailureResultId:
          incidents.confirmingFailureResultId,

        firstRecoveryResultId:
          incidents.firstRecoveryResultId,

        confirmingRecoveryResultId:
          incidents.confirmingRecoveryResultId,

        startedAt: incidents.startedAt,
        detectedAt: incidents.detectedAt,
        recoveredAt: incidents.recoveredAt,
        resolvedAt: incidents.resolvedAt,
        incidentCreatedAt: incidents.createdAt,
        incidentUpdatedAt: incidents.updatedAt,

        endpointName: monitoredEndpoints.name,
        endpointUrl: monitoredEndpoints.url,
        endpointIntervalSeconds:
          monitoredEndpoints.intervalSeconds,
        endpointEnabled: monitoredEndpoints.enabled,
        endpointCreatedAt: monitoredEndpoints.createdAt
      })
      .from(incidents)
      .innerJoin(
        monitoredEndpoints,
        eq(
          incidents.endpointId,
          monitoredEndpoints.id
        )
      )
      .where(
        and(
          eq(incidents.id, incidentId),
          eq(
            monitoredEndpoints.workspaceId,
            workspaceId
          )
        )
      )
      .limit(1);

    // Do not disclose whether an incident exists in another workspace.
    if (!record) {
      return null;
    }

    // -------------------------------------------------------------------------
    // 3. Establish the bounded evidence window
    // -------------------------------------------------------------------------

    const windowStart = new Date(
      record.startedAt.getTime() -
      DEFAULT_CORRELATION_WINDOW_MS
    );

    const windowEnd =
      record.resolvedAt ?? new Date();

    // -------------------------------------------------------------------------
    // 4. Load recent health-check observations
    // -------------------------------------------------------------------------

    const healthCheckSelection = {
      id: healthCheckResults.id,
      endpointId: healthCheckResults.endpointId,
      checkedAt: healthCheckResults.checkedAt,
      outcome: healthCheckResults.outcome,
      httpStatus: healthCheckResults.httpStatus,
      latencyMs: healthCheckResults.latencyMs,
      failureCode: healthCheckResults.failureCode
    };

    // Fetch the newest observations first so long-running incidents
    // retain their recent evidence. The final response is chronological.
    const recentHealthCheckRows = await this.db
      .select(healthCheckSelection)
      .from(healthCheckResults)
      .where(
        and(
          eq(
            healthCheckResults.endpointId,
            record.endpointId
          ),
          gte(
            healthCheckResults.checkedAt,
            windowStart
          ),
          lte(
            healthCheckResults.checkedAt,
            windowEnd
          )
        )
      )
      .orderBy(
        desc(healthCheckResults.checkedAt),
        desc(healthCheckResults.id)
      )
      .limit(
        MAX_INVESTIGATION_HEALTH_CHECKS + 1
      );

    const healthChecksTruncated =
      recentHealthCheckRows.length >
      MAX_INVESTIGATION_HEALTH_CHECKS;

    const recentHealthChecks =
      recentHealthCheckRows.slice(
        0,
        MAX_INVESTIGATION_HEALTH_CHECKS
      );

    // -------------------------------------------------------------------------
    // 5. Preserve the health-check records referenced by the incident
    // -------------------------------------------------------------------------

    // Lifecycle evidence must remain available even when an incident
    // is old enough for some observations to fall outside the recent
    // bounded history.
    const lifecycleEvidenceIds = [
      record.firstFailureResultId,
      record.confirmingFailureResultId,
      ...(record.firstRecoveryResultId === null
        ? []
        : [record.firstRecoveryResultId]),
      ...(record.confirmingRecoveryResultId === null
        ? []
        : [record.confirmingRecoveryResultId])
    ];

    const lifecycleHealthChecks = await this.db
      .select(healthCheckSelection)
      .from(healthCheckResults)
      .where(
        and(
          eq(
            healthCheckResults.endpointId,
            record.endpointId
          ),
          inArray(
            healthCheckResults.id,
            lifecycleEvidenceIds
          )
        )
      );

    // Merge the bounded history and lifecycle evidence without duplicates.
    const healthChecksById = new Map(
      [
        ...recentHealthChecks,
        ...lifecycleHealthChecks
      ].map((healthCheck) => [
        healthCheck.id,
        healthCheck
      ])
    );

    const healthChecks = [
      ...healthChecksById.values()
    ].sort(
      (left, right) =>
        left.checkedAt.getTime() -
          right.checkedAt.getTime() ||
        left.id - right.id
    );

    // -------------------------------------------------------------------------
    // 6. Load complete deployment-source mapping history
    // -------------------------------------------------------------------------

    const mappingRows = await this.db
      .select({
        id: endpointDeploymentSources.id,
        endpointId: endpointDeploymentSources.endpointId,

        installationRecordId:
          endpointDeploymentSources.installationRecordId,

        repositoryId:
          endpointDeploymentSources.repositoryId,

        repositoryFullName:
          endpointDeploymentSources.repositoryFullName,

        environment:
          endpointDeploymentSources.environment,

        productionWorkflowId:
          endpointDeploymentSources.productionWorkflowId,

        productionWorkflowPath:
          endpointDeploymentSources.productionWorkflowPath,

        createdAt:
          endpointDeploymentSources.createdAt,

        retiredAt:
          endpointDeploymentSources.retiredAt
      })
      .from(endpointDeploymentSources)
      .where(
        eq(
          endpointDeploymentSources.endpointId,
          record.endpointId
        )
      )
      .orderBy(
        asc(endpointDeploymentSources.createdAt),
        asc(endpointDeploymentSources.id)
      );

    // Do not expose internal installation UUIDs in the API response.
    // Expose whether the mapping has verifiable installation provenance.
    const deploymentSources = mappingRows.map(
      ({
        installationRecordId,
        ...mapping
      }) => ({
        ...mapping,
        provenanceVerified:
          installationRecordId !== null
      })
    );

    // -------------------------------------------------------------------------
    // 7. Restrict deployment evidence to verified mappings
    // -------------------------------------------------------------------------

    const verifiedMappings = mappingRows.filter(
      (mapping) =>
        mapping.installationRecordId !== null
    );

    const installationRecordIds = [
      ...new Set(
        verifiedMappings.map(
          (mapping) => mapping.installationRecordId!
        )
      )
    ];

    const repositoryIds = [
      ...new Set(
        verifiedMappings.map(
          (mapping) => mapping.repositoryId
        )
      )
    ];

    const environments = [
      ...new Set(
        verifiedMappings.map(
          (mapping) => mapping.environment
        )
      )
    ];

    let deploymentStatuses: Array<{
      id: number;
      repositoryId: string;
      repositoryFullName: string;
      sourceEventId: string | null;
      deploymentId: string | null;
      environment: string | null;
      state: string | null;
      commitSha: string | null;
      occurredAt: Date | null;
      deploymentCreatedAt: Date | null;
      provenanceVerified: boolean;
    }> = [];

    let deploymentStatusesTruncated = false;

    // Legacy-only mappings cannot establish trusted deployment evidence.
    if (
      installationRecordIds.length > 0 &&
      repositoryIds.length > 0 &&
      environments.length > 0
    ) {
      // Keep events with missing timestamps or environments so the
      // investigation can show incomplete persisted evidence.
      const timestampCondition = or(
        isNull(githubEvents.occurredAt),
        and(
          gte(
            githubEvents.occurredAt,
            windowStart
          ),
          lte(
            githubEvents.occurredAt,
            record.startedAt
          )
        )
      );

      const environmentCondition = or(
        isNull(
          githubEvents.deploymentEnvironment
        ),
        inArray(
          githubEvents.deploymentEnvironment,
          environments
        )
      );

      // Load only events associated with a verified installation
      // and a repository present in this endpoint's mapping history.
      const deploymentStatusRows = await this.db
        .select({
          id: githubEvents.id,

          installationRecordId:
            githubEvents.installationRecordId,

          repositoryId:
            githubEvents.repositoryId,

          repositoryFullName:
            githubEvents.repositoryFullName,

          sourceEventId:
            githubEvents.sourceEventId,

          deploymentId:
            githubEvents.deploymentId,

          environment:
            githubEvents.deploymentEnvironment,

          state:
            githubEvents.deploymentState,

          commitSha:
            githubEvents.commitSha,

          occurredAt:
            githubEvents.occurredAt,

          summary:
            githubEvents.summary
        })
        .from(githubEvents)
        .where(
          and(
            eq(
              githubEvents.eventName,
              "deployment_status"
            ),

            inArray(
              githubEvents.repositoryId,
              repositoryIds
            ),

            inArray(
              githubEvents.installationRecordId,
              installationRecordIds
            ),

            environmentCondition,

            timestampCondition
          )
        )
        .orderBy(
          sql`${githubEvents.occurredAt} DESC NULLS LAST`,
          desc(githubEvents.id)
        )
        .limit(
          MAX_INVESTIGATION_DEPLOYMENT_STATUSES + 1
        );

      deploymentStatusesTruncated =
        deploymentStatusRows.length >
        MAX_INVESTIGATION_DEPLOYMENT_STATUSES;

      deploymentStatuses =
        deploymentStatusRows
          .slice(
            0,
            MAX_INVESTIGATION_DEPLOYMENT_STATUSES
          )
          .map(
            ({
              installationRecordId,
              summary,
              ...status
            }) => ({
              ...status,
              deploymentCreatedAt:
                readDeploymentCreatedAt(summary),
              provenanceVerified:
                installationRecordId !== null
            })
          )
          .sort(
            (left, right) => {
              const leftTime =
                left.occurredAt?.getTime() ?? 0;

              const rightTime =
                right.occurredAt?.getTime() ?? 0;

              return (
                leftTime - rightTime ||
                left.id - right.id
              );
            }
          );
    }

    // -------------------------------------------------------------------------
    // 8. Reuse the existing deterministic correlation decision
    // -------------------------------------------------------------------------

    const evaluation =
      await this.correlationRepository
        .evaluateForWorkspace({
          incidentId,
          workspaceId
        });

    // The incident may have been deleted between the initial lookup
    // and the correlation query.
    if (evaluation === null) {
      return null;
    }

    // -------------------------------------------------------------------------
    // 9. Evaluate production workflow evidence
    //
    // This stays separate from the correlation above and never changes it.
    // Each run's mappingId refers to an entry in deploymentSources.
    // -------------------------------------------------------------------------

    const workflowEvidence =
      await this.workflowEvidenceRepository.getForWorkspace({
        incidentId,
        workspaceId
      });

    if (workflowEvidence === null) {
      return null;
    }

    // -------------------------------------------------------------------------
    // 10. Return the assembled read-only investigation
    // -------------------------------------------------------------------------

    return {
      incident: {
        id: record.incidentId,
        status: record.incidentStatus,
        endpointId: record.endpointId,

        startedAt: record.startedAt,
        detectedAt: record.detectedAt,
        recoveredAt: record.recoveredAt,
        resolvedAt: record.resolvedAt,

        createdAt: record.incidentCreatedAt,
        updatedAt: record.incidentUpdatedAt
      },

      endpoint: {
        id: record.endpointId,
        name: record.endpointName,
        url: record.endpointUrl,
        intervalSeconds:
          record.endpointIntervalSeconds,
        enabled: record.endpointEnabled,
        createdAt: record.endpointCreatedAt
      },

      healthChecks,

      healthCheckEvidence: {
        firstFailureResultId:
          record.firstFailureResultId,

        confirmingFailureResultId:
          record.confirmingFailureResultId,

        firstRecoveryResultId:
          record.firstRecoveryResultId,

        confirmingRecoveryResultId:
          record.confirmingRecoveryResultId
      },

      deploymentSources,

      deploymentStatuses,

      correlation: evaluation.correlation,

      deploymentDecision: evaluation.deploymentDecision,

      workflowEvidence,

      truncation: {
        healthChecks: healthChecksTruncated,
        deploymentStatuses:
          deploymentStatusesTruncated
      }
    };
  }
}