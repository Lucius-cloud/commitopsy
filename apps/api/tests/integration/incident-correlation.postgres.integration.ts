
import "dotenv/config";

import { randomInt, randomUUID } from "node:crypto";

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
  inArray
} from "drizzle-orm";

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  endpointDeploymentSources,
  githubEvents,
  githubAppInstallations,
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  workspaces,
  type HealthCheckOutcome
} from "../../src/db/schema.js";

import {
  DrizzleHealthCheckRepository
} from "../../src/db/health-check-repository.js";

import {
  DrizzleIncidentCorrelationRepository
} from "../../src/db/incident-correlation-repository.js";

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

const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });

const healthCheckRepository =
  new DrizzleHealthCheckRepository(db);

const correlationRepository =
  new DrizzleIncidentCorrelationRepository(db);

// -----------------------------------------------------------------------------
// Test fixture tracking
// -----------------------------------------------------------------------------

let primaryWorkspaceId: string | undefined;

const createdWorkspaceIds: string[] = [];

const createdEndpointIds: number[] = [];

const createdInstallationIds: string[] = [];

const createdRepositoryIds = new Set<string>();

let databaseReady = false;

function getPrimaryWorkspaceId(): string {
  if (!primaryWorkspaceId) {
    throw new Error(
      "Incident correlation integration workspace has not been initialized"
    );
  }

  return primaryWorkspaceId;
}

/**
 * Generates a numeric GitHub repository ID.
 *
 * The database validates repository_id as a numeric identifier.
 * A timestamp plus a random numeric suffix gives each fixture
 * a distinct value while satisfying that constraint.
 */
function newRepositoryId(): string {
  return `${Date.now()}${randomInt(
    100_000,
    1_000_000
  )}`;
}

/**
 * Generates a compact GitHub resource identifier.
 *
 * Used for deployment IDs and individual deployment-status IDs.
 */
function newGithubResourceId(): string {
  return randomUUID()
    .replaceAll("-", "")
    .slice(0, 20);
}

// -----------------------------------------------------------------------------
// Fixture contracts
// -----------------------------------------------------------------------------

interface IncidentFixture {
  id: number;
  endpointId: number;
  startedAt: Date;
}

interface TestInstallation {
  recordId: string;
  githubInstallationId: string;
  workspaceId: string;
}

interface DeploymentStatusFixture {
  installationRecordId: string | null;
  repositoryId: string;
  repositoryFullName: string;
  sourceEventId: string;
  deploymentId: string;
  environment: string;
  state: string;
  occurredAt: Date | null;
  deploymentCreatedAt: string | null;
  commitSha?: string;
  receivedAt?: Date;
}

// -----------------------------------------------------------------------------
// Workspace and endpoint helpers
// -----------------------------------------------------------------------------

async function createWorkspace(
  name: string
): Promise<string> {
  const [created] = await db
    .insert(workspaces)
    .values({
      name: `${name} ${randomUUID()}`
    })
    .returning({
      id: workspaces.id
    });

  if (!created) {
    throw new Error(
      "Failed to create incident correlation integration workspace"
    );
  }

  createdWorkspaceIds.push(created.id);

  return created.id;
}

async function createEndpoint(
  workspaceId: string,
  name: string
): Promise<number> {
  const [created] = await db
    .insert(monitoredEndpoints)
    .values({
      workspaceId,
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
      "Failed to create incident correlation integration endpoint"
    );
  }

  createdEndpointIds.push(created.id);

  return created.id;
}

// -----------------------------------------------------------------------------
// GitHub App installation fixtures
// -----------------------------------------------------------------------------

/**
 * Creates a real active GitHub App installation record.
 *
 * Correlation fixtures use the internal database UUID as provenance.
 * They never use the external GitHub installation ID as a substitute
 * for the internal installation record ID.
 */
