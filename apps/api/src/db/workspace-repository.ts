import { asc, eq, sql } from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  workspaceMembers,
  workspaces,
  type WorkspaceRole
} from "./schema.js";

export interface UserWorkspace {
  id: string;
  name: string;
  role: WorkspaceRole;
  isPersonal: boolean;
}

/** Reads the workspaces a user belongs to. */
export class DrizzleWorkspaceRepository {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  /**
   * Returns only workspaces with a membership for this user.
   *
   * The user's personal workspace comes first, then the rest by name.
   */
  async listForUser(userId: string): Promise<UserWorkspace[]> {
    const isPersonal = sql<boolean>`(
      ${workspaces.personalOwnerUserId} IS NOT DISTINCT FROM ${userId}
    )`;

    return this.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        role: workspaceMembers.role,
        isPersonal
      })
      .from(workspaceMembers)
      .innerJoin(
        workspaces,
        eq(workspaceMembers.workspaceId, workspaces.id)
      )
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(
        sql`${isPersonal} DESC`,
        asc(workspaces.name),
        asc(workspaces.id)
      );
  }
}
