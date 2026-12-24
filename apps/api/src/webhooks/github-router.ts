
import express, {
  type NextFunction,
  type Request,
  type Response,
  type Router
} from "express";

import {
  ZodError,
  z
} from "zod";

import type {
  GithubEventRepository
} from "../db/event-repository.js";

import type {
  GithubAppRepositorySyncService
} from "../github/github-app-repository-sync-service.js";

import {
  InvalidGithubPayloadError,
  normalizeGithubEvent
} from "../github/normalize-event.js";

import {
  verifyGithubSignature
} from "../github/signature.js";

// -----------------------------------------------------------------------------
// Request validation
// -----------------------------------------------------------------------------

const deliveryIdSchema = z.string().uuid();

const acceptedEventNames = new Set([
  "push",
  "workflow_run",
  "deployment",
  "deployment_status"
]);

const githubInstallationIdSchema = z.union([
  z.number()
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER)
    .transform(String),

  z.string().regex(/^[1-9]\d{0,29}$/)
]);

const githubAppInstallationPayloadSchema = z.object({
  installation: z.object({
    id: githubInstallationIdSchema
  }).passthrough()
}).passthrough();

// GitHub sends installation events to every App without a subscription.
const installationEventSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("suspend"),
    installation: z.object({
      id: githubInstallationIdSchema,
      suspended_at: z.iso.datetime({ offset: true })
        .transform((value) => new Date(value))
    })
  }),
  z.object({
    action: z.enum(["unsuspend", "deleted"]),
    installation: z.object({
      id: githubInstallationIdSchema
    })
  })
]);

const installationStateActions = new Set<unknown>([
  "suspend",
  "unsuspend",
  "deleted"
]);

// -----------------------------------------------------------------------------
// Dependencies
// -----------------------------------------------------------------------------

export interface GithubWebhookDependencies {
  secret: string;

  events: GithubEventRepository;

  /**
   * Enabled when the GitHub App is configured.
   *
   * Legacy generic webhook mode remains available when the App
   * integration has not been configured.
   */
  requireInstallationAuthorization?: boolean;

  /**
   * Records suspended, restored and uninstalled installations.
   *
   * Available when the GitHub App is configured.
   */
  installations?: Pick<
    GithubAppRepositorySyncService,
    "recordInstallationState"
  >;
}

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------

