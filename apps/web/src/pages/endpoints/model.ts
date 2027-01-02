import type { Endpoint, HealthCheck } from "../../api/contracts";
import { duration } from "../../ui/time";
import { describeCheck } from "../investigation/wording";

export interface EndpointState {
  kind: "healthy" | "failing" | "paused" | "waiting" | "stale";
  text: string;
}

/** Describes an endpoint from its latest checks, newest first. */
export function describeEndpoint(
  { enabled, intervalSeconds }: Endpoint,
  checks: HealthCheck[],
  now: number
): EndpointState {
  const [last] = checks;

  if (!enabled) return { kind: "paused", text: "Checks paused" };
  if (!last) return { kind: "waiting", text: "Waiting for the first check" };

  const age = now - Date.parse(last.checkedAt);

  // An old result says nothing about now. Checks can run a little late.
  if (age > intervalSeconds * 3_000 + 60_000) {
    return { kind: "stale", text: `Not checked for ${duration(age)}` };
  }

  return last.outcome === "healthy"
    ? { kind: "healthy", text: "Healthy" }
    : { kind: "failing", text: describeCheck(last) };
}

/** One sentence about a list of endpoints, from their latest checks only. */
export function summarizeEndpoints(states: EndpointState[]) {
  const count = (kind: EndpointState["kind"]) =>
    states.filter((state) => state.kind === kind).length;
  const failing = count("failing");
  const healthy = count("healthy");
  const total = states.length;
  const unknown = total - failing - healthy - count("paused");

  return {
    failing,
    text:
      failing > 0
        ? `${failing} of ${total} ${failing === 1 ? "is" : "are"} failing`
        : healthy === total
          ? total === 1
            ? "The latest check was healthy"
            : `All ${total} latest checks were healthy`
          : unknown > 0
            ? `${healthy} of ${total} ${healthy === 1 ? "was" : "were"} healthy when last checked`
            : healthy > 0
              ? `${healthy} of ${total} ${healthy === 1 ? "is" : "are"} healthy, the rest are paused`
              : "Every check is paused"
  };
}

/** What the loaded checks add up to. Null when there are none. */
export function summarizeChecks(checks: HealthCheck[]) {
  if (checks.length === 0) return null;

  const answered = checks
    .filter(({ outcome }) => outcome === "healthy")
    .map(({ latencyMs }) => latencyMs)
    .sort((left, right) => left - right);

  return {
    total: checks.length,
    healthy: answered.length,
    /** Half of the healthy checks were at least this fast. */
    typicalMs: answered[Math.floor((answered.length - 1) / 2)] ?? null
  };
}

const INTERVALS = [30, 60, 120, 300, 600, 900, 1800, 3600];

/** Common choices, plus the current value if it is something else. */
export const intervalChoices = (current: number) =>
  [...new Set([...INTERVALS, current])].sort((left, right) => left - right);

export interface EndpointInput {
  name: string;
  url: string;
}

/** Catches what the API is certain to refuse. The API makes the decision. */
export function checkEndpointInput(
  { name, url }: EndpointInput,
  existing: Endpoint[]
): Partial<EndpointInput> {
  const errors: Partial<EndpointInput> = {};
  let parsed: URL | undefined;

  if (!name.trim()) errors.name = "Enter a name.";

  try {
    parsed = new URL(url.trim());
  } catch {
    // Reported below.
  }

  if (!url.trim()) {
    errors.url = "Enter an address.";
  } else if (parsed?.protocol !== "https:") {
    errors.url = "Enter a full address that starts with https://.";
  } else if (parsed.username || parsed.password) {
    errors.url = "Remove the user name and password from the address.";
  } else {
    const duplicate = existing.find((item) => item.url === parsed.href);
    if (duplicate) {
      errors.url = `${duplicate.name} already checks this address.`;
    }
  }

  return errors;
}

const URL_REFUSALS: Record<string, string> = {
  invalid_url: "Enter a full address that starts with https://.",
  blocked_address:
    "This address is private or local. Commitopsy only checks public addresses.",
  dns_timeout: "Looking up this address took too long. Try again.",
  dns_resolution_failed: "This address couldn’t be found. Check the spelling.",
  endpoint_already_exists: "This workspace already checks this address."
};

export const describeUrlRefusal = (code: string) => URL_REFUSALS[code];

const SOURCE_REFUSALS: Record<string, string> = {
  github_installation_not_found:
    "This GitHub connection no longer exists. Reload the page.",
  github_installation_not_active:
    "Commitopsy can’t use this GitHub connection, because its access is suspended or removed.",
  github_repository_not_available:
    "GitHub no longer gives Commitopsy access to this repository.",
  github_workflow_not_available:
    "This workflow is no longer active. Choose another.",
  github_workflow_discovery_failed:
    "GitHub didn’t return the workflows. Try again in a moment.",
  github_workflow_discovery_unavailable: "GitHub isn’t set up on this server."
};

export const describeSourceRefusal = (code: string) => SOURCE_REFUSALS[code];
