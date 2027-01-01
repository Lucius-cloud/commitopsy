import {
  and,
  asc,
  desc,
  eq,
  gt,
  notExists,
  sql
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import {
  isHealthCheckFailureCode,
  type HealthCheckResult
} from "../health-check/health-check-types.js";


import * as schema from "./schema.js";

import {
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  type HealthCheckOutcome
} from "./schema.js";

/**
 * Checks stop while the server is down or an endpoint is paused. Two results
 * from either side of such a gap say nothing about the time between them, so
 * they don't count as consecutive.
 */
const MAX_MISSED_INTERVALS = 3;
const MIN_ALLOWED_GAP_SECONDS = 300;

/**
 * How many hours of checks stay around the start and the end of an incident.
 * This always covers the four checks an incident refers to, which are at most
 * MAX_MISSED_INTERVALS of an hour apart.
 */
const INCIDENT_EVIDENCE_HOURS = 6;
const CLEANUP_BATCH_SIZE = 5_000;

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface MonitoredEndpointForHealthCheck {
  id: number;
  url: string;
  enabled: boolean;
}

export interface DueMonitoredEndpoint {
  id: number;
  intervalSeconds: number;
}

export type NewHealthCheckResult = {
  endpointId: number;
} & HealthCheckResult;

export type SavedHealthCheckResult =
  typeof healthCheckResults.$inferSelect;

export interface HealthCheckExecutionRepository {
  findEndpointById(
    endpointId: number
  ): Promise<MonitoredEndpointForHealthCheck | null>;

  saveResult(
    result: NewHealthCheckResult
  ): Promise<SavedHealthCheckResult>;
}

export interface HealthCheckSchedulingRepository
  extends HealthCheckExecutionRepository {
  findDueEndpoints(
    limit: number
  ): Promise<DueMonitoredEndpoint[]>;
}




function assertValidHealthCheckResult(
  result: NewHealthCheckResult
): void {
  const candidate = result as unknown as {
    outcome: unknown;
    failureCode: unknown;
  };

  const validHealthyResult =
    candidate.outcome === "healthy" &&
    candidate.failureCode === null;

  const validUnhealthyResult =
    candidate.outcome === "unhealthy" &&
    isHealthCheckFailureCode(candidate.failureCode);

  if (!validHealthyResult && !validUnhealthyResult) {
    throw new TypeError(
      "Health-check outcome and failure code are inconsistent"
    );
  }
}
// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

/**
 * PostgreSQL-backed health-check repository.
 *
 * saveResult() also performs transactional incident detection.
 *
 * Concurrency guarantees:
 * - Observations for one endpoint are serialized using a PostgreSQL row lock.
 * - Each observation and its incident transition commit atomically.
 * - Only one open incident can exist per endpoint.
 * - Repeated observations cannot create duplicate open incidents.
 *
 * This provides database-level coordination across API processes.
 */
export class DrizzleHealthCheckRepository
  implements HealthCheckSchedulingRepository
{
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  // ---------------------------------------------------------------------------
  // Endpoint lookup
  // ---------------------------------------------------------------------------

  async findEndpointById(
    endpointId: number
  ): Promise<MonitoredEndpointForHealthCheck | null> {
    const [endpoint] = await this.db
      .select({
        id: monitoredEndpoints.id,
        url: monitoredEndpoints.url,
        enabled: monitoredEndpoints.enabled
      })
      .from(monitoredEndpoints)
      .where(eq(monitoredEndpoints.id, endpointId))
      .limit(1);

    return endpoint ?? null;
  }

  // ---------------------------------------------------------------------------
  // Due endpoint discovery
  // ---------------------------------------------------------------------------

  /**
   * Returns enabled endpoints without a check result inside
   * their configured interval, including endpoints never checked.
   *
   * Uses PostgreSQL's clock for consistent cutoff comparisons.
   *
   * This discovers due work; it does not claim or execute it.
   */
  async findDueEndpoints(
    limit: number
  ): Promise<DueMonitoredEndpoint[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new RangeError(
        "limit must be an integer between 1 and 500"
      );
    }

    const recentCheck = this.db
      .select({
        id: healthCheckResults.id
      })
      .from(healthCheckResults)
      .where(
        and(
          eq(
            healthCheckResults.endpointId,
            monitoredEndpoints.id
          ),
          gt(
            healthCheckResults.checkedAt,
            sql`now() - (${monitoredEndpoints.intervalSeconds} * interval '1 second')`
          )
        )
      );

    return this.db
      .select({
        id: monitoredEndpoints.id,
        intervalSeconds: monitoredEndpoints.intervalSeconds
      })
      .from(monitoredEndpoints)
      .where(
        and(
          eq(monitoredEndpoints.enabled, true),
          notExists(recentCheck)
        )
      )
      .orderBy(asc(monitoredEndpoints.id))
      .limit(limit);
  }

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  /**
   * Deletes up to CLEANUP_BATCH_SIZE results from before the given time, and
   * returns how many were deleted.
   *
   * Results around the start and the end of an incident stay, and so does the
   * latest result of every endpoint, which a paused one still shows.
   */
  async deleteOldResults(olderThan: Date): Promise<number> {
    const { rowCount } = await this.db.execute(sql`
      DELETE FROM health_check_results
      WHERE id IN (
        SELECT result.id
        FROM health_check_results AS result
        WHERE result.checked_at < ${olderThan.toISOString()}::timestamptz
          AND EXISTS (
            SELECT 1 FROM health_check_results AS newer
            WHERE newer.endpoint_id = result.endpoint_id
              AND newer.checked_at > result.checked_at
          )
          AND NOT EXISTS (
            SELECT 1 FROM incidents AS incident
            CROSS JOIN LATERAL (
              VALUES (incident.started_at), (incident.resolved_at)
            ) AS edge (at)
            WHERE incident.endpoint_id = result.endpoint_id
              AND result.checked_at BETWEEN
                edge.at - make_interval(hours => ${INCIDENT_EVIDENCE_HOURS})
                AND edge.at + make_interval(hours => ${INCIDENT_EVIDENCE_HOURS})
          )
        LIMIT ${CLEANUP_BATCH_SIZE}
      )
    `);

    return rowCount ?? 0;
  }

  // ---------------------------------------------------------------------------
  // Transactional observation persistence and incident detection
  // ---------------------------------------------------------------------------

  /**
   * Persists one health-check observation and evaluates its effect
   * on the endpoint's incident lifecycle.
   *
   * Incident opening:
   * - Two latest consecutive unhealthy observations.
   * - No currently open incident.
   *
   * Incident recovery:
   * - Two latest consecutive healthy observations.
   * - A currently open incident exists.
   *
   * Mixed observations do not open or resolve incidents. Neither do two
   * observations with a long gap between them; see MAX_MISSED_INTERVALS.
   *
   * The endpoint row is locked before inserting the observation.
   * This serializes incident processing for the same endpoint,
   * including across multiple API processes.
   *
   * Observation persistence and incident transitions occur in
   * one transaction. A failure rolls back both operations.
   */
  async saveResult(
    result: NewHealthCheckResult
  ): Promise<SavedHealthCheckResult> {
    assertValidHealthCheckResult(result);
    return this.db.transaction(async (tx) => {
      // -----------------------------------------------------------------------
      // 1. Serialize processing for this endpoint.
      // -----------------------------------------------------------------------

      const [lockedEndpoint] = await tx
        .select({
          id: monitoredEndpoints.id,
          intervalSeconds: monitoredEndpoints.intervalSeconds
        })
        .from(monitoredEndpoints)
        .where(
          eq(monitoredEndpoints.id, result.endpointId)
        )
        .for("update");

      if (!lockedEndpoint) {
        throw new Error(
          "Cannot persist health-check result: endpoint does not exist"
        );
      }

      // -----------------------------------------------------------------------
      // 2. Persist the observation after obtaining the lock.
      // -----------------------------------------------------------------------

      // clock_timestamp() represents the actual database wall-clock
      // time after the lock is acquired. Unlike now(), it is not fixed
      // to the transaction start time.
      const [saved] = await tx
        .insert(healthCheckResults)
        .values({
          ...result,
          checkedAt: sql`clock_timestamp()`
        })
        .returning();

      if (!saved) {
        throw new Error(
          "Health-check result was not persisted"
        );
      }

      // -----------------------------------------------------------------------
      // 3. Retrieve the two latest observations.
      // -----------------------------------------------------------------------

      const recentResults = await tx
        .select()
        .from(healthCheckResults)
        .where(
          eq(
            healthCheckResults.endpointId,
            result.endpointId
          )
        )
        .orderBy(
          desc(healthCheckResults.checkedAt),
          desc(healthCheckResults.id)
        )
        .limit(2);

      if (recentResults.length < 2) {
        // One observation is insufficient to establish a transition.
        return saved;
      }

      const latest = recentResults[0];
      const previous = recentResults[1];

      // Newest first; previous represents the older observation.
      if (!latest || !previous) {
        return saved;
      }

      const allowedGapSeconds = Math.max(
        lockedEndpoint.intervalSeconds * MAX_MISSED_INTERVALS,
        MIN_ALLOWED_GAP_SECONDS
      );

      const gapMs =
        latest.checkedAt.getTime() - previous.checkedAt.getTime();

      if (gapMs > allowedGapSeconds * 1_000) {
        return saved;
      }

      // -----------------------------------------------------------------------
      // 4. Find an existing open incident.
      // -----------------------------------------------------------------------

      const [openIncident] = await tx
        .select({
          id: incidents.id
        })
        .from(incidents)
        .where(
          and(
            eq(
              incidents.endpointId,
              result.endpointId
            ),
            eq(
              incidents.status,
              "open"
            )
          )
        )
        .limit(1);

      // -----------------------------------------------------------------------
      // 5. Resolve an existing incident after two healthy observations.
      // -----------------------------------------------------------------------

      if (openIncident) {
        const recoveryConfirmed =
          previous.outcome === "healthy" &&
          latest.outcome === "healthy";

        if (!recoveryConfirmed) {
          // One healthy observation is not enough.
          // Mixed observations keep the incident open.
          return saved;
        }

        const [resolved] = await tx
          .update(incidents)
          .set({
            status: "resolved",

            // Preserve both observations that confirmed recovery.
            firstRecoveryResultId: previous.id,
            confirmingRecoveryResultId: latest.id,

            recoveredAt: previous.checkedAt,
            resolvedAt: latest.checkedAt,

            updatedAt: latest.checkedAt
          })
          .where(
            and(
              eq(
                incidents.id,
                openIncident.id
              ),
              eq(
                incidents.status,
                "open"
              )
            )
          )
          .returning({
            id: incidents.id
          });

        if (!resolved) {
          throw new Error(
            "Incident recovery transition could not be persisted"
          );
        }

        return saved;
      }

      // -----------------------------------------------------------------------
      // 6. Open a new incident after two unhealthy observations.
      // -----------------------------------------------------------------------

      const failureConfirmed =
        previous.outcome === "unhealthy" &&
        latest.outcome === "unhealthy";

      if (!failureConfirmed) {
        return saved;
      }

      const [createdIncident] = await tx
        .insert(incidents)
        .values({
          endpointId: result.endpointId,

          status: "open",

          // The first failure establishes the start of the episode.
          firstFailureResultId: previous.id,

          // The second failure confirms the incident.
          confirmingFailureResultId: latest.id,

          startedAt: previous.checkedAt,
          detectedAt: latest.checkedAt
        })
        .returning({
          id: incidents.id
        });

      if (!createdIncident) {
        throw new Error(
          "Confirmed health incident was not persisted"
        );
      }

      return saved;
    });
  }
}