export function createGithubWebhookRouter(
  dependencies: GithubWebhookDependencies
): Router {
  const router = express.Router();

  router.post(
    "/github",

    // Preserve the exact request bytes for signature verification.
    express.raw({
      type: "application/json",
      limit: "1mb"
    }),

    async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        // ---------------------------------------------------------------------
        // 1. Validate request body.
        // ---------------------------------------------------------------------

        if (
          !Buffer.isBuffer(req.body) ||
          req.body.length === 0
        ) {
          res.status(400).json({
            error: "invalid_request_body"
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 2. Verify GitHub's HMAC signature.
        // ---------------------------------------------------------------------

        const signature =
          req.get("x-hub-signature-256") ?? undefined;

        if (
          !verifyGithubSignature(
            req.body,
            signature,
            dependencies.secret
          )
        ) {
          res.status(401).json({
            error: "invalid_webhook_signature"
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 3. Validate delivery identity.
        // ---------------------------------------------------------------------

        const deliveryId = deliveryIdSchema.safeParse(
          req.get("x-github-delivery")
        );

        if (!deliveryId.success) {
          res.status(400).json({
            error: "invalid_or_missing_delivery_id"
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 4. Read event type.
        // ---------------------------------------------------------------------

        const eventName = req.get("x-github-event");

        if (!eventName) {
          res.status(400).json({
            error: "missing_github_event_header"
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 5. Parse JSON only after signature verification.
        // ---------------------------------------------------------------------

        let payload: unknown;

        try {
          payload = JSON.parse(
            req.body.toString("utf8")
          ) as unknown;
        } catch {
          res.status(400).json({
            error: "invalid_json_payload"
          });

          return;
        }

        // ---------------------------------------------------------------------
        // Record installation state changes. They are not evidence.
        //
        // Connecting is not handled here: only the verified callback may link
        // an installation to a workspace.
        // ---------------------------------------------------------------------

        if (
          eventName === "installation" &&
          dependencies.installations &&
          installationStateActions.has(
            (payload as { action?: unknown } | null)?.action
          )
        ) {
          const { action, installation } =
            installationEventSchema.parse(payload);

          const recorded =
            await dependencies.installations
              .recordInstallationState(
                installation.id,
                action === "suspend"
                  ? {
                      status: "suspended",
                      suspendedAt: installation.suspended_at
                    }
                  : {
                      status:
                        action === "deleted"
                          ? "removed"
                          : "active"
                    }
              );

          res.status(202).json({
            received: true,
            ...(recorded
              ? { eventName }
              : {
                  ignored: true,
                  reason:
                    "installation_or_repository_not_authorized"
                }),
            deliveryId: deliveryId.data
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 6. Ignore unsupported events.
        // ---------------------------------------------------------------------

        if (
          eventName === "ping" ||
          !acceptedEventNames.has(eventName)
        ) {
          res.status(202).json({
            received: true,
            ignored: true,
            reason: "unsupported_event",
            deliveryId: deliveryId.data
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 7. Validate GitHub App installation identity when enabled.
        //
        // GitHub's signed payload contains installation.id.
        // The ID is only an external lookup key; it is not trusted
        // as proof of workspace ownership.
        // ---------------------------------------------------------------------

        let githubInstallationId: string | null = null;

        if (dependencies.requireInstallationAuthorization) {
          const parsedInstallation =
            githubAppInstallationPayloadSchema.safeParse(
              payload
            );

          if (!parsedInstallation.success) {
            res.status(400).json({
              error: "invalid_event_payload"
            });

            return;
          }

          githubInstallationId =
            parsedInstallation.data.installation.id;
        }

        // ---------------------------------------------------------------------
        // 8. Normalize the event.
        // ---------------------------------------------------------------------

        const canonicalEvent = normalizeGithubEvent(
          eventName,
          deliveryId.data,
          payload
        );

        if (!canonicalEvent) {
          res.status(202).json({
            received: true,
            ignored: true,
            reason: "unsupported_event",
            deliveryId: deliveryId.data
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 9. Persist through the appropriate ingestion boundary.
        // ---------------------------------------------------------------------

        let duplicate: boolean;

        if (githubInstallationId !== null) {
          const persistence =
            await dependencies.events.saveOnceFromInstallation(
              canonicalEvent,
              githubInstallationId
            );

          // An unknown, inactive, suspended, removed, or unlinked
          // installation/repository must never introduce evidence.
          //
          // Acknowledge permanently unauthorized deliveries without
          // revealing whether an installation belongs to another workspace.
          if (
            persistence.status === "installation_not_authorized" ||
            persistence.status === "repository_not_authorized"
          ) {
            res.status(202).json({
              received: true,
              ignored: true,
              reason: "installation_or_repository_not_authorized",
              deliveryId: deliveryId.data
            });

            return;
          }

          duplicate =
            persistence.status === "duplicate";
        } else {
          // Existing generic webhook behavior.
          const inserted = await dependencies.events.saveOnce(
            canonicalEvent
          );

          duplicate = !inserted;
        }

        // ---------------------------------------------------------------------
        // 10. Acknowledge successful ingestion.
        // ---------------------------------------------------------------------

        res.status(202).json({
          received: true,
          duplicate,
          eventName,
          deliveryId: deliveryId.data
        });
      } catch (error) {
        if (
          error instanceof InvalidGithubPayloadError ||
          error instanceof ZodError
        ) {
          res.status(400).json({
            error: "invalid_event_payload"
          });

          return;
        }

        // Unexpected/database errors propagate to centralized handling.
        // GitHub can retry failed deliveries.
        next(error);
      }
    }
  );

  return router;
}
