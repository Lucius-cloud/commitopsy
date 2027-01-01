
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
  eq,
  inArray
} from "drizzle-orm";

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  endpointDeploymentSources,
  githubAppInstallations,
  githubAppRepositories,
  monitoredEndpoints,
  workspaces
} from "../../src/db/schema.js";

import {
  DrizzleWorkspaceEndpointRepository
} from "../../src/db/workspace-endpoint-repository.js";

// -----------------------------------------------------------------------------
// Database safety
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

const repository = new DrizzleWorkspaceEndpointRepository(db);

// -----------------------------------------------------------------------------
// Test fixture tracking
// -----------------------------------------------------------------------------

let databaseReady = false;

const createdWorkspaceIds: string[] = [];
const createdEndpointIds: number[] = [];
const createdInstallationIds: string[] = [];
const createdRepositoryRecordIds: string[] = [];

const productionWorkflow = {
  productionWorkflowId: "1001",
  productionWorkflowPath: ".github/workflows/deploy.yml"
};

let githubIdSequence = 0;

function nextGithubId(): string {
  githubIdSequence += 1;

  return (
    BigInt(Date.now()) * 1000n +
    BigInt(githubIdSequence)
  ).toString();
}

// -----------------------------------------------------------------------------
// Fixture helpers
// -----------------------------------------------------------------------------

async function createWorkspace(): Promise<string> {
  const [created] = await db
    .insert(workspaces)
    .values({
      name: `Deployment source test ${randomUUID()}`,
      personalOwnerUserId: null
    })
    .returning({
      id: workspaces.id
    });

  if (!created) {
    throw new Error("Failed to create test workspace");
  }

  createdWorkspaceIds.push(created.id);

  return created.id;
}

async function createEndpoint(
  workspaceId: string
): Promise<number> {
  const [created] = await db
    .insert(monitoredEndpoints)
    .values({
      workspaceId,
      name: `Deployment source endpoint ${randomUUID()}`,
      url: `https://${randomUUID()}.example.invalid/health`,
      intervalSeconds: 60,
      // A development server using this database would check it otherwise, and
      // its results would block the cleanup below.
      enabled: false
    })
    .returning({
      id: monitoredEndpoints.id
    });

  if (!created) {
    throw new Error("Failed to create test endpoint");
  }

  createdEndpointIds.push(created.id);

  return created.id;
}

interface TestInstallation {
  recordId: string;
  githubInstallationId: string;
  workspaceId: string;
}

async function createInstallation(
  workspaceId: string,
  status: "active" | "suspended" | "removed" = "active"
): Promise<TestInstallation> {
  const now = new Date();

  const githubInstallationId = nextGithubId();

  const [created] = await db
    .insert(githubAppInstallations)
    .values({
      workspaceId,

      installationId: githubInstallationId,

      accountId: nextGithubId(),

      accountLogin: "commitopsy-test-org",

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

      status,

      linkedByUserId: null,

      suspendedAt:
        status === "suspended" ? now : null,

      removedAt:
        status === "removed" ? now : null,

      githubCreatedAt: now,

      repositorySyncGeneration: 1
    })
    .returning({
      id: githubAppInstallations.id
    });

  if (!created) {
    throw new Error("Failed to create test GitHub installation");
  }

  createdInstallationIds.push(created.id);

  return {
    recordId: created.id,
    githubInstallationId,
    workspaceId
  };
}

interface TestRepository {
  repositoryId: string;
  fullName: string;
}

interface TestRepositoryOptions {
  archived?: boolean;
  disabled?: boolean;
  removed?: boolean;
}

async function createRepository(
  installationRecordId: string,
  options: TestRepositoryOptions = {}
): Promise<TestRepository> {
  const repositoryId = nextGithubId();

  const name = `repository-${repositoryId}`;

  const fullName = `commitopsy/${name}`;

  const now = new Date();

  const [created] = await db
    .insert(githubAppRepositories)
    .values({
      installationRecordId,

      repositoryId,

      name,

      fullName,

      ownerId: nextGithubId(),

      ownerLogin: "commitopsy-test-org",

      visibility: "private",

      isPrivate: true,

      htmlUrl: `https://github.com/${fullName}`,

      defaultBranch: "main",

      archived: options.archived ?? false,

      disabled: options.disabled ?? false,

      githubCreatedAt: now,

      githubUpdatedAt: now,

      lastSeenSyncGeneration: 1,

      removedAt: options.removed ? now : null
    })
    .returning({
      id: githubAppRepositories.id
    });

  if (!created) {
    throw new Error("Failed to create test GitHub repository");
  }

  createdRepositoryRecordIds.push(created.id);

  return {
    repositoryId,
    fullName
  };
}

