import "dotenv/config";

import { randomUUID } from "node:crypto";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest";

import express from "express";
import request from "supertest";

import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";

import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../../src/db/client.js";

import {
  workspaces,
  workspaceMembers,
  monitoredEndpoints,
  endpointDeploymentSources,
  githubAppInstallations,
  githubAppRepositories,
  healthCheckResults
} from "../../src/db/schema.js";

import {
  DrizzleWorkspaceRepository
} from "../../src/db/workspace-repository.js";

import {
  DrizzleWorkspaceEndpointRepository,
  EndpointLimitError
} from "../../src/db/workspace-endpoint-repository.js";

import {
  DrizzleGithubAppRepositorySyncRepository
} from "../../src/db/github-app-repository-sync-repository.js";

import {
  GithubAppInstallationClientError,
  type GithubAppInstallationClient,
  type GithubAppWorkflow
} from "../../src/github/github-app-installation-client.js";

import {
  GithubAppRepositorySyncService
} from "../../src/github/github-app-repository-sync-service.js";

import {
  createWorkspaceEndpointsRouter
} from "../../src/routes/workspace-endpoints.js";

import {
  createApp,
  type AppDependencies
} from "../../src/app.js";

// -----------------------------------------------------------------------------
// Deterministic DNS for endpoint-registration integration tests.
//
// This does not bypass URL parsing or IP safety checks. It supplies a
// predictable public DNS answer without depending on external DNS availability.
// -----------------------------------------------------------------------------

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn().mockResolvedValue([
    {
      address: "8.8.8.8",
      family: 4
    }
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

type TestHelpers =
  Awaited<typeof testAuth.$context>["test"];

let testHelpers: TestHelpers;

// -----------------------------------------------------------------------------
// Repository and HTTP application
// -----------------------------------------------------------------------------

const endpointRepository =
  new DrizzleWorkspaceEndpointRepository(db);

// Only the GitHub HTTP client is replaced. Installation ownership and
// repository availability are still verified against PostgreSQL.
const listGithubWorkflows =
  vi.fn<GithubAppInstallationClient["listRepositoryWorkflows"]>();

const workflowDiscovery = new GithubAppRepositorySyncService(
  {
    listRepositoryWorkflows: listGithubWorkflows
  } as unknown as GithubAppInstallationClient,
  new DrizzleGithubAppRepositorySyncRepository(db)
);

function makeWorkflow(
  id: string,
  file: string,
  state = "active"
): GithubAppWorkflow {
  return {
    id,
    name: file,
    path: `.github/workflows/${file}`,
    state,
    htmlUrl: `https://github.com/example/service/actions/workflows/${file}`
  };
}

const deployWorkflow = makeWorkflow("2001", "deploy.yml");
const releaseWorkflow = makeWorkflow("2002", "release.yml");
const disabledWorkflow = makeWorkflow(
  "2003",
  "old-deploy.yml",
  "disabled_manually"
);

function createTestApp() {
  const testApp = express();

  testApp.use(
    express.json({
      limit: "100kb"
    })
  );

  testApp.use(
    "/api/workspaces/:workspaceId/endpoints",
    createWorkspaceEndpointsRouter({
      auth: testAuth as unknown as
        typeof import("../../src/auth.js").auth,

      repository: endpointRepository,
      workflowDiscovery
    })
  );

  return testApp;
}

const app = createTestApp();

// -----------------------------------------------------------------------------
// Test fixtures
// -----------------------------------------------------------------------------

let databaseReady = false;

const testUserIds: string[] = [];
const testWorkspaceIds: string[] = [];
const testEndpointIds: number[] = [];
const testInstallationRecordIds: string[] = [];

let ownerAId: string;
let memberAId: string;
let ownerBId: string;

let workspaceAId: string;
let workspaceBId: string;

let endpointAId: number;
let endpointBId: number;

let endpointAHealthCheckIds: number[] = [];

let ownerACookie: string;
let memberACookie: string;
let ownerBCookie: string;

let githubIdCounter = 0;

interface DeploymentSourceHttpFixture {
  installationId: string;
  repositoryId: string;
  repositoryFullName: string;
}

let deploymentSourceFixtureA: DeploymentSourceHttpFixture;
let deploymentSourceFixtureB: DeploymentSourceHttpFixture;

// -----------------------------------------------------------------------------
// GitHub fixture identifiers
// -----------------------------------------------------------------------------

/**
 * Generates valid, unique numeric GitHub IDs for test fixtures.
 */
function nextGithubId(): string {
  githubIdCounter += 1;

  return (
    BigInt(Date.now()) * 1000n +
    BigInt(githubIdCounter)
  ).toString();
}

// -----------------------------------------------------------------------------
// Better Auth test helpers
// -----------------------------------------------------------------------------

function getCookieHeader(headers: Headers): string {
  const cookie = headers.get("cookie");

  if (!cookie) {
    throw new Error(
      "Better Auth test session did not produce a cookie"
    );
  }

  return cookie;
}

async function createTestUser(
  name: string
): Promise<string> {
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

async function createTestSession(
  userId: string
): Promise<string> {
  const result = await testHelpers.login({
    userId
  });

  return getCookieHeader(result.headers);
}

// -----------------------------------------------------------------------------
// GitHub App installation and repository fixtures
// -----------------------------------------------------------------------------

/**
 * Creates a real synchronized GitHub App installation and repository
 * catalogue entry for HTTP deployment-source tests.
 *
 * The fixture follows the same schema constraints as production records.
 */
async function createDeploymentSourceHttpFixture(
  workspaceId: string,
  label: string
): Promise<DeploymentSourceHttpFixture> {
  const now = new Date();

  const installationId = nextGithubId();
  const accountId = nextGithubId();

  const accountLogin = `commitopsy-${label}-org`;

  const [installation] = await db
    .insert(githubAppInstallations)
    .values({
      workspaceId,

      installationId,

      accountId,

      accountLogin,

      accountType: "Organization",

      repositorySelection: "selected",

      permissions: {
        contents: "read",
        metadata: "read"
      },

      events: [
        "deployment",
        "deployment_status"
      ],

      status: "active",

      githubCreatedAt: now,

      repositorySyncGeneration: 1,

      repositoriesSyncedAt: now,

      updatedAt: now
    })
    .returning({
      id: githubAppInstallations.id
    });

  if (!installation) {
    throw new Error(
      "Failed to create HTTP deployment-source installation"
    );
  }

  testInstallationRecordIds.push(
    installation.id
  );

  const repositoryId = nextGithubId();

  const repositoryName = `${label}-service`;

  const repositoryFullName =
    `${accountLogin}/${repositoryName}`;

  const [repository] = await db
    .insert(githubAppRepositories)
    .values({
      installationRecordId: installation.id,

      repositoryId,

      name: repositoryName,

      fullName: repositoryFullName,

      ownerId: accountId,

      ownerLogin: accountLogin,

      visibility: "private",

      isPrivate: true,

      htmlUrl: `https://github.com/${repositoryFullName}`,

      defaultBranch: "main",

      archived: false,

      disabled: false,

      githubCreatedAt: now,

      githubUpdatedAt: now,

      lastSeenSyncGeneration: 1,

      removedAt: null,

      updatedAt: now
    })
    .returning({
      id: githubAppRepositories.id
    });

  if (!repository) {
    throw new Error(
      "Failed to create HTTP deployment-source repository"
    );
  }

  return {
    installationId,
    repositoryId,
    repositoryFullName
  };
}

// -----------------------------------------------------------------------------
// HTTP path helpers
// -----------------------------------------------------------------------------

function workspaceEndpointsPath(
  workspaceId: string
): string {
  return (
    `/api/workspaces/${workspaceId}/endpoints`
  );
}

function endpointHealthHistoryPath(
  workspaceId: string,
  endpointId: number | string
): string {
  return (
    `${workspaceEndpointsPath(workspaceId)}` +
    `/${endpointId}/health-history`
  );
}

/**
 * Creates a Workspace A endpoint so that each workflow test
 * starts with an empty deployment-source history.
 */
async function createWorkflowTestEndpoint() {
  const [endpoint] = await db
    .insert(monitoredEndpoints)
    .values({
      workspaceId: workspaceAId,
      name: "Production Workflow Endpoint",
      url: `https://${randomUUID()}.example.invalid/health`,
      intervalSeconds: 60
    })
    .returning({
      id: monitoredEndpoints.id
    });

  if (!endpoint) {
    throw new Error("Failed to create workflow test endpoint");
  }

  testEndpointIds.push(endpoint.id);

  const path =
    `${workspaceEndpointsPath(workspaceAId)}/${endpoint.id}`;

  return {
    endpointId: endpoint.id,

    configure: (
      body: Record<string, unknown> = {},
      target: Parameters<typeof request>[0] = app
    ) =>
      request(target)
        .put(`${path}/deployment-source`)
        .set("Cookie", ownerACookie)
        .send({
          installationId: deploymentSourceFixtureA.installationId,
          repositoryId: deploymentSourceFixtureA.repositoryId,
          environment: "production",
          productionWorkflowId: deployWorkflow.id,
          ...body
        }),

    // Read as a non-admin member through the public API.
    history: async () => {
      const response = await request(app)
        .get(`${path}/deployment-sources`)
        .set("Cookie", memberACookie);

      expect(response.status).toBe(200);

      return response.body.deploymentSources;
    }
  };
}

// -----------------------------------------------------------------------------
// PostgreSQL HTTP integration tests
// -----------------------------------------------------------------------------

describe(
  "Workspace endpoint HTTP authorization integration",
  () => {
    beforeEach(() => {
      listGithubWorkflows.mockReset();

      listGithubWorkflows.mockResolvedValue([
        deployWorkflow,
        releaseWorkflow,
        disabledWorkflow
      ]);
    });

    beforeAll(async () => {
      // -----------------------------------------------------------------------
      // Verify required migrated tables.
      // -----------------------------------------------------------------------

      await pool.query('SELECT 1 FROM "user" LIMIT 0');

      await pool.query(
        "SELECT 1 FROM workspaces LIMIT 0"
      );

      await pool.query(
        "SELECT 1 FROM workspace_members LIMIT 0"
      );

      await pool.query(
        "SELECT 1 FROM monitored_endpoints LIMIT 0"
      );

      await pool.query(
        "SELECT 1 FROM health_check_results LIMIT 0"
      );

      await pool.query(
        "SELECT 1 FROM github_app_installations LIMIT 0"
      );

      await pool.query(
        "SELECT 1 FROM github_app_repositories LIMIT 0"
      );

      databaseReady = true;

      // -----------------------------------------------------------------------
      // Initialize Better Auth test helpers.
      // -----------------------------------------------------------------------

      const context = await testAuth.$context;

      testHelpers = context.test;

      // -----------------------------------------------------------------------
      // Create test users.
      // -----------------------------------------------------------------------

      ownerAId = await createTestUser(
        "Workspace A Owner"
      );

      memberAId = await createTestUser(
        "Workspace A Member"
      );

      ownerBId = await createTestUser(
        "Workspace B Owner"
      );

      // -----------------------------------------------------------------------
      // Create two independent workspaces.
      // -----------------------------------------------------------------------

      const createdWorkspaces = await db
        .insert(workspaces)
        .values([
          {
            name: `HTTP Integration Workspace A ${randomUUID()}`,

            personalOwnerUserId: ownerAId
          },
          {
            name: `HTTP Integration Workspace B ${randomUUID()}`,

            personalOwnerUserId: ownerBId
          }
        ])
        .returning({
          id: workspaces.id
        });

      testWorkspaceIds.push(
        ...createdWorkspaces.map(
          (item) => item.id
        )
      );

      const workspaceA = createdWorkspaces[0];

      const workspaceB = createdWorkspaces[1];

      if (!workspaceA || !workspaceB) {
        throw new Error(
          "Failed to create HTTP integration workspaces"
        );
      }

      workspaceAId = workspaceA.id;

      workspaceBId = workspaceB.id;

      // -----------------------------------------------------------------------
      // Create workspace memberships with different roles.
      // -----------------------------------------------------------------------

      await db
        .insert(workspaceMembers)
        .values([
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

      // -----------------------------------------------------------------------
      // Create one monitored endpoint in each workspace.
      // -----------------------------------------------------------------------

      const createdEndpoints = await db
        .insert(monitoredEndpoints)
        .values([
          {
            workspaceId: workspaceAId,

            name: "Workspace A Endpoint",

            url:
              `https://${randomUUID()}.example.invalid/health`,

            intervalSeconds: 60
          },
          {
            workspaceId: workspaceBId,

            name: "Workspace B Endpoint",

            url:
              `https://${randomUUID()}.example.invalid/health`,

            intervalSeconds: 60
          }
        ])
        .returning({
          id: monitoredEndpoints.id
        });

      testEndpointIds.push(
        ...createdEndpoints.map(
          (item) => item.id
        )
      );

      const endpointA = createdEndpoints[0];

      const endpointB = createdEndpoints[1];

      if (!endpointA || !endpointB) {
        throw new Error(
          "Failed to create HTTP integration endpoints"
        );
      }

      endpointAId = endpointA.id;

      endpointBId = endpointB.id;

      // -----------------------------------------------------------------------
      // Create deterministic health-history fixtures for Workspace A.
      //
      // Three observations are inserted in chronological order.
      // The API returns them newest first.
      // -----------------------------------------------------------------------

      const historyBaseTime = Date.now();

      const createdHealthChecks = await db
        .insert(healthCheckResults)
        .values([
          {
            endpointId: endpointAId,

            checkedAt: new Date(
              historyBaseTime - 120_000
            ),

            outcome: "healthy",

            httpStatus: 200,

            latencyMs: 30,

            failureCode: null
          },
          {
            endpointId: endpointAId,

            checkedAt: new Date(
              historyBaseTime - 60_000
            ),

            outcome: "unhealthy",

            httpStatus: 503,

            latencyMs: 45,

            failureCode: "http_error"
          },
          {
            endpointId: endpointAId,

            checkedAt: new Date(
              historyBaseTime
            ),

            outcome: "healthy",

            httpStatus: 204,

            latencyMs: 20,

            failureCode: null
          }
        ])
        .returning({
          id: healthCheckResults.id,

          checkedAt: healthCheckResults.checkedAt
        });

      // Sort by timestamp instead of relying on RETURNING row order.
      const chronologicalHealthChecks = [
        ...createdHealthChecks
      ].sort(
        (left, right) =>
          left.checkedAt.getTime() -
            right.checkedAt.getTime() ||
          left.id - right.id
      );

      endpointAHealthCheckIds =
        chronologicalHealthChecks.map(
          (result) => result.id
        );

      if (endpointAHealthCheckIds.length !== 3) {
        throw new Error(
          "Failed to create health-history integration fixtures"
        );
      }

      // -----------------------------------------------------------------------
      // Create synchronized GitHub App repository fixtures.
      // -----------------------------------------------------------------------

      deploymentSourceFixtureA =
        await createDeploymentSourceHttpFixture(
          workspaceAId,
          "workspace-a"
        );

      deploymentSourceFixtureB =
        await createDeploymentSourceHttpFixture(
          workspaceBId,
          "workspace-b"
        );

      // -----------------------------------------------------------------------
      // Create real Better Auth session cookies.
      // -----------------------------------------------------------------------

      ownerACookie = await createTestSession(
        ownerAId
      );

      memberACookie = await createTestSession(
        memberAId
      );

      ownerBCookie = await createTestSession(
        ownerBId
      );

      // -----------------------------------------------------------------------
      // Verify the test-only auth session against the database.
      // -----------------------------------------------------------------------

      const verifiedSession =
        await testAuth.api.getSession({
          headers: new Headers({
            cookie: ownerACookie
          })
        });

      expect(
        verifiedSession?.user.id
      ).toBe(ownerAId);
    });

    // -------------------------------------------------------------------------
    // Teardown
    // -----------------------------------------------------------------------------

    afterAll(async () => {
      try {
        if (databaseReady) {
          // -------------------------------------------------------------------
          // 1. Delete health-check history before deleting endpoints.
          //
          // Health-check results reference monitored endpoints.
          // -------------------------------------------------------------------

          if (testEndpointIds.length > 0) {
            await db
              .delete(healthCheckResults)
              .where(
                inArray(
                  healthCheckResults.endpointId,
                  testEndpointIds
                )
              );

            // -----------------------------------------------------------------
            // 2. Delete endpoints.
            //
            // Deployment-source history is removed through the endpoint's
            // existing ON DELETE CASCADE relationship.
            // -----------------------------------------------------------------

            await db
              .delete(monitoredEndpoints)
              .where(
                inArray(
                  monitoredEndpoints.id,
                  testEndpointIds
                )
              );
          }

          // -------------------------------------------------------------------
          // 3. Delete synchronized repository records.
          //
          // Repository records reference installations with ON DELETE RESTRICT.
          // -------------------------------------------------------------------

          if (testInstallationRecordIds.length > 0) {
            await db
              .delete(githubAppRepositories)
              .where(
                inArray(
                  githubAppRepositories.installationRecordId,
                  testInstallationRecordIds
                )
              );

            // -----------------------------------------------------------------
            // 4. Delete GitHub App installations.
            // -----------------------------------------------------------------

            await db
              .delete(githubAppInstallations)
              .where(
                inArray(
                  githubAppInstallations.id,
                  testInstallationRecordIds
                )
              );
          }

          // -------------------------------------------------------------------
          // 5. Delete workspace memberships and workspaces.
          // -------------------------------------------------------------------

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
              .where(
                inArray(
                  workspaces.id,
                  testWorkspaceIds
                )
              );
          }

          // -------------------------------------------------------------------
          // 6. Delete test users.
          // -------------------------------------------------------------------

          for (const userId of testUserIds) {
            await testHelpers.deleteUser(userId);
          }
        }
      } finally {
        await pool.end();
      }
    });

    // =========================================================================
    // Authentication
    // =========================================================================

    it(
      "rejects unauthenticated requests",
      async () => {
        const response = await request(app)
          .get(
            workspaceEndpointsPath(workspaceAId)
          );

        expect(response.status).toBe(401);

        expect(response.body).toEqual({
          error: "unauthorized"
        });
      }
    );

    // =========================================================================
    // Workspace membership
    // =========================================================================

    it(
      "rejects an authenticated user who is not a workspace member",
      async () => {
        const response = await request(app)
          .get(
            workspaceEndpointsPath(workspaceAId)
          )
          .set("Cookie", ownerBCookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "workspace_not_found"
        });
      }
    );

    // =========================================================================
    // Workspace endpoint listing and isolation
    // =========================================================================

    it(
      "allows a member to list only their workspace endpoints",
      async () => {
        const response = await request(app)
          .get(
            workspaceEndpointsPath(workspaceAId)
          )
          .set("Cookie", memberACookie);

        expect(response.status).toBe(200);

        const returnedIds = response.body.endpoints.map(
          (endpoint: { id: number }) => endpoint.id
        );

        expect(returnedIds).toContain(endpointAId);

        expect(returnedIds).not.toContain(endpointBId);
      }
    );

    it(
      "does not expose another workspace's endpoint by ID",
      async () => {
        const response = await request(app)
          .get(
            `${workspaceEndpointsPath(workspaceAId)}/${endpointBId}`
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(404);
      }
    );

    // =========================================================================
    // Endpoint read authorization
    // =========================================================================

    it(
      "allows members to read endpoints",
      async () => {
        const response = await request(app)
          .get(
            `${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`
          )
          .set("Cookie", memberACookie);

        expect(response.status).toBe(200);

        expect(
          response.body.endpoint.id
        ).toBe(endpointAId);
      }
    );

    // =========================================================================
    // Workspace discovery
    // =========================================================================

    it(
      "lists only the authenticated user's workspaces with their role",
      async () => {
        const workspaceApp = createApp({
          githubWebhookSecret: "integration-test-webhook-secret",
          eventRepository: {},
          auth: testAuth,
          workspaceEndpointRepository: endpointRepository,
          workspaceRepository: new DrizzleWorkspaceRepository(db)
        } as unknown as AppDependencies);

        const list = (cookie: string) =>
          request(workspaceApp)
            .get("/api/workspaces")
            .set("Cookie", cookie);

        const owner = await list(ownerACookie);
        const member = await list(memberACookie);
        const unauthenticated = await request(workspaceApp)
          .get("/api/workspaces");

        expect(owner.status).toBe(200);
        expect(owner.body).toEqual({
          workspaces: [
            {
              id: workspaceAId,
              name: expect.stringContaining("Workspace A"),
              role: "owner",
              isPersonal: true
            }
          ]
        });

        expect(member.body.workspaces).toEqual([
          expect.objectContaining({
            id: workspaceAId,
            role: "member",
            isPersonal: false
          })
        ]);

        expect(unauthenticated.status).toBe(401);
      }
    );

    // =========================================================================
    // Health-check history: authentication and authorization
    // =========================================================================

    it(
      "serves health history before any endpoint detail request",
      async () => {
        // A new application, so no earlier request can affect its routes.
        const response = await request(createTestApp())
          .get(
            endpointHealthHistoryPath(
              workspaceAId,
              endpointAId
            )
          )
          .set("Cookie", memberACookie);

        expect(response.status).toBe(200);
        expect(response.body.healthChecks).toHaveLength(3);
      }
    );

    it(
      "rejects unauthenticated health-history requests",
      async () => {
        const response = await request(app)
          .get(
            endpointHealthHistoryPath(
              workspaceAId,
              endpointAId
            )
          );

        expect(response.status).toBe(401);

        expect(response.body).toEqual({
          error: "unauthorized"
        });
      }
    );

    it(
      "does not expose another workspace's health history",
      async () => {
        const response = await request(app)
          .get(
            endpointHealthHistoryPath(
              workspaceBId,
              endpointAId
            )
          )
          .set("Cookie", ownerBCookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "endpoint_not_found"
        });
      }
    );

    it(
      "returns 404 for a health-history endpoint that does not exist",
      async () => {
        const response = await request(app)
          .get(
            endpointHealthHistoryPath(
              workspaceAId,
              Number.MAX_SAFE_INTEGER
            )
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "endpoint_not_found"
        });
      }
    );

    // =========================================================================
    // Health-check history: bounded cursor pagination
    // =========================================================================

    it(
      "returns health history with bounded cursor pagination",
      async () => {
        const path = endpointHealthHistoryPath(
          workspaceAId,
          endpointAId
        );

        // ---------------------------------------------------------------------
        // First page: newest two health-check observations.
        // ---------------------------------------------------------------------

        const firstPage = await request(app)
          .get(`${path}?limit=2`)
          .set("Cookie", memberACookie);

        expect(firstPage.status).toBe(200);

        expect(
          firstPage.body.healthChecks
        ).toHaveLength(2);

        expect(
          firstPage.body.healthChecks.map(
            (item: { id: number }) => item.id
          )
        ).toEqual([
          endpointAHealthCheckIds[2],
          endpointAHealthCheckIds[1]
        ]);

        expect(
          firstPage.body.healthChecks.map(
            (item: { outcome: string }) => item.outcome
          )
        ).toEqual([
          "healthy",
          "unhealthy"
        ]);

        expect(
          firstPage.body.healthChecks[0]
        ).toMatchObject({
          endpointId: endpointAId,

          httpStatus: 204,

          latencyMs: 20,

          failureCode: null
        });

        expect(firstPage.body.page).toEqual({
          limit: 2,

          hasMore: true,

          nextCursor: String(
            endpointAHealthCheckIds[1]
          )
        });

        // Verify newest-first timestamp ordering.
        const firstPageTimestamps =
          firstPage.body.healthChecks.map(
            (item: { checkedAt: string }) =>
              Date.parse(item.checkedAt)
          );

        expect(
          firstPageTimestamps[0]
        ).toBeGreaterThan(
          firstPageTimestamps[1]
        );

        // ---------------------------------------------------------------------
        // Second page: use the cursor returned by the first page.
        // ---------------------------------------------------------------------

        const secondPage = await request(app)
          .get(
            `${path}?limit=2&cursor=${firstPage.body.page.nextCursor}`
          )
          .set("Cookie", memberACookie);

        expect(secondPage.status).toBe(200);

        expect(
          secondPage.body.healthChecks
        ).toHaveLength(1);

        expect(
          secondPage.body.healthChecks[0].id
        ).toBe(endpointAHealthCheckIds[0]);

        expect(
          secondPage.body.healthChecks[0].outcome
        ).toBe("healthy");

        expect(secondPage.body.page).toEqual({
          limit: 2,

          hasMore: false,

          nextCursor: null
        });

        // ---------------------------------------------------------------------
        // Verify pagination contains neither gaps nor duplicates.
        // ---------------------------------------------------------------------

        const returnedIds = [
          ...firstPage.body.healthChecks.map(
            (item: { id: number }) => item.id
          ),
          ...secondPage.body.healthChecks.map(
            (item: { id: number }) => item.id
          )
        ];

        expect(returnedIds).toEqual(
          endpointAHealthCheckIds.slice().reverse()
        );
      }
    );

    // =========================================================================
    // Health-check history: query validation
    // =========================================================================

    it(
      "rejects invalid health-history pagination parameters",
      async () => {
        const path = endpointHealthHistoryPath(
          workspaceAId,
          endpointAId
        );

        for (const query of [
          "?limit=0",
          "?limit=101",
          "?limit=abc",
          "?cursor=invalid",
          "?cursor=0"
        ]) {
          const response = await request(app)
            .get(`${path}${query}`)
            .set("Cookie", ownerACookie);

          expect(response.status).toBe(400);

          expect(response.body).toEqual({
            error: "invalid_health_history_query"
          });
        }
      }
    );

    it(
      "rejects an invalid health-history endpoint ID",
      async () => {
        const response = await request(app)
          .get(
            endpointHealthHistoryPath(
              workspaceAId,
              "not-a-number"
            )
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(400);

        expect(response.body).toEqual({
          error: "invalid_endpoint_id"
        });
      }
    );

    // =========================================================================
    // Role authorization
    // =========================================================================

    it(
      "prevents members from creating endpoints",
      async () => {
        const response = await request(app)
          .post(
            workspaceEndpointsPath(workspaceAId)
          )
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
      }
    );

    // =========================================================================
    // Endpoint creation
    // =========================================================================

    it(
      "allows an owner to create an SSRF-validated endpoint in their workspace",
      async () => {
        const response = await request(app)
          .post(
            workspaceEndpointsPath(workspaceAId)
          )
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

        testEndpointIds.push(
          response.body.endpoint.id
        );
      }
    );

    it(
      "rejects an address the workspace already monitors",
      async () => {
        const create = (
          workspaceId: string,
          cookie: string
        ) =>
          request(app)
            .post(workspaceEndpointsPath(workspaceId))
            .set("Cookie", cookie)
            .send({
              name: "Duplicate address",

              url: "https://example.com/duplicate",

              intervalSeconds: 60
            });

        const first = await create(workspaceAId, ownerACookie);

        expect(first.status).toBe(201);

        testEndpointIds.push(first.body.endpoint.id);

        const second = await create(workspaceAId, ownerACookie);

        expect(second.status).toBe(409);

        expect(second.body).toEqual({
          error: "endpoint_already_exists"
        });

        // Another workspace may monitor the same address.
        const other = await create(workspaceBId, ownerBCookie);

        expect(other.status).toBe(201);

        testEndpointIds.push(other.body.endpoint.id);
      }
    );

    it(
      "does not accept a workspace ID supplied in the request body",
      async () => {
        const response = await request(app)
          .post(
            workspaceEndpointsPath(workspaceAId)
          )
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
      }
    );

    it(
      "rejects local addresses during endpoint registration",
      async () => {
        const response = await request(app)
          .post(
            workspaceEndpointsPath(workspaceAId)
          )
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
      }
    );

    // =========================================================================
    // Endpoint updates
    // =========================================================================

    it(
      "allows an owner to update their own endpoint",
      async () => {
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
      }
    );

    it("explains the endpoint limit", async () => {
      const limit = new EndpointLimitError();
      vi.spyOn(endpointRepository, "createForWorkspace")
        .mockRejectedValueOnce(limit);
      vi.spyOn(endpointRepository, "updateForWorkspace")
        .mockRejectedValueOnce(limit);

      const path = workspaceEndpointsPath(workspaceAId);
      const responses = [
        await request(app)
          .post(path)
          .set("Cookie", ownerACookie)
          .send({ name: "Limit", url: "https://limit.example.com/" }),
        await request(app)
          .patch(`${path}/${endpointAId}`)
          .set("Cookie", ownerACookie)
          .send({ enabled: true })
      ];

      for (const response of responses) {
        expect(response.status).toBe(409);
        expect(response.body).toEqual({ error: "endpoint_limit_reached" });
      }
    });

    it(
      "rejects a member attempting to update an endpoint",
      async () => {
        const response = await request(app)
          .patch(
            `${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`
          )
          .set("Cookie", memberACookie)
          .send({
            name: "Unauthorized update"
          });

        expect(response.status).toBe(403);
      }
    );

    it(
      "does not update another workspace's endpoint",
      async () => {
        const response = await request(app)
          .patch(
            `${workspaceEndpointsPath(workspaceAId)}/${endpointBId}`
          )
          .set("Cookie", ownerACookie)
          .send({
            name: "Cross-workspace modification"
          });

        expect(response.status).toBe(404);
      }
    );

    // =========================================================================
    // Deployment-source configuration and history
    // =========================================================================

    it(
      "allows owners to configure deployment sources while members can only read history",
      async () => {
        const endpointPath =
          `${workspaceEndpointsPath(workspaceAId)}/${endpointAId}`;

        const historyPath =
          `${endpointPath}/deployment-sources`;

        const configurationPath =
          `${endpointPath}/deployment-source`;

        // Members can read an initially empty deployment-source history.
        const initialHistory = await request(app)
          .get(historyPath)
          .set("Cookie", memberACookie);

        expect(initialHistory.status).toBe(200);

        expect(
          initialHistory.body.deploymentSources
        ).toEqual([]);

        const configuration = {
          installationId:
            deploymentSourceFixtureA.installationId,

          repositoryId:
            deploymentSourceFixtureA.repositoryId,

          environment: "production",

          productionWorkflowId: deployWorkflow.id
        };

        // Owner configures the deployment source.
        const firstConfiguration = await request(app)
          .put(configurationPath)
          .set("Cookie", ownerACookie)
          .send(configuration);

        expect(firstConfiguration.status).toBe(200);

        expect(firstConfiguration.body).toMatchObject({
          replaced: false,

          deploymentSource: {
            repositoryId:
              deploymentSourceFixtureA.repositoryId,

            repositoryFullName:
              deploymentSourceFixtureA.repositoryFullName,

            environment: "production",

            retiredAt: null
          }
        });

        const mappingId =
          firstConfiguration.body.deploymentSource.id;

        // Repeating the same configuration must be idempotent.
        const repeatedConfiguration = await request(app)
          .put(configurationPath)
          .set("Cookie", ownerACookie)
          .send(configuration);

        expect(repeatedConfiguration.status).toBe(200);

        expect(
          repeatedConfiguration.body.replaced
        ).toBe(false);

        expect(
          repeatedConfiguration.body.deploymentSource.id
        ).toBe(mappingId);

        // Workspace members can read the active mapping.
        const activeHistory = await request(app)
          .get(historyPath)
          .set("Cookie", memberACookie);

        expect(activeHistory.status).toBe(200);

        expect(
          activeHistory.body.deploymentSources
        ).toHaveLength(1);

        expect(
          activeHistory.body.deploymentSources[0]
        ).toMatchObject({
          id: mappingId,

          repositoryId:
            deploymentSourceFixtureA.repositoryId,

          environment: "production",

          retiredAt: null
        });

        // Members cannot replace or configure deployment sources.
        const memberConfiguration = await request(app)
          .put(configurationPath)
          .set("Cookie", memberACookie)
          .send(configuration);

        expect(memberConfiguration.status).toBe(403);

        // Members cannot retire deployment sources.
        const memberRetirement = await request(app)
          .delete(configurationPath)
          .set("Cookie", memberACookie);

        expect(memberRetirement.status).toBe(403);

        // Owner retires the active mapping.
        const retirement = await request(app)
          .delete(configurationPath)
          .set("Cookie", ownerACookie);

        expect(retirement.status).toBe(200);

        expect(
          retirement.body.deploymentSource.id
        ).toBe(mappingId);

        expect(
          retirement.body.deploymentSource.retiredAt
        ).toEqual(expect.any(String));

        // Retired history remains readable by workspace members.
        const retiredHistory = await request(app)
          .get(historyPath)
          .set("Cookie", memberACookie);

        expect(retiredHistory.status).toBe(200);

        expect(
          retiredHistory.body.deploymentSources
        ).toHaveLength(1);

        expect(
          retiredHistory.body.deploymentSources[0]
        ).toMatchObject({
          id: mappingId,

          repositoryId:
            deploymentSourceFixtureA.repositoryId
        });

        expect(
          retiredHistory.body.deploymentSources[0].retiredAt
        ).toEqual(expect.any(String));

        // Repeated retirement must not create another transition.
        const repeatedRetirement = await request(app)
          .delete(configurationPath)
          .set("Cookie", ownerACookie);

        expect(repeatedRetirement.status).toBe(404);

        expect(repeatedRetirement.body).toEqual({
          error: "deployment_source_not_found"
        });
      }
    );

    // =========================================================================
    // Deployment-source workspace isolation
    // =========================================================================

    it(
      "rejects deployment-source configuration using another workspace's installation",
      async () => {
        const configurationPath =
          `${workspaceEndpointsPath(workspaceAId)}` +
          `/${endpointAId}/deployment-source`;

        const response = await request(app)
          .put(configurationPath)
          .set("Cookie", ownerACookie)
          .send({
            installationId:
              deploymentSourceFixtureB.installationId,

            repositoryId:
              deploymentSourceFixtureB.repositoryId,

            environment: "production",

            productionWorkflowId: deployWorkflow.id
          });

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "github_installation_not_found"
        });
      }
    );

    it(
      "does not allow a workspace owner to configure another workspace's endpoint",
      async () => {
        const configurationPath =
          `${workspaceEndpointsPath(workspaceAId)}` +
          `/${endpointBId}/deployment-source`;

        const response = await request(app)
          .put(configurationPath)
          .set("Cookie", ownerACookie)
          .send({
            installationId:
              deploymentSourceFixtureA.installationId,

            repositoryId:
              deploymentSourceFixtureA.repositoryId,

            environment: "production",

            productionWorkflowId: deployWorkflow.id
          });

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "endpoint_not_found"
        });
      }
    );

    it(
      "rejects repositories that are not in the synchronized workspace catalogue",
      async () => {
        const configurationPath =
          `${workspaceEndpointsPath(workspaceAId)}` +
          `/${endpointAId}/deployment-source`;

        const response = await request(app)
          .put(configurationPath)
          .set("Cookie", ownerACookie)
          .send({
            installationId:
              deploymentSourceFixtureA.installationId,

            repositoryId: nextGithubId(),

            environment: "production",

            productionWorkflowId: deployWorkflow.id
          });

        expect(response.status).toBe(422);

        expect(response.body).toEqual({
          error: "github_repository_not_available"
        });
      }
    );

    // =========================================================================
    // Production workflow selection
    // =========================================================================

    it(
      "stores the selected active workflow with the path returned by GitHub",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        const response = await endpoint.configure();

        expect(response.status).toBe(200);

        expect(response.body).toMatchObject({
          replaced: false,
          deploymentSource: {
            productionWorkflowId: deployWorkflow.id,
            productionWorkflowPath: deployWorkflow.path
          }
        });

        expect(listGithubWorkflows).toHaveBeenCalledExactlyOnceWith(
          deploymentSourceFixtureA.installationId,
          deploymentSourceFixtureA.repositoryFullName
        );

        expect(await endpoint.history()).toMatchObject([
          {
            productionWorkflowId: deployWorkflow.id,
            productionWorkflowPath: deployWorkflow.path,
            retiredAt: null
          }
        ]);
      }
    );

    it(
      "rejects missing or malformed workflow IDs and client-supplied paths",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        const invalidBodies = [
          { productionWorkflowId: undefined },
          { productionWorkflowId: null },
          { productionWorkflowId: 2001 },
          { productionWorkflowId: "0" },
          { productionWorkflowId: "deploy.yml" },
          { productionWorkflowPath: deployWorkflow.path }
        ];

        for (const body of invalidBodies) {
          const response = await endpoint.configure(body);

          expect(response.status).toBe(400);

          expect(response.body).toEqual({
            error: "invalid_deployment_source_input"
          });
        }

        expect(listGithubWorkflows).not.toHaveBeenCalled();
        expect(await endpoint.history()).toEqual([]);
      }
    );

    it.each([
      ["unknown", "9999"],
      ["inactive", disabledWorkflow.id]
    ])(
      "rejects an %s workflow without changing the active mapping",
      async (_label, productionWorkflowId) => {
        const endpoint = await createWorkflowTestEndpoint();

        expect((await endpoint.configure()).status).toBe(200);

        const before = await endpoint.history();

        const response = await endpoint.configure({
          productionWorkflowId
        });

        expect(response.status).toBe(422);

        expect(response.body).toEqual({
          error: "github_workflow_not_available"
        });

        expect(await endpoint.history()).toEqual(before);
      }
    );

    it(
      "reports GitHub discovery failures without changing the active mapping",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        expect((await endpoint.configure()).status).toBe(200);

        const before = await endpoint.history();

        listGithubWorkflows.mockRejectedValueOnce(
          new GithubAppInstallationClientError(
            "github_api_request_failed"
          )
        );

        const response = await endpoint.configure({
          productionWorkflowId: releaseWorkflow.id
        });

        expect(response.status).toBe(502);

        expect(response.body).toEqual({
          error: "github_workflow_discovery_failed"
        });

        expect(await endpoint.history()).toEqual(before);
      }
    );

    it(
      "is idempotent and versions the mapping when the workflow changes",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        const first = await endpoint.configure();
        const repeated = await endpoint.configure();

        expect(repeated.status).toBe(200);
        expect(repeated.body).toEqual(first.body);
        expect(await endpoint.history()).toHaveLength(1);

        const changed = await endpoint.configure({
          productionWorkflowId: releaseWorkflow.id
        });

        expect(changed.status).toBe(200);
        expect(changed.body.replaced).toBe(true);

        const history = await endpoint.history();

        expect(history).toMatchObject([
          {
            id: first.body.deploymentSource.id,
            productionWorkflowId: deployWorkflow.id,
            productionWorkflowPath: deployWorkflow.path,
            retiredAt: changed.body.deploymentSource.createdAt
          },
          {
            id: changed.body.deploymentSource.id,
            productionWorkflowId: releaseWorkflow.id,
            productionWorkflowPath: releaseWorkflow.path,
            retiredAt: null
          }
        ]);
      }
    );

    it(
      "keeps legacy mappings readable and replaces them with a new version",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        await db.insert(endpointDeploymentSources).values({
          endpointId: endpoint.endpointId,
          repositoryId: deploymentSourceFixtureA.repositoryId,
          repositoryFullName:
            deploymentSourceFixtureA.repositoryFullName,
          environment: "production"
        });

        const legacy = {
          productionWorkflowId: null,
          productionWorkflowPath: null
        };

        expect(await endpoint.history()).toMatchObject([
          { ...legacy, retiredAt: null }
        ]);

        const response = await endpoint.configure();

        expect(response.status).toBe(200);
        expect(response.body.replaced).toBe(true);

        expect(await endpoint.history()).toMatchObject([
          { ...legacy, retiredAt: expect.any(String) },
          {
            productionWorkflowId: deployWorkflow.id,
            retiredAt: null
          }
        ]);
      }
    );

    it(
      "does not contact GitHub for another workspace's endpoint, installation or repository",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        const foreignInstallation = await endpoint.configure({
          installationId: deploymentSourceFixtureB.installationId,
          repositoryId: deploymentSourceFixtureB.repositoryId
        });

        expect(foreignInstallation.status).toBe(404);

        const foreignRepository = await endpoint.configure({
          repositoryId: deploymentSourceFixtureB.repositoryId
        });

        expect(foreignRepository.status).toBe(422);

        const foreignEndpoint = await request(app)
          .put(
            `${workspaceEndpointsPath(workspaceAId)}` +
            `/${endpointBId}/deployment-source`
          )
          .set("Cookie", ownerACookie)
          .send({
            installationId: deploymentSourceFixtureA.installationId,
            repositoryId: deploymentSourceFixtureA.repositoryId,
            environment: "production",
            productionWorkflowId: deployWorkflow.id
          });

        expect(foreignEndpoint.status).toBe(404);

        expect(listGithubWorkflows).not.toHaveBeenCalled();
        expect(await endpoint.history()).toEqual([]);
      }
    );

    it(
      "rejects a suspended installation before contacting GitHub",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        const suspended = await createDeploymentSourceHttpFixture(
          workspaceAId,
          "suspended"
        );

        const suspendedAt = new Date();

        await db
          .update(githubAppInstallations)
          .set({
            status: "suspended",
            suspendedAt,
            updatedAt: suspendedAt
          })
          .where(
            eq(
              githubAppInstallations.installationId,
              suspended.installationId
            )
          );

        const response = await endpoint.configure({
          installationId: suspended.installationId,
          repositoryId: suspended.repositoryId
        });

        expect(response.status).toBe(409);

        expect(response.body).toEqual({
          error: "github_installation_not_active"
        });

        expect(listGithubWorkflows).not.toHaveBeenCalled();
      }
    );

    it(
      "uses the application's GitHub App service and returns 503 without it",
      async () => {
        const endpoint = await createWorkflowTestEndpoint();

        const dependencies = {
          githubWebhookSecret: "integration-test-webhook-secret",
          eventRepository: {},
          auth: testAuth,
          workspaceEndpointRepository: endpointRepository
        } as unknown as AppDependencies;

        const unavailable = await endpoint.configure(
          {},
          createApp(dependencies)
        );

        expect(unavailable.status).toBe(503);

        expect(unavailable.body).toEqual({
          error: "github_workflow_discovery_unavailable"
        });

        expect(await endpoint.history()).toEqual([]);

        const configured = await endpoint.configure(
          {},
          createApp({
            ...dependencies,
            githubApp: {
              repositorySyncService: workflowDiscovery
            } as unknown as NonNullable<AppDependencies["githubApp"]>
          })
        );

        expect(configured.status).toBe(200);
        expect(listGithubWorkflows).toHaveBeenCalledOnce();
      }
    );

    // =========================================================================
    // Endpoint disabling
    // =========================================================================

    it(
      "allows an owner to disable their endpoint without deleting it",
      async () => {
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
      }
    );

    it(
      "does not disable another workspace's endpoint",
      async () => {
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

        expect(
          foreignEndpoint?.enabled
        ).toBe(true);
      }
    );
  }
);