
import "dotenv/config";

import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import {
  asc,
  eq,
  inArray,
  sql
} from "drizzle-orm";

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  workspaces,
  type HealthCheckOutcome
} from "../../src/db/schema.js";

import {
  DrizzleHealthCheckRepository
} from "../../src/db/health-check-repository.js";

// -----------------------------------------------------------------------------
// Database configuration and safety checks
// -----------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL is required for PostgreSQL integration tests"
  );
}

const parsedDatabaseUrl = new URL(databaseUrl);

const localHosts = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]"
]);

if (
  !localHosts.has(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "Integration tests may only use the local commitopsy_dev database"
  );
}

// Multiple PostgreSQL connections are needed for concurrency tests.
const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });

const repository = new DrizzleHealthCheckRepository(db);

// -----------------------------------------------------------------------------
// Test fixtures and cleanup tracking
// -----------------------------------------------------------------------------

let workspaceId: string | undefined;

const createdEndpointIds: number[] = [];

let databaseReady = false;

function getWorkspaceId(): string {
  if (!workspaceId) {
    throw new Error(
      "Incident integration test workspace has not been initialized"
    );
  }

  return workspaceId;
}

// -----------------------------------------------------------------------------
// Fixture helpers
// -----------------------------------------------------------------------------

async function createEndpoint(name: string): Promise<number> {
  const [created] = await db
    .insert(monitoredEndpoints)
    .values({
      workspaceId: getWorkspaceId(),
      name,
      url: `https://${randomUUID()}.example.invalid/health`,
      intervalSeconds: 30,
      enabled: true
    })
    .returning({
      id: monitoredEndpoints.id
    });

  if (!created) {
    throw new Error(
      "Failed to create incident integration test endpoint"
    );
  }

  // Track immediately so cleanup can remove it even if a test fails.
  createdEndpointIds.push(created.id);

  return created.id;
}

async function saveObservation(
  endpointId: number,
  outcome: HealthCheckOutcome
) {
  // Preserve the discriminated union required by the repository contract.
  if (outcome === "healthy") {
    return repository.saveResult({
      endpointId,
      outcome: "healthy",
      httpStatus: 204,
      latencyMs: 25,
      failureCode: null
    });
  }

  return repository.saveResult({
    endpointId,
    outcome: "unhealthy",
    httpStatus: 503,
    latencyMs: 25,
    failureCode: "http_error"
  });
}

async function getIncidents(endpointId: number) {
  return db
    .select()
    .from(incidents)
    .where(eq(incidents.endpointId, endpointId))
    .orderBy(asc(incidents.id));
}

