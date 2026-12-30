
import { DrizzleQueryError } from "drizzle-orm/errors";
import { z } from "zod";

import {
  validateEndpointUrl,
  type EndpointUrlValidationResult
} from "../health-check/check-endpoint.js";

import {
  EndpointLimitError,
  type NewWorkspaceEndpoint,
  type WorkspaceEndpoint,
  type DrizzleWorkspaceEndpointRepository
} from "../db/workspace-endpoint-repository.js";

// -----------------------------------------------------------------------------
// Request validation
// -----------------------------------------------------------------------------

const createEndpointInputSchema = z.object({
  name: z.string().trim().min(1).max(100),

  url: z.string().trim().min(1).max(2048),

  intervalSeconds: z
    .number()
    .int()
    .min(30)
    .max(3600)
    .default(60)
}).strict();

export type CreateEndpointInput =
  z.infer<typeof createEndpointInputSchema>;

// -----------------------------------------------------------------------------
// Endpoint creation errors
// -----------------------------------------------------------------------------

export type EndpointCreationErrorCode =
  | "invalid_endpoint_input"
  | "invalid_url"
  | "blocked_address"
  | "dns_timeout"
  | "dns_resolution_failed"
  | "endpoint_already_exists"
  | "endpoint_limit_reached";

export class EndpointCreationError extends Error {
  constructor(
    public readonly code: EndpointCreationErrorCode,
    public readonly status: 400 | 409 | 422
  ) {
    super(code);
    this.name = "EndpointCreationError";
  }
}

// -----------------------------------------------------------------------------
// Dependencies
// -----------------------------------------------------------------------------

type WorkspaceEndpointCreationRepository = Pick<
  DrizzleWorkspaceEndpointRepository,
  "createForWorkspace"
>;

type EndpointUrlValidator = (
  rawUrl: string
) => Promise<EndpointUrlValidationResult>;

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function isDuplicateWorkspaceUrlError(
  error: unknown
): boolean {
  // Drizzle wraps the PostgreSQL error, which carries these fields.
  const databaseError = (
    error instanceof DrizzleQueryError ? error.cause : error
  ) as {
    code?: unknown;
    constraint?: unknown;
  } | null | undefined;

  return (
    databaseError?.code === "23505" &&
    databaseError.constraint ===
      "monitored_endpoints_workspace_url_uq"
  );
}

// -----------------------------------------------------------------------------
// Endpoint creation
// -----------------------------------------------------------------------------

/**
 * Validates and creates a monitored endpoint inside an authorized workspace.
 *
 * URL validation is performed before persistence and does not send
 * an HTTP request. The health checker repeats DNS/IP validation
 * when the scheduled check actually executes.
 */
export async function createMonitoredEndpoint(
  workspaceId: string,
  input: unknown,
  repository: WorkspaceEndpointCreationRepository,
  validateUrl: EndpointUrlValidator = validateEndpointUrl
): Promise<WorkspaceEndpoint> {
  const parsed = createEndpointInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new EndpointCreationError(
      "invalid_endpoint_input",
      400
    );
  }

  const validation = await validateUrl(parsed.data.url);

  if (!validation.valid) {
    throw new EndpointCreationError(
      validation.failureCode,
      422
    );
  }

  const endpoint: NewWorkspaceEndpoint = {
    workspaceId,
    name: parsed.data.name,
    url: validation.normalizedUrl,
    intervalSeconds: parsed.data.intervalSeconds
  };

  try {
    return await repository.createForWorkspace(endpoint);
  } catch (error) {
    if (isDuplicateWorkspaceUrlError(error)) {
      throw new EndpointCreationError(
        "endpoint_already_exists",
        409
      );
    }

    if (error instanceof EndpointLimitError) {
      throw new EndpointCreationError(
        "endpoint_limit_reached",
        409
      );
    }

    throw error;
  }
}
