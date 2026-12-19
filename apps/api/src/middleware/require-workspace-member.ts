
import type { RequestHandler } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "../db/client.js";
import {
  workspaceMembers,
  type WorkspaceRole
} from "../db/schema.js";

// Information about the workspace membership verified for this request.
export interface AuthorizedWorkspace {
  id: string;
  role: WorkspaceRole;
}

// Make verified workspace membership available to protected route handlers.
declare global {
  namespace Express {
    interface Request {
      workspaceAccess?: AuthorizedWorkspace;
    }
  }
}

const workspaceIdSchema = z.string().uuid();

/**
 * Verifies that the authenticated user belongs to the workspace
 * identified by the :workspaceId route parameter.
 *
 * Must be mounted after createRequireAuth().
 *
 * Returns:
 * 401 - No authenticated session.
 * 400 - Invalid workspace ID.
 * 404 - Workspace or membership not found.
 * 500 - Unexpected database errors are passed to Express.
 */
export const requireWorkspaceMember: RequestHandler = async (
  req,
  res,
  next
) => {
  try {
    // Authentication middleware must run first.
    const session = req.authSession;

    if (!session) {
      res.status(401).json({
        error: "unauthorized"
      });
      return;
    }

    // Accept the workspace ID only from the route parameter.
    const parsedWorkspaceId = workspaceIdSchema.safeParse(
      req.params.workspaceId
    );

    if (!parsedWorkspaceId.success) {
      res.status(400).json({
        error: "invalid_workspace_id"
      });
      return;
    }

    const workspaceId = parsedWorkspaceId.data;
    const userId = session.user.id;

    // Verify membership using the authenticated user's ID.
    const [membership] = await db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        role: workspaceMembers.role
      })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId)
        )
      )
      .limit(1);

    // Do not reveal whether an inaccessible workspace exists.
    if (!membership) {
      res.status(404).json({
        error: "workspace_not_found"
      });
      return;
    }

    // Attach only database-verified membership information.
    req.workspaceAccess = {
      id: membership.workspaceId,
      role: membership.role
    };

    next();
  } catch (error) {
    next(error);
  }
};
