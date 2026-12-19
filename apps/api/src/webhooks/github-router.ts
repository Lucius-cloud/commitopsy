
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

// -----------------------------------------------------------------------------
// Dependencies
// -----------------------------------------------------------------------------

export interface GithubWebhookDependencies {
  secret: string;

  events: GithubEventRepository;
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
        // 2. Verify the GitHub webhook signature.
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
        // 3. Validate webhook delivery identity.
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
        // 4. Read the event type.
        // ---------------------------------------------------------------------

        const eventName = req.get("x-github-event");

        if (!eventName) {
          res.status(400).json({
            error: "missing_github_event_header"
          });

          return;
        }

        // ---------------------------------------------------------------------
        // 5. Parse JSON only after validating the signature.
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
        // 6. Acknowledge unsupported events without persisting them.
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
        // 7. Normalize the event.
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
        // 8. Persist idempotently.
        // ---------------------------------------------------------------------

        const inserted = await dependencies.events.saveOnce(
          canonicalEvent
        );

        res.status(202).json({
          received: true,
          duplicate: !inserted,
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

        // Persistence and unexpected errors go through centralized
        // error handling. GitHub can retry failed deliveries.
        next(error);
      }
    }
  );

  return router;
}
