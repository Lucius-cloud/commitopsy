export const HEALTH_CHECK_FAILURE_CODES = [
  "invalid_url",
  "blocked_address",
  "dns_timeout",
  "dns_resolution_failed",
  "connection_timeout",
  "tls_error",
  "connection_failed",
  "invalid_response",
  "redirect_not_followed",
  "http_error"
] as const;

export type HealthCheckFailureCode =
  (typeof HEALTH_CHECK_FAILURE_CODES)[number];

export function isHealthCheckFailureCode(
  value: unknown
): value is HealthCheckFailureCode {
  return (
    typeof value === "string" &&
    (HEALTH_CHECK_FAILURE_CODES as readonly string[]).includes(value)
  );
}

export type HealthCheckResult =
  | {
      outcome: "healthy";
      httpStatus: number;
      latencyMs: number;
      failureCode: null;
    }
  | {
      outcome: "unhealthy";
      httpStatus: number | null;
      latencyMs: number;
      failureCode: HealthCheckFailureCode;
    };