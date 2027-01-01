
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  not,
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
  incidents,
  monitoredEndpoints
} from "./schema.js";

import {
  DEFAULT_CORRELATION_WINDOW_MS,
  evaluateDeployments,
  MAX_CORRELATION_WINDOW_MS,
  MAX_DELIVERY_DELAY_MS,
  ROLLOUT_RESULT_MS,
  type DeploymentCandidate,
  type IncidentCorrelationResult
} from "../incidents/correlate-incident.js";

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface CorrelateIncidentForWorkspaceInput {
  incidentId: number;
  workspaceId: string;
  windowMs?: number;
}

/**
 * Returns null when the incident does not exist in the requested workspace.
 *
 * Otherwise returns the deterministic correlation result.
 */
export type WorkspaceIncidentCorrelation =
  IncidentCorrelationResult | null;

/** Why each deployment near the incident was associated, or was not. */
export interface DeploymentDecision {
  candidates: DeploymentCandidate[];

  // Further deployments exist that are not listed.
  truncated: boolean;
}

export type WorkspaceIncidentEvaluation = {
  correlation: IncidentCorrelationResult;
  deploymentDecision: DeploymentDecision;
} | null;

/**
 * How far around the incident excluded deployments are looked up. They are
 * listed with the reason, and can never change the result.
 */
const NEARBY_BEFORE_MS = MAX_CORRELATION_WINDOW_MS;
const NEARBY_AFTER_MS = 60 * 60 * 1000;

const MAX_NEARBY_STATUSES = 200;
const MAX_LISTED_DEPLOYMENTS = 20;

/**
 * Statuses in a time range, and those without a time that could belong there,
 * judged by when they were received. Keeping them lets the investigation
 * report insufficient evidence instead of silently ignoring them.
 */
export const occurredOrUndatedBetween = (
  from: Date,
  until: Date
) =>
  or(
    and(
      gte(githubEvents.occurredAt, from),
      lte(githubEvents.occurredAt, until)
    ),
    and(
      isNull(githubEvents.occurredAt),
      gte(githubEvents.receivedAt, from),
      lte(
        githubEvents.receivedAt,
        new Date(until.getTime() + MAX_DELIVERY_DELAY_MS)
      )
    )
  );

// -----------------------------------------------------------------------------
// Persisted deployment metadata
// -----------------------------------------------------------------------------

/**
 * Reads the deployment creation timestamp from the persisted GitHub event
 * summary.
 *
 * The deployment creation time is distinct from the deployment-status
 * occurrence time:
 *
 * - deploymentCreatedAt identifies when the deployment was created.
 * - occurredAt identifies when a particular deployment status occurred.
 *
 * Missing or invalid creation timestamps are returned as null so the
 * domain service can report insufficient evidence rather than guessing.
 */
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
 * Loads persisted incident evidence and evaluates deployment correlation.
 *
 * Workspace isolation:
 * - Incident lookup joins monitored_endpoints.
 * - Workspace ID is mandatory.
 * - An incident belonging to another workspace is indistinguishable
 *   from a nonexistent incident.
 *
 * Provenance:
 * - Only mappings with installationRecordId are eligible.
 * - Only events belonging to installations present in the endpoint's
 *   verified mapping history are loaded.
 * - The domain service independently checks installation identity
 *   against the mapping active at deployment creation time.
 * - Legacy mappings and events with NULL provenance cannot qualify.
 *
 * Query bounds:
 * - Only the requested incident is loaded.
 * - Only its endpoint's mapping history is loaded.
 * - Only deployment statuses for verified mapped repositories
 *   and installations are loaded.
 * - Status timestamps are bounded by the configured correlation window, and
 *   the time in which a deployment still going out can report its result.
 * - Missing source timestamps are retained as insufficient evidence, unless
 *   the event was received too early or too late to belong to the incident.
 * - Deployments outside those bounds are loaded separately, in limited
 *   numbers, and only to explain why they were excluded.
 *
 * This repository does not mutate incidents or GitHub event records.
 */
export class DrizzleIncidentCorrelationRepository {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  /**
   * Calculates deployment correlation for an incident visible
   * within the specified workspace.
   */
  async correlateForWorkspace(
    input: CorrelateIncidentForWorkspaceInput
  ): Promise<WorkspaceIncidentCorrelation> {
    const evaluation = await this.evaluateForWorkspace(input);

    return evaluation?.correlation ?? null;
  }

