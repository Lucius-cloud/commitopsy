import "dotenv/config";

import { randomUUID } from "node:crypto";

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import express from "express";
import request from "supertest";

import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";

import {
  and,
  asc,
  eq,
  inArray,
  sql
} from "drizzle-orm";

import { db, pool } from "../../src/db/client.js";

import {
  workspaces,
  workspaceMembers,
  monitoredEndpoints,
  githubAppInstallations,
  endpointDeploymentSources,
  githubEvents,
  healthCheckResults,
  incidents,
  type HealthCheckOutcome
} from "../../src/db/schema.js";

import {
  DrizzleHealthCheckRepository
} from "../../src/db/health-check-repository.js";

import {
  DrizzleIncidentCorrelationRepository
} from "../../src/db/incident-correlation-repository.js";

import {
  DrizzleIncidentInvestigationRepository
} from "../../src/db/incident-investigation-repository.js";

import {
  normalizeGithubEvent
} from "../../src/github/normalize-event.js";

import {
  createWorkspaceIncidentsRouter
} from "../../src/routes/workspace-incidents.js";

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
  appName: "Commitopsy Investigation Integration Tests",

  baseURL: "http://localhost:4000",

  secret: "commitopsy-investigation-integration-test-secret",

  database: drizzleAdapter(db, {
    provider: "pg"
  }),

  plugins: [
    testUtils()
  ]
});

type TestHelpers =
  Awaited<typeof testAuth.$context>["test"];

let testHelpers: TestHelpers | undefined;

// -----------------------------------------------------------------------------
// Repositories and HTTP application
// -----------------------------------------------------------------------------

const healthCheckRepository =
  new DrizzleHealthCheckRepository(db);

const investigationRepository =
  new DrizzleIncidentInvestigationRepository(db);

const app = express();

app.use(
  express.json({
    limit: "100kb"
  })
);

app.use(
  "/api/workspaces/:workspaceId/incidents",
  createWorkspaceIncidentsRouter({
    auth: testAuth as unknown as
      typeof import("../../src/auth.js").auth,

    repository: investigationRepository
  })
);

// -----------------------------------------------------------------------------
// Test fixture tracking
// -----------------------------------------------------------------------------

let databaseReady = false;

const testUserIds: string[] = [];
const testWorkspaceIds: string[] = [];
const testEndpointIds: number[] = [];
const testInstallationRecordIds: string[] = [];
const createdRepositoryIds = new Set<string>();

let ownerAId: string;
let memberAId: string;
let ownerBId: string;

let workspaceAId: string;
let workspaceBId: string;

let endpointAId: number;
let endpointA2Id: number;
let endpointBId: number;

let incidentAId: number;
let incidentA2Id: number;
let incidentBId: number;

let ownerACookie: string;
let memberACookie: string;
let ownerBCookie: string;

// -----------------------------------------------------------------------------
// GitHub fixture identifiers
// -----------------------------------------------------------------------------

let githubIdCounter = 0;

/** Generates unique numeric GitHub resource identifiers. */
function nextGithubId(): string {
  githubIdCounter += 1;

  return (
    BigInt(Date.now()) * 1000n +
    BigInt(githubIdCounter)
  ).toString();
}

/** Generates compact deployment resource identifiers. */
function newGithubResourceId(): string {
  return randomUUID()
    .replaceAll("-", "")
    .slice(0, 20);
}

// -----------------------------------------------------------------------------
// HTTP path helpers
// -----------------------------------------------------------------------------

function investigationPath(
  workspaceId: string,
  incidentId: number | string
): string {
  return (
    `/api/workspaces/${workspaceId}` +
    `/incidents/${incidentId}/investigation`
  );
}

