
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

import { eq } from "drizzle-orm";

import { Pool } from "pg";

import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  githubAppConnectionStates,
  user,
  workspaces
} from "../../src/db/schema.js";

import {
  DrizzleGithubAppConnectionStateRepository
} from "../../src/db/github-app-connection-state-repository.js";

import {
  createGithubAppConnectionStateMaterial,
  createGithubAppPkcePair
} from "../../src/github/app-connection-state.js";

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

// -----------------------------------------------------------------------------
// Database setup
// -----------------------------------------------------------------------------

const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, {
  schema
});

const repository =
  new DrizzleGithubAppConnectionStateRepository(db);

// Dedicated test records.
const testUserId = randomUUID();
const testWorkspaceId = randomUUID();

let databaseReady = false;

// -----------------------------------------------------------------------------
// Test helpers
// -----------------------------------------------------------------------------

async function createTestState() {
  const material = createGithubAppConnectionStateMaterial();

  await repository.create({
    stateHash: material.stateHash,
    workspaceId: testWorkspaceId,
    userId: testUserId,
    expiresAt: material.expiresAt
  });

  return material;
}

async function createOAuthState() {
  const material = await createTestState();

  const pkce = createGithubAppPkcePair();

  const advanced = await repository.advanceToOAuth({
    stateHash: material.stateHash,
    userId: testUserId,
    installationId: "123456789",
    codeVerifier: pkce.verifier
  });

  if (!advanced) {
    throw new Error(
      "Failed to prepare OAuth integration state"
    );
  }

  return {
    ...material,
    pkce
  };
}

/**
 * Ages a test record deterministically while preserving
 * the database check constraint expires_at > created_at.
 */
