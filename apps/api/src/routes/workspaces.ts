import { Router } from "express";

import type { auth } from "../auth.js";

import type {
  DrizzleWorkspaceRepository
} from "../db/workspace-repository.js";

import {
  createRequireAuth
} from "../middleware/require-auth.js";

export interface WorkspacesRouterDependencies {
  auth: typeof auth;
  repository: Pick<DrizzleWorkspaceRepository, "listForUser">;
}

export function createWorkspacesRouter(
  dependencies: WorkspacesRouterDependencies
) {
  const router = Router();

  // ---------------------------------------------------------------------------
  // GET /api/workspaces
  //
  // Lists the workspaces the authenticated user belongs to. The user comes
  // only from the verified session.
  // ---------------------------------------------------------------------------

  router.get(
    "/",
    createRequireAuth(dependencies.auth),
    async (req, res, next) => {
      try {
        const userId = req.authSession?.user.id;

        if (!userId) {
          res.status(401).json({
            error: "unauthorized"
          });

          return;
        }

        res.status(200).json({
          workspaces:
            await dependencies.repository.listForUser(userId)
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
