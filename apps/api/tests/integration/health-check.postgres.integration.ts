
import "dotenv/config";

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";
import {
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  workspaces
} from "../../src/db/schema.js";

import type {
  NewHealthCheckResult
} from "../../src/db/health-check-repository.js";

import { DrizzleHealthCheckRepository } from "../../src/db/health-check-repository.js";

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
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

if (
  !localHosts.has(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "Integration tests may only use the local commitopsy_dev database"
  );
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });
const repository = new DrizzleHealthCheckRepository(db);

// -----------------------------------------------------------------------------
// Test fixtures and cleanup tracking
// -----------------------------------------------------------------------------

let workspaceId: string | undefined;

// Track every endpoint created by this test file.
const createdEndpointIds: number[] = [];

function getWorkspaceId(): string {
  if (!workspaceId) {
    throw new Error("Integration test workspace has not been initialized");
  }

  return workspaceId;
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Health-check PostgreSQL integration", () => {
  beforeAll(async () => {
    // Verify that all required tables exist.
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM monitored_endpoints LIMIT 0");
    await pool.query("SELECT 1 FROM health_check_results LIMIT 0");

    // Create an isolated workspace for this integration test file.
    const [workspace] = await db
      .insert(workspaces)
      .values({
        name: "Health-check integration test workspace"
      })
      .returning({
        id: workspaces.id
      });

    if (!workspace) {
      throw new Error(
        "Failed to create health-check integration test workspace"
      );
    }

    workspaceId = workspace.id;
  });

  afterAll(async () => {
    try {
      // Remove health-check results before deleting their endpoints.
      if (createdEndpointIds.length > 0) {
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

      // Remove the isolated workspace after its endpoints are removed.
      if (workspaceId) {
        await db
          .delete(workspaces)
          .where(eq(workspaces.id, workspaceId));
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  it("deletes old results, except an incident's evidence and the latest", async () => {
    // Long before any real result, so that only these can be deleted.
    const start = Date.parse("2001-01-10T00:00:00Z");
    const at = (hours: number) => new Date(start + hours * 3_600_000);

    const endpoints = await db
      .insert(monitoredEndpoints)
      .values(
        ["With incident", "Paused"].map((name) => ({
          workspaceId: getWorkspaceId(),
          name: `Cleanup ${name}`,
          url: `https://${randomUUID()}.example.invalid/health`,
          enabled: false
        }))
      )
      .returning({ id: monitoredEndpoints.id });
    const [failing, paused] = endpoints.map(({ id }) => id);
    createdEndpointIds.push(failing!, paused!);

    const save = async (
      endpointId: number,
      hours: number[],
      outcome: "healthy" | "unhealthy" = "healthy"
    ) =>
      (
        await db
          .insert(healthCheckResults)
          .values(
            hours.map((hour) => ({
              endpointId,
              checkedAt: at(hour),
              outcome,
              httpStatus: outcome === "healthy" ? 200 : 503,
              latencyMs: 10,
              failureCode: outcome === "healthy" ? null : "http_error"
            }))
          )
          .returning({ id: healthCheckResults.id })
      ).map(({ id }) => id);

    const failures = await save(
      failing!,
      [0, 1, 6, 7, 50, 93, 94],
      "unhealthy"
    );
    const [early, near, recovered, resolved, after, late, newest] = await save(
      failing!,
      [-7, -6, 99.9, 100, 106, 107, 2_000]
    );
    const [old, latest] = await save(paused!, [0, 1]);

    await db.insert(incidents).values({
      endpointId: failing!,
      status: "resolved",
      firstFailureResultId: failures[0]!,
      confirmingFailureResultId: failures[1]!,
      firstRecoveryResultId: recovered!,
      confirmingRecoveryResultId: resolved!,
      startedAt: at(0),
      detectedAt: at(1),
      recoveredAt: at(99.9),
      resolvedAt: at(100)
    });

    const remaining = async () =>
      (
        await db
          .select({ id: healthCheckResults.id })
          .from(healthCheckResults)
          .where(inArray(healthCheckResults.endpointId, [failing!, paused!]))
          .orderBy(asc(healthCheckResults.id))
      ).map(({ id }) => id);

    try {
      expect(await repository.deleteOldResults(at(1_000))).toBe(6);

      const gone = [early, failures[3], failures[4], failures[5], late, old];
      const kept = [
        failures[0],
        failures[1],
        failures[2],
        failures[6],
        near,
        recovered,
        resolved,
        after,
        newest,
        latest
      ];
      expect(await remaining()).toEqual(
        kept.toSorted((left, right) => left! - right!)
      );
      expect(gone.some((id) => kept.includes(id))).toBe(false);

      // Nothing is left to do.
      expect(await repository.deleteOldResults(at(1_000))).toBe(0);
    } finally {
      await db.delete(incidents).where(eq(incidents.endpointId, failing!));
    }
  });

  // ---------------------------------------------------------------------------
  // Due endpoint selection
  // ---------------------------------------------------------------------------

  it("selects only enabled endpoints whose check interval has elapsed", async () => {
    const testWorkspaceId = getWorkspaceId();

    const created = await db
      .insert(monitoredEndpoints)
      .values([
        {
          workspaceId: testWorkspaceId,
          name: "Due endpoint never checked",
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 30,
          enabled: true
        },
        {
          workspaceId: testWorkspaceId,
          name: "Endpoint checked recently",
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 30,
          enabled: true
        },
        {
          workspaceId: testWorkspaceId,
          name: "Endpoint overdue",
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 30,
          enabled: true
        },
        {
          workspaceId: testWorkspaceId,
          name: "Disabled endpoint",
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 30,
          enabled: false
        }
      ])
      .returning({
        id: monitoredEndpoints.id,
        name: monitoredEndpoints.name
      });

    // Track records immediately for reliable cleanup.
    createdEndpointIds.push(...created.map((endpoint) => endpoint.id));

    expect(created).toHaveLength(4);

    const getEndpointId = (name: string): number => {
      const endpoint = created.find((item) => item.name === name);

      if (!endpoint) {
        throw new Error(`Test endpoint not found: ${name}`);
      }

      return endpoint.id;
    };

    // A recent unhealthy observation still counts as a completed check.
    await db.insert(healthCheckResults).values([
      {
        endpointId: getEndpointId("Endpoint checked recently"),
        checkedAt: new Date(Date.now() - 5_000),
        outcome: "unhealthy",
        httpStatus: 503,
        latencyMs: 120,
        failureCode: "http_error"
      },
      {
        endpointId: getEndpointId("Endpoint overdue"),
        checkedAt: new Date(Date.now() - 60_000),
        outcome: "unhealthy",
        httpStatus: 503,
        latencyMs: 120,
        failureCode: "http_error"
      }
    ]);

    const dueEndpoints = await repository.findDueEndpoints(100);
    const dueIds = new Set(dueEndpoints.map((endpoint) => endpoint.id));

    // Never-checked enabled endpoint must be due.
    expect(
      dueIds.has(getEndpointId("Due endpoint never checked"))
    ).toBe(true);

    // Recent observation must suppress another check.
    expect(
      dueIds.has(getEndpointId("Endpoint checked recently"))
    ).toBe(false);

    // An overdue endpoint must become due again.
    expect(
      dueIds.has(getEndpointId("Endpoint overdue"))
    ).toBe(true);

    // Disabled endpoints must never be selected.
    expect(
      dueIds.has(getEndpointId("Disabled endpoint"))
    ).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Health-check result persistence
  // ---------------------------------------------------------------------------

  it("persists healthy and unhealthy results for a monitored endpoint", async () => {
    const endpoints = await db
      .insert(monitoredEndpoints)
      .values({
        workspaceId: getWorkspaceId(),
        name: "Commitopsy health-check integration test",
        url: `https://${randomUUID()}.example.invalid/health`,
        intervalSeconds: 60,
        enabled: true
      })
      .returning({
        id: monitoredEndpoints.id
      });

    const endpoint = endpoints[0];

    if (!endpoint) {
      throw new Error("Test endpoint was not created");
    }

    // Track the endpoint immediately for cleanup.
    createdEndpointIds.push(endpoint.id);

    const endpointId = endpoint.id;

    const invalidResults = [
  {
    endpointId,
    outcome: "healthy",
    httpStatus: 204,
    latencyMs: 10,
    failureCode: "http_error"
  },
  {
    endpointId,
    outcome: "unhealthy",
    httpStatus: 503,
    latencyMs: 10,
    failureCode: null
  },
  {
    endpointId,
    outcome: "unhealthy",
    httpStatus: null,
    latencyMs: 10,
    failureCode: "unknown_failure"
  }
] as const;

for (const invalidResult of invalidResults) {
  await expect(
    repository.saveResult(
      invalidResult as unknown as NewHealthCheckResult
    )
  ).rejects.toThrow(
    "Health-check outcome and failure code are inconsistent"
  );
}

    const healthy = await repository.saveResult({
      endpointId,
      outcome: "healthy",
      httpStatus: 204,
      latencyMs: 42,
      failureCode: null
    });

    const unhealthy = await repository.saveResult({
      endpointId,
      outcome: "unhealthy",
      httpStatus: 503,
      latencyMs: 125,
      failureCode: "http_error"
    });

    expect(healthy).toMatchObject({
      endpointId,
      outcome: "healthy",
      httpStatus: 204,
      latencyMs: 42,
      failureCode: null
    });

    expect(healthy.checkedAt).toBeInstanceOf(Date);
    expect(healthy.id).toBeGreaterThan(0);

    expect(unhealthy).toMatchObject({
      endpointId,
      outcome: "unhealthy",
      httpStatus: 503,
      latencyMs: 125,
      failureCode: "http_error"
    });

    expect(unhealthy.checkedAt).toBeInstanceOf(Date);
    expect(unhealthy.id).toBeGreaterThan(healthy.id);

    // Verify persisted PostgreSQL state, not just the insert response.
    const rows = await db
      .select()
      .from(healthCheckResults)
      .where(eq(healthCheckResults.endpointId, endpointId))
      .orderBy(asc(healthCheckResults.id));

    expect(rows).toHaveLength(2);

    expect(rows.map((row) => row.id)).toEqual([
      healthy.id,
      unhealthy.id
    ]);
  });
});