async function expireState(
  stateHash: string
): Promise<void> {
  await pool.query(
    `
      UPDATE github_app_connection_states
      SET
        created_at = clock_timestamp() - INTERVAL '2 minutes',
        expires_at = clock_timestamp() - INTERVAL '1 minute'
      WHERE state_hash = $1
    `,
    [stateHash]
  );
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("GitHub App connection-state PostgreSQL integration", () => {
  beforeAll(async () => {
    await pool.query("SELECT 1");

    await pool.query(
      "SELECT 1 FROM github_app_connection_states LIMIT 0"
    );

    await pool.query(
      'SELECT 1 FROM "user" LIMIT 0'
    );

    await pool.query(
      "SELECT 1 FROM workspaces LIMIT 0"
    );

    databaseReady = true;

    // Create an isolated test user.
    await db.insert(user).values({
      id: testUserId,
      name: "GitHub App State Integration Test",
      email: `${testUserId}@example.invalid`
    });

    // Create an isolated workspace.
    await db.insert(workspaces).values({
      id: testWorkspaceId,
      name: "GitHub App State Test Workspace",
      personalOwnerUserId: null
    });
  });

  afterEach(async () => {
    if (!databaseReady) {
      return;
    }

    // Remove only authorization states belonging to this test workspace.
    await db
      .delete(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.workspaceId,
          testWorkspaceId
        )
      );
  });

  afterAll(async () => {
    try {
      if (databaseReady) {
        await db
          .delete(githubAppConnectionStates)
          .where(
            eq(
              githubAppConnectionStates.workspaceId,
              testWorkspaceId
            )
          );

        await db
          .delete(workspaces)
          .where(
            eq(workspaces.id, testWorkspaceId)
          );

        await db
          .delete(user)
          .where(
            eq(user.id, testUserId)
          );
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Creation
  // ---------------------------------------------------------------------------

  it("persists the state hash with its correct workspace and user", async () => {
    const material = await createTestState();

    const rows = await db
      .select()
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          material.stateHash
        )
      );

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      stateHash: material.stateHash,
      workspaceId: testWorkspaceId,
      userId: testUserId,
      stage: "installation",
      installationId: null,
      codeVerifier: null
    });

    // The raw browser state must not be present in the database row.
    expect(JSON.stringify(rows[0])).not.toContain(
      material.state
    );
  });

  // ---------------------------------------------------------------------------
  // Installation -> OAuth
  // ---------------------------------------------------------------------------

  it("advances a valid installation state to OAuth exactly once", async () => {
    const material = await createTestState();
    const pkce = createGithubAppPkcePair();

    const firstAdvance = await repository.advanceToOAuth({
      stateHash: material.stateHash,
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: pkce.verifier
    });

    expect(firstAdvance).toBe(true);

    // The same state cannot be advanced twice.
    const replayAdvance = await repository.advanceToOAuth({
      stateHash: material.stateHash,
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: pkce.verifier
    });

    expect(replayAdvance).toBe(false);

    const [stored] = await db
      .select()
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          material.stateHash
        )
      );

    expect(stored).toMatchObject({
      stage: "oauth",
      installationId: "123456789",
      codeVerifier: pkce.verifier,
      workspaceId: testWorkspaceId,
      userId: testUserId
    });
  });

  it("rejects an expired installation state", async () => {
    const material = await createTestState();

    await expireState(material.stateHash);

    const advanced = await repository.advanceToOAuth({
      stateHash: material.stateHash,
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: createGithubAppPkcePair().verifier
    });

    expect(advanced).toBe(false);
  });

  it("rejects advancing a state that does not exist", async () => {
    const result = await repository.advanceToOAuth({
      stateHash: "a".repeat(64),
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: createGithubAppPkcePair().verifier
    });

    expect(result).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // OAuth -> processing
  // ---------------------------------------------------------------------------

  it("claims an OAuth state exactly once and deletes it after processing", async () => {
    const material = await createOAuthState();

    const claimed = await repository.claimForProcessing(
      material.stateHash,
      testUserId
    );

    expect(claimed).toMatchObject({
      workspaceId: testWorkspaceId,
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: material.pkce.verifier
    });

    expect(claimed?.id).toBeTruthy();

    // A second callback cannot claim the same state.
    const replayClaim = await repository.claimForProcessing(
      material.stateHash,
      testUserId
    );

    expect(replayClaim).toBeNull();

    const deleted = await repository.deleteProcessingState(
      claimed!.id
    );

    expect(deleted).toBe(true);

    // Deleting an already-consumed state does not succeed.
    const replayDelete =
      await repository.deleteProcessingState(claimed!.id);

    expect(replayDelete).toBe(false);

    const remaining = await db
      .select()
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          material.stateHash
        )
      );

    expect(remaining).toHaveLength(0);
  });

  it("does not claim an expired OAuth state", async () => {
    const material = await createOAuthState();

    await expireState(material.stateHash);

    const claimed = await repository.claimForProcessing(
      material.stateHash,
      testUserId
    );

    expect(claimed).toBeNull();
  });

  it("does not delete a state that has not entered processing", async () => {
    const material = await createOAuthState();

    const rows = await db
      .select({
        id: githubAppConnectionStates.id
      })
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          material.stateHash
        )
      );

    expect(rows).toHaveLength(1);

    const deleted = await repository.deleteProcessingState(
      rows[0]!.id
    );

    expect(deleted).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // User binding
  // ---------------------------------------------------------------------------

  it("does not allow another user to advance or claim an authorization state", async () => {
    const material = await createTestState();
    const pkce = createGithubAppPkcePair();

    const wrongUserId = randomUUID();

    const wrongAdvance = await repository.advanceToOAuth({
      stateHash: material.stateHash,
      userId: wrongUserId,
      installationId: "123456789",
      codeVerifier: pkce.verifier
    });

    expect(wrongAdvance).toBe(false);

    const correctAdvance = await repository.advanceToOAuth({
      stateHash: material.stateHash,
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: pkce.verifier
    });

    expect(correctAdvance).toBe(true);

    const wrongClaim = await repository.claimForProcessing(
      material.stateHash,
      wrongUserId
    );

    expect(wrongClaim).toBeNull();

    // The legitimate initiating user can still claim it.
    const correctClaim = await repository.claimForProcessing(
      material.stateHash,
      testUserId
    );

    expect(correctClaim).not.toBeNull();
    expect(correctClaim?.userId).toBe(testUserId);
  });

  // ---------------------------------------------------------------------------
  // Concurrency
  // ---------------------------------------------------------------------------

  it("allows exactly one concurrent installation-to-OAuth transition", async () => {
    const material = await createTestState();
    const pkce = createGithubAppPkcePair();

    const attempts = await Promise.all(
      Array.from({ length: 10 }, () =>
        repository.advanceToOAuth({
          stateHash: material.stateHash,
          userId: testUserId,
          installationId: "123456789",
          codeVerifier: pkce.verifier
        })
      )
    );

    expect(
      attempts.filter(Boolean)
    ).toHaveLength(1);

    expect(
      attempts.filter((result) => !result)
    ).toHaveLength(9);

    const rows = await db
      .select()
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          material.stateHash
        )
      );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.stage).toBe("oauth");
  });

  it("allows exactly one concurrent callback to claim an OAuth state", async () => {
    const material = await createOAuthState();

    const attempts = await Promise.all(
      Array.from({ length: 10 }, () =>
        repository.claimForProcessing(
          material.stateHash,
          testUserId
        )
      )
    );

    const successfulClaims = attempts.filter(
      (claim) => claim !== null
    );

    expect(successfulClaims).toHaveLength(1);

    expect(
      attempts.filter((claim) => claim === null)
    ).toHaveLength(9);

    expect(successfulClaims[0]).toMatchObject({
      workspaceId: testWorkspaceId,
      userId: testUserId,
      installationId: "123456789",
      codeVerifier: material.pkce.verifier
    });
  });

  // ---------------------------------------------------------------------------
  // Expiry cleanup
  // ---------------------------------------------------------------------------

  it("deletes expired states without deleting valid states", async () => {
    const expired = await createTestState();
    const active = await createTestState();

    await expireState(expired.stateHash);

    const deletedCount =
      await repository.deleteExpiredStates();

    expect(deletedCount).toBeGreaterThanOrEqual(1);

    const expiredRows = await db
      .select()
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          expired.stateHash
        )
      );

    const activeRows = await db
      .select()
      .from(githubAppConnectionStates)
      .where(
        eq(
          githubAppConnectionStates.stateHash,
          active.stateHash
        )
      );

    expect(expiredRows).toHaveLength(0);
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0]?.stage).toBe("installation");
  });
});
