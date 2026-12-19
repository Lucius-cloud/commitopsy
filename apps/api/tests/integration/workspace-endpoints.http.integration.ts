
import "dotenv/config";

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import express from "express";
import request from "supertest";

import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";

import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../../src/db/client.js";

import * as schema from "../../src/db/schema.js";

import {
  user,
  workspaces,
  workspaceMembers,
  monitoredEndpoints
} from "../../src/db/schema.js";

import {
  DrizzleGithubEventRepository
} from "../../src/db/event-repository.js";

import {
  DrizzleWorkspaceEndpointRepository
} from "../../src/db/workspace-endpoint-repository.js";

import {
  createWorkspaceEndpointsRouter
} from "../../src/routes/workspace-endpoints.js";

// -----------------------------------------------------------------------------
// Deterministic DNS for endpoint-registration integration tests.
//
// This does not bypass URL parsing or IP safety checks. It supplies a
// predictable public DNS answer without depending on external DNS availability.
// -----------------------------------------------------------------------------

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn().mockResolvedValue([
    { address: "8.8.8.8", family: 4 }
  ])
}));

// -----------------------------------------------------------------------------
// Database safety
// -----------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const parsedDatabaseUrl = new URL(databaseUrl);
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

if (
  !localHosts.has(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "HTTP integration tests may only use the local commitopsy_dev database"
  );
}

// -----------------------------------------------------------------------------
// Test-only Better Auth instance
// -----------------------------------------------------------------------------

const testAuth = betterAuth({
  appName: "Commitopsy Integration Tests",
  baseURL: "http://localhost:4000",
  secret: "commitopsy-integration-test-secret-32chars",

  database: drizzleAdapter(db, {
    provider: "pg"
  }),

  plugins: [
    testUtils()
  ]
});

type TestHelpers = Awaited<typeof testAuth.$context>["test"];

let testHelpers: TestHelpers;

// -----------------------------------------------------------------------------
// Repositories and HTTP application
// -----------------------------------------------------------------------------

const githubEventRepository =
  new DrizzleGithubEventRepository(db);

const endpointRepository =
  new DrizzleWorkspaceEndpointRepository(db);

const app = express();

app.use(express.json({ limit: "100kb" }));

app.use(
  "/api/workspaces/:workspaceId/endpoints",
  createWorkspaceEndpointsRouter({
    auth: testAuth as unknown as typeof import("../../src/auth.js").auth,
    repository: endpointRepository
  })
);

// -----------------------------------------------------------------------------
// Test fixtures
// -----------------------------------------------------------------------------

let databaseReady = false;

const testUserIds: string[] = [];
const testWorkspaceIds: string[] = [];
const testEndpointIds: number[] = [];

let ownerAId: string;
let memberAId: string;
let ownerBId: string;

let workspaceAId: string;
let workspaceBId: string;

let endpointAId: number;
let endpointBId: number;

let ownerACookie: string;
let memberACookie: string;
let ownerBCookie: string;

function getCookieHeader(headers: Headers): string {
  const cookie = headers.get("cookie");

  if (!cookie) {
    throw new Error("Better Auth test session did not produce a cookie");
  }

  return cookie;
}

async function createTestUser(name: string): Promise<string> {
  const created = await testHelpers.saveUser(
    testHelpers.createUser({
      name,
      email: `${randomUUID()}@example.invalid`,
      emailVerified: true
    })
  );

  testUserIds.push(created.id);

  return created.id;
}

async function createTestSession(userId: string): Promise<string> {
  const result = await testHelpers.login({ userId });

  return getCookieHeader(result.headers);
}

function workspaceEndpointsPath(workspaceId: string): string {
  return `/api/workspaces/${workspaceId}/endpoints`;
}

// -----------------------------------------------------------------------------
// HTTP integration tests
// -----------------------------------------------------------------------------

