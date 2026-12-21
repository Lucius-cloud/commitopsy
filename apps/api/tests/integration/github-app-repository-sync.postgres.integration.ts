
import "dotenv/config";

import { randomUUID } from "node:crypto";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import {
  and,
  eq,
  inArray,
  isNull
} from "drizzle-orm";

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  githubAppInstallations,
  githubAppRepositories,
  user,
  workspaces
} from "../../src/db/schema.js";

import {
  DrizzleGithubAppRepositorySyncRepository
} from "../../src/db/github-app-repository-sync-repository.js";

import type {
  GithubAppRepository
} from "../../src/github/github-app-installation-client.js";

// -----------------------------------------------------------------------------
// Database safety
// -----------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const parsedDatabaseUrl = new URL(databaseUrl);

if (
  !new Set(["localhost", "127.0.0.1", "[::1]"])
    .has(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "Integration tests may only use the local commitopsy_dev database"
  );
}

// -----------------------------------------------------------------------------
// Database setup
// -----------------------------------------------------------------------------

const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });

const repositorySyncRepository =
  new DrizzleGithubAppRepositorySyncRepository(db);

let databaseReady = false;

const createdUserIds: string[] = [];
const createdWorkspaceIds: string[] = [];
const createdInstallationRecordIds: string[] = [];

let githubIdCounter = 0;

function nextGithubId(): string {
  githubIdCounter += 1;

  return (
    BigInt(Date.now()) * 1000n +
    BigInt(githubIdCounter)
  ).toString();
}

// -----------------------------------------------------------------------------
// Fixtures
// -----------------------------------------------------------------------------

interface TestInstallation {
  userId: string;
  workspaceId: string;
  installationRecordId: string;
  githubInstallationId: string;
}

async function createInstallation(
  status: "active" | "suspended" | "removed" = "active"
): Promise<TestInstallation> {
  const userId = randomUUID();
  const workspaceId = randomUUID();

  const githubInstallationId = nextGithubId();

  const now = new Date();

  await db.insert(user).values({
    id: userId,
    name: "Repository Sync Integration Test",
    email: `${userId}@example.invalid`
  });

  createdUserIds.push(userId);

  await db.insert(workspaces).values({
    id: workspaceId,
    name: `Repository Sync ${workspaceId}`,
    personalOwnerUserId: null
  });

  createdWorkspaceIds.push(workspaceId);

  const [installation] = await db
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

      linkedByUserId: userId,

      suspendedAt:
        status === "suspended" ? now : null,

      removedAt:
        status === "removed" ? now : null,

      githubCreatedAt: now,

      updatedAt: now
    })
    .returning({
      id: githubAppInstallations.id
    });

  if (!installation) {
    throw new Error(
      "Failed to create repository sync test installation"
    );
  }

  createdInstallationRecordIds.push(
    installation.id
  );

  return {
    userId,
    workspaceId,
    installationRecordId: installation.id,
    githubInstallationId
  };
}

function makeRepository(
  id: number,
  overrides: Partial<GithubAppRepository> = {}
): GithubAppRepository {
  return {
    id: String(id),

    name: `repository-${id}`,

    fullName: `commitopsy/repository-${id}`,

    ownerId: String(10_000 + id),

    ownerLogin: "commitopsy",

    visibility: "private",

    isPrivate: true,

    htmlUrl:
      `https://github.com/commitopsy/repository-${id}`,

    defaultBranch: "main",

    archived: false,

    disabled: false,

    githubCreatedAt: "2026-12-20T12:00:00.000Z",

    githubUpdatedAt: "2026-12-20T13:00:00.000Z",

    ...overrides
  };
}

async function beginSync(
  installation: TestInstallation
): Promise<number> {
  const result =
    await repositorySyncRepository.beginSync(
      installation.installationRecordId
    );

  expect(result.status).toBe("started");

  if (result.status !== "started") {
    throw new Error(
      `Unable to start repository sync: ${result.status}`
    );
  }

  return result.generation;
}

