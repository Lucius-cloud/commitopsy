
import express, {
  type NextFunction,
  type Request,
  type Response
} from "express";

import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";

import type { auth } from "./auth.js";

import type {
  GithubEventRepository
} from "./db/event-repository.js";

import type {
  DrizzleWorkspaceEndpointRepository
} from "./db/workspace-endpoint-repository.js";

import type {
  DrizzleWorkspaceRepository
} from "./db/workspace-repository.js";

import type {
  DrizzleIncidentInvestigationRepository
} from "./db/incident-investigation-repository.js";

import {
  createWorkspaceIncidentsRouter
} from "./routes/workspace-incidents.js";

import {
  createGithubWebhookRouter
} from "./webhooks/github-router.js";

import {
  createRequireAuth
} from "./middleware/require-auth.js";

import {
  createWorkspaceEndpointsRouter
} from "./routes/workspace-endpoints.js";

import {
  createWorkspacesRouter
} from "./routes/workspaces.js";

import { createWebAppRouter } from "./web-app.js";
import {
  createGithubAppRouter,
  type GithubAppRouterDependencies
} from "./routes/github-app.js";

// -----------------------------------------------------------------------------
// Application dependencies
// -----------------------------------------------------------------------------

export interface AppDependencies {
  githubWebhookSecret: string;

  eventRepository: GithubEventRepository;

  incidentInvestigationRepository?: DrizzleIncidentInvestigationRepository;

  workspaceEndpointRepository?: DrizzleWorkspaceEndpointRepository;

  workspaceRepository?: DrizzleWorkspaceRepository;

  githubWebhookInstallationAuthorization?: boolean;

  auth?: typeof auth;

  // Optional during development until the GitHub App is configured.
  githubApp?: Omit<GithubAppRouterDependencies, "auth">;

  readinessCheck?: () => Promise<void>;

  // Folder of the built web app. In development, Vite serves it instead.
  webAppFolder?: string;
}

// -----------------------------------------------------------------------------
// Express application
// -----------------------------------------------------------------------------

export function createApp(dependencies: AppDependencies) {
  const app = express();

  const authInstance = dependencies.auth;

  const workspaceRepository =
    dependencies.workspaceEndpointRepository;

  // Security headers must be registered before every route.
  app.disable("x-powered-by");
  app.use(helmet());

  // ---------------------------------------------------------------------------
// Protected workspace incident investigation API
// ---------------------------------------------------------------------------

if (
  authInstance &&
  dependencies.incidentInvestigationRepository
) {
  app.use(
    "/api/workspaces/:workspaceId/incidents",
    createWorkspaceIncidentsRouter({
      auth: authInstance,
      repository:
        dependencies.incidentInvestigationRepository
    })
  );
}

  // ---------------------------------------------------------------------------
  // Startup dependency validation
  // ---------------------------------------------------------------------------

  if (authInstance && !workspaceRepository) {
    throw new Error(
      "Workspace endpoint repository is required when authentication is enabled"
    );
  }

  if (dependencies.githubApp && !authInstance) {
    throw new Error(
      "Authentication is required when GitHub App integration is enabled"
    );
  }

  // ---------------------------------------------------------------------------
  // GitHub webhooks
  //
  // Must remain before express.json() because GitHub signature verification
  // depends on the original raw request body.
  // ---------------------------------------------------------------------------

  app.use(
    "/api/webhooks",
    createGithubWebhookRouter({
      secret: dependencies.githubWebhookSecret,
      events: dependencies.eventRepository,
      requireInstallationAuthorization:
        dependencies.githubWebhookInstallationAuthorization ?? false,
      ...(dependencies.githubApp
        ? {
            installations:
              dependencies.githubApp.repositorySyncService
          }
        : {})
    })
  );

  // ---------------------------------------------------------------------------
  // Better Auth
  // ---------------------------------------------------------------------------

  if (authInstance) {
    app.all(
      "/api/auth/*splat",
      toNodeHandler(authInstance)
    );

    // Authenticated user profile endpoint.
    app.get(
      "/api/me",
      createRequireAuth(authInstance),
      (req, res) => {
        const currentSession = req.authSession;

        if (!currentSession) {
          res.status(401).json({
            error: "unauthorized"
          });

          return;
        }

        res.status(200).json({
          user: {
            id: currentSession.user.id,
            name: currentSession.user.name,
            email: currentSession.user.email,
            image: currentSession.user.image
          }
        });
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Workspaces of the authenticated user
  // ---------------------------------------------------------------------------

  if (authInstance && dependencies.workspaceRepository) {
    app.use(
      "/api/workspaces",
      createWorkspacesRouter({
        auth: authInstance,
        repository: dependencies.workspaceRepository
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Health endpoints
  // ---------------------------------------------------------------------------

  app.get("/health/live", (_req, res) => {
    res.status(200).json({
      status: "ok"
    });
  });

  app.get("/health/ready", async (_req, res) => {
    try {
      await dependencies.readinessCheck?.();

      res.status(200).json({
        status: "ready"
      });
    } catch {
      res.status(503).json({
        status: "not_ready"
      });
    }
  });

  // ---------------------------------------------------------------------------
  // JSON body parser
  //
  // Registered after the raw-body webhook and Better Auth handlers.
  // ---------------------------------------------------------------------------

  app.use(express.json({
    limit: "100kb"
  }));

  // ---------------------------------------------------------------------------
  // GitHub App connection API
  //
  // Routes:
  // POST /api/workspaces/:workspaceId/github-app/connect
  // GET  /api/github-app/setup
  // GET  /api/github-app/oauth/callback
  // ---------------------------------------------------------------------------

  if (dependencies.githubApp && authInstance) {
    app.use(
      "/api",
      createGithubAppRouter({
        auth: authInstance,
        ...dependencies.githubApp
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Protected workspace endpoint API
  // ---------------------------------------------------------------------------

  if (authInstance && workspaceRepository) {
    app.use(
      "/api/workspaces/:workspaceId/endpoints",
      createWorkspaceEndpointsRouter({
        auth: authInstance,
        repository: workspaceRepository,
        ...(dependencies.githubApp
          ? {
              workflowDiscovery:
                dependencies.githubApp.repositorySyncService
            }
          : {})
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Web app
  // ---------------------------------------------------------------------------

  if (dependencies.webAppFolder) {
    app.use(createWebAppRouter(dependencies.webAppFolder));
  }

  // ---------------------------------------------------------------------------
  // Not found
  // ---------------------------------------------------------------------------

  app.use((_req, res) => {
    res.status(404).json({
      error: "not_found"
    });
  });

  // ---------------------------------------------------------------------------
  // Central error handler
  // ----------------------------------------------------------------------------

  app.use((
    error: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction
  ) => {
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : 500;

    if (status === 413) {
      res.status(413).json({
        error: "payload_too_large"
      });

      return;
    }

    if (status >= 400 && status < 500) {
      res.status(status).json({
        error: "invalid_request"
      });

      return;
    }

    res.status(500).json({
      error: "internal_server_error"
    });
  });

  return app;
}
