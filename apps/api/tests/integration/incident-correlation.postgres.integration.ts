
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

interface DeploymentStatusFixture {
  repositoryId: string;
  repositoryFullName: string;
  sourceEventId: string;
  deploymentId: string;
  environment: string;
  state: string;
  occurredAt: Date | null;
  deploymentCreatedAt: string | null;
  commitSha?: string;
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
// Incident creation helpers
// -----------------------------------------------------------------------------

async function saveObservation(
  endpointId: number,
  outcome: HealthCheckOutcome
) {
  return healthCheckRepository.saveResult({
    endpointId,
    outcome,
    httpStatus: outcome === "healthy" ? 204 : 503,
    latencyMs: 25,
    failureCode: outcome === "healthy" ? null : "http_error"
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
      repositoryId: input.repositoryId,
      repositoryFullName: input.repositoryFullName,
      environment: input.environment ?? "production",
      createdAt: input.createdAt,
      retiredAt: input.retiredAt ?? null
    })
    .returning({
      id: endpointDeploymentSources.id,
      endpointId: endpointDeploymentSources.endpointId,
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
 * Direct insertion keeps these repository tests independent of HTTP
 * signature verification, which is already tested separately.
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
        $10::jsonb
      )
      RETURNING id
    `,
    [
      randomUUID(),
      input.repositoryId,
      input.repositoryFullName,
      input.occurredAt,
      input.commitSha ?? "a".repeat(40),
      input.sourceEventId,
      input.deploymentId,
      input.environment,
      input.state,
      JSON.stringify(summary)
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
    // Verify that migration 0003 has created the required tables and columns.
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

    await pool.query(`
      SELECT
        delivery_id,
        event_name,
        repository_id,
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
      if (
        databaseReady &&
        createdRepositoryIds.size > 0
      ) {
        await db
          .delete(githubEvents)
          .where(
            inArray(
              githubEvents.repositoryId,
              [...createdRepositoryIds]
            )
          );
      }

      if (
        databaseReady &&
        createdEndpointIds.length > 0
      ) {
        // Delete incidents before their health-check evidence.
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
          .delete(endpointDeploymentSources)
          .where(
            inArray(
              endpointDeploymentSources.endpointId,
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

      if (
        databaseReady &&
        createdWorkspaceIds.length > 0
      ) {
        await db
          .delete(workspaces)
          .where(
            inArray(
              workspaces.id,
              createdWorkspaceIds
            )
          );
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
      ruleVersion: "deployment-window-v1",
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

  // ---------------------------------------------------------------------------
  // Historical mapping resolution
  // ---------------------------------------------------------------------------

  it("uses the historical mapping active when the deployment was created even when success arrives after retirement", async () => {
    const endpointId = await createEndpoint(
      getPrimaryWorkspaceId(),
      "Historical deployment mapping test"
    );

    const incident = await createIncident(endpointId);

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
      repositoryId: oldRepositoryId,
      repositoryFullName: "acme/old-service",
      environment: "production",
      createdAt: new Date(
        incident.startedAt.getTime() - 20 * 60 * 1000
      ),
      retiredAt: mappingRetiredAt
    });

    await createDeploymentMapping({
      endpointId,
      repositoryId: currentRepositoryId,
      repositoryFullName: "acme/new-service",
      environment: "production",
      createdAt: mappingRetiredAt,
      retiredAt: null
    });

    const statusSourceId = newGithubResourceId();

    await insertDeploymentStatus({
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

    const repositoryId = newRepositoryId();

    const mappingCreatedAt = new Date(
      incident.startedAt.getTime() - 20 * 60 * 1000
    );

    await createDeploymentMapping({
      endpointId,
      repositoryId,
      repositoryFullName: "acme/incomplete-service",
      environment: "production",
      createdAt: mappingCreatedAt
    });

    const statusEventId = await insertDeploymentStatus({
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

    const mappedRepositoryId = newRepositoryId();

    const unrelatedRepositoryId = newRepositoryId();

    await createDeploymentMapping({
      endpointId,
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
