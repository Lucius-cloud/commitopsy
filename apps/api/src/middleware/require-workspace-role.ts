
import type { RequestHandler } from "express";

import type { WorkspaceRole } from "../db/schema.js";

/**
 * Restricts a workspace operation to specified membership roles.
 *
 * Must be mounted after:
 * 1. createRequireAuth()
 * 2. requireWorkspaceMember
 *
 * Missing authentication: 401
 * Missing workspace context: 403
 * Insufficient workspace role: 403
 */
export function requireWorkspaceRole(
  ...allowedRoles: WorkspaceRole[]
): RequestHandler {
  if (allowedRoles.length === 0) {
    throw new TypeError(
      "At least one allowed workspace role must be specified"
    );
  }

  return (req, res, next) => {
    // Authentication and membership middleware must run first.
    if (!req.authSession) {
      res.status(401).json({
        error: "unauthorized"
      });
      return;
    }

    const workspaceAccess = req.workspaceAccess;

    // Fail closed if the membership middleware was not executed.
    if (!workspaceAccess) {
      res.status(403).json({
        error: "workspace_access_required"
      });
      return;
    }

    // Only explicitly permitted roles may continue.
    if (!allowedRoles.includes(workspaceAccess.role)) {
      res.status(403).json({
        error: "insufficient_workspace_permissions"
      });
      return;
    }

    next();
  };
}
