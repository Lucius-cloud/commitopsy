
import { z } from "zod";

import type {
  NewGithubEvent
} from "../db/event-repository.js";

// -----------------------------------------------------------------------------
// Shared GitHub payload schemas
// -----------------------------------------------------------------------------

const githubIdSchema = z.union([
  z.number().int().positive(),
  z.string().min(1).max(30)
]);

const repositorySchema = z.object({
  id: githubIdSchema,
  full_name: z.string().min(1).max(255)
}).passthrough();

const senderSchema = z.object({
  login: z.string().optional()
}).passthrough();

const pathChangeSchema = z.object({
  added: z.array(z.string()).optional(),
  modified: z.array(z.string()).optional(),
  removed: z.array(z.string()).optional()
}).passthrough();

// -----------------------------------------------------------------------------
// Push event
// -----------------------------------------------------------------------------

const pushPayloadSchema = z.object({
  repository: repositorySchema,
  ref: z.string().optional(),
  before: z.string().optional(),
  after: z.string().optional(),
  commits: z.array(pathChangeSchema).optional(),

  head_commit: z.object({
    timestamp: z.string().optional()
  }).passthrough().nullable().optional(),

  sender: senderSchema.optional()
}).passthrough();

// Attempt numbers start at 1 and increase when a run is re-run.
const runAttemptSchema = z.number().int().positive();

// Identifies the workflow run that created a deployment.
//
// GitHub omits it, or sends null, when no workflow created the deployment.
// The link is supplementary, so a malformed value is stored as missing
// instead of rejecting otherwise valid deployment evidence.
const deploymentWorkflowRunSchema = z.object({
  id: githubIdSchema,
  run_attempt: runAttemptSchema.optional().catch(undefined)
}).passthrough().nullable().optional().catch(null);

// -----------------------------------------------------------------------------
// Workflow run event
// -----------------------------------------------------------------------------

const workflowRunPayloadSchema = z.object({
  repository: repositorySchema,

  action: z.string().optional(),

  workflow_run: z.object({
    id: githubIdSchema,
    name: z.string().nullable().optional(),
    run_number: z.number().int().optional(),
    run_attempt: runAttemptSchema.optional().catch(undefined),
    workflow_id: z.number().int().optional(),
    head_branch: z.string().optional(),
    head_sha: z.string().optional(),
    html_url: z.string().url().optional(),
    path: z.string().optional(),
    event: z.string().optional(),
    status: z.string().optional(),
    conclusion: z.string().nullable().optional(),
    created_at: z.string().optional(),
    run_started_at: z.string().nullable().optional(),
    updated_at: z.string().optional()
  }).passthrough(),

  sender: senderSchema.optional()
}).passthrough();

// -----------------------------------------------------------------------------
// Deployment event
// -----------------------------------------------------------------------------

const deploymentObjectSchema = z.object({
  id: githubIdSchema,

  sha: z.string().optional(),

  ref: z.string().optional(),

  task: z.string().optional(),

  environment: z.string().min(1).max(255).nullable().optional(),

  description: z.string().nullable().optional(),

  created_at: z.string().optional(),

  updated_at: z.string().optional(),

  production_environment: z.boolean().optional(),

  transient_environment: z.boolean().optional()
}).passthrough();

const deploymentPayloadSchema = z.object({
  action: z.literal("created"),

  repository: repositorySchema,

  deployment: deploymentObjectSchema,

  workflow_run: deploymentWorkflowRunSchema,

  sender: senderSchema.optional()
}).passthrough();

// -----------------------------------------------------------------------------
// Deployment status event
// -----------------------------------------------------------------------------

const deploymentStatusObjectSchema = z.object({
  id: githubIdSchema,

  // Keep this as a string so previously unknown GitHub states
  // can be preserved instead of rejected during ingestion.
  state: z.string().min(1).max(100),

  description: z.string().nullable().optional(),

  target_url: z.string().nullable().optional(),

  log_url: z.string().nullable().optional(),

  environment_url: z.string().nullable().optional(),

  created_at: z.string().optional(),

  updated_at: z.string().optional()
}).passthrough();

const deploymentStatusPayloadSchema = z.object({
  action: z.literal("created"),

  repository: repositorySchema,

  deployment: deploymentObjectSchema,

  deployment_status: deploymentStatusObjectSchema,

  workflow_run: deploymentWorkflowRunSchema,

  sender: senderSchema.optional()
}).passthrough();