  /**
   * Calculates the same correlation, together with the outcome of every
   * rule for each deployment near the incident.
   */
  async evaluateForWorkspace(
    input: CorrelateIncidentForWorkspaceInput
  ): Promise<WorkspaceIncidentEvaluation> {
    const {
      incidentId,
      workspaceId,
      windowMs = DEFAULT_CORRELATION_WINDOW_MS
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

    if (
      !Number.isSafeInteger(windowMs) ||
      windowMs <= 0 ||
      windowMs > MAX_CORRELATION_WINDOW_MS
    ) {
      throw new RangeError(
        "Correlation window must be between 1 millisecond and 24 hours"
      );
    }

    // -------------------------------------------------------------------------
    // 2. Load the incident with workspace ownership enforced
    // -------------------------------------------------------------------------

    const [incident] = await this.db
      .select({
        id: incidents.id,
        endpointId: incidents.endpointId,
        startedAt: incidents.startedAt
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
    if (!incident) {
      return null;
    }

    // -------------------------------------------------------------------------
    // 3. Load complete endpoint deployment mapping history
    // -------------------------------------------------------------------------

    const mappings = await this.db
      .select({
        id: endpointDeploymentSources.id,
        endpointId: endpointDeploymentSources.endpointId,

        installationRecordId:
          endpointDeploymentSources.installationRecordId,

        repositoryId: endpointDeploymentSources.repositoryId,
        repositoryFullName:
          endpointDeploymentSources.repositoryFullName,
        environment: endpointDeploymentSources.environment,
        createdAt: endpointDeploymentSources.createdAt,
        retiredAt: endpointDeploymentSources.retiredAt
      })
      .from(endpointDeploymentSources)
      .where(
        eq(
          endpointDeploymentSources.endpointId,
          incident.endpointId
        )
      )
      .orderBy(
        asc(endpointDeploymentSources.createdAt),
        asc(endpointDeploymentSources.id)
      );

    // -------------------------------------------------------------------------
    // 4. Restrict evidence lookup to verified mapping provenance
    // -------------------------------------------------------------------------

    const verifiedMappings = mappings.filter(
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

    // No mapping means there can be no deployment association, and a
    // legacy-only mapping history cannot establish verified attribution.
    // Do not query legacy events as potential deployment evidence.
    if (installationRecordIds.length === 0) {
      const { correlation, candidates } = evaluateDeployments({
        incident,
        mappings,
        deploymentStatuses: [],
        windowMs
      });

      return {
        correlation,
        deploymentDecision: {
          candidates,
          truncated: false
        }
      };
    }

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

    // -------------------------------------------------------------------------
    // 5. Prepare bounded deployment evidence lookup
    // -------------------------------------------------------------------------

    const windowStart = new Date(
      incident.startedAt.getTime() - windowMs
    );

    const timestampCondition = occurredOrUndatedBetween(
      windowStart,
      new Date(
        incident.startedAt.getTime() + ROLLOUT_RESULT_MS
      )
    );

    // A missing environment is also retained as incomplete evidence.
    const environmentCondition = or(
      isNull(githubEvents.deploymentEnvironment),
      inArray(
        githubEvents.deploymentEnvironment,
        environments
      )
    );

    // -------------------------------------------------------------------------
    // 6. Load installation-verified deployment-status events
    // -------------------------------------------------------------------------

    const statusColumns = {
      id: githubEvents.id,

      installationRecordId:
        githubEvents.installationRecordId,

      repositoryId: githubEvents.repositoryId,
      repositoryFullName: githubEvents.repositoryFullName,
      sourceEventId: githubEvents.sourceEventId,
      deploymentId: githubEvents.deploymentId,
      deploymentEnvironment:
        githubEvents.deploymentEnvironment,
      deploymentState: githubEvents.deploymentState,
      commitSha: githubEvents.commitSha,
      occurredAt: githubEvents.occurredAt,
      receivedAt: githubEvents.receivedAt,
      summary: githubEvents.summary
    };

    const verifiedStatusCondition = and(
      eq(
        githubEvents.eventName,
        "deployment_status"
      ),

      inArray(
        githubEvents.repositoryId,
        repositoryIds
      ),

      // Legacy events with NULL provenance are excluded.
      // Events from unrelated installations are not loaded.
      inArray(
        githubEvents.installationRecordId,
        installationRecordIds
      )
    );

    const decisiveCondition = and(
      environmentCondition,
      timestampCondition
    )!;

    const deploymentStatusRows = await this.db
      .select(statusColumns)
      .from(githubEvents)
      .where(
        and(
          verifiedStatusCondition,
          decisiveCondition
        )
      )
      .orderBy(
        asc(githubEvents.occurredAt),
        asc(githubEvents.id)
      );

    // Nearby deployments of the same repositories that the rules exclude,
    // nearest to the incident first.
    const nearbyRows = await this.db
      .select(statusColumns)
      .from(githubEvents)
      .where(
        and(
          verifiedStatusCondition,

          gte(
            githubEvents.occurredAt,
            new Date(
              incident.startedAt.getTime() -
                NEARBY_BEFORE_MS
            )
          ),

          lte(
            githubEvents.occurredAt,
            new Date(
              incident.startedAt.getTime() +
                NEARBY_AFTER_MS
            )
          ),

          not(decisiveCondition)
        )
      )
      .orderBy(
        sql`abs(extract(epoch from ${githubEvents.occurredAt} - ${incident.startedAt.toISOString()}::timestamptz))`,
        asc(githubEvents.id)
      )
      .limit(MAX_NEARBY_STATUSES + 1);

    // -------------------------------------------------------------------------
    // 7. Restore deployment creation timestamps from persisted summaries
    // -------------------------------------------------------------------------

    const withCreationTime = ({
      summary,
      ...status
    }: (typeof deploymentStatusRows)[number]) => ({
      ...status,
      deploymentCreatedAt:
        readDeploymentCreatedAt(summary)
    });

    // -------------------------------------------------------------------------
    // 8. Evaluate the evidence using the pure domain service
    // -------------------------------------------------------------------------

    const { correlation, candidates } = evaluateDeployments({
      incident,
      mappings,
      deploymentStatuses:
        deploymentStatusRows.map(withCreationTime),
      nearbyStatuses: nearbyRows
        .slice(0, MAX_NEARBY_STATUSES)
        .map(withCreationTime),
      windowMs
    });

    return {
      correlation,
      deploymentDecision: {
        candidates: candidates.slice(
          0,
          MAX_LISTED_DEPLOYMENTS
        ),
        truncated:
          candidates.length > MAX_LISTED_DEPLOYMENTS ||
          nearbyRows.length > MAX_NEARBY_STATUSES
      }
    };
  }
}
