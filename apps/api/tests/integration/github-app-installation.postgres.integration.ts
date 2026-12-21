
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
  eq,
  inArray
} from "drizzle-orm";

import { Pool } from "pg";

import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  account,
  githubAppInstallations,
  user,
  workspaceMembers,
  workspaces,
  type WorkspaceRole
} from "../../src/db/schema.js";

import {
  DrizzleGithubAppInstallationRepository
} from "../../src/db/github-app-installation-repository.js";

import type {
  GithubAppInstallation
} from "../../src/github/github-app-client.js";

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

const repository =
  new DrizzleGithubAppInstallationRepository(db);

let databaseReady = false;

const createdUserIds: string[] = [];
const createdWorkspaceIds: string[] = [];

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

interface TestActor {
  userId: string;
  workspaceId: string;
  githubUserId: string;
}

async function createActor(
  role: WorkspaceRole = "owner"
): Promise<TestActor> {
  const userId = randomUUID();
  const workspaceId = randomUUID();
  const githubUserId = nextGithubId();

  const now = new Date();

  await db.insert(user).values({
    id: userId,
    name: "GitHub App Integration Test",
    email: `${userId}@example.invalid`
  });

  createdUserIds.push(userId);

  await db.insert(workspaces).values({
    id: workspaceId,
    name: `Integration ${workspaceId}`,
    personalOwnerUserId: null
  });

  createdWorkspaceIds.push(workspaceId);

  await db.insert(workspaceMembers).values({
    workspaceId,
    userId,
    role
  });

  // Simulate the existing Better Auth GitHub OAuth identity.
  await db.insert(account).values({
    id: randomUUID(),
    accountId: githubUserId,
    providerId: "github",
    userId,
    createdAt: now,
    updatedAt: now
  });

  return {
    userId,
    workspaceId,
    githubUserId
  };
}

function makeInstallation(options: {
  id?: string;
  accountId?: string;
  suspendedAt?: string | null;
} = {}): GithubAppInstallation {
  return {
    id: options.id ?? nextGithubId(),

    account: {
      id: options.accountId ?? nextGithubId(),
      login: "commitopsy-test-org",
      type: "Organization"
    },

    repositorySelection: "selected",

    permissions: {
      contents: "read",
      metadata: "read"
    },

    events: [
      "deployment",
      "deployment_status"
    ],

    createdAt: "2026-12-20T12:00:00.000Z",

    suspendedAt: options.suspendedAt ?? null
  };
}

async function saveInstallation(
  actor: TestActor,
  installation: GithubAppInstallation,
  authorizedGithubUserId = actor.githubUserId
) {
  return repository.saveVerifiedInstallation({
    workspaceId: actor.workspaceId,
    userId: actor.userId,
    authorizedGithubUserId,
    installation
  });
}

