
import {
  Router,
  type NextFunction,
  type Request,
  type Response
} from "express";

import { z } from "zod";

import type { auth } from "../auth.js";

import {
  createGithubAppConnectionStateMaterial,
  createGithubAppPkcePair,
  hashGithubAppConnectionState
} from "../github/app-connection-state.js";

import type {
  GithubAppRepositorySyncService,
  GithubAppRepositorySyncOutcome
} from "../github/github-app-repository-sync-service.js";

import {
  GithubAppClientError,
  type GithubAppUserTokenClient
} from "../github/github-app-client.js";

import type {
  GithubAppConnectionStateRepository
} from "../db/github-app-connection-state-repository.js";

import type {
  GithubAppInstallationRepository
} from "../db/github-app-installation-repository.js";

import {
  createRequireAuth
} from "../middleware/require-auth.js";

import {
  redirectBrowserOutcome
} from "../middleware/redirect-browser-outcome.js";

import {
  requireWorkspaceMember
} from "../middleware/require-workspace-member.js";

import {
  requireWorkspaceRole
} from "../middleware/require-workspace-role.js";

// -----------------------------------------------------------------------------
// Request validation
// -----------------------------------------------------------------------------

const connectionStateSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/);

const installationIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,29}$/);

const setupQuerySchema = z.object({
  state: connectionStateSchema,
  installation_id: installationIdSchema,
  setup_action: z.enum(["install", "update"])
});

const oauthCallbackQuerySchema = z.object({
  state: connectionStateSchema,
  code: z.string().min(1).max(4096).optional(),
  error: z.string().min(1).max(100).optional()
});

// Only the GitHub installation ID is accepted.
// Internal database installation IDs are never client-controlled.
const repositorySyncRequestSchema = z.object({
  installationId: installationIdSchema
}).strict();

// Workflow discovery accepts only a GitHub installation ID.
// The repository ID is validated separately from the path parameter.
const repositoryWorkflowQuerySchema = z.object({
  installationId: installationIdSchema
}).strict();

const repositoryIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,29}$/);

// -----------------------------------------------------------------------------
// Dependencies
// -----------------------------------------------------------------------------

export interface GithubAppRouterDependencies {
  auth: typeof auth;

  slug: string;

  clientId: string;

  callbackUrl: string;

  stateRepository: GithubAppConnectionStateRepository;

  installationRepository: GithubAppInstallationRepository;

  githubClient: GithubAppUserTokenClient;

  repositorySyncService: Pick<
    GithubAppRepositorySyncService,
    | "synchronizeInstallation"
    | "getWorkspaceCatalog"
    | "recordInstallationState"
    | "listRepositoryWorkflows"
  >;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

type CallbackOutcome = {
  statusCode: number;
  body: Record<string, unknown>;
};

function getSessionUserId(
  req: Request,
  res: Response
): string | null {
  const userId = req.authSession?.user.id;

  if (!userId) {
    res.status(401).json({
      error: "unauthorized"
    });

    return null;
  }

  return userId;
}

// -----------------------------------------------------------------------------
// Installation result mapping
// -----------------------------------------------------------------------------

function mapInstallationResult(
  result: Awaited<
    ReturnType<
      GithubAppInstallationRepository["saveVerifiedInstallation"]
    >
  >,
  installationId: string,
  accountLogin: string
): CallbackOutcome {
  switch (result.status) {
    case "created":
      return {
        statusCode: 200,
        body: {
          connected: true,
          status: "connected",
          installationId,
          accountLogin
        }
      };

    case "already_linked":
      return {
        statusCode: 200,
        body: {
          connected: true,
          status: "already_linked",
          installationId
        }
      };

    case "workspace_permission_changed":
      return {
        statusCode: 403,
        body: {
          error: "workspace_permission_changed"
        }
      };

    case "github_identity_mismatch":
      return {
        statusCode: 403,
        body: {
          error: "github_identity_mismatch"
        }
      };

    case "installation_owned_by_another_workspace":
    case "github_account_already_linked":
    case "installation_identity_conflict":
    case "installation_removed":
      return {
        statusCode: 409,
        body: {
          error: "github_installation_conflict"
        }
      };
  }
}

// -----------------------------------------------------------------------------
// Repository synchronization result mapping
// -----------------------------------------------------------------------------

function mapRepositorySyncOutcome(
  result: GithubAppRepositorySyncOutcome
): CallbackOutcome {
  switch (result.status) {
    case "synced":
      return {
        statusCode: 200,
        body: {
          status: "synced",
          generation: result.generation,
          repositoryCount: result.repositoryCount
        }
      };

    case "stale":
      return {
        statusCode: 409,
        body: {
          error: "repository_sync_stale"
        }
      };

    case "installation_not_found":
      return {
        statusCode: 404,
        body: {
          error: "github_installation_not_found"
        }
      };

    case "installation_not_active":
      return {
        statusCode: 409,
        body: {
          error: "github_installation_not_active"
        }
      };

    case "github_sync_failed":
      return {
        statusCode: 502,
        body: {
          error: "github_repository_sync_failed"
        }
      };

    case "generation_exhausted":
      return {
        statusCode: 409,
        body: {
          error: "repository_sync_generation_exhausted"
        }
      };
  }
}

// -----------------------------------------------------------------------------
// Initial repository synchronization
// -----------------------------------------------------------------------------

/**
 * The verified installation is persisted before this function runs.
 *
 * A repository synchronization failure must not invalidate a successful
 * installation connection. The owner/admin can retry synchronization later.
 *
 * Only stable sync outcome information is returned to the browser.
 * Unexpected errors are logged without provider response bodies or tokens.
 */
async function attemptInitialRepositorySync(
  workspaceId: string,
  installationId: string,
  repositorySyncService: Pick<
    GithubAppRepositorySyncService,
    "synchronizeInstallation"
  >
): Promise<
  | {
      status: "synced";
      repositoryCount: number;
    }
  | {
      status: "pending";
    }
> {
  try {
    const result =
      await repositorySyncService.synchronizeInstallation(
        workspaceId,
        installationId
      );

    if (result.status === "synced") {
      return {
        status: "synced",
        repositoryCount: result.repositoryCount
      };
    }

    // Includes provider failures, stale attempts, inactive installations
    // and generation exhaustion. The installation remains connected.
    return {
      status: "pending"
    };
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        message:
          "Initial GitHub repository synchronization failed",
        errorName:
          error instanceof Error
            ? error.name
            : "UnknownError"
      })
    );

    return {
      status: "pending"
    };
  }
}

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------

