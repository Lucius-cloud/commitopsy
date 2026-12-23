import {
  Router,
  type Request,
  type Response
} from "express";

import { z } from "zod";

import type { auth } from "../auth.js";

import type {
  DrizzleIncidentInvestigationRepository
} from "../db/incident-investigation-repository.js";

import {
  createRequireAuth
} from "../middleware/require-auth.js";

import {
  requireWorkspaceMember
} from "../middleware/require-workspace-member.js";

// -----------------------------------------------------------------------------
// Request validation
// -----------------------------------------------------------------------------

const incidentIdSchema = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .refine(Number.isSafeInteger);

const incidentListQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(
      z.number()
        .int()
        .min(1)
        .max(100)
    )
    .optional(),

  cursor: incidentIdSchema.optional()
}).strict();

// -----------------------------------------------------------------------------
// Router dependencies
// -----------------------------------------------------------------------------

export interface WorkspaceIncidentsRouterDependencies {
  auth: typeof auth;
  repository: DrizzleIncidentInvestigationRepository;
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

function parseIncidentId(
  value: unknown,
  res: Response
): number | null {
  const parsed = incidentIdSchema.safeParse(value);

  if (!parsed.success) {
    res.status(400).json({
      error: "invalid_incident_id"
    });

    return null;
  }

  return parsed.data;
}

// -----------------------------------------------------------------------------
// Protected workspace incident router
// -----------------------------------------------------------------------------

export function createWorkspaceIncidentsRouter(
  dependencies: WorkspaceIncidentsRouterDependencies
) {
  const router = Router({
    mergeParams: true
  });

  // Every route requires a valid Better Auth session.
  router.use(createRequireAuth(dependencies.auth));

  // Every route requires verified workspace membership.
  router.use(requireWorkspaceMember);

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/incidents
  //
  // Lists incidents belonging to the authorized workspace.
  //
  // Optional query parameters:
  // - limit: 1–100, defaults to 20.
  // - cursor: positive incident ID from the previous page.
  //
  // All workspace members can read incidents.
  // ---------------------------------------------------------------------------

  router.get(
    "/",
    async (req, res, next) => {
      try {
        const workspace = getAuthorizedWorkspace(req, res);

        if (!workspace) {
          return;
        }

        const parsedQuery =
          incidentListQuerySchema.safeParse(req.query);

        if (!parsedQuery.success) {
          res.status(400).json({
            error: "invalid_incident_query"
          });

          return;
        }

        const {
          limit = 20,
          cursor
        } = parsedQuery.data;

        const result =
          await dependencies.repository.listForWorkspace({
            workspaceId: workspace.id,
            limit,
            ...(cursor === undefined
              ? {}
              : { cursor })
          });

        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/incidents/:incidentId/investigation
  //
  // All workspace members can read incident investigations.
  // This endpoint does not mutate incident or evidence records.
  // ---------------------------------------------------------------------------

  router.get(
    "/:incidentId/investigation",
    async (req, res, next) => {
      try {
        const workspace = getAuthorizedWorkspace(req, res);

        if (!workspace) {
          return;
        }

        const incidentId = parseIncidentId(
          req.params.incidentId,
          res
        );

        if (incidentId === null) {
          return;
        }

        const investigation =
          await dependencies.repository.getForWorkspace({
            incidentId,
            workspaceId: workspace.id
          });

        if (!investigation) {
          res.status(404).json({
            error: "incident_not_found"
          });

          return;
        }

        res.status(200).json({
          investigation
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}