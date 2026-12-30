
import {
  Router,
  type Request,
  type Response
} from "express";

import { z } from "zod";

import type { auth } from "../auth.js";

import {
  EndpointLimitError,
  type DrizzleWorkspaceEndpointRepository,
  type WorkspaceEndpointChanges
} from "../db/workspace-endpoint-repository.js";

import type {
  GithubAppRepositorySyncService
} from "../github/github-app-repository-sync-service.js";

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


const healthHistoryQuerySchema = z
  .object({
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

    cursor: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .refine(Number.isSafeInteger)
      .optional()
  })
  .strict();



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

const configureDeploymentSourceSchema = z
  .object({
    installationId: z
      .string()
      .regex(/^[1-9]\d{0,29}$/),

    repositoryId: z
      .string()
      .regex(/^[1-9]\d{0,29}$/),

    environment: z
      .string()
      .trim()
      .min(1)
      .max(100),

    // Only the workflow ID is accepted. Its path is resolved from GitHub.
    productionWorkflowId: z
      .string()
      .regex(/^[1-9]\d{0,29}$/)
  })
  .strict();

// -----------------------------------------------------------------------------
// Router dependencies
// -----------------------------------------------------------------------------

export interface WorkspaceEndpointRouterDependencies {
  auth: typeof auth;
  repository: DrizzleWorkspaceEndpointRepository;

  // Absent when the GitHub App integration is not configured.
  // Deployment sources cannot be configured without it.
  workflowDiscovery?: Pick<
    GithubAppRepositorySyncService,
    "listRepositoryWorkflows"
  >;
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
  // GET /api/workspaces/:workspaceId/endpoints/:endpointId/health-history
  //
  // All workspace members can read health-check history.
  //
  // Query:
  // - limit: defaults to 50, maximum 100.
  // - cursor: ID of the last health check from the previous page.
  // ---------------------------------------------------------------------------

  router.get(
    "/:endpointId/health-history",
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

        const parsedQuery =
          healthHistoryQuerySchema.safeParse(req.query);

        if (!parsedQuery.success) {
          res.status(400).json({
            error: "invalid_health_history_query"
          });

          return;
        }

        const {
          limit = 50,
          cursor
        } = parsedQuery.data;

        const result =
          await dependencies.repository
            .listHealthHistoryForWorkspace({
              endpointId,
              workspaceId: workspace.id,
              limit,
              ...(cursor === undefined
                ? {}
                : { cursor })
            });

        if (!result) {
          res.status(404).json({
            error: "endpoint_not_found"
          });

          return;
        }

        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/endpoints/:endpointId/deployment-sources
  // All workspace members can view deployment-source history.
  // ---------------------------------------------------------------------------

  router.get(
    "/:endpointId/deployment-sources",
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

        const deploymentSources =
          await dependencies.repository
            .listDeploymentSourcesForWorkspace(
              endpointId,
              workspace.id
            );

        if (deploymentSources === null) {
          res.status(404).json({
            error: "endpoint_not_found"
          });

          return;
        }

        res.status(200).json({
          deploymentSources
        });
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // PUT /api/workspaces/:workspaceId/endpoints/:endpointId/deployment-source
  // Owner and admin only.
  //
  // Configures or replaces the active GitHub deployment source.
  //
  // The selected production workflow must be active in GitHub. Its path is
  // taken from GitHub's response and never from the request.
  // ---------------------------------------------------------------------------

  router.put(
    "/:endpointId/deployment-source",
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

        const parsed =
          configureDeploymentSourceSchema.safeParse(req.body);

        if (!parsed.success) {
          res.status(400).json({
            error: "invalid_deployment_source_input"
          });

          return;
        }

        // Verify endpoint ownership before contacting GitHub.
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

        if (!dependencies.workflowDiscovery) {
          res.status(503).json({
            error: "github_workflow_discovery_unavailable"
          });

          return;
        }

        // Runs before the configuration transaction so that no database
        // locks are held during the GitHub request. The transaction
        // verifies the endpoint, installation and repository again.
        const discovery =
          await dependencies.workflowDiscovery
            .listRepositoryWorkflows(
              workspace.id,
              parsed.data.installationId,
              parsed.data.repositoryId
            );

        switch (discovery.status) {
          case "installation_not_found":
            res.status(404).json({
              error: "github_installation_not_found"
            });
            return;

          case "installation_not_active":
            res.status(409).json({
              error: "github_installation_not_active"
            });
            return;

          case "repository_not_available":
            res.status(422).json({
              error: "github_repository_not_available"
            });
            return;

          case "github_workflow_discovery_failed":
            res.status(502).json({
              error: "github_workflow_discovery_failed"
            });
            return;

          case "workflows_discovered":
            break;
        }

        const productionWorkflow = discovery.workflows.find(
          (workflow) =>
            workflow.id === parsed.data.productionWorkflowId &&
            workflow.state === "active"
        );

        if (!productionWorkflow) {
          res.status(422).json({
            error: "github_workflow_not_available"
          });

          return;
        }

        const result =
          await dependencies.repository
            .configureDeploymentSourceForWorkspace({
              endpointId,
              workspaceId: workspace.id,
              installationId: parsed.data.installationId,
              repositoryId: parsed.data.repositoryId,
              environment: parsed.data.environment,
              productionWorkflowId: productionWorkflow.id,
              productionWorkflowPath: productionWorkflow.path
            });

        switch (result.status) {
          case "endpoint_not_found":
            res.status(404).json({
              error: "endpoint_not_found"
            });
            return;

          case "installation_not_found":
            res.status(404).json({
              error: "github_installation_not_found"
            });
            return;

          case "installation_not_active":
            res.status(409).json({
              error: "github_installation_not_active"
            });
            return;

          case "repository_not_available":
            res.status(422).json({
              error: "github_repository_not_available"
            });
            return;

          case "configured":
            res.status(200).json({
              deploymentSource: result.deploymentSource,
              replaced: result.replaced
            });
            return;
        }
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // DELETE /api/workspaces/:workspaceId/endpoints/:endpointId/deployment-source
  // Owner and admin only.
  //
  // Retires the active mapping while preserving its history.
  // ---------------------------------------------------------------------------

  router.delete(
    "/:endpointId/deployment-source",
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

        const result =
          await dependencies.repository
            .retireDeploymentSourceForWorkspace(
              endpointId,
              workspace.id
            );

        switch (result.status) {
          case "endpoint_not_found":
            res.status(404).json({
              error: "endpoint_not_found"
            });
            return;

          case "deployment_source_not_found":
            res.status(404).json({
              error: "deployment_source_not_found"
            });
            return;

          case "retired":
            res.status(200).json({
              deploymentSource: result.deploymentSource
            });
            return;
        }
      } catch (error) {
        next(error);
      }
    }
  );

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
        if (error instanceof EndpointLimitError) {
          res.status(409).json({
            error: error.message
          });

          return;
        }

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