async function findInstallation(installationId: string) {
  return db
    .select()
    .from(githubAppInstallations)
    .where(
      eq(
        githubAppInstallations.installationId,
        installationId
      )
    )
    .limit(1);
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("GitHub App installation ownership PostgreSQL integration", () => {
  beforeAll(async () => {
    await pool.query("SELECT 1");
    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query('SELECT 1 FROM "account" LIMIT 0');
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM workspace_members LIMIT 0");
    await pool.query("SELECT 1 FROM github_app_installations LIMIT 0");

    databaseReady = true;
  });

  afterEach(async () => {
    if (!databaseReady) {
      return;
    }

    if (createdWorkspaceIds.length > 0) {
      await db
        .delete(githubAppInstallations)
        .where(
          inArray(
            githubAppInstallations.workspaceId,
            createdWorkspaceIds
          )
        );

      await db
        .delete(workspaceMembers)
        .where(
          inArray(
            workspaceMembers.workspaceId,
            createdWorkspaceIds
          )
        );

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
          inArray(user.id, createdUserIds)
        );
    }

    createdWorkspaceIds.length = 0;
    createdUserIds.length = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  // ---------------------------------------------------------------------------
  // Successful ownership creation
  // ---------------------------------------------------------------------------

  it("creates an installation for a verified owner and GitHub identity", async () => {
    const actor = await createActor();
    const installation = makeInstallation();

    const result = await saveInstallation(
      actor,
      installation
    );

    expect(result).toEqual({
      status: "created"
    });

    const rows = await findInstallation(installation.id);

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      workspaceId: actor.workspaceId,
      installationId: installation.id,
      accountId: installation.account.id,
      accountLogin: installation.account.login,
      accountType: "Organization",
      repositorySelection: "selected",
      permissions: installation.permissions,
      events: installation.events,
      status: "active",
      linkedByUserId: actor.userId,
      removedAt: null,
      suspendedAt: null
    });
  });

  it("allows an authenticated workspace admin to link an installation", async () => {
    const actor = await createActor("admin");
    const installation = makeInstallation();

    const result = await saveInstallation(
      actor,
      installation
    );

    expect(result.status).toBe("created");
  });

  // ---------------------------------------------------------------------------
  // Authorization and identity rejection
  // ---------------------------------------------------------------------------

  it("rejects a GitHub identity that does not match the Better Auth account", async () => {
    const actor = await createActor();
    const installation = makeInstallation();

    const result = await saveInstallation(
      actor,
      installation,
      nextGithubId()
    );

    expect(result).toEqual({
      status: "github_identity_mismatch"
    });

    expect(
      await findInstallation(installation.id)
    ).toHaveLength(0);
  });

  it("rejects a workspace member without owner or admin permissions", async () => {
    const actor = await createActor("member");
    const installation = makeInstallation();

    const result = await saveInstallation(
      actor,
      installation
    );

    expect(result).toEqual({
      status: "workspace_permission_changed"
    });

    expect(
      await findInstallation(installation.id)
    ).toHaveLength(0);
  });

  it("rejects a user whose workspace membership has been revoked", async () => {
    const actor = await createActor();

    await db
      .delete(workspaceMembers)
      .where(
        eq(
          workspaceMembers.workspaceId,
          actor.workspaceId
        )
      );

    const result = await saveInstallation(
      actor,
      makeInstallation()
    );

    expect(result).toEqual({
      status: "workspace_permission_changed"
    });
  });

  // ---------------------------------------------------------------------------
  // Duplicate ownership
  // ---------------------------------------------------------------------------

  it("does not allow another workspace to claim an existing installation", async () => {
    const firstActor = await createActor();
    const secondActor = await createActor();

    const installation = makeInstallation();

    const firstResult = await saveInstallation(
      firstActor,
      installation
    );

    expect(firstResult.status).toBe("created");

    const secondResult = await saveInstallation(
      secondActor,
      installation
    );

    expect(secondResult).toEqual({
      status: "installation_owned_by_another_workspace"
    });

    const rows = await findInstallation(installation.id);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.workspaceId).toBe(
      firstActor.workspaceId
    );
  });

  it("treats a repeated connection to the same installation in the same workspace as already linked", async () => {
    const actor = await createActor();
    const installation = makeInstallation();

    const first = await saveInstallation(
      actor,
      installation
    );

    const second = await saveInstallation(
      actor,
      installation
    );

    expect(first.status).toBe("created");

    expect(second).toEqual({
      status: "already_linked"
    });

    expect(
      await findInstallation(installation.id)
    ).toHaveLength(1);
  });

  it("does not allow a second active installation for the same GitHub account", async () => {
    const actor = await createActor();

    const firstInstallation = makeInstallation();

    const secondInstallation = makeInstallation({
      accountId: firstInstallation.account.id
    });

    const first = await saveInstallation(
      actor,
      firstInstallation
    );

    expect(first.status).toBe("created");

    const second = await saveInstallation(
      actor,
      secondInstallation
    );

    expect(second).toEqual({
      status: "github_account_already_linked"
    });

    expect(
      await findInstallation(secondInstallation.id)
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  it("does not silently reactivate a removed installation", async () => {
    const actor = await createActor();
    const installation = makeInstallation();

    const removedAt = new Date();

    await db
      .insert(githubAppInstallations)
      .values({
        workspaceId: actor.workspaceId,
        installationId: installation.id,
        accountId: installation.account.id,
        accountLogin: installation.account.login,
        accountType: installation.account.type,
        repositorySelection:
          installation.repositorySelection,
        permissions: installation.permissions,
        events: installation.events,
        status: "removed",
        linkedByUserId: actor.userId,
        removedAt,
        githubCreatedAt: new Date(installation.createdAt),
        updatedAt: removedAt
      });

    const result = await saveInstallation(
      actor,
      installation
    );

    expect(result).toEqual({
      status: "installation_removed"
    });

    const rows = await findInstallation(installation.id);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("removed");
  });

  it("persists a suspended installation with its suspension timestamp", async () => {
    const actor = await createActor();

    const suspensionTime =
      "2026-12-20T15:30:00.000Z";

    const installation = makeInstallation({
      suspendedAt: suspensionTime
    });

    const result = await saveInstallation(
      actor,
      installation
    );

    expect(result.status).toBe("created");

    const rows = await findInstallation(installation.id);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("suspended");

    expect(rows[0]?.suspendedAt?.toISOString()).toBe(
      suspensionTime
    );
  });

  // ---------------------------------------------------------------------------
  // Concurrent ownership claims
  // ---------------------------------------------------------------------------

  it("allows exactly one workspace to claim a GitHub installation concurrently", async () => {
    const firstActor = await createActor();
    const secondActor = await createActor();

    const installation = makeInstallation();

    const results = await Promise.all([
      saveInstallation(firstActor, installation),
      saveInstallation(secondActor, installation)
    ]);

    expect(
      results.filter((result) => result.status === "created")
    ).toHaveLength(1);

    expect(
      results.filter(
        (result) =>
          result.status ===
          "installation_owned_by_another_workspace"
      )
    ).toHaveLength(1);

    const rows = await findInstallation(installation.id);

    expect(rows).toHaveLength(1);
  });

  it("allows exactly one active installation for a GitHub account under concurrent claims", async () => {
    const firstActor = await createActor();
    const secondActor = await createActor();

    const firstInstallation = makeInstallation();

    const secondInstallation = makeInstallation({
      accountId: firstInstallation.account.id
    });

    const results = await Promise.all([
      saveInstallation(firstActor, firstInstallation),
      saveInstallation(secondActor, secondInstallation)
    ]);

    expect(
      results.filter((result) => result.status === "created")
    ).toHaveLength(1);

    expect(
      results.filter(
        (result) =>
          result.status ===
          "github_account_already_linked"
      )
    ).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Invalid provider data
  // ---------------------------------------------------------------------------

  it("rejects an invalid GitHub installation creation timestamp", async () => {
    const actor = await createActor();

    const installation = makeInstallation({
      // Intentionally malformed provider data.
    });

    installation.createdAt = "not-a-valid-date";

    await expect(
      saveInstallation(actor, installation)
    ).rejects.toThrow(
      "Invalid GitHub installation timestamp"
    );

    expect(
      await findInstallation(installation.id)
    ).toHaveLength(0);
  });
});
