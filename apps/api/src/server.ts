
import { db, pool } from "./db/client.js";
import { auth } from "./auth.js";

import {
  DrizzleGithubEventRepository
} from "./db/event-repository.js";

import {
  DrizzleHealthCheckRepository
} from "./db/health-check-repository.js";

import {
  DrizzleWorkspaceEndpointRepository
} from "./db/workspace-endpoint-repository.js";


import {
  DrizzleWorkspaceRepository
} from "./db/workspace-repository.js";

import {
  DrizzleIncidentInvestigationRepository
} from "./db/incident-investigation-repository.js";

import {
  DrizzleGithubAppConnectionStateRepository
} from "./db/github-app-connection-state-repository.js";

import {
  DrizzleGithubAppInstallationRepository
} from "./db/github-app-installation-repository.js";

import {
  DrizzleGithubAppRepositorySyncRepository
} from "./db/github-app-repository-sync-repository.js";

import {
  GithubAppClient
} from "./github/github-app-client.js";

import {
  GithubAppInstallationClient
} from "./github/github-app-installation-client.js";

import {
  GithubAppRepositorySyncService
} from "./github/github-app-repository-sync-service.js";

import {
  DrizzleIncidentAlertRepository
} from "./db/incident-alert-repository.js";
import { applyMigrations } from "./db/migrate.js";
import { HealthCheckCleanup } from "./health-check/health-check-cleanup.js";

import { IncidentAlerts } from "./alerts/incident-alerts.js";
import { createResendSender } from "./alerts/resend.js";

import { createApp } from "./app.js";
import { webBuildFolder } from "./web-app.js";
import { loadConfig } from "./config.js";

import {
  executeHealthCheckWithRealChecker
} from "./health-check/execute-health-check.js";

import {
  HealthCheckScheduler
} from "./health-check/health-check-scheduler.js";

// -----------------------------------------------------------------------------
// Application startup
// -----------------------------------------------------------------------------