async function getHealthResults(endpointId: number) {
  return db
    .select()
    .from(healthCheckResults)
    .where(eq(healthCheckResults.endpointId, endpointId))
    .orderBy(
      asc(healthCheckResults.checkedAt),
      asc(healthCheckResults.id)
    );
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Incident detection PostgreSQL integration", () => {
  beforeAll(async () => {
    // Verify all required migrated tables exist.
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM monitored_endpoints LIMIT 0");
    await pool.query("SELECT 1 FROM health_check_results LIMIT 0");
    await pool.query("SELECT 1 FROM incidents LIMIT 0");

    const [workspace] = await db
      .insert(workspaces)
      .values({
        name: `Incident integration ${randomUUID()}`
      })
      .returning({
        id: workspaces.id
      });

    if (!workspace) {
      throw new Error(
        "Failed to create incident integration workspace"
      );
    }

    workspaceId = workspace.id;
    databaseReady = true;
  });

  afterAll(async () => {
    try {
      if (databaseReady && createdEndpointIds.length > 0) {
        // Incidents reference health-check results.
        // Remove incidents before deleting their evidence.
        await db
          .delete(incidents)
          .where(
            inArray(
              incidents.endpointId,
              createdEndpointIds
            )
          );

        await db
          .delete(healthCheckResults)
          .where(
            inArray(
              healthCheckResults.endpointId,
              createdEndpointIds
            )
          );

        await db
          .delete(monitoredEndpoints)
          .where(
            inArray(
              monitoredEndpoints.id,
              createdEndpointIds
            )
          );
      }

      if (databaseReady && workspaceId) {
        await db
          .delete(workspaces)
          .where(eq(workspaces.id, workspaceId));
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Incident opening
  // ---------------------------------------------------------------------------

  it("does not open an incident after only one unhealthy observation", async () => {
    const endpointId = await createEndpoint(
      "Single failure test"
    );

    const observation = await saveObservation(
      endpointId,
      "unhealthy"
    );

    expect(observation.outcome).toBe("unhealthy");

    const rows = await getIncidents(endpointId);

    expect(rows).toHaveLength(0);
  });

  it("opens an incident after two consecutive unhealthy observations", async () => {
    const endpointId = await createEndpoint(
      "Incident opening test"
    );

    const firstFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    // First failure must not create an incident.
    expect(
      await getIncidents(endpointId)
    ).toHaveLength(0);

    const confirmingFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    const rows = await getIncidents(endpointId);

    expect(rows).toHaveLength(1);

    const incident = rows[0];

    expect(incident).toBeDefined();

    expect(incident).toMatchObject({
      endpointId,
      status: "open",
      firstFailureResultId: firstFailure.id,
      confirmingFailureResultId: confirmingFailure.id,
      startedAt: firstFailure.checkedAt,
      detectedAt: confirmingFailure.checkedAt,
      firstRecoveryResultId: null,
      confirmingRecoveryResultId: null,
      recoveredAt: null,
      resolvedAt: null
    });
  });

  // Moves the endpoint's checks into the past, as after a server restart.
  const age = (endpointId: number, seconds: number) =>
    db
      .update(healthCheckResults)
      .set({
        checkedAt: sql`${healthCheckResults.checkedAt} - ${seconds} * interval '1 second'`
      })
      .where(eq(healthCheckResults.endpointId, endpointId));

  it("does not join failures from either side of a long gap", async () => {
    const endpointId = await createEndpoint("Failure gap test");

    await saveObservation(endpointId, "unhealthy");
    await age(endpointId, 301);

    const afterGap = await saveObservation(endpointId, "unhealthy");
    expect(await getIncidents(endpointId)).toHaveLength(0);

    await saveObservation(endpointId, "unhealthy");
    const rows = await getIncidents(endpointId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.startedAt).toEqual(afterGap.checkedAt);
  });

  it("does not join recoveries from either side of a long gap", async () => {
    const endpointId = await createEndpoint("Recovery gap test");

    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "healthy");
    await db
      .update(incidents)
      .set({
        startedAt: sql`${incidents.startedAt} - interval '301 seconds'`,
        detectedAt: sql`${incidents.detectedAt} - interval '301 seconds'`
      })
      .where(eq(incidents.endpointId, endpointId));
    await age(endpointId, 301);

    const afterGap = await saveObservation(endpointId, "healthy");
    expect((await getIncidents(endpointId))[0]?.status).toBe("open");

    await saveObservation(endpointId, "healthy");
    expect((await getIncidents(endpointId))[0]).toMatchObject({
      status: "resolved",
      recoveredAt: afterGap.checkedAt
    });
  });

  it("allows a longer gap for endpoints with a longer interval", async () => {
    const endpointId = await createEndpoint("Long interval test");
    await db
      .update(monitoredEndpoints)
      .set({ intervalSeconds: 600 })
      .where(eq(monitoredEndpoints.id, endpointId));

    await saveObservation(endpointId, "unhealthy");
    await age(endpointId, 1_700);
    await saveObservation(endpointId, "unhealthy");

    expect(await getIncidents(endpointId)).toHaveLength(1);
  });

  it("requires unhealthy observations to be consecutive", async () => {
    const endpointId = await createEndpoint(
      "Interrupted failure sequence test"
    );

    await saveObservation(endpointId, "unhealthy");

    // A healthy observation must break the failure sequence.
    await saveObservation(endpointId, "healthy");

    const interruptedFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    expect(
      await getIncidents(endpointId)
    ).toHaveLength(0);

    // Only two new consecutive failures may open an incident.
    const confirmingFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    const rows = await getIncidents(endpointId);

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      endpointId,
      status: "open",
      firstFailureResultId: interruptedFailure.id,
      confirmingFailureResultId: confirmingFailure.id
    });
  });

  it("does not create duplicate incidents for repeated unhealthy observations", async () => {
    const endpointId = await createEndpoint(
      "Repeated failure test"
    );

    const firstFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    const confirmingFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    // Additional failures must keep the same episode open.
    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");

    const rows = await getIncidents(endpointId);

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      status: "open",
      firstFailureResultId: firstFailure.id,
      confirmingFailureResultId: confirmingFailure.id
    });
  });

  // ---------------------------------------------------------------------------
  // Incident recovery
  // ---------------------------------------------------------------------------

  it("requires two consecutive healthy observations to resolve an incident", async () => {
    const endpointId = await createEndpoint(
      "Recovery confirmation test"
    );

    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");

    const beforeRecovery = await getIncidents(endpointId);

    expect(beforeRecovery).toHaveLength(1);
    expect(beforeRecovery[0]?.status).toBe("open");

    const firstRecovery = await saveObservation(
      endpointId,
      "healthy"
    );

    // One healthy observation must not resolve the incident.
    const afterFirstRecovery = await getIncidents(endpointId);

    expect(afterFirstRecovery).toHaveLength(1);

    expect(afterFirstRecovery[0]).toMatchObject({
      status: "open",
      firstRecoveryResultId: null,
      confirmingRecoveryResultId: null,
      recoveredAt: null,
      resolvedAt: null
    });

    const confirmingRecovery = await saveObservation(
      endpointId,
      "healthy"
    );

    const afterSecondRecovery = await getIncidents(endpointId);

    expect(afterSecondRecovery).toHaveLength(1);

    expect(afterSecondRecovery[0]).toMatchObject({
      status: "resolved",
      firstRecoveryResultId: firstRecovery.id,
      confirmingRecoveryResultId: confirmingRecovery.id,
      recoveredAt: firstRecovery.checkedAt,
      resolvedAt: confirmingRecovery.checkedAt
    });
  });

  it("does not resolve an incident when healthy observations are interrupted by a failure", async () => {
    const endpointId = await createEndpoint(
      "Interrupted recovery test"
    );

    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");

    await saveObservation(endpointId, "healthy");
    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "healthy");

    const rows = await getIncidents(endpointId);

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      status: "open",
      firstRecoveryResultId: null,
      confirmingRecoveryResultId: null,
      recoveredAt: null,
      resolvedAt: null
    });
  });

  it("rolls back the health observation when incident creation fails", async () => {
    const endpointId = await createEndpoint(
      "Incident transaction rollback test"
    );

    // Create a test-specific database constraint that deliberately
    // rejects incident creation for this endpoint only.
    const constraintName = `incident_rollback_${endpointId}_check`;

    await pool.query(`
      ALTER TABLE incidents
      ADD CONSTRAINT "${constraintName}"
      CHECK (endpoint_id <> ${endpointId})
    `);

    try {
      // First failure is persisted without opening an incident.
      const firstFailure = await saveObservation(
        endpointId,
        "unhealthy"
      );

      expect(
        await getHealthResults(endpointId)
      ).toHaveLength(1);

      // Second failure attempts to open an incident.
      // PostgreSQL rejects the incident insert because of the
      // temporary constraint.
      await expect(
        saveObservation(endpointId, "unhealthy")
      ).rejects.toThrow();

      // The health-check result inserted in the failed transaction
      // must have been rolled back.
      const persistedResults = await getHealthResults(endpointId);

      expect(persistedResults).toHaveLength(1);
      expect(persistedResults[0]?.id).toBe(firstFailure.id);

      // No partially created incident may remain.
      expect(
        await getIncidents(endpointId)
      ).toHaveLength(0);
    } finally {
      // Always remove the test-only constraint.
      await pool.query(`
        ALTER TABLE incidents
        DROP CONSTRAINT IF EXISTS "${constraintName}"
      `);
    }
  });

  it("creates a new incident when a previously resolved endpoint fails again", async () => {
    const endpointId = await createEndpoint(
      "Incident reopening test"
    );

    // First incident.
    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");

    // Resolve first incident.
    await saveObservation(endpointId, "healthy");
    await saveObservation(endpointId, "healthy");

    const beforeNewFailure = await getIncidents(endpointId);

    expect(beforeNewFailure).toHaveLength(1);
    expect(beforeNewFailure[0]?.status).toBe("resolved");

    // A new episode must create a new incident.
    const newFirstFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    const newConfirmingFailure = await saveObservation(
      endpointId,
      "unhealthy"
    );

    const afterNewFailure = await getIncidents(endpointId);

    expect(afterNewFailure).toHaveLength(2);

    expect(afterNewFailure[0]?.status).toBe("resolved");

    expect(afterNewFailure[1]).toMatchObject({
      endpointId,
      status: "open",
      firstFailureResultId: newFirstFailure.id,
      confirmingFailureResultId: newConfirmingFailure.id
    });
  });

  // ---------------------------------------------------------------------------
  // Concurrent execution
  // ---------------------------------------------------------------------------

  it("creates exactly one open incident under concurrent unhealthy observations", async () => {
    const endpointId = await createEndpoint(
      "Concurrent incident detection test"
    );

    const observationCount = 10;

    const observations = await Promise.all(
      Array.from(
        { length: observationCount },
        () => saveObservation(endpointId, "unhealthy")
      )
    );

    expect(observations).toHaveLength(observationCount);

    const persistedResults = await getHealthResults(endpointId);

    expect(persistedResults).toHaveLength(observationCount);

    const incidentRows = await getIncidents(endpointId);

    // The row lock serializes all transitions.
    // The partial unique index independently prevents multiple open incidents.
    expect(
      incidentRows.filter((incident) => incident.status === "open")
    ).toHaveLength(1);

    expect(incidentRows).toHaveLength(1);

    const incident = incidentRows[0];

    expect(incident).toBeDefined();

    // The incident must reference two actual persisted observations.
    const persistedIds = new Set(
      persistedResults.map((result) => result.id)
    );

    expect(
      persistedIds.has(incident!.firstFailureResultId)
    ).toBe(true);

    expect(
      persistedIds.has(incident!.confirmingFailureResultId)
    ).toBe(true);

    expect(
      incident!.firstFailureResultId
    ).not.toBe(
      incident!.confirmingFailureResultId
    );
  });

  it("resolves exactly once under concurrent healthy observations", async () => {
    const endpointId = await createEndpoint(
      "Concurrent incident recovery test"
    );

    // Establish an open incident.
    await saveObservation(endpointId, "unhealthy");
    await saveObservation(endpointId, "unhealthy");

    const beforeRecovery = await getIncidents(endpointId);

    expect(beforeRecovery).toHaveLength(1);
    expect(beforeRecovery[0]?.status).toBe("open");

    // Simulate multiple concurrent healthy observations.
    const observationCount = 10;

    const observations = await Promise.all(
      Array.from(
        { length: observationCount },
        () => saveObservation(endpointId, "healthy")
      )
    );

    expect(observations).toHaveLength(observationCount);

    const persistedResults = await getHealthResults(endpointId);

    expect(persistedResults).toHaveLength(
      observationCount + 2
    );

    const incidentRows = await getIncidents(endpointId);

    // Concurrent recovery must not duplicate or reopen the incident.
    expect(incidentRows).toHaveLength(1);

    const incident = incidentRows[0];

    expect(incident).toBeDefined();

    if (!incident) {
      throw new Error(
        "Expected one incident after concurrent recovery"
      );
    }

    expect(incident.status).toBe("resolved");

    expect(incident.firstRecoveryResultId).not.toBeNull();
    expect(incident.confirmingRecoveryResultId).not.toBeNull();

    expect(incident.firstRecoveryResultId).not.toBe(
      incident.confirmingRecoveryResultId
    );

    // Both recovery references must identify persisted healthy observations.
    const recoveryResults = persistedResults.filter(
      (result) =>
        result.id === incident.firstRecoveryResultId ||
        result.id === incident.confirmingRecoveryResultId
    );

    expect(recoveryResults).toHaveLength(2);

    expect(
      recoveryResults.every(
        (result) =>
          result.endpointId === endpointId &&
          result.outcome === "healthy"
      )
    ).toBe(true);

    expect(incident.recoveredAt).toBeInstanceOf(Date);
    expect(incident.resolvedAt).toBeInstanceOf(Date);

    expect(
      incident.resolvedAt!.getTime()
    ).toBeGreaterThanOrEqual(
      incident.recoveredAt!.getTime()
    );
  });

  // ---------------------------------------------------------------------------
  // Endpoint evidence integrity
  // ---------------------------------------------------------------------------

  it("rejects incident evidence belonging to a different endpoint", async () => {
    const endpointA = await createEndpoint(
      "Evidence ownership endpoint A"
    );

    const endpointB = await createEndpoint(
      "Evidence ownership endpoint B"
    );

    // Create two unhealthy observations belonging to endpoint B.
    const firstFailure = await saveObservation(
      endpointB,
      "unhealthy"
    );

    const confirmingFailure = await saveObservation(
      endpointB,
      "unhealthy"
    );

    // Attempt to create an incident for endpoint A using
    // health-check evidence belonging to endpoint B.
    //
    // PostgreSQL composite foreign keys must reject this.
    await expect(
      db
        .insert(incidents)
        .values({
          endpointId: endpointA,
          status: "open",
          firstFailureResultId: firstFailure.id,
          confirmingFailureResultId: confirmingFailure.id,
          startedAt: firstFailure.checkedAt,
          detectedAt: confirmingFailure.checkedAt
        })
    ).rejects.toThrow();

    // The invalid incident must not have been persisted.
    expect(
      await getIncidents(endpointA)
    ).toHaveLength(0);

    // Endpoint B retains its own valid incident.
    expect(
      await getIncidents(endpointB)
    ).toHaveLength(1);
  });

  it("rejects recovery evidence belonging to a different endpoint", async () => {
    const endpointA = await createEndpoint(
      "Recovery evidence ownership endpoint A"
    );

    const endpointB = await createEndpoint(
      "Recovery evidence ownership endpoint B"
    );

    // Create an open incident belonging to endpoint A.
    await saveObservation(endpointA, "unhealthy");
    await saveObservation(endpointA, "unhealthy");

    const endpointAIncidents = await getIncidents(endpointA);

    expect(endpointAIncidents).toHaveLength(1);

    const incident = endpointAIncidents[0];

    if (!incident) {
      throw new Error(
        "Expected an open incident for endpoint A"
      );
    }

    // Create valid healthy observations belonging to endpoint B.
    const firstRecovery = await saveObservation(
      endpointB,
      "healthy"
    );

    const confirmingRecovery = await saveObservation(
      endpointB,
      "healthy"
    );

    // Attempt to resolve endpoint A's incident using endpoint B's evidence.
    // PostgreSQL composite foreign keys must reject this update.
    await expect(
      db
        .update(incidents)
        .set({
          status: "resolved",
          firstRecoveryResultId: firstRecovery.id,
          confirmingRecoveryResultId: confirmingRecovery.id,
          recoveredAt: firstRecovery.checkedAt,
          resolvedAt: confirmingRecovery.checkedAt,
          updatedAt: confirmingRecovery.checkedAt
        })
        .where(eq(incidents.id, incident.id))
    ).rejects.toThrow();

    // The failed update must leave the original incident unchanged.
    const afterAttempt = await getIncidents(endpointA);

    expect(afterAttempt).toHaveLength(1);

    expect(afterAttempt[0]).toMatchObject({
      status: "open",
      firstRecoveryResultId: null,
      confirmingRecoveryResultId: null,
      recoveredAt: null,
      resolvedAt: null
    });

    // Endpoint B must not receive an incident from this operation.
    expect(
      await getIncidents(endpointB)
    ).toHaveLength(0);
  });
});