// -----------------------------------------------------------------------------
// Normalization helpers
// -----------------------------------------------------------------------------

function validDateOrNull(
  value: string | null | undefined
): Date | null {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

function workflowPaths(
  payload: z.infer<typeof pushPayloadSchema>
): string[] {
  const allPaths = (payload.commits ?? []).flatMap((commit) => [
    ...(commit.added ?? []),
    ...(commit.modified ?? []),
    ...(commit.removed ?? [])
  ]);

  return [
    ...new Set(
      allPaths.filter((path) =>
        path.startsWith(".github/workflows/")
      )
    )
  ].sort();
}

/**
 * Identity of the workflow run attempt that created a deployment.
 */
function workflowRunLink(
  run: z.infer<typeof deploymentWorkflowRunSchema>
) {
  return {
    workflowRunId: run ? String(run.id) : null,
    workflowRunAttempt: run?.run_attempt ?? null
  };
}

// -----------------------------------------------------------------------------
// GitHub event normalization
// -----------------------------------------------------------------------------

/**
 * Converts supported GitHub webhook payloads into a canonical
 * persistence representation.
 *
 * Delivery identity:
 *   deliveryId identifies the webhook delivery.
 *
 * Source identity:
 *   deployment event       -> deployment ID
 *   deployment_status      -> individual deployment status ID
 *
 * Deployment identity:
 *   Both deployment event types retain the parent deployment ID.
 *
 * Event timestamps:
 *   push                   -> NULL (not reliably supplied)
 *   workflow_run           -> run lifecycle timestamp
 *   deployment             -> deployment.created_at
 *   deployment_status      -> deployment_status.created_at
 *
 * Invalid dates are stored as NULL rather than replaced with
 * server receipt timestamps.
 */
export function normalizeGithubEvent(
  eventName: string,
  deliveryId: string,
  payloadValue: unknown
): NewGithubEvent | null {
  // ---------------------------------------------------------------------------
  // Push
  // ---------------------------------------------------------------------------

  if (eventName === "push") {
    const parsed = pushPayloadSchema.safeParse(payloadValue);

    if (!parsed.success) {
      throw new InvalidGithubPayloadError(
        "Invalid push event payload"
      );
    }

    const payload = parsed.data;

    return {
      deliveryId,
      eventName: "push",
      action: null,

      repositoryId: String(payload.repository.id),

      repositoryFullName: payload.repository.full_name,

      // GitHub push payloads do not provide a reliable push-event timestamp.
      occurredAt: null,

      commitSha:
        payload.after &&
        payload.after !== "0000000000000000000000000000000000000000"
          ? payload.after
          : null,

      sourceEventId: null,
      deploymentId: null,
      deploymentEnvironment: null,
      deploymentState: null,

      summary: {
        ref: payload.ref ?? null,
        before: payload.before ?? null,
        after: payload.after ?? null,
        workflowFilesChanged: workflowPaths(payload),

        headCommitAt:
          validDateOrNull(
            payload.head_commit?.timestamp
          )?.toISOString() ?? null,

        commitCount: payload.commits?.length ?? 0,

        senderLogin: payload.sender?.login ?? null
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Workflow run
  // ---------------------------------------------------------------------------

  if (eventName === "workflow_run") {
    const parsed = workflowRunPayloadSchema.safeParse(
      payloadValue
    );

    if (!parsed.success) {
      throw new InvalidGithubPayloadError(
        "Invalid workflow_run event payload"
      );
    }

    const payload = parsed.data;
    const run = payload.workflow_run;

    return {
      deliveryId,
      eventName: "workflow_run",
      action: payload.action ?? null,

      repositoryId: String(payload.repository.id),

      repositoryFullName: payload.repository.full_name,

      occurredAt: validDateOrNull(
        payload.action === "completed"
          ? run.updated_at ??
              run.run_started_at ??
              run.created_at
          : run.run_started_at ?? run.created_at
      ),

      commitSha: run.head_sha ?? null,

      sourceEventId: null,
      deploymentId: null,
      deploymentEnvironment: null,
      deploymentState: null,

      summary: {
        runId: String(run.id),
        workflowId: run.workflow_id ?? null,
        workflowName: run.name ?? null,
        runNumber: run.run_number ?? null,
        runAttempt: run.run_attempt ?? null,
        branch: run.head_branch ?? null,
        workflowPath: run.path ?? null,
        triggeringEvent: run.event ?? null,
        status: run.status ?? null,
        conclusion: run.conclusion ?? null,

        runCreatedAt:
          validDateOrNull(run.created_at)?.toISOString() ?? null,

        runStartedAt:
          validDateOrNull(run.run_started_at)?.toISOString() ?? null,

        runUpdatedAt:
          validDateOrNull(run.updated_at)?.toISOString() ?? null,

        htmlUrl: run.html_url ?? null,

        senderLogin: payload.sender?.login ?? null
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Deployment creation
  // ---------------------------------------------------------------------------

  if (eventName === "deployment") {
    const parsed = deploymentPayloadSchema.safeParse(
      payloadValue
    );

    if (!parsed.success) {
      throw new InvalidGithubPayloadError(
        "Invalid deployment event payload"
      );
    }

    const payload = parsed.data;
    const deployment = payload.deployment;

    const deploymentId = String(deployment.id);

    return {
      deliveryId,
      eventName: "deployment",
      action: payload.action,

      repositoryId: String(payload.repository.id),

      repositoryFullName: payload.repository.full_name,

      // The deployment creation timestamp is the source timestamp.
      occurredAt: validDateOrNull(deployment.created_at),

      commitSha: deployment.sha ?? null,

      // A deployment event's source identity is its deployment ID.
      sourceEventId: deploymentId,

      deploymentId,

      deploymentEnvironment: deployment.environment ?? null,

      // A deployment creation event does not represent a status transition.
      deploymentState: null,

      summary: {
        deploymentId,

        ...workflowRunLink(payload.workflow_run),

        ref: deployment.ref ?? null,

        task: deployment.task ?? null,

        environment: deployment.environment ?? null,

        description: deployment.description ?? null,

        deploymentCreatedAt:
          validDateOrNull(
            deployment.created_at
          )?.toISOString() ?? null,

        deploymentUpdatedAt:
          validDateOrNull(
            deployment.updated_at
          )?.toISOString() ?? null,

        productionEnvironment:
          deployment.production_environment ?? null,

        transientEnvironment:
          deployment.transient_environment ?? null,

        senderLogin: payload.sender?.login ?? null
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Deployment status
  // ---------------------------------------------------------------------------

  if (eventName === "deployment_status") {
    const parsed = deploymentStatusPayloadSchema.safeParse(
      payloadValue
    );

    if (!parsed.success) {
      throw new InvalidGithubPayloadError(
        "Invalid deployment_status event payload"
      );
    }

    const payload = parsed.data;

    const deployment = payload.deployment;

    const status = payload.deployment_status;

    const deploymentId = String(deployment.id);

    const statusId = String(status.id);

    return {
      deliveryId,
      eventName: "deployment_status",
      action: payload.action,

      repositoryId: String(payload.repository.id),

      repositoryFullName: payload.repository.full_name,

      // Use the status creation timestamp, not the webhook receipt time.
      occurredAt: validDateOrNull(status.created_at),

      commitSha: deployment.sha ?? null,

      // Each individual status has its own source identity.
      sourceEventId: statusId,

      // Retain the parent deployment ID for joining lifecycle events.
      deploymentId,

      // Environment comes from the associated deployment object.
      deploymentEnvironment: deployment.environment ?? null,

      deploymentState: status.state,

      summary: {
        deploymentId,

        deploymentStatusId: statusId,

        ...workflowRunLink(payload.workflow_run),

        state: status.state,

        ref: deployment.ref ?? null,

        task: deployment.task ?? null,

        environment: deployment.environment ?? null,

        description: status.description ?? null,

        targetUrl: status.target_url ?? null,

        logUrl: status.log_url ?? null,

        environmentUrl: status.environment_url ?? null,

        deploymentCreatedAt:
          validDateOrNull(
            deployment.created_at
          )?.toISOString() ?? null,

        statusCreatedAt:
          validDateOrNull(
            status.created_at
          )?.toISOString() ?? null,

        statusUpdatedAt:
          validDateOrNull(
            status.updated_at
          )?.toISOString() ?? null,

        productionEnvironment:
          deployment.production_environment ?? null,

        transientEnvironment:
          deployment.transient_environment ?? null,

        senderLogin: payload.sender?.login ?? null
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Unsupported event
  // ---------------------------------------------------------------------------

  return null;
}

// -----------------------------------------------------------------------------
// Normalization errors
// -----------------------------------------------------------------------------

export class InvalidGithubPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidGithubPayloadError";
  }
}