async function findInstallation(
  installationRecordId: string
) {
  return db
    .select()
    .from(githubAppInstallations)
    .where(
      eq(
        githubAppInstallations.id,
        installationRecordId
      )
    )
    .limit(1);
}

async function findRepository(
  installationRecordId: string,
  repositoryId: string
) {
  return db
    .select()
    .from(githubAppRepositories)
    .where(
      and(
        eq(
          githubAppRepositories.installationRecordId,
          installationRecordId
        ),
        eq(
          githubAppRepositories.repositoryId,
          repositoryId
        )
      )
    )
    .limit(1);
}

async function findRepositories(
  installationRecordId: string
) {
  return db
    .select()
    .from(githubAppRepositories)
    .where(
      eq(
        githubAppRepositories.installationRecordId,
        installationRecordId
      )
    );
}

async function syncRepositories(
  installation: TestInstallation,
  repositories: GithubAppRepository[]
) {
  const generation = await beginSync(installation);

  const result =
    await repositorySyncRepository.completeSync({
      installationRecordId:
        installation.installationRecordId,
      generation,
      repositories
    });

  return {
    generation,
    result
  };
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("GitHub App repository synchronization PostgreSQL integration", () => {
  beforeAll(async () => {
    await pool.query("SELECT 1");

    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");

    await pool.query(
      "SELECT 1 FROM github_app_installations LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM github_app_repositories LIMIT 0"
    );

    databaseReady = true;
  });

  afterEach(async () => {
    if (!databaseReady) {
      return;
    }

    if (createdInstallationRecordIds.length > 0) {
      await db
        .delete(githubAppRepositories)
        .where(
          inArray(
            githubAppRepositories.installationRecordId,
            createdInstallationRecordIds
          )
        );

      await db
        .delete(githubAppInstallations)
        .where(
          inArray(
            githubAppInstallations.id,
            createdInstallationRecordIds
          )
        );
    }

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

    if (createdUserIds.length > 0) {
      await db
        .delete(user)
        .where(
          inArray(
            user.id,
            createdUserIds
          )
        );
    }

    createdInstallationRecordIds.length = 0;
    createdWorkspaceIds.length = 0;
    createdUserIds.length = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  // ---------------------------------------------------------------------------
  // Synchronization generation
  // ---------------------------------------------------------------------------

  it("issues monotonically increasing generations for an active installation", async () => {
    const installation = await createInstallation();

    const firstGeneration = await beginSync(
      installation
    );

    const secondGeneration = await beginSync(
      installation
    );

    expect(firstGeneration).toBe(1);
    expect(secondGeneration).toBe(2);

    const rows = await findInstallation(
      installation.installationRecordId
    );

    expect(rows).toHaveLength(1);

    expect(
      rows[0]?.repositorySyncGeneration
    ).toBe(2);

    // Starting a sync is not the same as completing one.
    expect(rows[0]?.repositoriesSyncedAt).toBeNull();
  });

  it("returns installation_not_found for an unknown installation", async () => {
    const result =
      await repositorySyncRepository.beginSync(
        randomUUID()
      );

    expect(result).toEqual({
      status: "installation_not_found"
    });
  });

  it("does not start synchronization for suspended or removed installations", async () => {
    const suspended = await createInstallation(
      "suspended"
    );

    const removed = await createInstallation(
      "removed"
    );

    const suspendedResult =
      await repositorySyncRepository.beginSync(
        suspended.installationRecordId
      );

    const removedResult =
      await repositorySyncRepository.beginSync(
        removed.installationRecordId
      );

    expect(suspendedResult).toEqual({
      status: "installation_not_active"
    });

    expect(removedResult).toEqual({
      status: "installation_not_active"
    });
  });

  it("issues distinct generations for concurrent synchronization attempts", async () => {
    const installation = await createInstallation();

    const results = await Promise.all([
      repositorySyncRepository.beginSync(
        installation.installationRecordId
      ),
      repositorySyncRepository.beginSync(
        installation.installationRecordId
      )
    ]);

    const generations = results.map((result) => {
      expect(result.status).toBe("started");

      if (result.status !== "started") {
        throw new Error(
          "Concurrent synchronization did not start"
        );
      }

      return result.generation;
    });

    expect(generations.sort((a, b) => a - b)).toEqual([
      1,
      2
    ]);

    const rows = await findInstallation(
      installation.installationRecordId
    );

    expect(
      rows[0]?.repositorySyncGeneration
    ).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // Initial repository synchronization
  // ---------------------------------------------------------------------------

  it("persists a complete repository snapshot and records successful synchronization", async () => {
    const installation = await createInstallation();

    const repositories = [
      makeRepository(101),
      makeRepository(102),
      makeRepository(103)
    ];

    const { generation, result } =
      await syncRepositories(
        installation,
        repositories
      );

    expect(generation).toBe(1);

    expect(result).toEqual({
      status: "applied",
      generation: 1,
      repositoryCount: 3
    });

    const rows = await findRepositories(
      installation.installationRecordId
    );

    expect(rows).toHaveLength(3);

    const first = rows.find(
      (row) => row.repositoryId === "101"
    );

    expect(first).toMatchObject({
      installationRecordId:
        installation.installationRecordId,

      repositoryId: "101",

      name: "repository-101",

      fullName: "commitopsy/repository-101",

      ownerId: "10101",

      ownerLogin: "commitopsy",

      visibility: "private",

      isPrivate: true,

      defaultBranch: "main",

      archived: false,

      disabled: false,

      lastSeenSyncGeneration: 1,

      removedAt: null
    });

    const installationRows = await findInstallation(
      installation.installationRecordId
    );

    expect(
      installationRows[0]?.repositoriesSyncedAt
    ).toBeInstanceOf(Date);

    expect(
      installationRows[0]?.repositorySyncGeneration
    ).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // Repository updates and stable identity
  // ---------------------------------------------------------------------------

  it("updates repository metadata without creating a duplicate repository record", async () => {
    const installation = await createInstallation();

    const original = makeRepository(201);

    const firstSync = await syncRepositories(
      installation,
      [original]
    );

    expect(firstSync.result.status).toBe("applied");

    const before = await findRepository(
      installation.installationRecordId,
      original.id
    );

    expect(before).toHaveLength(1);

    const originalRecordId = before[0]?.id;
    const originalCreatedAt = before[0]?.createdAt;

    const renamed = makeRepository(201, {
      name: "renamed-repository",
      fullName: "commitopsy/renamed-repository",
      ownerLogin: "commitopsy-platform",
      defaultBranch: "trunk",
      archived: true,
      githubUpdatedAt: "2026-12-21T15:00:00.000Z"
    });

    const secondSync = await syncRepositories(
      installation,
      [renamed]
    );

    expect(secondSync.result).toMatchObject({
      status: "applied",
      generation: 2,
      repositoryCount: 1
    });

    const after = await findRepositories(
      installation.installationRecordId
    );

    expect(after).toHaveLength(1);

    expect(after[0]).toMatchObject({
      id: originalRecordId,
      repositoryId: "201",
      name: "renamed-repository",
      fullName: "commitopsy/renamed-repository",
      ownerLogin: "commitopsy-platform",
      defaultBranch: "trunk",
      archived: true,
      lastSeenSyncGeneration: 2,
      removedAt: null
    });

    expect(after[0]?.createdAt?.getTime()).toBe(
      originalCreatedAt?.getTime()
    );
  });

  // ---------------------------------------------------------------------------
  // Removal reconciliation
  // ---------------------------------------------------------------------------

  it("marks repositories absent from a complete snapshot as removed without deleting their records", async () => {
    const installation = await createInstallation();

    const first = makeRepository(301);
    const second = makeRepository(302);

    await syncRepositories(
      installation,
      [first, second]
    );

    const secondSync = await syncRepositories(
      installation,
      [second]
    );

    expect(secondSync.result).toMatchObject({
      status: "applied",
      generation: 2,
      repositoryCount: 1
    });

    const rows = await findRepositories(
      installation.installationRecordId
    );

    expect(rows).toHaveLength(2);

    const removed = rows.find(
      (row) => row.repositoryId === first.id
    );

    const active = rows.find(
      (row) => row.repositoryId === second.id
    );

    expect(removed?.removedAt).toBeInstanceOf(Date);

    expect(removed?.lastSeenSyncGeneration).toBe(1);

    expect(active?.removedAt).toBeNull();

    expect(active?.lastSeenSyncGeneration).toBe(2);
  });

  it("reactivates a repository when it becomes accessible again", async () => {
    const installation = await createInstallation();

    const githubRepository = makeRepository(401);

    await syncRepositories(
      installation,
      [githubRepository]
    );

    await syncRepositories(
      installation,
      []
    );

    const afterRemoval = await findRepository(
      installation.installationRecordId,
      githubRepository.id
    );

    expect(afterRemoval[0]?.removedAt).toBeInstanceOf(Date);

    const reactivation = await syncRepositories(
      installation,
      [githubRepository]
    );

    expect(reactivation.result).toMatchObject({
      status: "applied",
      generation: 3,
      repositoryCount: 1
    });

    const afterReactivation = await findRepository(
      installation.installationRecordId,
      githubRepository.id
    );

    expect(afterReactivation).toHaveLength(1);

    expect(afterReactivation[0]?.removedAt).toBeNull();

    expect(
      afterReactivation[0]?.lastSeenSyncGeneration
    ).toBe(3);
  });

  it("handles a successfully synchronized empty repository snapshot", async () => {
    const installation = await createInstallation();

    const result = await syncRepositories(
      installation,
      []
    );

    expect(result.result).toEqual({
      status: "applied",
      generation: 1,
      repositoryCount: 0
    });

    const installationRows = await findInstallation(
      installation.installationRecordId
    );

    expect(
      installationRows[0]?.repositoriesSyncedAt
    ).toBeInstanceOf(Date);

    expect(
      installationRows[0]?.repositorySyncGeneration
    ).toBe(1);

    expect(
      await findRepositories(
        installation.installationRecordId
      )
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Stale synchronization protection
  // ---------------------------------------------------------------------------

  it("rejects an older synchronization generation after a newer attempt has started", async () => {
    const installation = await createInstallation();

    const olderGeneration = await beginSync(
      installation
    );

    const newerGeneration = await beginSync(
      installation
    );

    expect(olderGeneration).toBe(1);
    expect(newerGeneration).toBe(2);

    const staleResult =
      await repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation: olderGeneration,

        repositories: [
          makeRepository(501)
        ]
      });

    expect(staleResult).toEqual({
      status: "stale"
    });

    expect(
      await findRepositories(
        installation.installationRecordId
      )
    ).toHaveLength(0);

    const currentResult =
      await repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation: newerGeneration,

        repositories: [
          makeRepository(502)
        ]
      });

    expect(currentResult).toEqual({
      status: "applied",
      generation: 2,
      repositoryCount: 1
    });

    expect(
      await findRepository(
        installation.installationRecordId,
        "502"
      )
    ).toHaveLength(1);

    expect(
      await findRepository(
        installation.installationRecordId,
        "501"
      )
    ).toHaveLength(0);
  });

  it("does not apply a snapshot after the installation becomes suspended", async () => {
    const installation = await createInstallation();

    const generation = await beginSync(
      installation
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
          githubAppInstallations.id,
          installation.installationRecordId
        )
      );

    const result =
      await repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation,

        repositories: [
          makeRepository(601)
        ]
      });

    expect(result).toEqual({
      status: "installation_not_active"
    });

    expect(
      await findRepositories(
        installation.installationRecordId
      )
    ).toHaveLength(0);

    const installationRows = await findInstallation(
      installation.installationRecordId
    );

    expect(
      installationRows[0]?.repositoriesSyncedAt
    ).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Input validation
  // ---------------------------------------------------------------------------

  it("rejects duplicate repository identities before changing persisted state", async () => {
    const installation = await createInstallation();

    const generation = await beginSync(
      installation
    );

    const duplicate = makeRepository(701);

    await expect(
      repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation,

        repositories: [
          duplicate,
          duplicate
        ]
      })
    ).rejects.toThrow(
      "Duplicate GitHub repository identity"
    );

    expect(
      await findRepositories(
        installation.installationRecordId
      )
    ).toHaveLength(0);

    const installationRows = await findInstallation(
      installation.installationRecordId
    );

    expect(
      installationRows[0]?.repositoriesSyncedAt
    ).toBeNull();
  });

  it("rejects invalid repository timestamps without updating synchronization state", async () => {
    const installation = await createInstallation();

    const generation = await beginSync(
      installation
    );

    const invalidRepository = makeRepository(702, {
      githubCreatedAt: "not-a-valid-date"
    });

    await expect(
      repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation,

        repositories: [
          invalidRepository
        ]
      })
    ).rejects.toThrow(
      "Invalid GitHub repository timestamp"
    );

    expect(
      await findRepositories(
        installation.installationRecordId
      )
    ).toHaveLength(0);

    const installationRows = await findInstallation(
      installation.installationRecordId
    );

    expect(
      installationRows[0]?.repositoriesSyncedAt
    ).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Transaction atomicity
  // ---------------------------------------------------------------------------

  it("rolls back repository upserts and removal reconciliation when a database write fails", async () => {
    const installation = await createInstallation();

    const original = makeRepository(801);

    await syncRepositories(
      installation,
      [original]
    );

    const beforeInstallation = await findInstallation(
      installation.installationRecordId
    );

    const previousSyncedAt =
      beforeInstallation[0]?.repositoriesSyncedAt;

    expect(previousSyncedAt).toBeInstanceOf(Date);

    const nextGeneration = await beginSync(
      installation
    );

    // 251 records deliberately cross the repository's 250-row batch size.
    // The final record contains a PostgreSQL-incompatible NUL character.
    // This exercises rollback after the first batch has already been written.
    const failingSnapshot = Array.from(
      { length: 251 },
      (_, index) => makeRepository(801 + index)
    );

    const lastRepository = failingSnapshot[250];

    if (!lastRepository) {
      throw new Error(
        "Failed to create database rollback test snapshot"
      );
    }

    failingSnapshot[250] = {
      ...lastRepository,
      name: "invalid\u0000repository"
    };

    await expect(
      repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation: nextGeneration,

        repositories: failingSnapshot
      })
    ).rejects.toBeDefined();

    // The existing record must remain unchanged.
    const existing = await findRepository(
      installation.installationRecordId,
      original.id
    );

    expect(existing).toHaveLength(1);

    expect(existing[0]).toMatchObject({
      name: original.name,
      fullName: original.fullName,
      lastSeenSyncGeneration: 1,
      removedAt: null
    });

    // No partial batch inserts may survive the failed transaction.
    expect(
      await findRepositories(
        installation.installationRecordId
      )
    ).toHaveLength(1);

    // A failed transaction must not advance the successful-sync timestamp.
    const afterInstallation = await findInstallation(
      installation.installationRecordId
    );

    expect(
      afterInstallation[0]?.repositoriesSyncedAt?.getTime()
    ).toBe(previousSyncedAt?.getTime());

    // The newer attempt was issued, but it was never successfully applied.
    expect(
      afterInstallation[0]?.repositorySyncGeneration
    ).toBe(nextGeneration);
  });

  // ---------------------------------------------------------------------------
  // Missing installation
  // ---------------------------------------------------------------------------

  it("returns installation_not_found when completing a sync for a deleted installation", async () => {
    const installation = await createInstallation();

    const generation = await beginSync(
      installation
    );

    await db
      .delete(githubAppInstallations)
      .where(
        eq(
          githubAppInstallations.id,
          installation.installationRecordId
        )
      );

    const result =
      await repositorySyncRepository.completeSync({
        installationRecordId:
          installation.installationRecordId,

        generation,

        repositories: [
          makeRepository(901)
        ]
      });

    expect(result).toEqual({
      status: "installation_not_found"
    });

    expect(
      await db
        .select()
        .from(githubAppRepositories)
        .where(
          eq(
            githubAppRepositories.installationRecordId,
            installation.installationRecordId
          )
        )
    ).toHaveLength(0);
  });
});
