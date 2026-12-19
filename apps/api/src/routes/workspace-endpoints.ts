
import {
  Router,
  type Request,
  type Response
} from "express";

import { z } from "zod";

import type { auth } from "../auth.js";

import type {
  DrizzleWorkspaceEndpointRepository,
  WorkspaceEndpointChanges
} from "../db/workspace-endpoint-repository.js";

import {
  createRequireAuth
} from "../middleware/require-auth.js";

import {
  requireWorkspaceMember
} from "../middleware/require-workspace-member.js";

import {
  requireWorkspaceRole
} from "../middleware/require-workspace-role.js";

import {
  createMonitoredEndpoint,
  EndpointCreationError
} from "../endpoints/create-monitored-endpoint.js";

// -----------------------------------------------------------------------------
// Request validation
// -----------------------------------------------------------------------------

const endpointIdSchema = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .refine(Number.isSafeInteger);

const updateEndpointSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    intervalSeconds: z.number().int().min(30).max(3600).optional(),
    enabled: z.boolean().optional()
  })
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    "At least one field must be provided"
  );

// -----------------------------------------------------------------------------
// Router dependencies
// -----------------------------------------------------------------------------

export interface WorkspaceEndpointRouterDependencies {
  auth: typeof auth;
  repository: DrizzleWorkspaceEndpointRepository;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function getAuthorizedWorkspace(
  req: Request,
  res: Response
) {
  const workspace = req.workspaceAccess;

  if (!workspace) {
    res.status(403).json({
      error: "workspace_access_required"
    });

    return null;
  }

  return workspace;
}

function parseEndpointId(
  value: unknown,
  res: Response
): number | null {
  const parsed = endpointIdSchema.safeParse(value);

  if (!parsed.success) {
    res.status(400).json({
      error: "invalid_endpoint_id"
    });

    return null;
  }

  return parsed.data;
}

// -----------------------------------------------------------------------------
// Protected workspace endpoint router
// -----------------------------------------------------------------------------

export function createWorkspaceEndpointsRouter(
  dependencies: WorkspaceEndpointRouterDependencies
) {
  const router = Router({
    mergeParams: true
  });

  // Every route requires a valid Better Auth session.
  router.use(createRequireAuth(dependencies.auth));

  // Every route requires verified workspace membership.
  router.use(requireWorkspaceMember);

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/endpoints
  // All workspace members can list endpoints.
  // ---------------------------------------------------------------------------

  router.get("/", async (req, res, next) => {
    try {
      const workspace = getAuthorizedWorkspace(req, res);

      if (!workspace) {
        return;
      }

      const endpoints =
        await dependencies.repository.listForWorkspace(workspace.id);

      res.status(200).json({
        endpoints
      });
    } catch (error) {
      next(error);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/endpoints/:endpointId
  // All workspace members can view endpoints.
  // ---------------------------------------------------------------------------

  router.get("/:endpointId", async (req, res, next) => {
    try {
      const workspace = getAuthorizedWorkspace(req, res);

      if (!workspace) {
        return;
      }

      const endpointId = parseEndpointId(
        req.params.endpointId,
        res
      );

      if (endpointId === null) {
        return;
      }

      const endpoint =
        await dependencies.repository.findByIdForWorkspace(
          endpointId,
          workspace.id
        );

      if (!endpoint) {
        res.status(404).json({
          error: "endpoint_not_found"
        });

        return;
      }

      res.status(200).json({
        endpoint
      });
    } catch (error) {
      next(error);
    }
  });

  // ---------------------------------------------------------------------------
  // POST /api/workspaces/:workspaceId/endpoints
  // Owner and admin only.
  // ---------------------------------------------------------------------------

  router.post(
    "/",
    requireWorkspaceRole("owner", "admin"),
    async (req, res, next) => {
      try {
        const workspace = getAuthorizedWorkspace(req, res);

        if (!workspace) {
          return;
        }

        const endpoint = await createMonitoredEndpoint(
          workspace.id,
          req.body,
          dependencies.repository
        );

        res.status(201).json({
          endpoint
        });
      } catch (error) {
        if (error instanceof EndpointCreationError) {
          res.status(error.status).json({
            error: error.code
          });

          return;
        }

        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PATCH /api/workspaces/:workspaceId/endpoints/:endpointId
  // Owner and admin only.
  // ---------------------------------------------------------------------------

  router.patch(
    "/:endpointId",
    requireWorkspaceRole("owner", "admin"),
    async (req, res, next) => {
      try {
        const workspace = getAuthorizedWorkspace(req, res);

        if (!workspace) {
          return;
        }

        const endpointId = parseEndpointId(
          req.params.endpointId,
          res
        );

        if (endpointId === null) {
          return;
        }

        const parsed = updateEndpointSchema.safeParse(req.body);

        if (!parsed.success) {
          res.status(400).json({
            error: "invalid_endpoint_update"
          });

          return;
        }

        // Explicitly construct the update object.
        // This avoids passing undefined optional properties.
        const changes: WorkspaceEndpointChanges = {};

        if (parsed.data.name !== undefined) {
          changes.name = parsed.data.name;
        }

        if (parsed.data.intervalSeconds !== undefined) {
          changes.intervalSeconds = parsed.data.intervalSeconds;
        }

        if (parsed.data.enabled !== undefined) {
          changes.enabled = parsed.data.enabled;
        }

        const endpoint =
          await dependencies.repository.updateForWorkspace(
            endpointId,
            workspace.id,
            changes
          );

        if (!endpoint) {
          res.status(404).json({
            error: "endpoint_not_found"
          });

          return;
        }

        res.status(200).json({
          endpoint
        });
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // DELETE /api/workspaces/:workspaceId/endpoints/:endpointId
  // Owner and admin only.
  //
  // This is a soft-disable operation. Health history is preserved.
  // ---------------------------------------------------------------------------

  router.delete(
    "/:endpointId",
    requireWorkspaceRole("owner", "admin"),
    async (req, res, next) => {
      try {
        const workspace = getAuthorizedWorkspace(req, res);

        if (!workspace) {
          return;
        }

        const endpointId = parseEndpointId(
          req.params.endpointId,
          res
        );

        if (endpointId === null) {
          return;
        }

        const endpoint =
          await dependencies.repository.disableForWorkspace(
            endpointId,
            workspace.id
          );

        if (!endpoint) {
          res.status(404).json({
            error: "endpoint_not_found"
          });

          return;
        }

        res.status(200).json({
          endpoint
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
