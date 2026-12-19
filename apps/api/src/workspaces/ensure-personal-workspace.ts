
import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import {
  user,
  workspaceMembers,
  workspaces
} from "../db/schema.js";

/**
 * Ensures that an authenticated user has exactly one personal workspace
 * and an owner membership in that workspace.
 *
 * Safe to call repeatedly, including from concurrent session creation hooks.
 */
export async function ensurePersonalWorkspace(
  userId: string
): Promise<string> {
  return db.transaction(async (tx) => {
    const [authUser] = await tx
      .select({
        name: user.name
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);

    if (!authUser) {
      throw new Error(
        "Cannot provision a personal workspace for an unknown user"
      );
    }

    const displayName = authUser.name.trim();

    const workspaceName = displayName
      ? `${displayName}'s Workspace`.slice(0, 100)
      : "Personal Workspace";

    // The unique personal-owner index prevents duplicate workspaces.
    const [insertedWorkspace] = await tx
      .insert(workspaces)
      .values({
        name: workspaceName,
        personalOwnerUserId: userId
      })
      .onConflictDoNothing({
        target: workspaces.personalOwnerUserId
      })
      .returning({
        id: workspaces.id
      });

    let workspaceId = insertedWorkspace?.id;

    // A workspace may already exist from an earlier sign-in.
    if (!workspaceId) {
      const [existingWorkspace] = await tx
        .select({
          id: workspaces.id
        })
        .from(workspaces)
        .where(eq(workspaces.personalOwnerUserId, userId))
        .limit(1);

      workspaceId = existingWorkspace?.id;
    }

    if (!workspaceId) {
      throw new Error(
        "Failed to create or retrieve the user's personal workspace"
      );
    }

    // Ensure the personal workspace owner always has the owner role.
    await tx
      .insert(workspaceMembers)
      .values({
        workspaceId,
        userId,
        role: "owner"
      })
      .onConflictDoUpdate({
        target: [
          workspaceMembers.workspaceId,
          workspaceMembers.userId
        ],
        set: {
          role: "owner"
        }
      });

    return workspaceId;
  });
}