describe("Workspace endpoint HTTP authorization integration", () => {
  beforeAll(async () => {
    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM workspace_members LIMIT 0");
    await pool.query("SELECT 1 FROM monitored_endpoints LIMIT 0");

    databaseReady = true;

    const context = await testAuth.$context;
    testHelpers = context.test;

    // Create three test users.
    ownerAId = await createTestUser("Workspace A Owner");
    memberAId = await createTestUser("Workspace A Member");
    ownerBId = await createTestUser("Workspace B Owner");

    // Create two independent workspaces.
    const createdWorkspaces = await db
      .insert(workspaces)
      .values([
        {
          name: "HTTP Integration Workspace A",
          personalOwnerUserId: ownerAId
        },
        {
          name: "HTTP Integration Workspace B",
          personalOwnerUserId: ownerBId
        }
      ])
      .returning({
        id: workspaces.id
      });

    testWorkspaceIds.push(
      ...createdWorkspaces.map((item) => item.id)
    );

    const workspaceA = createdWorkspaces[0];
    const workspaceB = createdWorkspaces[1];

    if (!workspaceA || !workspaceB) {
      throw new Error("Failed to create HTTP integration workspaces");
    }

    workspaceAId = workspaceA.id;
    workspaceBId = workspaceB.id;

    // Create memberships with different roles.
    await db.insert(workspaceMembers).values([
      {
        workspaceId: workspaceAId,
        userId: ownerAId,
        role: "owner"
      },
      {
        workspaceId: workspaceAId,
        userId: memberAId,
        role: "member"
      },
      {
        workspaceId: workspaceBId,
        userId: ownerBId,
        role: "owner"
      }
    ]);

    // Create an endpoint in each workspace.
    const createdEndpoints = await db
      .insert(monitoredEndpoints)
      .values([
        {
          workspaceId: workspaceAId,
          name: "Workspace A Endpoint",
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 60
        },
        {
          workspaceId: workspaceBId,
          name: "Workspace B Endpoint",
          url: `https://${randomUUID()}.example.invalid/health`,
          intervalSeconds: 60
        }
      ])
      .returning({
        id: monitoredEndpoints.id
      });

    testEndpointIds.push(
      ...createdEndpoints.map((item) => item.id)
    );

    const endpointA = createdEndpoints[0];
    const endpointB = createdEndpoints[1];

    if (!endpointA || !endpointB) {
      throw new Error("Failed to create HTTP integration endpoints");
    }

    endpointAId = endpointA.id;
    endpointBId = endpointB.id;

    // Create real Better Auth session cookies for each test user.
    ownerACookie = await createTestSession(ownerAId);
    memberACookie = await createTestSession(memberAId);
    ownerBCookie = await createTestSession(ownerBId);

    // Ensure the test-only auth session resolves against the same database.
    const verifiedSession = await testAuth.api.getSession({
      headers: new Headers({
        cookie: ownerACookie
      })
    });

    expect(verifiedSession?.user.id).toBe(ownerAId);
  });

  afterAll(async () => {
    try {
      if (databaseReady) {
        if (testEndpointIds.length > 0) {
          await db
            .delete(monitoredEndpoints)
            .where(inArray(monitoredEndpoints.id, testEndpointIds));
        }

        if (testWorkspaceIds.length > 0) {
          await db
            .delete(workspaceMembers)
            .where(
              inArray(
                workspaceMembers.workspaceId,
                testWorkspaceIds
              )
            );

          await db
            .delete(workspaces)
            .where(inArray(workspaces.id, testWorkspaceIds));
        }

        for (const userId of testUserIds) {
          await testHelpers.deleteUser(userId);
        }
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Authentication
  // ---------------------------------------------------------------------------

  it("rejects unauthenticated requests", async () => {
    const response = await request(app)
      .get(workspaceEndpointsPath(workspaceAId));

    expect(response.status).toBe(401);

    expect(response.body).toEqual({
      error: "unauthorized"
    });
  });

  // ---------------------------------------------------------------------------
  // Workspace membership
  // ---------------------------------------------------------------------------

  it("rejects an authenticated user who is not a workspace member", async () => {
    const response = await request(app)
      .get(workspaceEndpointsPath(workspaceAId))
      .set("Cookie", ownerBCookie);

    expect(response.status).toBe(404);

    expect(response.body).toEqual({
      error: "workspace_not_found"
    });
  });

  // ---------------------------------------------------------------------------
  // Workspace listing and isolation
  // ---------------------------------------------------------------------------

  it("allows a member to list only their workspace endpoints", async () => {
    const response = await request(app)
      .get(workspaceEndpointsPath(workspaceAId))
      .set("Cookie", memberACookie);

    expect(response.status).toBe(200);

    const returnedIds = response.body.endpoints.map(
      (endpoint: { id: number }) => endpoint.id
    );

    expect(returnedIds).toContain(endpointAId);
    expect(returnedIds).not.toContain(endpointBId);
  });

  it("does not expose another workspace's endpoint by ID", async () => {
    const response = await request(app)
      .get(`${workspaceEndpointsPath(workspaceAId)}/${endpointBId}`)
      .set("Cookie", ownerACookie);

    expect(response.status).toBe(404);
  });

  // ---------------------------------------------------------------------------
  // Role authorization
  // ---------------------------------------------------------------------------

  it("allows members to read endpoints", async () => {
    const response = await request(app)
      .get(`${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`)
      .set("Cookie", memberACookie);

    expect(response.status).toBe(200);
    expect(response.body.endpoint.id).toBe(endpointAId);
  });

  it("prevents members from creating endpoints", async () => {
    const response = await request(app)
      .post(workspaceEndpointsPath(workspaceAId))
      .set("Cookie", memberACookie)
      .send({
        name: "Member-created endpoint",
        url: "https://example.com/health",
        intervalSeconds: 60
      });

    expect(response.status).toBe(403);

    expect(response.body).toEqual({
      error: "insufficient_workspace_permissions"
    });
  });

  // ---------------------------------------------------------------------------
  // Endpoint creation
  // ---------------------------------------------------------------------------

  it("allows an owner to create an SSRF-validated endpoint in their workspace", async () => {
    const response = await request(app)
      .post(workspaceEndpointsPath(workspaceAId))
      .set("Cookie", ownerACookie)
      .send({
        name: "New workspace A endpoint",
        url: "https://example.com/health",
        intervalSeconds: 60
      });

    expect(response.status).toBe(201);

    expect(response.body.endpoint).toMatchObject({
      workspaceId: workspaceAId,
      name: "New workspace A endpoint",
      url: "https://example.com/health",
      intervalSeconds: 60,
      enabled: true
    });

    testEndpointIds.push(response.body.endpoint.id);
  });

  it("does not accept a workspace ID supplied in the request body", async () => {
    const response = await request(app)
      .post(workspaceEndpointsPath(workspaceAId))
      .set("Cookie", ownerACookie)
      .send({
        name: "Workspace spoof attempt",
        url: "https://example.com/spoof",
        intervalSeconds: 60,
        workspaceId: workspaceBId
      });

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "invalid_endpoint_input"
    });
  });

  it("rejects local addresses during endpoint registration", async () => {
    const response = await request(app)
      .post(workspaceEndpointsPath(workspaceAId))
      .set("Cookie", ownerACookie)
      .send({
        name: "Unsafe local endpoint",
        url: "https://localhost/health",
        intervalSeconds: 60
      });

    expect(response.status).toBe(422);

    expect(response.body).toEqual({
      error: "blocked_address"
    });
  });

  // ---------------------------------------------------------------------------
  // Endpoint updates
  // ---------------------------------------------------------------------------

  it("allows an owner to update their own endpoint", async () => {
    const response = await request(app)
      .patch(
        `${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`
      )
      .set("Cookie", ownerACookie)
      .send({
        name: "Workspace A Updated Endpoint"
      });

    expect(response.status).toBe(200);

    expect(response.body.endpoint).toMatchObject({
      id: endpointAId,
      workspaceId: workspaceAId,
      name: "Workspace A Updated Endpoint"
    });
  });

  it("rejects a member attempting to update an endpoint", async () => {
    const response = await request(app)
      .patch(
        `${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`
      )
      .set("Cookie", memberACookie)
      .send({
        name: "Unauthorized update"
      });

    expect(response.status).toBe(403);
  });

  it("does not update another workspace's endpoint", async () => {
    const response = await request(app)
      .patch(
        `${workspaceEndpointsPath(workspaceAId)}/${endpointBId}`
      )
      .set("Cookie", ownerACookie)
      .send({
        name: "Cross-workspace modification"
      });

    expect(response.status).toBe(404);
  });

  // ---------------------------------------------------------------------------
  // Endpoint disabling
  // ---------------------------------------------------------------------------

  it("allows an owner to disable their endpoint without deleting it", async () => {
    const response = await request(app)
      .delete(
        `${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`
      )
      .set("Cookie", ownerACookie);

    expect(response.status).toBe(200);

    expect(response.body.endpoint).toMatchObject({
      id: endpointAId,
      enabled: false
    });
  });

  it("does not disable another workspace's endpoint", async () => {
    const response = await request(app)
      .delete(
        `${workspaceEndpointsPath(workspaceAId)}/${endpointBId}`
      )
      .set("Cookie", ownerACookie);

    expect(response.status).toBe(404);

    const foreignEndpoint =
      await endpointRepository.findByIdForWorkspace(
        endpointBId,
        workspaceBId
      );

    expect(foreignEndpoint?.enabled).toBe(true);
  });
});