async function createInstallation(
  workspaceId: string
): Promise<TestInstallation> {
  const now = new Date();

  const githubInstallationId = newRepositoryId();

  const [created] = await db
    .insert(githubAppInstallations)
    .values({
      workspaceId,

      installationId: githubInstallationId,

      accountId: newRepositoryId(),

      accountLogin: `commitopsy-${randomUUID().slice(0, 12)}`,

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

      linkedByUserId: null,

      suspendedAt: null,

      removedAt: null,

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
      "Failed to create incident correlation GitHub installation"
    );
  }

  createdInstallationIds.push(created.id);

  return {
    recordId: created.id,
    githubInstallationId,
    workspaceId
  };
}

// -----------------------------------------------------------------------------
// Incident creation helpers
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
 * Creates a real incident through the health-check repository.
 *
 * This ensures the correlation repository is tested against an incident
 * and evidence actually persisted by the existing incident detection flow.
 */
async function createIncident(
  endpointId: number
): Promise<IncidentFixture> {
  await saveObservation(endpointId, "unhealthy");

  await saveObservation(endpointId, "unhealthy");

  const [created] = await db
    .select({
      id: incidents.id,
      endpointId: incidents.endpointId,
      startedAt: incidents.startedAt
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
      "Failed to create incident for correlation integration test"
    );
  }

  return created;
}

// -----------------------------------------------------------------------------
// Endpoint deployment mapping helpers
// -----------------------------------------------------------------------------

async function createDeploymentMapping(input: {
  endpointId: number;
  installationRecordId: string | null;
  repositoryId: string;
  repositoryFullName: string;
  environment?: string;
  createdAt: Date;
  retiredAt?: Date | null;
}) {
  const [created] = await db
    .insert(endpointDeploymentSources)
    .values({
      endpointId: input.endpointId,

      installationRecordId: input.installationRecordId,

      repositoryId: input.repositoryId,

      repositoryFullName: input.repositoryFullName,

      environment: input.environment ?? "production",

      createdAt: input.createdAt,

      retiredAt: input.retiredAt ?? null
    })
    .returning({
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
    });

  if (!created) {
    throw new Error(
      "Failed to create endpoint deployment mapping"
    );
  }

  return created;
}

// -----------------------------------------------------------------------------
// GitHub deployment-status event persistence
// -----------------------------------------------------------------------------

/**
 * Inserts a persisted deployment-status event directly into PostgreSQL.
 *
 * The event summary deliberately stores deploymentCreatedAt separately
 * from occurredAt. This mirrors the normalized webhook representation.
 *
 * The internal installation record ID is persisted explicitly so
 * correlation tests exercise the same provenance contract as the
 * authorized GitHub App ingestion path.
 *
 * Direct insertion keeps these repository tests independent of HTTP
 * signature verification, which is tested separately.
 */
