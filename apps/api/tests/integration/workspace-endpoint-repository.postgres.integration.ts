
import "dotenv/config";

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { inArray } from "drizzle-orm";

import * as schema from "../../src/db/schema.js";

import {
  healthCheckResults,
  monitoredEndpoints,
  workspaces
} from "../../src/db/schema.js";

import {
  DrizzleWorkspaceEndpointRepository,
  EndpointLimitError,
  MAX_ACTIVE_ENDPOINTS
} from "../../src/db/workspace-endpoint-repository.js";

// -----------------------------------------------------------------------------
// Database safety checks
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

const repository = new DrizzleWorkspaceEndpointRepository(db);

// -----------------------------------------------------------------------------
// Test fixtures
// -----------------------------------------------------------------------------

let databaseReady = false;

const workspaceIds: string[] = [];
const endpointIds: number[] = [];

let workspaceAId: string;
let workspaceBId: string;

let endpointAId: number;
let endpointBId: number;

const endpointAName = "Workspace A integration endpoint";
const endpointBName = "Workspace B integration endpoint";

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Workspace endpoint repository PostgreSQL integration", () => {
  beforeAll(async () => {
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM monitored_endpoints LIMIT 0");
    await pool.query("SELECT 1 FROM health_check_results LIMIT 0");

    databaseReady = true;

    // Create two isolated workspaces.
    const createdWorkspaces = await db
      .insert(workspaces)
      .values([
        { name: "Workspace A repository test" },
        { name: "Workspace B repository test" }
      ])
      .returning({
        id: workspaces.id
      });

    workspaceIds.push(...createdWorkspaces.map((item) => item.id));

    const workspaceA = createdWorkspaces[0];
    const workspaceB = createdWorkspaces[1];

    if (!workspaceA || !workspaceB) {
      throw new Error("Failed to create test workspaces");
    }

    workspaceAId = workspaceA.id;
    workspaceBId = workspaceB.id;

    // Create one endpoint inside each workspace.
    const createdEndpoints = await db
      .insert(monitoredEndpoints)
      .values([
        {
          workspaceId: workspaceAId,
          name: endpointAName,
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 60,
          enabled: true
        },
        {
          workspaceId: workspaceBId,
          name: endpointBName,
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 60,
          enabled: true
        }
      ])
      .returning({
        id: monitoredEndpoints.id
      });

    endpointIds.push(...createdEndpoints.map((item) => item.id));

    const endpointA = createdEndpoints[0];
    const endpointB = createdEndpoints[1];

    if (!endpointA || !endpointB) {
      throw new Error("Failed to create test endpoints");
    }

    endpointAId = endpointA.id;
    endpointBId = endpointB.id;
  });

  afterAll(async () => {
    try {
      if (databaseReady) {
        // Health-check results reference endpoints.
        if (endpointIds.length > 0) {
          await db
            .delete(healthCheckResults)
            .where(inArray(healthCheckResults.endpointId, endpointIds));

          await db
            .delete(monitoredEndpoints)
            .where(inArray(monitoredEndpoints.id, endpointIds));
        }

        // Workspaces are removed only after their endpoints.
        if (workspaceIds.length > 0) {
          await db
            .delete(workspaces)
            .where(inArray(workspaces.id, workspaceIds));
        }
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Listing isolation
  // ---------------------------------------------------------------------------

  it("lists only endpoints belonging to the requested workspace", async () => {
    const endpointsA =
      await repository.listForWorkspace(workspaceAId);

    const endpointsB =
      await repository.listForWorkspace(workspaceBId);

    expect(endpointsA.map((item) => item.id)).toContain(endpointAId);
    expect(endpointsA.map((item) => item.id)).not.toContain(endpointBId);

    expect(endpointsB.map((item) => item.id)).toContain(endpointBId);
    expect(endpointsB.map((item) => item.id)).not.toContain(endpointAId);
  });

  // ---------------------------------------------------------------------------
  // Read isolation
  // ---------------------------------------------------------------------------

  it("does not return another workspace's endpoint", async () => {
    const ownEndpoint = await repository.findByIdForWorkspace(
      endpointAId,
      workspaceAId
    );

    const foreignEndpoint = await repository.findByIdForWorkspace(
      endpointBId,
      workspaceAId
    );

    expect(ownEndpoint?.id).toBe(endpointAId);
    expect(foreignEndpoint).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Update isolation
  // ---------------------------------------------------------------------------

  it("does not update an endpoint belonging to another workspace", async () => {
    const updateResult = await repository.updateForWorkspace(
      endpointBId,
      workspaceAId,
      {
        name: "Unauthorized modification"
      }
    );

    expect(updateResult).toBeNull();

    // Verify that the actual foreign endpoint remains unchanged.
    const originalEndpoint =
      await repository.findByIdForWorkspace(
        endpointBId,
        workspaceBId
      );

    expect(originalEndpoint?.name).toBe(endpointBName);
  });

  // ---------------------------------------------------------------------------
  // Disable isolation
  // ---------------------------------------------------------------------------

  it("does not disable an endpoint belonging to another workspace", async () => {
    const disableResult = await repository.disableForWorkspace(
      endpointBId,
      workspaceAId
    );

    expect(disableResult).toBeNull();

    const foreignEndpoint =
      await repository.findByIdForWorkspace(
        endpointBId,
        workspaceBId
      );

    expect(foreignEndpoint?.enabled).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Authorized modification
  // ---------------------------------------------------------------------------

  it("allows a workspace to update and disable its own endpoint", async () => {
    const updateResult = await repository.updateForWorkspace(
      endpointAId,
      workspaceAId,
      {
        name: "Updated Workspace A endpoint"
      }
    );

    expect(updateResult?.name).toBe("Updated Workspace A endpoint");

    const disableResult = await repository.disableForWorkspace(
      endpointAId,
      workspaceAId
    );

    expect(disableResult?.enabled).toBe(false);

    // Confirm Workspace B was not affected.
    const unaffectedEndpoint =
      await repository.findByIdForWorkspace(
        endpointBId,
        workspaceBId
      );

    expect(unaffectedEndpoint?.enabled).toBe(true);
    expect(unaffectedEndpoint?.name).toBe(endpointBName);
  });

  it("limits active endpoints, even for simultaneous requests", async () => {
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: "Endpoint limit test" })
      .returning({ id: workspaces.id });
    const workspaceId = workspace!.id;
    workspaceIds.push(workspaceId);

    const create = async () => {
      const endpoint = await repository.createForWorkspace({
        workspaceId,
        name: "Limit test",
        url: `https://${randomUUID()}.example.invalid/`,
        intervalSeconds: 3600
      });
      endpointIds.push(endpoint.id);
      return endpoint;
    };

    const results = await Promise.allSettled(
      Array.from({ length: MAX_ACTIVE_ENDPOINTS + 3 }, create)
    );
    const created = results.filter((result) => result.status === "fulfilled");
    const refused = results.filter((result) => result.status === "rejected");

    expect(created).toHaveLength(MAX_ACTIVE_ENDPOINTS);
    expect(
      refused.every(({ reason }) => reason instanceof EndpointLimitError)
    ).toBe(true);

    // Pausing one makes room, and then the paused one has to wait.
    const paused = created[0]!.value;
    await repository.disableForWorkspace(paused.id, workspaceId);
    await create();
    await expect(
      repository.updateForWorkspace(paused.id, workspaceId, { enabled: true })
    ).rejects.toBeInstanceOf(EndpointLimitError);

    // Other changes still work at the limit.
    const active = created[1]!.value;
    const renamed = await repository.updateForWorkspace(
      active.id,
      workspaceId,
      { name: "Renamed", enabled: true }
    );
    expect(renamed?.name).toBe("Renamed");
  });
});