function workspaceIncidentsPath(
  workspaceId: string
): string {
  return (
    `/api/workspaces/${workspaceId}` +
    "/incidents"
  );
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

async function createTestUser(name: string): Promise<string> {
  if (!testHelpers) {
    throw new Error(
      "Better Auth test helpers have not been initialized"
    );
  }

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
  if (!testHelpers) {
    throw new Error(
      "Better Auth test helpers have not been initialized"
    );
  }

  const result = await testHelpers.login({
    userId
  });

  return getCookieHeader(result.headers);
}

// -----------------------------------------------------------------------------
// Incident and health-check fixtures
// -----------------------------------------------------------------------------

async function saveObservation(
  endpointId: number,
  outcome: HealthCheckOutcome
) {
  if (outcome === "healthy") {
    return healthCheckRepository.saveResult({
      endpointId,
      outcome: "healthy",
      httpStatus: 204,
      latencyMs: 25,
      failureCode: null
    });
  }

  return healthCheckRepository.saveResult({
    endpointId,
    outcome: "unhealthy",
    httpStatus: 503,
    latencyMs: 25,
    failureCode: "http_error"
  });
}

/**
 * Creates an incident through the real health-check persistence flow.
 *
 * A resolved fixture contains two consecutive unhealthy observations,
 * followed by two consecutive healthy recovery observations.
 */
async function createIncident(
  endpointId: number,
  resolved: boolean
): Promise<number> {
  await saveObservation(endpointId, "unhealthy");
  await saveObservation(endpointId, "unhealthy");

  if (resolved) {
    await saveObservation(endpointId, "healthy");
    await saveObservation(endpointId, "healthy");
  }

  const [created] = await db
    .select({
      id: incidents.id
    })
    .from(incidents)
    .where(
      eq(
        incidents.endpointId,
        endpointId
      )
    )
    .orderBy(
      asc(incidents.id)
    )
    .limit(1);

  if (!created) {
    throw new Error(
      "Failed to create investigation integration incident"
    );
  }

  return created.id;
}

// -----------------------------------------------------------------------------
// GitHub App installation fixture
// -----------------------------------------------------------------------------

async function createInstallation(
  workspaceId: string
): Promise<string> {
  const now = new Date();

  const [created] = await db
    .insert(githubAppInstallations)
    .values({
      workspaceId,
      installationId: nextGithubId(),
      accountId: nextGithubId(),
      accountLogin:
        `commitopsy-${randomUUID().slice(0, 12)}`,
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

  if (!created) {
    throw new Error(
      "Failed to create investigation GitHub installation"
    );
  }

  testInstallationRecordIds.push(created.id);

  return created.id;
}

// -----------------------------------------------------------------------------
// Deployment-source fixture
// -----------------------------------------------------------------------------

async function createDeploymentMapping(
  input: {
    endpointId: number;
    installationRecordId: string;
    repositoryId: string;
    repositoryFullName: string;
    createdAt: Date;
    productionWorkflowId?: string;
  }
): Promise<number> {
  const [created] = await db
    .insert(endpointDeploymentSources)
    .values({
      endpointId: input.endpointId,
      installationRecordId:
        input.installationRecordId,
      repositoryId: input.repositoryId,
      repositoryFullName:
        input.repositoryFullName,
      environment: "production",
      productionWorkflowId:
        input.productionWorkflowId ?? null,
      productionWorkflowPath:
        input.productionWorkflowId === undefined
          ? null
          : ".github/workflows/deploy.yml",
      createdAt: input.createdAt,
      retiredAt: null
    })
    .returning({
      id: endpointDeploymentSources.id
    });

  if (!created) {
    throw new Error(
      "Failed to create investigation deployment mapping"
    );
  }

  return created.id;
}

// -----------------------------------------------------------------------------
// GitHub deployment-status fixture
// -----------------------------------------------------------------------------

interface DeploymentStatusFixture {
  installationRecordId: string;
  repositoryId: string;
  repositoryFullName: string;
  sourceEventId: string;
  deploymentId: string;
  occurredAt: Date;
  deploymentCreatedAt: Date;
  state: string;
}

async function insertDeploymentStatus(
  input: DeploymentStatusFixture
): Promise<number> {
  createdRepositoryIds.add(input.repositoryId);

  const result = await pool.query<{
    id: string;
  }>(
    `
      INSERT INTO github_events (
        delivery_id,
        event_name,
        action,
        repository_id,
        repository_full_name,
        installation_record_id,
        occurred_at,
        commit_sha,
        source_event_id,
        deployment_id,
        deployment_environment,
        deployment_state,
        summary
      )
      VALUES (
        $1,
        'deployment_status',
        'created',
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        $10,
        $11::jsonb
      )
      RETURNING id
    `,
    [
      randomUUID(),
      input.repositoryId,
      input.repositoryFullName,
      input.installationRecordId,
      input.occurredAt,
      "a".repeat(40),
      input.sourceEventId,
      input.deploymentId,
      "production",
      input.state,
      JSON.stringify({
        deploymentCreatedAt:
          input.deploymentCreatedAt.toISOString(),
        statusCreatedAt:
          input.occurredAt.toISOString()
      })
    ]
  );

  const created = result.rows[0];

  if (!created) {
    throw new Error(
      "Failed to insert investigation deployment status"
    );
  }

  return Number(created.id);
}

// -----------------------------------------------------------------------------
// Read-only verification snapshot
// -----------------------------------------------------------------------------

/**
 * Captures persisted records used by the investigation.
 *
 * Comparing snapshots before and after the HTTP request verifies that
 * investigation reads do not mutate these records.
 */
async function readPersistedEvidenceSnapshot() {
  const incidentRows = await pool.query(
    `
      SELECT
        id,
        status,
        first_failure_result_id,
        confirming_failure_result_id,
        first_recovery_result_id,
        confirming_recovery_result_id,
        started_at,
        detected_at,
        recovered_at,
        resolved_at,
        updated_at
      FROM incidents
      WHERE id = $1
    `,
    [incidentAId]
  );

  const healthRows = await pool.query(
    `
      SELECT
        id,
        checked_at,
        outcome,
        http_status,
        latency_ms,
        failure_code
      FROM health_check_results
      WHERE endpoint_id = $1
      ORDER BY id
    `,
    [endpointAId]
  );

  const mappingRows = await pool.query(
    `
      SELECT
        id,
        installation_record_id,
        repository_id,
        repository_full_name,
        environment,
        created_at,
        retired_at
      FROM endpoint_deployment_sources
      WHERE endpoint_id = $1
      ORDER BY id
    `,
    [endpointAId]
  );

  const eventRows = await pool.query(
    `
      SELECT
        id,
        delivery_id,
        installation_record_id,
        repository_id,
        source_event_id,
        deployment_id,
        deployment_state,
        occurred_at,
        summary
      FROM github_events
      WHERE repository_id = ANY($1::text[])
      ORDER BY id
    `,
    [[...createdRepositoryIds]]
  );

  return {
    incidents: incidentRows.rows,
    healthChecks: healthRows.rows,
    deploymentSources: mappingRows.rows,
    deploymentStatuses: eventRows.rows
  };
}

// -----------------------------------------------------------------------------
// PostgreSQL HTTP integration tests
// -----------------------------------------------------------------------------

describe(
  "Workspace incident investigation HTTP integration",
  () => {
    beforeAll(async () => {
      // -----------------------------------------------------------------------
      // Verify required migrated tables.
      // -----------------------------------------------------------------------

      await pool.query('SELECT 1 FROM "user" LIMIT 0');
      await pool.query("SELECT 1 FROM workspaces LIMIT 0");
      await pool.query("SELECT 1 FROM workspace_members LIMIT 0");
      await pool.query("SELECT 1 FROM monitored_endpoints LIMIT 0");
      await pool.query("SELECT 1 FROM health_check_results LIMIT 0");
      await pool.query("SELECT 1 FROM incidents LIMIT 0");
      await pool.query("SELECT 1 FROM endpoint_deployment_sources LIMIT 0");
      await pool.query("SELECT 1 FROM github_app_installations LIMIT 0");
      await pool.query("SELECT 1 FROM github_events LIMIT 0");

      databaseReady = true;

      // -----------------------------------------------------------------------
      // Initialize Better Auth test helpers.
      // -----------------------------------------------------------------------

      const context = await testAuth.$context;
      testHelpers = context.test;

      // -----------------------------------------------------------------------
      // Create independent test users.
      // -----------------------------------------------------------------------

      ownerAId = await createTestUser(
        "Investigation Workspace A Owner"
      );

      memberAId = await createTestUser(
        "Investigation Workspace A Member"
      );

      ownerBId = await createTestUser(
        "Investigation Workspace B Owner"
      );

      // -----------------------------------------------------------------------
      // Create independent workspaces.
      // -----------------------------------------------------------------------

      const createdWorkspaces = await db
        .insert(workspaces)
        .values([
          {
            name: `Investigation Workspace A ${randomUUID()}`,
            personalOwnerUserId: ownerAId
          },
          {
            name: `Investigation Workspace B ${randomUUID()}`,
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
        throw new Error(
          "Failed to create investigation workspaces"
        );
      }

      workspaceAId = workspaceA.id;
      workspaceBId = workspaceB.id;

      // -----------------------------------------------------------------------
      // Create workspace memberships.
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
      // Create endpoints in a deliberate, stable order.
      //
      // Index 0: Workspace A primary endpoint.
      // Index 1: Workspace A secondary endpoint.
      // Index 2: Workspace B endpoint.
      // -----------------------------------------------------------------------

      const createdEndpoints = await db
        .insert(monitoredEndpoints)
        .values([
          {
            workspaceId: workspaceAId,
            name: "Investigation Workspace A Endpoint",
            url:
              `https://${randomUUID()}.example.invalid/health`,
            intervalSeconds: 60,
            enabled: true
          },
          {
            workspaceId: workspaceAId,
            name: "Investigation Workspace A Secondary Endpoint",
            url:
              `https://${randomUUID()}.example.invalid/health`,
            intervalSeconds: 60,
            enabled: true
          },
          {
            workspaceId: workspaceBId,
            name: "Investigation Workspace B Endpoint",
            url:
              `https://${randomUUID()}.example.invalid/health`,
            intervalSeconds: 60,
            enabled: true
          }
        ])
        .returning({
          id: monitoredEndpoints.id
        });

      testEndpointIds.push(
        ...createdEndpoints.map((item) => item.id)
      );

      const endpointA = createdEndpoints[0];
      const endpointA2 = createdEndpoints[1];
      const endpointB = createdEndpoints[2];

      if (!endpointA || !endpointA2 || !endpointB) {
        throw new Error(
          "Failed to create investigation endpoints"
        );
      }

      endpointAId = endpointA.id;
      endpointA2Id = endpointA2.id;
      endpointBId = endpointB.id;

      // -----------------------------------------------------------------------
      // Create persisted incidents.
      //
      // Workspace A receives two resolved incidents.
      // Workspace B receives one open incident for isolation tests.
      // -----------------------------------------------------------------------

      incidentAId = await createIncident(
        endpointAId,
        true
      );

      incidentA2Id = await createIncident(
        endpointA2Id,
        true
      );

      incidentBId = await createIncident(
        endpointBId,
        false
      );

      // -----------------------------------------------------------------------
      // Create verified installation and deployment mapping for A.
      // -----------------------------------------------------------------------

      const installationRecordId =
        await createInstallation(workspaceAId);

      const repositoryId = nextGithubId();

      const repositoryFullName =
        "commitopsy-integration/investigation-service";

      const incidentRecord = await db
        .select({
          startedAt: incidents.startedAt
        })
        .from(incidents)
        .where(
          eq(
            incidents.id,
            incidentAId
          )
        )
        .limit(1);

      const incident = incidentRecord[0];

      if (!incident) {
        throw new Error(
          "Failed to load investigation incident fixture"
        );
      }

      const deploymentCreatedAt = new Date(
        incident.startedAt.getTime() -
        5 * 60 * 1000
      );

      await createDeploymentMapping({
        endpointId: endpointAId,
        installationRecordId,
        repositoryId,
        repositoryFullName,
        createdAt: new Date(
          incident.startedAt.getTime() -
          20 * 60 * 1000
        )
      });

      // -----------------------------------------------------------------------
      // Create two statuses for the same deployment.
      //
      // The later success should be the correlation result. The investigation
      // history should retain both status events.
      // -----------------------------------------------------------------------

      const deploymentId = newGithubResourceId();

      await insertDeploymentStatus({
        installationRecordId,
        repositoryId,
        repositoryFullName,
        sourceEventId: newGithubResourceId(),
        deploymentId,
        occurredAt: new Date(
          incident.startedAt.getTime() -
          2 * 60 * 1000
        ),
        deploymentCreatedAt,
        state: "in_progress"
      });

      await insertDeploymentStatus({
        installationRecordId,
        repositoryId,
        repositoryFullName,
        sourceEventId: newGithubResourceId(),
        deploymentId,
        occurredAt: new Date(
          incident.startedAt.getTime() -
          60 * 1000
        ),
        deploymentCreatedAt,
        state: "success"
      });

      // -----------------------------------------------------------------------
      // Create real Better Auth session cookies.
      // -----------------------------------------------------------------------

      ownerACookie = await createTestSession(ownerAId);
      memberACookie = await createTestSession(memberAId);
      ownerBCookie = await createTestSession(ownerBId);

      // -----------------------------------------------------------------------
      // Verify the test session against Better Auth.
      // -----------------------------------------------------------------------

      const verifiedSession =
        await testAuth.api.getSession({
          headers: new Headers({
            cookie: ownerACookie
          })
        });

      expect(verifiedSession?.user.id).toBe(ownerAId);
    });

    afterAll(async () => {
      try {
        if (databaseReady) {
          // -------------------------------------------------------------------
          // 1. Remove GitHub events before their installation records.
          // -------------------------------------------------------------------

          if (createdRepositoryIds.size > 0) {
            await db
              .delete(githubEvents)
              .where(
                inArray(
                  githubEvents.repositoryId,
                  [...createdRepositoryIds]
                )
              );
          }

          // -------------------------------------------------------------------
          // 2. Remove incidents and health-check evidence.
          // -------------------------------------------------------------------

          if (testEndpointIds.length > 0) {
            await db
              .delete(incidents)
              .where(
                inArray(
                  incidents.endpointId,
                  testEndpointIds
                )
              );

            await db
              .delete(healthCheckResults)
              .where(
                inArray(
                  healthCheckResults.endpointId,
                  testEndpointIds
                )
              );

            // -----------------------------------------------------------------
            // 3. Remove deployment mappings.
            // -----------------------------------------------------------------

            await db
              .delete(endpointDeploymentSources)
              .where(
                inArray(
                  endpointDeploymentSources.endpointId,
                  testEndpointIds
                )
              );

            // -----------------------------------------------------------------
            // 4. Remove endpoints.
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
          // 5. Remove GitHub App installations.
          // -------------------------------------------------------------------

          if (testInstallationRecordIds.length > 0) {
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
          // 6. Remove workspace memberships and workspaces.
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
          // 7. Remove test users.
          // -------------------------------------------------------------------

          if (testHelpers) {
            for (const userId of testUserIds) {
              await testHelpers.deleteUser(userId);
            }
          }
        }
      } finally {
        await pool.end();
      }
    });

    // -------------------------------------------------------------------------
    // Incident list API: authentication and workspace isolation
    // -------------------------------------------------------------------------

    it(
      "rejects unauthenticated incident-list requests",
      async () => {
        const response = await request(app)
          .get(workspaceIncidentsPath(workspaceAId));

        expect(response.status).toBe(401);

        expect(response.body).toEqual({
          error: "unauthorized"
        });
      }
    );

    it(
      "does not expose an incident list to a different workspace",
      async () => {
        const response = await request(app)
          .get(workspaceIncidentsPath(workspaceAId))
          .set("Cookie", ownerBCookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "workspace_not_found"
        });
      }
    );

    // -------------------------------------------------------------------------
    // Incident list API: bounded cursor pagination
    // -------------------------------------------------------------------------

    it(
      "lists workspace incidents with bounded cursor pagination",
      async () => {
        const path = workspaceIncidentsPath(workspaceAId);

        const firstPage = await request(app)
          .get(`${path}?limit=1`)
          .set("Cookie", memberACookie);

        expect(firstPage.status).toBe(200);
        expect(firstPage.body.incidents).toHaveLength(1);

        expect(firstPage.body.incidents[0]).toMatchObject({
          id: incidentA2Id,
          status: "resolved",
          endpoint: {
            id: endpointA2Id,
            name:
              "Investigation Workspace A Secondary Endpoint"
          }
        });

        expect(firstPage.body.page).toEqual({
          limit: 1,
          hasMore: true,
          nextCursor: String(incidentA2Id)
        });

        const nextPage = await request(app)
          .get(
            `${path}?limit=1&cursor=${firstPage.body.page.nextCursor}`
          )
          .set("Cookie", memberACookie);

        expect(nextPage.status).toBe(200);
        expect(nextPage.body.incidents).toHaveLength(1);

        expect(nextPage.body.incidents[0]).toMatchObject({
          id: incidentAId,
          status: "resolved",
          endpoint: {
            id: endpointAId
          }
        });

        expect(nextPage.body.page).toEqual({
          limit: 1,
          hasMore: false,
          nextCursor: null
        });

        const returnedIds = [
          firstPage.body.incidents[0].id,
          nextPage.body.incidents[0].id
        ];

        expect(returnedIds).toEqual([
          incidentA2Id,
          incidentAId
        ]);

        expect(returnedIds).not.toContain(incidentBId);
      }
    );

    it(
      "rejects invalid incident-list pagination parameters",
      async () => {
        const path = workspaceIncidentsPath(workspaceAId);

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
            error: "invalid_incident_query"
          });
        }
      }
    );

    // -------------------------------------------------------------------------
    // Investigation API: authentication and workspace membership
    // -------------------------------------------------------------------------

    it(
      "rejects unauthenticated investigation requests",
      async () => {
        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              incidentAId
            )
          );

        expect(response.status).toBe(401);

        expect(response.body).toEqual({
          error: "unauthorized"
        });
      }
    );

    it(
      "rejects an authenticated user who is not a workspace member",
      async () => {
        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              incidentAId
            )
          )
          .set("Cookie", ownerBCookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "workspace_not_found"
        });
      }
    );

    // -------------------------------------------------------------------------
    // Investigation API: evidence contents
    // -------------------------------------------------------------------------

    it(
      "returns the complete persisted investigation to a workspace member",
      async () => {
        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              incidentAId
            )
          )
          .set("Cookie", memberACookie);

        expect(response.status).toBe(200);

        const investigation =
          response.body.investigation;

        expect(investigation.incident).toMatchObject({
          id: incidentAId,
          endpointId: endpointAId,
          status: "resolved"
        });

        expect(investigation.endpoint).toMatchObject({
          id: endpointAId,
          name: "Investigation Workspace A Endpoint",
          enabled: true
        });

        // All four lifecycle observations must be present.
        expect(
          investigation.healthChecks.map(
            (item: { outcome: string }) => item.outcome
          )
        ).toEqual([
          "unhealthy",
          "unhealthy",
          "healthy",
          "healthy"
        ]);

        // Health observations must be returned chronologically.
        const healthCheckTimestamps =
          investigation.healthChecks.map(
            (item: { checkedAt: string }) =>
              Date.parse(item.checkedAt)
          );

        expect(healthCheckTimestamps).toEqual(
          [...healthCheckTimestamps].sort(
            (left, right) => left - right
          )
        );

        expect(
          investigation.healthCheckEvidence
        ).toMatchObject({
          firstFailureResultId:
            investigation.healthChecks[0].id,
          confirmingFailureResultId:
            investigation.healthChecks[1].id,
          firstRecoveryResultId:
            investigation.healthChecks[2].id,
          confirmingRecoveryResultId:
            investigation.healthChecks[3].id
        });

        // Historical deployment-source evidence.
        expect(
          investigation.deploymentSources
        ).toHaveLength(1);

        expect(
          investigation.deploymentSources[0]
        ).toMatchObject({
          repositoryId: expect.any(String),
          repositoryFullName:
            "commitopsy-integration/investigation-service",
          environment: "production",
          provenanceVerified: true,
          retiredAt: null
        });

        // Both persisted deployment statuses must be present.
        expect(
          investigation.deploymentStatuses
        ).toHaveLength(2);

        expect(
          investigation.deploymentStatuses.map(
            (item: { state: string }) => item.state
          )
        ).toEqual([
          "in_progress",
          "success"
        ]);

        // Deployment status history must also be chronological.
        const deploymentTimestamps =
          investigation.deploymentStatuses.map(
            (item: { occurredAt: string }) =>
              Date.parse(item.occurredAt)
          );

        expect(deploymentTimestamps).toEqual(
          [...deploymentTimestamps].sort(
            (left, right) => left - right
          )
        );

        expect(
          investigation.deploymentStatuses.every(
            (item: {
              provenanceVerified: boolean;
            }) => item.provenanceVerified
          )
        ).toBe(true);

        // Reuse the existing deterministic correlation engine.
        expect(
          investigation.correlation.outcome
        ).toBe("associated");

        expect(
          investigation.correlation.deployment.repositoryFullName
        ).toBe(
          "commitopsy-integration/investigation-service"
        );

        // The same decision, rule by rule.
        expect(investigation.deploymentDecision).toMatchObject({
          truncated: false,
          candidates: [
            {
              deploymentId:
                investigation.correlation.deployment.deploymentId,
              verdict: "fits"
            }
          ]
        });
        expect(
          JSON.stringify(investigation.deploymentDecision)
        ).not.toContain("installation");

        expect(investigation.truncation).toEqual({
          healthChecks: false,
          deploymentStatuses: false
        });
      }
    );

    // -------------------------------------------------------------------------
    // Investigation API: production workflow evidence
    // -------------------------------------------------------------------------

    it(
      "reports missing workflow configuration without changing correlation",
      async () => {
        const response = await request(app)
          .get(investigationPath(workspaceAId, incidentAId))
          .set("Cookie", memberACookie);

        const { correlation, deploymentSources, workflowEvidence } =
          response.body.investigation;

        expect(deploymentSources[0]).toMatchObject({
          productionWorkflowId: null,
          productionWorkflowPath: null
        });

        // Both evaluations use the same 15-minute window.
        expect(correlation).toMatchObject({
          outcome: "associated",
          correlationWindowMs: 900_000
        });

        expect(workflowEvidence).toEqual({
          ruleVersion: "workflow-evidence-v1",
          correlationWindowMs: 900_000,
          causation: "not_established",
          association: {
            outcome: "unmatched",
            reason: "no_production_workflow_configured"
          },
          runs: [],
          excluded: [],
          truncation: {
            workflowRuns: false,
            deployments: false,
            pushes: false
          }
        });
      }
    );

    describe("with a production workflow", () => {
      let repositoryId: string;
      let installationRecordId: string;
      let mappingId: number;
      let startedAt: Date;

      const at = (minutes: number) =>
        new Date(
          startedAt.getTime() + minutes * 60 * 1000
        ).toISOString();

      /** Persists a payload as the webhook path normalizes it. */
      async function save(
        eventName: string,
        payload: Record<string, unknown>,
        installationId: string | null = installationRecordId
      ): Promise<number> {
        const event = normalizeGithubEvent(
          eventName,
          randomUUID(),
          {
            repository: {
              id: Number(repositoryId),
              full_name: "commitopsy-integration/workflow-service"
            },
            ...payload
          }
        );

        if (!event) {
          throw new Error("The fixture payload was not normalized");
        }

        const [created] = await db
          .insert(githubEvents)
          .values({
            ...event,
            installationRecordId: installationId
          })
          .returning({ id: githubEvents.id });

        return created!.id;
      }

      const saveRun = (
        id: number,
        event: string,
        installationId?: string | null
      ) =>
        save(
          "workflow_run",
          {
            action: "completed",
            workflow_run: {
              id,
              name: "Deploy",
              run_attempt: 1,
              workflow_id: 2001,
              head_branch: "main",
              head_sha: "a".repeat(40),
              html_url: `https://github.com/example/actions/runs/${id}`,
              event,
              status: "completed",
              conclusion: "success",
              created_at: at(-10),
              run_started_at: at(-10),
              updated_at: at(-5)
            }
          },
          installationId
        );

      async function investigate(cookie = memberACookie) {
        const response = await request(app)
          .get(investigationPath(workspaceAId, incidentA2Id))
          .set("Cookie", cookie);

        expect(response.status).toBe(200);

        return response.body.investigation;
      }

      beforeAll(async () => {
        const [incident] = await db
          .select({ startedAt: incidents.startedAt })
          .from(incidents)
          .where(eq(incidents.id, incidentA2Id));

        startedAt = incident!.startedAt;
        repositoryId = nextGithubId();
        createdRepositoryIds.add(repositoryId);

        installationRecordId =
          await createInstallation(workspaceAId);

        mappingId = await createDeploymentMapping({
          endpointId: endpointA2Id,
          installationRecordId,
          repositoryId,
          repositoryFullName:
            "commitopsy-integration/workflow-service",
          createdAt: new Date(at(-60)),
          productionWorkflowId: "2001"
        });
      });

      it(
        "returns traceable evidence apart from the existing correlation",
        async () => {
          const runEventId = await saveRun(5001, "push");
          const pullRequestEventId =
            await saveRun(5002, "pull_request");
          await saveRun(5003, "push", null);

          const deploymentEventId = await save("deployment", {
            action: "created",
            deployment: {
              id: 7001,
              sha: "a".repeat(40),
              environment: "production",
              created_at: at(-8)
            },
            workflow_run: { id: 5001, run_attempt: 1 }
          });

          const pushEventId = await save("push", {
            ref: "refs/heads/main",
            before: "0".repeat(40),
            after: "a".repeat(40),
            commits: []
          });

          const before = await readPersistedEvidenceSnapshot();
          const investigation = await investigate();

          expect(await readPersistedEvidenceSnapshot()).toEqual(
            before
          );

          // The run's mapping version can be found in the history.
          expect(investigation.deploymentSources).toMatchObject([
            {
              id: mappingId,
              productionWorkflowId: "2001",
              productionWorkflowPath: ".github/workflows/deploy.yml"
            }
          ]);

          expect(investigation.workflowEvidence).toMatchObject({
            causation: "not_established",
            association: {
              outcome: "deployment_linked",
              runId: "5001",
              runAttempt: 1,
              deploymentIds: ["7001"]
            },
            runs: [
              {
                runId: "5001",
                mappingId,
                workflowId: "2001",
                eventIds: [runEventId],
                startedAt: at(-10),
                completedAt: at(-5),
                stateAtIncident: "completed",
                conclusionAtIncident: "success",
                trigger: "push",
                associationExclusion: null,
                deployments: [
                  {
                    deploymentId: "7001",
                    basis: "workflow_run_id",
                    eventIds: [deploymentEventId],
                    matchesMappedEnvironment: true,
                    matchesRunCommit: true,
                    sameMappingVersion: true
                  }
                ],
                push: {
                  status: "triggering_push",
                  links: [{ eventId: pushEventId }]
                }
              },
              {
                runId: "5002",
                eventIds: [pullRequestEventId],
                trigger: "pull_request",
                associationExclusion: "pull_request_trigger",
                deployments: []
              }
            ],
            excluded: [
              {
                evidence: "workflow_run",
                reason: "unverified_provenance",
                eventCount: 1,
                eventIds: []
              }
            ]
          });

          // Internal installation IDs are never exposed.
          expect(JSON.stringify(investigation)).not.toContain(
            installationRecordId
          );

          // The existing correlation needs a deployment status, which this
          // incident lacks. Workflow evidence does not alter that result.
          const correlation =
            await new DrizzleIncidentCorrelationRepository(db)
              .correlateForWorkspace({
                incidentId: incidentA2Id,
                workspaceId: workspaceAId
              });

          expect(investigation.correlation).toEqual(
            JSON.parse(JSON.stringify(correlation))
          );

          expect(investigation.correlation.outcome).toBe(
            "unmatched"
          );

          expect(investigation.truncation).toEqual({
            healthChecks: false,
            deploymentStatuses: false
          });
        }
      );

      it("reports ambiguity instead of choosing a run", async () => {
        await saveRun(5004, "workflow_dispatch");

        const { workflowEvidence } =
          await investigate(ownerACookie);

        expect(workflowEvidence.association).toEqual({
          outcome: "ambiguous",
          reason: "multiple_eligible_runs"
        });

        expect(
          workflowEvidence.runs.map(
            (run: { runId: string }) => run.runId
          )
        ).toEqual(["5001", "5002", "5004"]);
      });

      it("reports truncated evidence as insufficient", async () => {
        // Remove the ambiguity, then exceed the limit of 500 pushes.
        await db
          .delete(githubEvents)
          .where(
            and(
              eq(githubEvents.repositoryId, repositoryId),
              sql`${githubEvents.summary} ->> 'runId' = '5004'`
            )
          );

        await pool.query(
          `
            INSERT INTO github_events (
              delivery_id, event_name, repository_id,
              repository_full_name, installation_record_id,
              commit_sha, summary
            )
            SELECT
              gen_random_uuid(), 'push', $1,
              'commitopsy-integration/workflow-service', $2, $3,
              '{"ref": "refs/heads/other"}'::jsonb
            FROM generate_series(1, 500)
          `,
          [repositoryId, installationRecordId, "a".repeat(40)]
        );

        const { workflowEvidence, truncation } =
          await investigate();

        expect(workflowEvidence).toMatchObject({
          association: {
            outcome: "insufficient_evidence",
            reason: "evidence_truncated"
          },
          truncation: {
            workflowRuns: false,
            deployments: false,
            pushes: true
          }
        });

        expect(truncation).toEqual({
          healthChecks: false,
          deploymentStatuses: false
        });
      });

      it("does not expose the evidence to another workspace", async () => {
        const outsider = await request(app)
          .get(investigationPath(workspaceAId, incidentA2Id))
          .set("Cookie", ownerBCookie);

        const ownWorkspace = await request(app)
          .get(investigationPath(workspaceBId, incidentA2Id))
          .set("Cookie", ownerBCookie);

        expect(outsider.status).toBe(404);
        expect(ownWorkspace.status).toBe(404);

        for (const { body } of [outsider, ownWorkspace]) {
          expect(Object.keys(body)).toEqual(["error"]);
        }
      });
    });

    // -------------------------------------------------------------------------
    // Investigation API: read-only behavior
    // -------------------------------------------------------------------------

    it(
      "does not mutate persisted incident or deployment evidence",
      async () => {
        const before =
          await readPersistedEvidenceSnapshot();

        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              incidentAId
            )
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(200);

        const after =
          await readPersistedEvidenceSnapshot();

        expect(after).toEqual(before);
      }
    );

    // -------------------------------------------------------------------------
    // Investigation API: visibility and workspace isolation
    // -------------------------------------------------------------------------

    it(
      "does not expose another workspace's incident",
      async () => {
        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              incidentBId
            )
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "incident_not_found"
        });
      }
    );

    it(
      "returns 404 when the incident does not exist",
      async () => {
        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              Number.MAX_SAFE_INTEGER
            )
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(404);

        expect(response.body).toEqual({
          error: "incident_not_found"
        });
      }
    );

    // -------------------------------------------------------------------------
    // Investigation API: request validation
    // -------------------------------------------------------------------------

    it(
      "rejects an invalid incident ID",
      async () => {
        const response = await request(app)
          .get(
            investigationPath(
              workspaceAId,
              "not-a-number"
            )
          )
          .set("Cookie", ownerACookie);

        expect(response.status).toBe(400);

        expect(response.body).toEqual({
          error: "invalid_incident_id"
        });
      }
    );
  }
);