async function insertDeploymentStatus(
  input: DeploymentStatusFixture
): Promise<number> {
  createdRepositoryIds.add(input.repositoryId);

  const summary = {
    deploymentCreatedAt: input.deploymentCreatedAt,
    statusCreatedAt: input.occurredAt?.toISOString() ?? null
  };

  const result = await pool.query<{ id: string }>(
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
        summary,
        received_at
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
        $11::jsonb,
        $12
      )
      RETURNING id
    `,
    [
      randomUUID(),
      input.repositoryId,
      input.repositoryFullName,
      input.installationRecordId,
      input.occurredAt,
      input.commitSha ?? "a".repeat(40),
      input.sourceEventId,
      input.deploymentId,
      input.environment,
      input.state,
      JSON.stringify(summary),
      input.receivedAt ?? new Date()
    ]
  );

  const created = result.rows[0];

  if (!created) {
    throw new Error(
      "Failed to persist deployment-status integration event"
    );
  }

  return Number(created.id);
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Incident correlation PostgreSQL integration", () => {
  beforeAll(async () => {
    // Verify required migrated tables and columns.
    await pool.query(
      "SELECT 1 FROM workspaces LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM monitored_endpoints LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM health_check_results LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM incidents LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM endpoint_deployment_sources LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM github_app_installations LIMIT 0"
    );

    await pool.query(`
      SELECT
        delivery_id,
        event_name,
        repository_id,
        installation_record_id,
        occurred_at,
        source_event_id,
        deployment_id,
        deployment_environment,
        deployment_state,
        summary
      FROM github_events
      LIMIT 0
    `);

    databaseReady = true;

    primaryWorkspaceId = await createWorkspace(
      "Incident correlation integration"
    );
  });

  afterAll(async () => {
    try {
      if (databaseReady) {
        // ---------------------------------------------------------------------
        // 1. Delete test GitHub events first.
        //
        // Events reference installation records through their
        // installation_record_id foreign key.
        // ---------------------------------------------------------------------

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

        // ---------------------------------------------------------------------
        // 2. Delete incidents before their health-check evidence.
        // ---------------------------------------------------------------------

        if (createdEndpointIds.length > 0) {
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

          // ---------------------------------------------------------------
          // 3. Delete deployment-source mappings.
          //
          // Mappings reference both monitored endpoints and GitHub
          // App installations. Remove them before either parent.
          // ---------------------------------------------------------------

          await db
            .delete(endpointDeploymentSources)
            .where(
              inArray(
                endpointDeploymentSources.endpointId,
                createdEndpointIds
              )
            );

          // ---------------------------------------------------------------
          // 4. Delete monitored endpoints.
          // ---------------------------------------------------------------

          await db
            .delete(monitoredEndpoints)
            .where(
              inArray(
                monitoredEndpoints.id,
                createdEndpointIds
              )
            );
        }

        // ---------------------------------------------------------------------
        // 5. Delete GitHub App installations.
        //
        // Their event and deployment-source references have now been
        // removed. The installation foreign keys remain restrictive.
        // ---------------------------------------------------------------------

        if (createdInstallationIds.length > 0) {
          await db
            .delete(githubAppInstallations)
            .where(
              inArray(
                githubAppInstallations.id,
                createdInstallationIds
              )
            );
        }

        // ---------------------------------------------------------------------
        // 6. Delete workspaces last.
        // ---------------------------------------------------------------------

        if (createdWorkspaceIds.length > 0) {
          await db
            .delete(workspaces)
            .where(
              inArray(
                workspaces.id,
                createdWorkspaceIds
              )
            );
        }
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Persisted deployment evidence
  // ---------------------------------------------------------------------------

  it("associates a persisted successful deployment using its creation timestamp", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Persisted deployment timestamp test"
    );

    const incident = await createIncident(endpointId);

    const installation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const repositoryId = newRepositoryId();

    const deploymentId = newGithubResourceId();

    const deploymentCreatedAt = new Date(
      incident.startedAt.getTime() - 5 * 60 * 1000
    );

    const earlierStatusAt = new Date(
      incident.startedAt.getTime() - 2 * 60 * 1000
    );

    const successfulStatusAt = new Date(
      incident.startedAt.getTime() - 60 * 1000
    );

    const mapping = await createDeploymentMapping({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/commitopsy",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    const earlierStatusSourceId = newGithubResourceId();

    const successfulStatusSourceId = newGithubResourceId();

    // Deliberately insert the later success first.
    // The repository must evaluate source timestamps, not insertion order.
    await insertDeploymentStatus({
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/commitopsy",
      sourceEventId: successfulStatusSourceId,
      deploymentId,
      environment: "production",
      state: "success",
      occurredAt: successfulStatusAt,
      deploymentCreatedAt: deploymentCreatedAt.toISOString()
    });

    await insertDeploymentStatus({
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/commitopsy",
      sourceEventId: earlierStatusSourceId,
      deploymentId,
      environment: "production",
      state: "in_progress",
      occurredAt: earlierStatusAt,
      deploymentCreatedAt: deploymentCreatedAt.toISOString()
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toMatchObject({
      outcome: "associated",
      ruleVersion: "deployment-window-v2",
      deployment: {
        mappingId: mapping.id,
        deploymentId,
        deploymentStatusId: successfulStatusSourceId,
        repositoryId,
        repositoryFullName: "acme/commitopsy",
        environment: "production",
        deploymentCreatedAt,
        successfulStatusAt
      }
    });
  });

  it.each([
    ["1 ms before the window", -15 * 60 * 1000 - 1, false],
    ["at the window start", -15 * 60 * 1000, true],
    ["1 ms inside the window", -15 * 60 * 1000 + 1, true],
    ["at the incident", 0, true],
    ["1 ms after the incident", 1, false]
  ])("loads a success that occurred %s", async (_label, offset, associated) => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Correlation window boundary test"
    );
    const incident = await createIncident(endpointId);
    const installation = await createInstallation(
      getPrimaryWorkspaceId()
    );
    const repositoryId = newRepositoryId();

    const at = (milliseconds: number) =>
      new Date(incident.startedAt.getTime() + milliseconds);

    await createDeploymentMapping({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/commitopsy",
      createdAt: at(-60 * 60 * 1000)
    });

    await insertDeploymentStatus({
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/commitopsy",
      sourceEventId: newGithubResourceId(),
      deploymentId: newGithubResourceId(),
      environment: "production",
      state: "success",
      occurredAt: at(offset),
      deploymentCreatedAt: at(-20 * 60 * 1000).toISOString()
    });

    expect(
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      })
    ).toMatchObject(
      associated
        ? { outcome: "associated", correlationWindowMs: 900_000 }
        : { outcome: "unmatched" }
    );
  });

  // ---------------------------------------------------------------------------
  // Explaining every deployment that was considered
  // ---------------------------------------------------------------------------

  async function createDecisionFixture(name: string) {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      name
    );
    const incident = await createIncident(endpointId);
    const installation = await createInstallation(
      getPrimaryWorkspaceId()
    );
    const repositoryId = newRepositoryId();

    const minutes = (value: number) =>
      new Date(incident.startedAt.getTime() + value * 60_000);

    await createDeploymentMapping({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/commitopsy",
      environment: "production",
      createdAt: minutes(-7 * 24 * 60)
    });

    const deploy = async (
      minute: number,
      overrides: Partial<DeploymentStatusFixture> = {}
    ) => {
      const deploymentId = newGithubResourceId();

      await insertDeploymentStatus({
        installationRecordId: installation.recordId,
        repositoryId,
        repositoryFullName: "acme/commitopsy",
        sourceEventId: newGithubResourceId(),
        deploymentId,
        environment: "production",
        state: "success",
        occurredAt: minutes(minute),
        deploymentCreatedAt: minutes(minute - 1).toISOString(),
        ...overrides
      });

      return deploymentId;
    };

    const evaluate = (
      workspaceId = getPrimaryWorkspaceId()
    ) =>
      correlationRepository.evaluateForWorkspace({
        incidentId: incident.id,
        workspaceId
      });

    return { deploy, evaluate, installation, minutes };
  }

  it("explains the deployments it rules out without changing the result", async () => {
    const { deploy, evaluate, installation } =
      await createDecisionFixture("Decision explanation test");

    const fits = await deploy(-4);
    const before = await evaluate();

    const early = await deploy(-19);
    const staging = await deploy(-2, {
      environment: "staging"
    });
    const late = await deploy(2);

    // None of these may be listed.
    const longAgo = await deploy(-25 * 60);
    const muchLater = await deploy(61);
    const unverified = await deploy(-3, {
      installationRecordId: null
    });
    const otherInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );
    const unrelated = await deploy(-3, {
      installationRecordId: otherInstallation.recordId
    });

    const after = await evaluate();

    expect(after?.correlation).toMatchObject({
      outcome: "associated",
      deployment: { deploymentId: fits }
    });
    expect(after?.correlation).toEqual(before?.correlation);

    expect(
      after?.deploymentDecision.candidates.map(
        ({ deploymentId, verdict, checks }) => ({
          deploymentId,
          verdict,
          notPassed: checks
            .filter(({ outcome }) => outcome !== "passed")
            .map(({ check, outcome }) => `${check} ${outcome}`)
        })
      )
    ).toEqual([
      { deploymentId: fits, verdict: "fits", notPassed: [] },
      {
        deploymentId: staging,
        verdict: "ruled_out",
        notPassed: ["environment failed"]
      },
      {
        deploymentId: late,
        verdict: "ruled_out",
        notPassed: ["in_window failed"]
      },
      {
        deploymentId: early,
        verdict: "ruled_out",
        notPassed: ["in_window failed"]
      }
    ]);
    expect(after?.deploymentDecision.truncated).toBe(false);

    const serialized = JSON.stringify(after);

    for (const hidden of [
      longAgo,
      muchLater,
      unverified,
      unrelated,
      installation.recordId,
      otherInstallation.recordId
    ]) {
      expect(serialized).not.toContain(hidden);
    }
  });

  it("finds the result of a deployment that was going out", async () => {
    const { deploy, evaluate, minutes } =
      await createDecisionFixture("Rollout decision test");
    const deploymentId = newGithubResourceId();
    const report = (minute: number, state: string) =>
      deploy(minute, {
        deploymentId,
        state,
        deploymentCreatedAt: minutes(-2).toISOString()
      });

    await report(-1, "in_progress");
    expect((await evaluate())?.correlation).toEqual({
      outcome: "ambiguous",
      reason: "rollout_result_not_recorded",
      deploymentIds: [deploymentId]
    });

    await report(15 + 1 / 60_000, "failure");
    expect((await evaluate())?.correlation.outcome).toBe("ambiguous");

    await report(15, "success");
    const result = await evaluate();

    expect(result?.correlation).toMatchObject({
      outcome: "associated",
      deployment: { deploymentId, successfulStatusAt: minutes(15) }
    });
    expect(result?.deploymentDecision.candidates).toMatchObject([
      { deploymentId, verdict: "fits", goingOut: true }
    ]);
  });

  it("ignores an event without a time that arrived before the window", async () => {
    const { deploy, evaluate, minutes } =
      await createDecisionFixture("Undated event test");

    await deploy(-4);

    for (const [minute, outcome] of [
      [-15 - 1 / 60_000, "associated"],
      [7 * 24 * 60 + 15, "associated"],
      [-15, "insufficient_evidence"]
    ] as const) {
      await deploy(-4, {
        occurredAt: null,
        receivedAt: minutes(minute)
      });
      expect((await evaluate())?.correlation.outcome).toBe(outcome);
    }
  });

  it("lists the nearest deployments and reports that others exist", async () => {
    const { deploy, evaluate } = await createDecisionFixture(
      "Decision limit test"
    );

    const fits = await deploy(-10);
    const early = [];

    for (let index = 0; index < 21; index += 1) {
      early.push(await deploy(-20 - index));
    }

    const result = await evaluate();

    expect(
      result?.deploymentDecision.candidates.map(
        ({ deploymentId }) => deploymentId
      )
    ).toEqual([fits, ...early.slice(0, 19)]);
    expect(result?.deploymentDecision.truncated).toBe(true);
  });

  it("explains nothing to another workspace", async () => {
    const { deploy, evaluate } = await createDecisionFixture(
      "Decision isolation test"
    );
    await deploy(-4);

    expect(
      await evaluate(
        await createWorkspace("Decision isolation outsider")
      )
    ).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Historical mapping resolution across installations
  // ---------------------------------------------------------------------------

  it("uses the historical installation mapping active when the deployment was created even when success arrives after retirement", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Historical deployment mapping test"
    );

    const incident = await createIncident(endpointId);

    const oldInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const currentInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const oldRepositoryId = newRepositoryId();

    const currentRepositoryId = newRepositoryId();

    const deploymentId = newGithubResourceId();

    const deploymentCreatedAt = new Date(
      incident.startedAt.getTime() - 5 * 60 * 1000
    );

    const mappingRetiredAt = new Date(
      incident.startedAt.getTime() - 30 * 1000
    );

    const successfulStatusAt = new Date(
      incident.startedAt.getTime() - 10 * 1000
    );

    const oldMapping = await createDeploymentMapping({
      endpointId,
      installationRecordId: oldInstallation.recordId,
      repositoryId: oldRepositoryId,
      repositoryFullName: "acme/old-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      ),
      retiredAt: mappingRetiredAt
    });

    const currentMapping = await createDeploymentMapping({
      endpointId,
      installationRecordId: currentInstallation.recordId,
      repositoryId: currentRepositoryId,
      repositoryFullName: "acme/new-service",
      environment: "production",
      createdAt: mappingRetiredAt,
      retiredAt: null
    });

    expect(oldMapping.installationRecordId).toBe(
      oldInstallation.recordId
    );

    expect(currentMapping.installationRecordId).toBe(
      currentInstallation.recordId
    );

    const statusSourceId = newGithubResourceId();

    // The successful status belongs to the old installation.
    // Its delivery arrives after the old mapping has been retired.
    await insertDeploymentStatus({
      installationRecordId: oldInstallation.recordId,
      repositoryId: oldRepositoryId,
      repositoryFullName: "acme/old-service",
      sourceEventId: statusSourceId,
      deploymentId,
      environment: "production",
      state: "success",
      occurredAt: successfulStatusAt,
      deploymentCreatedAt: deploymentCreatedAt.toISOString()
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    // The deployment was created while the old installation mapping
    // was active, so the historical mapping remains authoritative.
    expect(result).toMatchObject({
      outcome: "associated",
      deployment: {
        mappingId: oldMapping.id,
        deploymentId,
        deploymentStatusId: statusSourceId,
        repositoryId: oldRepositoryId,
        repositoryFullName: "acme/old-service",
        environment: "production",
        deploymentCreatedAt,
        successfulStatusAt
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Incomplete persisted evidence
  // ---------------------------------------------------------------------------

  it("reports insufficient evidence when deployment creation metadata is missing", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Missing deployment creation timestamp test"
    );

    const incident = await createIncident(endpointId);

    const installation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const repositoryId = newRepositoryId();

    await createDeploymentMapping({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/incomplete-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    const statusEventId = await insertDeploymentStatus({
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/incomplete-service",
      sourceEventId: newGithubResourceId(),
      deploymentId: newGithubResourceId(),
      environment: "production",
      state: "success",
      occurredAt: new Date(
        incident.startedAt.getTime() - 60 * 1000
      ),
      deploymentCreatedAt: null
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toMatchObject({
      outcome: "insufficient_evidence",
      reason: "deployment_status_missing_timestamp_or_identity",
      affectedEventIds: [statusEventId]
    });
  });

  // ---------------------------------------------------------------------------
  // Repository scoping
  // ---------------------------------------------------------------------------

  it("does not use deployment events from repositories outside the endpoint mapping", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Unmapped repository isolation test"
    );

    const incident = await createIncident(endpointId);

    const installation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const mappedRepositoryId = newRepositoryId();

    const unrelatedRepositoryId = newRepositoryId();

    await createDeploymentMapping({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId: mappedRepositoryId,
      repositoryFullName: "acme/monitored-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    // This successful deployment belongs to another repository.
    // It must not be associated with the monitored endpoint.
    await insertDeploymentStatus({
      installationRecordId: installation.recordId,
      repositoryId: unrelatedRepositoryId,
      repositoryFullName: "acme/unrelated-service",
      sourceEventId: newGithubResourceId(),
      deploymentId: newGithubResourceId(),
      environment: "production",
      state: "success",
      occurredAt: new Date(
        incident.startedAt.getTime() - 60 * 1000
      ),
      deploymentCreatedAt: new Date(
        incident.startedAt.getTime() - 5 * 60 * 1000
      ).toISOString()
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  // ---------------------------------------------------------------------------
  // Legacy mapping provenance
  // ---------------------------------------------------------------------------

  it("does not associate deployment evidence through a legacy mapping without installation provenance", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Legacy mapping provenance test"
    );

    const incident = await createIncident(endpointId);

    const repositoryId = newRepositoryId();

    // This mapping represents a pre-0007 historical mapping.
    // Its installation identity is deliberately unknown.
    await createDeploymentMapping({
      endpointId,
      installationRecordId: null,
      repositoryId,
      repositoryFullName: "acme/legacy-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_verified_deployment_mapping"
    });
  });

  // ---------------------------------------------------------------------------
  // Legacy event provenance
  // ---------------------------------------------------------------------------

  it("does not associate a legacy deployment event without installation provenance", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Legacy event provenance test"
    );

    const incident = await createIncident(endpointId);

    const installation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const repositoryId = newRepositoryId();

    await createDeploymentMapping({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId,
      repositoryFullName: "acme/verified-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    // A legacy event has no verified installation provenance.
    await insertDeploymentStatus({
      installationRecordId: null,
      repositoryId,
      repositoryFullName: "acme/verified-service",
      sourceEventId: newGithubResourceId(),
      deploymentId: newGithubResourceId(),
      environment: "production",
      state: "success",
      occurredAt: new Date(
        incident.startedAt.getTime() - 60 * 1000
      ),
      deploymentCreatedAt: new Date(
        incident.startedAt.getTime() - 5 * 60 * 1000
      ).toISOString()
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  // ---------------------------------------------------------------------------
  // Cross-installation evidence rejection
  // ---------------------------------------------------------------------------

  it("does not use a deployment event from another installation even when repository ID matches", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Cross-installation deployment evidence test"
    );

    const incident = await createIncident(endpointId);

    const trustedInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const foreignInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const repositoryId = newRepositoryId();

    await createDeploymentMapping({
      endpointId,
      installationRecordId: trustedInstallation.recordId,
      repositoryId,
      repositoryFullName: "acme/shared-repository",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    // Same repository ID, but this event was authorized by a different
    // internal GitHub App installation.
    await insertDeploymentStatus({
      installationRecordId: foreignInstallation.recordId,
      repositoryId,
      repositoryFullName: "acme/shared-repository",
      sourceEventId: newGithubResourceId(),
      deploymentId: newGithubResourceId(),
      environment: "production",
      state: "success",
      occurredAt: new Date(
        incident.startedAt.getTime() - 60 * 1000
      ),
      deploymentCreatedAt: new Date(
        incident.startedAt.getTime() - 5 * 60 * 1000
      ).toISOString()
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  // ---------------------------------------------------------------------------
  // Mixed installation status history
  // ---------------------------------------------------------------------------

  it("does not allow a success from another installation to override a trusted installation failure", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Mixed installation deployment status test"
    );

    const incident = await createIncident(endpointId);

    const trustedInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const foreignInstallation = await createInstallation(
      getPrimaryWorkspaceId()
    );

    const repositoryId = newRepositoryId();

    const deploymentId = newGithubResourceId();

    const deploymentCreatedAt = new Date(
      incident.startedAt.getTime() - 5 * 60 * 1000
    );

    await createDeploymentMapping({
      endpointId,
      installationRecordId: trustedInstallation.recordId,
      repositoryId,
      repositoryFullName: "acme/mixed-installation-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      )
    });

    // A failure event from the mapped installation.
    await insertDeploymentStatus({
      installationRecordId: trustedInstallation.recordId,
      repositoryId,
      repositoryFullName: "acme/mixed-installation-service",
      sourceEventId: newGithubResourceId(),
      deploymentId,
      environment: "production",
      state: "failure",
      occurredAt: new Date(
        incident.startedAt.getTime() - 2 * 60 * 1000
      ),
      deploymentCreatedAt: deploymentCreatedAt.toISOString()
    });

    // A later success from a different installation must not override
    // the trusted installation's failure status.
    await insertDeploymentStatus({
      installationRecordId: foreignInstallation.recordId,
      repositoryId,
      repositoryFullName: "acme/mixed-installation-service",
      sourceEventId: newGithubResourceId(),
      deploymentId,
      environment: "production",
      state: "success",
      occurredAt: new Date(
        incident.startedAt.getTime() - 60 * 1000
      ),
      deploymentCreatedAt: deploymentCreatedAt.toISOString()
    });

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: getPrimaryWorkspaceId()
      });

    expect(result).toEqual({
      outcome: "unmatched",
      reason: "no_successful_deployment_in_window"
    });
  });

  // ---------------------------------------------------------------------------
  // Workspace isolation
  // ---------------------------------------------------------------------------

  it("returns null when the incident belongs to another workspace", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Workspace isolation correlation test"
    );

    const incident = await createIncident(endpointId);

    const foreignWorkspaceId = await createWorkspace(
      "Foreign incident correlation"
    );

    const result =
      await correlationRepository.correlateForWorkspace({
        incidentId: incident.id,
        workspaceId: foreignWorkspaceId
      });

    // An incident belonging to another workspace must be indistinguishable
    // from an incident that does not exist.
    expect(result).toBeNull();
  });
});