async function main() {
  const config = loadConfig();

  await applyMigrations(pool);

  // ---------------------------------------------------------------------------
  // Initialize existing repositories
  // ---------------------------------------------------------------------------

  const eventRepository =
    new DrizzleGithubEventRepository(db);

  const workspaceEndpointRepository =
    new DrizzleWorkspaceEndpointRepository(db);

  const workspaceRepository =
    new DrizzleWorkspaceRepository(db);

  const healthCheckRepository =
    new DrizzleHealthCheckRepository(db);


  const incidentInvestigationRepository =
  new DrizzleIncidentInvestigationRepository(db);

  // ---------------------------------------------------------------------------
  // Initialize GitHub App integration when configured
  // -----------------------------------------------------------------------------

  const githubAppConfigured = Boolean(
    config.GITHUB_APP_SLUG &&
    config.GITHUB_APP_CLIENT_ID &&
    config.GITHUB_APP_CLIENT_SECRET &&
    config.GITHUB_APP_PRIVATE_KEY &&
    config.GITHUB_APP_OAUTH_CALLBACK_URL
  );

  const githubApp = githubAppConfigured
    ? {
        slug: config.GITHUB_APP_SLUG!,
        clientId: config.GITHUB_APP_CLIENT_ID!,
        callbackUrl: config.GITHUB_APP_OAUTH_CALLBACK_URL!,

        // Short-lived OAuth connection state.
        stateRepository:
          new DrizzleGithubAppConnectionStateRepository(db),

        // Verified GitHub App installation ownership.
        installationRepository:
          new DrizzleGithubAppInstallationRepository(db),

        // User OAuth, identity verification and accessible installations.
        githubClient: new GithubAppClient({
          clientId: config.GITHUB_APP_CLIENT_ID!,
          clientSecret: config.GITHUB_APP_CLIENT_SECRET!,
          callbackUrl: config.GITHUB_APP_OAUTH_CALLBACK_URL!
        }),

        // Installation-authenticated repository synchronization.
        repositorySyncService:
          new GithubAppRepositorySyncService(
            new GithubAppInstallationClient({
              clientId: config.GITHUB_APP_CLIENT_ID!,
              privateKey: config.GITHUB_APP_PRIVATE_KEY!
            }),

            new DrizzleGithubAppRepositorySyncRepository(db)
          )
      }
    : undefined;

  // ---------------------------------------------------------------------------
  // Initialize the existing health-check scheduler
  // ---------------------------------------------------------------------------

  const healthCheckScheduler = new HealthCheckScheduler({
    repository: healthCheckRepository,

    executeEndpoint: (endpointId) =>
      executeHealthCheckWithRealChecker(
        endpointId,
        healthCheckRepository
      ),

    pollingIntervalMs: config.HEALTH_CHECK_POLL_INTERVAL_MS,

    maxConcurrentChecks:
      config.HEALTH_CHECK_MAX_CONCURRENT_CHECKS,

    batchLimit: config.HEALTH_CHECK_BATCH_LIMIT
  });

  const healthCheckCleanup = new HealthCheckCleanup({
    repository: healthCheckRepository
  });

  // ---------------------------------------------------------------------------
  // Incident emails
  // ---------------------------------------------------------------------------

  const incidentAlerts =
    config.RESEND_API_KEY && config.ALERT_EMAIL_FROM
      ? new IncidentAlerts({
          repository: new DrizzleIncidentAlertRepository(db),
          send: createResendSender({
            apiKey: config.RESEND_API_KEY,
            from: config.ALERT_EMAIL_FROM
          }),
          appUrl: config.BETTER_AUTH_URL
        })
      : undefined;

  // ---------------------------------------------------------------------------
  // Create the Express application exactly once
  // ---------------------------------------------------------------------------

  const app = createApp({
    githubWebhookSecret: config.GITHUB_WEBHOOK_SECRET,
    eventRepository,
    incidentInvestigationRepository,
    auth,
    workspaceEndpointRepository,
    workspaceRepository,
    githubWebhookInstallationAuthorization: githubAppConfigured,

    // With exactOptionalPropertyTypes enabled, omit the property
    // completely when GitHub App integration is not configured.
    ...(githubApp ? { githubApp } : {}),

    // In development, Vite serves the web app and passes /api on.
    ...(config.NODE_ENV === "production"
      ? { webAppFolder: webBuildFolder }
      : {}),

    readinessCheck: async () => {
      await pool.query("SELECT 1");
    }
  });

  // ---------------------------------------------------------------------------
  // Start HTTP server
  // ---------------------------------------------------------------------------

  const server = app.listen(config.PORT, () => {
    healthCheckScheduler.start();
    healthCheckCleanup.start();
    incidentAlerts?.start();

    console.info(
      JSON.stringify({
        level: "info",
        message: "Commitopsy API listening",
        port: config.PORT,
        env: config.NODE_ENV,

        githubApp: {
          enabled: githubAppConfigured
        },
        incidentAlerts: {
          enabled: incidentAlerts !== undefined
        },

        healthCheckScheduler: {
          enabled: true,

          pollingIntervalMs:
            config.HEALTH_CHECK_POLL_INTERVAL_MS,

          maxConcurrentChecks:
            config.HEALTH_CHECK_MAX_CONCURRENT_CHECKS,

          batchLimit:
            config.HEALTH_CHECK_BATCH_LIMIT,

          coordination: "single_process"
        }
      })
    );
  });

  // ---------------------------------------------------------------------------
  // Graceful shutdown
  // ---------------------------------------------------------------------------

  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    console.info(
      JSON.stringify({
        level: "info",
        message: "Graceful shutdown requested",
        signal
      })
    );

    const forceExitTimer = setTimeout(() => {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Graceful shutdown timed out"
        })
      );

      process.exit(1);
    }, 10_000);

    forceExitTimer.unref();

    // Stop accepting new HTTP connections.
    const serverClosed = new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    void (async () => {
      try {
        // Stop new scheduled work and drain active health checks.
        const results = await Promise.allSettled([
          healthCheckScheduler.stop(),
          healthCheckCleanup.stop(),
          incidentAlerts?.stop(),
          serverClosed
        ]);

        await pool.end();

        const failures = results.filter(
          (result) => result.status === "rejected"
        );

        clearTimeout(forceExitTimer);

        if (failures.length > 0) {
          console.error(
            JSON.stringify({
              level: "error",
              message: "One or more shutdown operations failed",
              failureCount: failures.length
            })
          );

          process.exitCode = 1;
          return;
        }

        console.info(
          JSON.stringify({
            level: "info",
            message: "Commitopsy shutdown completed"
          })
        );
      } catch (error) {
        clearTimeout(forceExitTimer);

        console.error(
          JSON.stringify({
            level: "error",
            message: "Commitopsy shutdown failed",
            errorName:
              error instanceof Error
                ? error.name
                : "UnknownError"
          })
        );

        process.exitCode = 1;
      }
    })();
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

// -----------------------------------------------------------------------------
// Startup error handling
// -----------------------------------------------------------------------------

main().catch((error: unknown) => {
  const message =
    error instanceof Error
      ? error.message
      : "Unknown startup error";

  console.error(
    JSON.stringify({
      level: "error",
      message: "Commitopsy API startup failed",
      detail: message
    })
  );

  process.exitCode = 1;
});
