import type { ZodType } from "zod";

/**
 * A failed API request.
 *
 * `code` is the API's own stable error code, or one of:
 * - network_error: no response arrived.
 * - service_unavailable: something in front of the API answered instead.
 * - unexpected_response: the response does not match the contract.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(code);
    this.name = "ApiError";
  }
}

const TIMEOUT_MS = 15_000;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

export async function requestJson<T>(
  path: string,
  schema: ZodType<T>,
  { method = "GET", body, signal }: RequestOptions = {}
): Promise<T> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  let text: string;

  try {
    response = await fetch(path, {
      method,
      // The session is an HttpOnly cookie. Nothing here can read it.
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    text = await response.text();
  } catch (error) {
    // The caller cancelled, so this is not a failure to report.
    if (signal?.aborted) throw error;
    throw new ApiError(0, "network_error");
  }

  let json: unknown;

  try {
    json = JSON.parse(text);
  } catch {
    throw new ApiError(
      response.status,
      response.ok ? "unexpected_response" : "service_unavailable"
    );
  }

  if (!response.ok) {
    const code = (json as { error?: unknown } | null)?.error;

    throw new ApiError(
      response.status,
      typeof code === "string" ? code : "unexpected_response"
    );
  }

  const parsed = schema.safeParse(json);

  if (!parsed.success) {
    console.error(`Unexpected response from ${path}`, parsed.error.issues);
    throw new ApiError(response.status, "unexpected_response");
  }

  return parsed.data;
}

/** Explains a failure and what to do about it. */
export function describeError(error: unknown): string {
  const { code, status } =
    error instanceof ApiError ? error : new ApiError(0, "unknown");

  if (code === "network_error") {
    return "Commitopsy didn’t respond. Check your connection, then try again.";
  }
  if (code === "unexpected_response") {
    return "Commitopsy sent data this page can’t read. Reload to get the latest version.";
  }
  if (code === "endpoint_limit_reached") {
    return "This workspace already checks as many endpoints as it can. Pause one to make room.";
  }
  if (status === 429) {
    return "That was a lot of requests in a short time. Try again in a minute.";
  }
  if (status === 403) {
    return "Your role in this workspace doesn’t allow this. Ask an owner or admin.";
  }
  if (status >= 500) {
    return "Commitopsy is having trouble right now. Try again in a moment.";
  }
  return "Something unexpected happened. Try again.";
}