async function getDeploymentSources(endpointId: number) {
  return db
    .select()
    .from(endpointDeploymentSources)
    .where(
      eq(
        endpointDeploymentSources.endpointId,
        endpointId
      )
    )
    .orderBy(
      endpointDeploymentSources.createdAt,
      endpointDeploymentSources.id
    );
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Deployment-source PostgreSQL integration", () => {
  beforeAll(async () => {
    // Verify all required migrated tables exist.
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM monitored_endpoints LIMIT 0");
    await pool.query("SELECT 1 FROM endpoint_deployment_sources LIMIT 0");
    await pool.query("SELECT 1 FROM github_app_installations LIMIT 0");
    await pool.query("SELECT 1 FROM github_app_repositories LIMIT 0");

    databaseReady = true;
  });

  afterAll(async () => {
    try {
      if (databaseReady) {
        // ---------------------------------------------------------------------
        // 1. Delete deployment-source mappings first.
        //
        // These rows reference GitHub installations through the
        // installationRecordId foreign key with ON DELETE RESTRICT.
        // ---------------------------------------------------------------------

        if (createdInstallationIds.length > 0) {
          await db
            .delete(endpointDeploymentSources)
            .where(
              inArray(
                endpointDeploymentSources.installationRecordId,
                createdInstallationIds
              )
            );
        }

        // ---------------------------------------------------------------------
        // 2. Delete GitHub repository catalogue records.
        //
        // createdRepositoryRecordIds contains github_app_repositories.id,
        // not installationRecordId.
        // ---------------------------------------------------------------------

        if (createdRepositoryRecordIds.length > 0) {
          await db
            .delete(githubAppRepositories)
            .where(
              inArray(
                githubAppRepositories.id,
                createdRepositoryRecordIds
              )
            );
        }

        // ---------------------------------------------------------------------
        // 3. Delete GitHub App installations.
        //
        // Their repository and deployment-source references have now
        // been removed.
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
        // 4. Delete monitored endpoints.
        //
        // Any remaining deployment-source history is removed through
        // the endpoint's existing ON DELETE CASCADE relationship.
        // ---------------------------------------------------------------------

        if (createdEndpointIds.length > 0) {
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
        // 5. Delete workspaces.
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
  // Initial configuration and idempotency
  // ---------------------------------------------------------------------------

  it("configures a deployment source and treats identical configuration as idempotent", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const githubRepository = await createRepository(
      installation.recordId
    );

    const input = {
      endpointId,
      workspaceId,
      installationId: installation.githubInstallationId,
      repositoryId: githubRepository.repositoryId,
      environment: " production ",
      ...productionWorkflow
    };

    const firstResult =
      await repository.configureDeploymentSourceForWorkspace(
        input
      );

    expect(firstResult.status).toBe("configured");

    if (firstResult.status !== "configured") {
      throw new Error("Expected deployment source configuration");
    }

    expect(firstResult.replaced).toBe(false);

    expect(firstResult.deploymentSource).toMatchObject({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId: githubRepository.repositoryId,
      repositoryFullName: githubRepository.fullName,
      environment: "production",
      ...productionWorkflow,
      retiredAt: null
    });

    const repeatedResult =
      await repository.configureDeploymentSourceForWorkspace(
        input
      );

    expect(repeatedResult.status).toBe("configured");

    if (repeatedResult.status !== "configured") {
      throw new Error("Expected idempotent configuration");
    }

    expect(repeatedResult.replaced).toBe(false);

    expect(repeatedResult.deploymentSource.id).toBe(
      firstResult.deploymentSource.id
    );

    expect(
      repeatedResult.deploymentSource.installationRecordId
    ).toBe(installation.recordId);

    const history = await getDeploymentSources(endpointId);

    // Repeating the same mapping must not create another history row.
    expect(history).toHaveLength(1);

    expect(history[0]?.retiredAt).toBeNull();

    expect(history[0]?.installationRecordId).toBe(
      installation.recordId
    );
  });

  // ---------------------------------------------------------------------------
  // Replacement and historical intervals
  // ---------------------------------------------------------------------------

  it("replaces an active mapping while preserving its historical interval", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const firstRepository = await createRepository(
      installation.recordId
    );

    const secondRepository = await createRepository(
      installation.recordId
    );

    const firstResult =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId: installation.githubInstallationId,
        repositoryId: firstRepository.repositoryId,
        environment: "production",
        ...productionWorkflow
      });

    expect(firstResult.status).toBe("configured");

    if (firstResult.status !== "configured") {
      throw new Error("Initial deployment source was not configured");
    }

    const replacementResult =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId: installation.githubInstallationId,
        repositoryId: secondRepository.repositoryId,
        environment: "production",
        ...productionWorkflow
      });

    expect(replacementResult.status).toBe("configured");

    if (replacementResult.status !== "configured") {
      throw new Error("Replacement deployment source was not configured");
    }

    expect(replacementResult.replaced).toBe(true);

    expect(replacementResult.deploymentSource).toMatchObject({
      endpointId,
      installationRecordId: installation.recordId,
      repositoryId: secondRepository.repositoryId,
      repositoryFullName: secondRepository.fullName,
      environment: "production",
      retiredAt: null
    });

    expect(firstResult.deploymentSource.installationRecordId).toBe(
      installation.recordId
    );

    const history = await getDeploymentSources(endpointId);

    expect(history).toHaveLength(2);

    const retiredMapping = history.find(
      (item) =>
        item.id === firstResult.deploymentSource.id
    );

    const activeMapping = history.find(
      (item) =>
        item.id === replacementResult.deploymentSource.id
    );

    expect(retiredMapping?.retiredAt).toBeInstanceOf(Date);

    expect(activeMapping?.retiredAt).toBeNull();

    expect(retiredMapping?.installationRecordId).toBe(
      installation.recordId
    );

    expect(activeMapping?.installationRecordId).toBe(
      installation.recordId
    );

    // The old interval ends at exactly the new interval's start.
    expect(retiredMapping?.retiredAt).toEqual(
      activeMapping?.createdAt
    );

    expect(
      history.filter((item) => item.retiredAt === null)
    ).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Production workflow versioning
  // ---------------------------------------------------------------------------

  it("creates a new mapping version when only the workflow ID or path changes", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const githubRepository = await createRepository(
      installation.recordId
    );

    const base = {
      endpointId,
      workspaceId,
      installationId: installation.githubInstallationId,
      repositoryId: githubRepository.repositoryId,
      environment: "production"
    };

    const versions = [
      productionWorkflow,
      { ...productionWorkflow, productionWorkflowId: "1002" },
      {
        productionWorkflowId: "1002",
        productionWorkflowPath: ".github/workflows/release.yml"
      }
    ];

    for (const [index, workflow] of versions.entries()) {
      const result =
        await repository.configureDeploymentSourceForWorkspace({
          ...base,
          ...workflow
        });

      expect(result).toMatchObject({
        status: "configured",
        replaced: index > 0
      });
    }

    const history = await getDeploymentSources(endpointId);

    expect(history).toHaveLength(3);

    // Earlier versions keep the workflow they were created with.
    expect(history).toMatchObject(versions);

    expect(history[0]?.retiredAt).toEqual(history[1]?.createdAt);
    expect(history[1]?.retiredAt).toEqual(history[2]?.createdAt);
    expect(history[2]?.retiredAt).toBeNull();
  });

  it("preserves a legacy mapping without a workflow when it is replaced", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const githubRepository = await createRepository(
      installation.recordId
    );

    const [legacy] = await db
      .insert(endpointDeploymentSources)
      .values({
        endpointId,
        installationRecordId: installation.recordId,
        repositoryId: githubRepository.repositoryId,
        repositoryFullName: githubRepository.fullName,
        environment: "production"
      })
      .returning();

    expect(legacy).toMatchObject({
      productionWorkflowId: null,
      productionWorkflowPath: null
    });

    const result =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId: installation.githubInstallationId,
        repositoryId: githubRepository.repositoryId,
        environment: "production",
        ...productionWorkflow
      });

    expect(result).toMatchObject({
      status: "configured",
      replaced: true
    });

    const history = await getDeploymentSources(endpointId);

    expect(history).toHaveLength(2);

    expect(history[0]).toMatchObject({
      id: legacy?.id,
      productionWorkflowId: null,
      productionWorkflowPath: null
    });

    expect(history[0]?.retiredAt).toEqual(history[1]?.createdAt);

    expect(history[1]).toMatchObject({
      ...productionWorkflow,
      retiredAt: null
    });
  });

  it("rejects invalid production workflow identities", async () => {
    const input = {
      endpointId: 1,
      workspaceId: randomUUID(),
      installationId: "1",
      repositoryId: "1",
      environment: "production",
      ...productionWorkflow
    };

    for (const productionWorkflowId of ["", "0", "01", "abc", "1".repeat(31)]) {
      await expect(
        repository.configureDeploymentSourceForWorkspace({
          ...input,
          productionWorkflowId
        })
      ).rejects.toThrow("Invalid production workflow ID");
    }

    for (const productionWorkflowPath of ["", "   ", "a".repeat(501)]) {
      await expect(
        repository.configureDeploymentSourceForWorkspace({
          ...input,
          productionWorkflowPath
        })
      ).rejects.toThrow("Invalid production workflow path");
    }
  });

  // ---------------------------------------------------------------------------
  // Retirement and history preservation
  // ---------------------------------------------------------------------------

  it("retires the active mapping without deleting its history", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const githubRepository = await createRepository(
      installation.recordId
    );

    const configured =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId: installation.githubInstallationId,
        repositoryId: githubRepository.repositoryId,
        environment: "production",
        ...productionWorkflow
      });

    expect(configured.status).toBe("configured");

    if (configured.status !== "configured") {
      throw new Error("Deployment source was not configured");
    }

    expect(
      configured.deploymentSource.installationRecordId
    ).toBe(installation.recordId);

    const retired =
      await repository.retireDeploymentSourceForWorkspace(
        endpointId,
        workspaceId
      );

    expect(retired.status).toBe("retired");

    if (retired.status !== "retired") {
      throw new Error("Deployment source was not retired");
    }

    expect(retired.deploymentSource.id).toBe(
      configured.deploymentSource.id
    );

    expect(retired.deploymentSource.retiredAt).toBeInstanceOf(Date);

    expect(
      retired.deploymentSource.installationRecordId
    ).toBe(installation.recordId);

    const history = await getDeploymentSources(endpointId);

    // The retired record must remain available for investigations.
    expect(history).toHaveLength(1);

    expect(history[0]?.id).toBe(
      configured.deploymentSource.id
    );

    expect(history[0]?.retiredAt).toEqual(
      retired.deploymentSource.retiredAt
    );

    expect(history[0]?.installationRecordId).toBe(
      installation.recordId
    );

    // Repeated retirement must not mutate history.
    const repeatedRetirement =
      await repository.retireDeploymentSourceForWorkspace(
        endpointId,
        workspaceId
      );

    expect(repeatedRetirement.status).toBe(
      "deployment_source_not_found"
    );

    expect(
      await getDeploymentSources(endpointId)
    ).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Workspace ownership
  // ---------------------------------------------------------------------------

  it("rejects endpoints and installations belonging to another workspace", async () => {
    const workspaceAId = await createWorkspace();
    const workspaceBId = await createWorkspace();

    const endpointAId = await createEndpoint(workspaceAId);
    const endpointBId = await createEndpoint(workspaceBId);

    const installationA = await createInstallation(workspaceAId);
    const installationB = await createInstallation(workspaceBId);

    const repositoryA = await createRepository(
      installationA.recordId
    );

    const repositoryB = await createRepository(
      installationB.recordId
    );

    // A workspace cannot configure an endpoint owned by another workspace.
    const foreignEndpointResult =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId: endpointBId,
        workspaceId: workspaceAId,
        installationId: installationA.githubInstallationId,
        repositoryId: repositoryA.repositoryId,
        environment: "production",
        ...productionWorkflow
      });

    expect(foreignEndpointResult.status).toBe(
      "endpoint_not_found"
    );

    // A workspace cannot use another workspace's installation.
    const foreignInstallationResult =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId: endpointAId,
        workspaceId: workspaceAId,
        installationId: installationB.githubInstallationId,
        repositoryId: repositoryB.repositoryId,
        environment: "production",
        ...productionWorkflow
      });

    expect(foreignInstallationResult.status).toBe(
      "installation_not_found"
    );

    // A foreign endpoint must not expose deployment-source history.
    const foreignHistory =
      await repository.listDeploymentSourcesForWorkspace(
        endpointBId,
        workspaceAId
      );

    expect(foreignHistory).toBeNull();

    expect(
      await getDeploymentSources(endpointAId)
    ).toHaveLength(0);

    expect(
      await getDeploymentSources(endpointBId)
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Installation lifecycle validation
  // ---------------------------------------------------------------------------

  it("rejects suspended and removed GitHub App installations", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const suspendedInstallation = await createInstallation(
      workspaceId,
      "suspended"
    );

    const removedInstallation = await createInstallation(
      workspaceId,
      "removed"
    );

    const suspendedResult =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId:
          suspendedInstallation.githubInstallationId,
        repositoryId: nextGithubId(),
        environment: "production",
        ...productionWorkflow
      });

    expect(suspendedResult.status).toBe(
      "installation_not_active"
    );

    const removedResult =
      await repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId:
          removedInstallation.githubInstallationId,
        repositoryId: nextGithubId(),
        environment: "production",
        ...productionWorkflow
      });

    expect(removedResult.status).toBe(
      "installation_not_active"
    );

    expect(
      await getDeploymentSources(endpointId)
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Repository availability validation
  // ---------------------------------------------------------------------------

  it("rejects removed, archived and disabled repositories", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const removedRepository = await createRepository(
      installation.recordId,
      { removed: true }
    );

    const archivedRepository = await createRepository(
      installation.recordId,
      { archived: true }
    );

    const disabledRepository = await createRepository(
      installation.recordId,
      { disabled: true }
    );

    const unavailableRepositories = [
      removedRepository,
      archivedRepository,
      disabledRepository
    ];

    for (const githubRepository of unavailableRepositories) {
      const result =
        await repository.configureDeploymentSourceForWorkspace({
          endpointId,
          workspaceId,
          installationId: installation.githubInstallationId,
          repositoryId: githubRepository.repositoryId,
          environment: "production",
          ...productionWorkflow
        });

      expect(result.status).toBe("repository_not_available");
    }

    expect(
      await getDeploymentSources(endpointId)
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Concurrent configuration
  // ---------------------------------------------------------------------------

  it("serializes concurrent configuration and preserves one active mapping", async () => {
    const workspaceId = await createWorkspace();

    const endpointId = await createEndpoint(workspaceId);

    const installation = await createInstallation(workspaceId);

    const repositoryA = await createRepository(
      installation.recordId
    );

    const repositoryB = await createRepository(
      installation.recordId
    );

    const results = await Promise.all([
      repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId: installation.githubInstallationId,
        repositoryId: repositoryA.repositoryId,
        environment: "production",
        ...productionWorkflow
      }),

      repository.configureDeploymentSourceForWorkspace({
        endpointId,
        workspaceId,
        installationId: installation.githubInstallationId,
        repositoryId: repositoryB.repositoryId,
        environment: "production",
        ...productionWorkflow
      })
    ]);

    expect(
      results.map((result) => result.status)
    ).toEqual([
      "configured",
      "configured"
    ]);

    const history = await getDeploymentSources(endpointId);

    // Both configurations must be retained as history.
    expect(history).toHaveLength(2);

    // Every configuration must preserve verified installation provenance.
    expect(
      history.every(
        (mapping) =>
          mapping.installationRecordId === installation.recordId
      )
    ).toBe(true);

    const activeMappings = history.filter(
      (mapping) => mapping.retiredAt === null
    );

    const retiredMappings = history.filter(
      (mapping) => mapping.retiredAt !== null
    );

    // The endpoint may have exactly one active mapping.
    expect(activeMappings).toHaveLength(1);
    expect(retiredMappings).toHaveLength(1);

    // The replacement interval must begin exactly where
    // the previous mapping interval ended.
    expect(retiredMappings[0]?.retiredAt).toEqual(
      activeMappings[0]?.createdAt
    );

    expect(
      [
        repositoryA.repositoryId,
        repositoryB.repositoryId
      ]
    ).toContain(activeMappings[0]?.repositoryId);
  });
});