export function createGithubAppRouter(
  dependencies: GithubAppRouterDependencies
) {
  const router = Router();

  const requireAuth = createRequireAuth(
    dependencies.auth
  );

  // ---------------------------------------------------------------------------
  // POST /api/workspaces/:workspaceId/github-app/connect
  //
  // Starts a workspace-authorized GitHub App installation.
  // Owner and admin only.
  // ---------------------------------------------------------------------------

  router.post(
    "/workspaces/:workspaceId/github-app/connect",
    requireAuth,
    requireWorkspaceMember,
    requireWorkspaceRole("owner", "admin"),
    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const userId = getSessionUserId(req, res);

        if (!userId) {
          return;
        }

        const workspaceId = req.workspaceAccess?.id;

        if (!workspaceId) {
          res.status(403).json({
            error: "workspace_access_required"
          });

          return;
        }

        // Remove expired attempts before creating another.
        await dependencies.stateRepository.deleteExpiredStates();

        const material =
          createGithubAppConnectionStateMaterial();

        await dependencies.stateRepository.create({
          stateHash: material.stateHash,
          workspaceId,
          userId,
          expiresAt: material.expiresAt
        });

        const installationUrl = new URL(
          `https://github.com/apps/${dependencies.slug}/installations/new`
        );

        installationUrl.searchParams.set(
          "state",
          material.state
        );

        res.status(200).json({
          authorizationUrl: installationUrl.toString()
        });
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/github-app/repositories
  //
  // Workspace members may read their workspace's GitHub App repository
  // catalogue.
  //
  // Repository data is resolved through installation ownership.
  // Internal database UUIDs are not exposed.
  // ---------------------------------------------------------------------------

  router.get(
    "/workspaces/:workspaceId/github-app/repositories",
    requireAuth,
    requireWorkspaceMember,
    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const userId = getSessionUserId(req, res);

        if (!userId) {
          return;
        }

        const workspaceId = req.workspaceAccess?.id;

        if (!workspaceId) {
          res.status(403).json({
            error: "workspace_access_required"
          });

          return;
        }

        const installations =
          await dependencies.repositorySyncService
            .getWorkspaceCatalog(workspaceId);

        const response = installations.map(
          (installation) => ({
            installationId: installation.installationId,

            accountLogin: installation.accountLogin,

            accountType: installation.accountType,

            repositorySelection:
              installation.repositorySelection,

            status: installation.status,

            repositorySyncGeneration:
              installation.repositorySyncGeneration,

            repositoriesSyncedAt:
              installation.repositoriesSyncedAt,

            repositories: installation.repositories.map(
              (repository) => ({
                repositoryId: repository.repositoryId,

                name: repository.name,

                fullName: repository.fullName,

                ownerId: repository.ownerId,

                ownerLogin: repository.ownerLogin,

                visibility: repository.visibility,

                isPrivate: repository.isPrivate,

                htmlUrl: repository.htmlUrl,

                defaultBranch: repository.defaultBranch,

                archived: repository.archived,

                disabled: repository.disabled,

                githubCreatedAt: repository.githubCreatedAt,

                githubUpdatedAt: repository.githubUpdatedAt
              })
            )
          })
        );

        res.status(200).json({
          installations: response
        });
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/workspaces/:workspaceId/github-app/repositories/:repositoryId/workflows
  //
  // Workspace members can discover workflows for repositories accessible
  // through an active GitHub App installation.
  //
  // Installation and repository ownership are verified by the service.
  // ---------------------------------------------------------------------------

  router.get(
    "/workspaces/:workspaceId/github-app/repositories/:repositoryId/workflows",
    requireAuth,
    requireWorkspaceMember,
    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const userId = getSessionUserId(req, res);

        if (!userId) {
          return;
        }

        const workspaceId = req.workspaceAccess?.id;

        if (!workspaceId) {
          res.status(403).json({
            error: "workspace_access_required"
          });

          return;
        }

        const parsedQuery =
          repositoryWorkflowQuerySchema.safeParse(
            req.query
          );

        if (!parsedQuery.success) {
          res.status(400).json({
            error: "invalid_github_workflow_discovery_input"
          });

          return;
        }

        const parsedRepositoryId =
          repositoryIdSchema.safeParse(
            req.params.repositoryId
          );

        if (!parsedRepositoryId.success) {
          res.status(400).json({
            error: "invalid_github_repository_id"
          });

          return;
        }

        const result =
          await dependencies.repositorySyncService
            .listRepositoryWorkflows(
              workspaceId,
              parsedQuery.data.installationId,
              parsedRepositoryId.data
            );

        switch (result.status) {
          case "workflows_discovered":
            res.status(200).json({
              workflows: result.workflows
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
            res.status(404).json({
              error: "github_repository_not_available"
            });
            return;

          case "github_workflow_discovery_failed":
            res.status(502).json({
              error: "github_workflow_discovery_failed"
            });
            return;
        }
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // POST /api/workspaces/:workspaceId/github-app/repositories/sync
  //
  // Owner/admin only.
  //
  // The client supplies a GitHub installation ID, not an internal database ID.
  // The service verifies workspace ownership before synchronization.
  // ---------------------------------------------------------------------------

  router.post(
    "/workspaces/:workspaceId/github-app/repositories/sync",
    requireAuth,
    requireWorkspaceMember,
    requireWorkspaceRole("owner", "admin"),
    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const userId = getSessionUserId(req, res);

        if (!userId) {
          return;
        }

        const workspaceId = req.workspaceAccess?.id;

        if (!workspaceId) {
          res.status(403).json({
            error: "workspace_access_required"
          });

          return;
        }

        const parsed =
          repositorySyncRequestSchema.safeParse(req.body);

        if (!parsed.success) {
          res.status(400).json({
            error: "invalid_github_repository_sync_input"
          });

          return;
        }

        const result =
          await dependencies.repositorySyncService
            .synchronizeInstallation(
              workspaceId,
              parsed.data.installationId
            );

        const mapped = mapRepositorySyncOutcome(result);

        res.status(mapped.statusCode).json(
          mapped.body
        );
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/github-app/setup
  //
  // GitHub App Setup URL.
  //
  // The installation ID is untrusted at this point.
  // It is stored temporarily and verified later through the
  // authenticated GitHub user's accessible installations.
  // ---------------------------------------------------------------------------

  router.get(
    "/github-app/setup",
    redirectBrowserOutcome,
    requireAuth,
    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const userId = getSessionUserId(req, res);

        if (!userId) {
          return;
        }

        const parsed = setupQuerySchema.safeParse(
          req.query
        );

        if (!parsed.success) {
          res.status(400).json({
            error: "invalid_github_installation_callback"
          });

          return;
        }

        const {
          state,
          installation_id: installationId
        } = parsed.data;

        const pkce = createGithubAppPkcePair();

        const advanced =
          await dependencies.stateRepository.advanceToOAuth({
            stateHash: hashGithubAppConnectionState(state),
            userId,
            installationId,
            codeVerifier: pkce.verifier
          });

        if (!advanced) {
          res.status(400).json({
            error: "invalid_or_expired_connection_state"
          });

          return;
        }

        // The same raw state is carried through OAuth.
        // The database contains only its SHA-256 hash.
        const authorizationUrl = new URL(
          "https://github.com/login/oauth/authorize"
        );

        authorizationUrl.searchParams.set(
          "client_id",
          dependencies.clientId
        );

        authorizationUrl.searchParams.set(
          "redirect_uri",
          dependencies.callbackUrl
        );

        authorizationUrl.searchParams.set(
          "state",
          state
        );

        authorizationUrl.searchParams.set(
          "code_challenge",
          pkce.challenge
        );

        authorizationUrl.searchParams.set(
          "code_challenge_method",
          "S256"
        );

        authorizationUrl.searchParams.set(
          "allow_signup",
          "false"
        );

        res.redirect(
          302,
          authorizationUrl.toString()
        );
      } catch (error) {
        next(error);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // GET /api/github-app/oauth/callback
  //
  // Completes the user authorization flow.
  //
  // Checks:
  // - The callback belongs to the initiating Commitopsy user.
  // - The state is unexpired and usable only once.
  // - The OAuth code is exchanged using the stored PKCE verifier.
  // - The GitHub user is resolved through the temporary user token.
  // - The installation appears in that user's accessible installations.
  // - PostgreSQL rechecks workspace authorization and GitHub identity.
  // - Initial repository synchronization is attempted after linking.
  //
  // The temporary OAuth token is never persisted.
  // ---------------------------------------------------------------------------

  router.get(
    "/github-app/oauth/callback",
    redirectBrowserOutcome,
    requireAuth,
    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const userId = getSessionUserId(req, res);

        if (!userId) {
          return;
        }

        const parsed = oauthCallbackQuerySchema.safeParse(
          req.query
        );

        if (
          !parsed.success ||
          (!!parsed.data.code === !!parsed.data.error)
        ) {
          res.status(400).json({
            error: "invalid_github_oauth_callback"
          });

          return;
        }

        const {
          state,
          code,
          error: oauthError
        } = parsed.data;

        const stateHash =
          hashGithubAppConnectionState(state);

        // A conditional PostgreSQL UPDATE ensures only one callback
        // for this authenticated user can claim the state.
        const claimed =
          await dependencies.stateRepository.claimForProcessing(
            stateHash,
            userId
          );

        if (!claimed) {
          res.status(400).json({
            error: "invalid_or_expired_connection_state"
          });

          return;
        }

        let outcome: CallbackOutcome | null = null;
        let processingError: unknown;

        try {
          if (oauthError) {
            outcome = {
              statusCode: 400,
              body: {
                error: "github_authorization_denied"
              }
            };
          } else if (!code) {
            outcome = {
              statusCode: 400,
              body: {
                error: "missing_github_authorization_code"
              }
            };
          } else {
            // The user token is temporary and remains in memory only.
            const accessToken =
              await dependencies.githubClient.exchangeCodeForUserToken(
                code,
                claimed.codeVerifier
              );

            const githubUser =
              await dependencies.githubClient.getAuthenticatedUser(
                accessToken
              );

            const installations =
              await dependencies.githubClient.listAccessibleInstallations(
                accessToken
              );

            // The installation_id from the setup callback is not
            // trusted until the user-token API confirms its presence.
            const verifiedInstallation = installations.find(
              (installation) =>
                installation.id === claimed.installationId
            );

            if (!verifiedInstallation) {
              outcome = {
                statusCode: 403,
                body: {
                  error: "installation_not_accessible"
                }
              };
            } else {
              const saved =
                await dependencies.installationRepository
                  .saveVerifiedInstallation({
                    workspaceId: claimed.workspaceId,
                    userId: claimed.userId,
                    authorizedGithubUserId: githubUser.id,
                    installation: verifiedInstallation
                  });

              const installationOutcome =
                mapInstallationResult(
                  saved,
                  verifiedInstallation.id,
                  verifiedInstallation.account.login
                );

              if (
                saved.status === "created" ||
                saved.status === "already_linked"
              ) {
                // Installation ownership has been persisted.
                // Repository synchronization is a separate operation.
                // Its failure must not undo the verified installation.
                const repositorySync =
                  await attemptInitialRepositorySync(
                    claimed.workspaceId,
                    verifiedInstallation.id,
                    dependencies.repositorySyncService
                  );

                outcome = {
                  ...installationOutcome,
                  body: {
                    ...installationOutcome.body,
                    repositorySync
                  }
                };
              } else {
                outcome = installationOutcome;
              }
            }
          }
        } catch (error) {
          if (error instanceof GithubAppClientError) {
            // Never return provider error bodies or token information.
            outcome = {
              statusCode: 502,
              body: {
                error: "github_verification_failed"
              }
            };
          } else {
            processingError = error;
          }
        }

        // A claimed state is consumed whether verification succeeds
        // or fails. Users can restart the connection flow if needed.
        try {
          await dependencies.stateRepository.deleteProcessingState(
            claimed.id
          );
        } catch (error) {
          processingError ??= error;
        }

        if (processingError) {
          next(processingError);
          return;
        }

        if (!outcome) {
          res.status(500).json({
            error: "github_connection_failed"
          });

          return;
        }

        res.status(outcome.statusCode).json(
          outcome.body
        );
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}