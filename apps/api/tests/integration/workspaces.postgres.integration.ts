
import "dotenv/config";

import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../../src/db/client.js";

import {
  user,
  workspaces,
  workspaceMembers
} from "../../src/db/schema.js";

import {
  ensurePersonalWorkspace
} from "../../src/workspaces/ensure-personal-workspace.js";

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

// -----------------------------------------------------------------------------
// Test state
// -----------------------------------------------------------------------------

let databaseReady = false;

const testUserIds: string[] = [];

async function createTestUser(name: string): Promise<string> {
  const id = randomUUID();

  const [createdUser] = await db
    .insert(user)
    .values({
      id,
      name,
      email: `${id}@example.invalid`
    })
    .returning({
      id: user.id
    });

  if (!createdUser) {
    throw new Error("Failed to create integration test user");
  }

  testUserIds.push(createdUser.id);

  return createdUser.id;
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Personal workspace PostgreSQL integration", () => {
  beforeAll(async () => {
    // Verify that the required migration has been applied.
    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM workspace_members LIMIT 0");

    databaseReady = true;
  });

  afterAll(async () => {
    try {
      if (databaseReady && testUserIds.length > 0) {
        // Remove test memberships first.
        await db
          .delete(workspaceMembers)
          .where(inArray(workspaceMembers.userId, testUserIds));

        // Remove only personal workspaces created for these test users.
        await db
          .delete(workspaces)
          .where(
            inArray(workspaces.personalOwnerUserId, testUserIds)
          );

        // Remove test users. Better Auth dependent records cascade.
        await db
          .delete(user)
          .where(inArray(user.id, testUserIds));
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // First-time workspace provisioning
  // ---------------------------------------------------------------------------

  it("creates one personal workspace and owner membership for a new user", async () => {
    const userId = await createTestUser("Commitopsy Test User");

    const workspaceId = await ensurePersonalWorkspace(userId);

    expect(workspaceId).toBeTruthy();

    const userWorkspaces = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.personalOwnerUserId, userId));

    expect(userWorkspaces).toHaveLength(1);

    expect(userWorkspaces[0]).toMatchObject({
      id: workspaceId,
      name: "Commitopsy Test User's Workspace",
      personalOwnerUserId: userId
    });

    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));

    expect(memberships).toHaveLength(1);

    expect(memberships[0]).toMatchObject({
      workspaceId,
      userId,
      role: "owner"
    });
  });

  // ---------------------------------------------------------------------------
  // Repeated provisioning
  // ---------------------------------------------------------------------------

  it("does not create duplicate workspaces or memberships on repeated calls", async () => {
    const userId = await createTestUser("Repeated Sign-in User");

    const firstWorkspaceId = await ensurePersonalWorkspace(userId);
    const secondWorkspaceId = await ensurePersonalWorkspace(userId);

    expect(secondWorkspaceId).toBe(firstWorkspaceId);

    const userWorkspaces = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.personalOwnerUserId, userId));

    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));

    expect(userWorkspaces).toHaveLength(1);
    expect(memberships).toHaveLength(1);

    expect(memberships[0]?.role).toBe("owner");
  });

  // ---------------------------------------------------------------------------
  // Concurrent provisioning
  // ---------------------------------------------------------------------------

  it("creates exactly one workspace when provisioning runs concurrently", async () => {
    const userId = await createTestUser("Concurrent Sign-in User");

    const results = await Promise.all(
      Array.from(
        { length: 10 },
        () => ensurePersonalWorkspace(userId)
      )
    );

    // All calls must resolve to the same workspace.
    expect(new Set(results).size).toBe(1);

    const userWorkspaces = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.personalOwnerUserId, userId));

    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));

    expect(userWorkspaces).toHaveLength(1);
    expect(memberships).toHaveLength(1);

    expect(memberships[0]).toMatchObject({
      workspaceId: results[0],
      userId,
      role: "owner"
    });
  });

  // ---------------------------------------------------------------------------
  // Unknown user rejection
  // ---------------------------------------------------------------------------

  it("rejects an unknown user without creating workspace records", async () => {
    const unknownUserId = randomUUID();

    await expect(
      ensurePersonalWorkspace(unknownUserId)
    ).rejects.toThrow(
      "Cannot provision a personal workspace for an unknown user"
    );

    const userWorkspaces = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.personalOwnerUserId, unknownUserId));

    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, unknownUserId));

    expect(userWorkspaces).toHaveLength(0);
    expect(memberships).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Missing owner membership recovery
  // ---------------------------------------------------------------------------

  it("repairs a missing owner membership for an existing personal workspace", async () => {
    const userId = await createTestUser("Workspace Recovery User");

    const originalWorkspaceId = await ensurePersonalWorkspace(userId);

    // Simulate a missing membership while preserving the workspace.
    await db
      .delete(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));

    const missingMemberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));

    expect(missingMemberships).toHaveLength(0);

    // Provisioning again should repair the missing membership.
    const recoveredWorkspaceId =
      await ensurePersonalWorkspace(userId);

    expect(recoveredWorkspaceId).toBe(originalWorkspaceId);

    const memberships = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));

    expect(memberships).toHaveLength(1);

    expect(memberships[0]).toMatchObject({
      workspaceId: originalWorkspaceId,
      userId,
      role: "owner"
    });
  });
});
