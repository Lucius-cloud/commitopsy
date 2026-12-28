import type { HealthCheck, Investigation } from "../../api/contracts";
import { clock, duration } from "../../ui/time";
import type { EvidenceRow } from "./model";

// Every sentence here says what was seen or matched. None may say or imply
// that a run, deployment or commit caused the failure.

type Words = Record<string, string>;

const readable = (code: string) => code.replaceAll("_", " ");

/** Falls back to the API's own code, for values newer than this app. */
const say = (words: Words, code: string) =>
  words[code] ?? `Reported as “${readable(code)}”.`;

export interface Finding {
  /** How strong the statement is, in a few words. */
  strength: string;
  text: string;
}

const HEALTH_FAILURES: Words = {
  invalid_url: "The address isn’t valid",
  blocked_address: "The address isn’t allowed",
  dns_timeout: "The name lookup timed out",
  dns_resolution_failed: "The name couldn’t be found",
  connection_timeout: "The connection timed out",
  tls_error: "The secure connection failed",
  connection_failed: "The connection failed",
  invalid_response: "The response wasn’t valid",
  redirect_not_followed: "It answered with a redirect"
};

export function describeCheck(check: HealthCheck): string {
  if (check.outcome === "healthy") return `Healthy, HTTP ${check.httpStatus}`;
  if (check.failureCode === "http_error" && check.httpStatus !== null) {
    return `Failed, HTTP ${check.httpStatus}`;
  }

  const reason =
    HEALTH_FAILURES[check.failureCode ?? ""] ??
    (check.failureCode ? readable(check.failureCode) : "Failed");
  return check.httpStatus === null
    ? reason
    : `${reason}, HTTP ${check.httpStatus}`;
}

export function healthFinding(investigation: Investigation): Finding {
  const { healthChecks, healthCheckEvidence, incident } = investigation;
  const first = healthChecks.find(
    ({ id }) => id === healthCheckEvidence.firstFailureResultId
  );

  return {
    strength: "Observed",
    text: `${first ? `${describeCheck(first)} at` : "A check failed at"} ${clock(incident.startedAt)}. A second failed check confirmed the incident at ${clock(incident.detectedAt)}.`
  };
}

const TIMING_REASONS: Words = {
  multiple_successful_deployments:
    "More than one deployment succeeded shortly before the failure, so none is singled out.",
  conflicting_status_order:
    "A deployment reported different results at the same moment, so its outcome is unclear.",
  conflicting_deployment_metadata:
    "GitHub’s records for a deployment contradict each other.",
  overlapping_mapping_history:
    "This endpoint’s deployment sources overlapped when a deployment was created.",
  no_deployment_mapping:
    "This endpoint has never had a deployment source, so there was nothing to compare.",
  no_verified_deployment_mapping:
    "This endpoint’s deployment source was set up before GitHub access was verified, so it can’t be used.",
  no_active_mapping_at_deployment_time:
    "A deployment succeeded, but this endpoint wasn’t linked to it when it was created.",
  no_successful_deployment_in_window:
    "No successful deployment was recorded shortly before the failure.",
  deployment_status_missing_timestamp_or_identity:
    "A deployment event arrived without a time or an ID, so timing can’t be judged."
};

const STRENGTHS: Words = {
  ambiguous: "Unclear",
  insufficient_evidence: "Not enough evidence",
  unmatched: "No match"
};

export function timingFinding(investigation: Investigation): Finding {
  const { correlation, incident } = investigation;

  if (correlation.outcome === "associated" && correlation.deployment) {
    const { environment, successfulStatusAt } = correlation.deployment;
    const gap = Date.parse(incident.startedAt) - Date.parse(successfulStatusAt);

    return {
      strength: "Close in time",
      text: `One deployment to ${environment} succeeded ${duration(gap)} before the first failure. That is timing only.`
    };
  }

  return {
    strength: STRENGTHS[correlation.outcome] ?? "Unclear",
    text: say(TIMING_REASONS, correlation.reason ?? correlation.outcome)
  };
}

const WORKFLOW_REASONS: Words = {
  conflicting_evidence:
    "GitHub’s records for a run contradict each other. Select the run to see how.",
  multiple_eligible_runs:
    "More than one production run was active shortly before the failure.",
  unconfirmed_concurrent_run:
    "Another run may also have been active, so none is singled out.",
  unidentified_concurrent_run:
    "Another run was recorded that can’t be identified.",
  no_deployment_mapping: "This endpoint has never had a deployment source.",
  no_verified_deployment_mapping:
    "This endpoint’s deployment source was set up before GitHub access was verified.",
  no_production_workflow_configured:
    "No production workflow was chosen for this endpoint.",
  no_eligible_production_run:
    "The production workflow wasn’t recorded running shortly before the failure.",
  run_completion_not_observed:
    "A run started earlier, but its end was never recorded. It may have finished long before.",
  incomplete_run_evidence: "A run was recorded with details missing.",
  unverified_upstream_origin:
    "The run was started by another workflow, and GitHub doesn’t say which run.",
  unverified_provenance:
    "Events were recorded without verified GitHub access, so they can’t be used.",
  evidence_truncated:
    "There were too many events to load them all, so no conclusion is drawn."
};

export function workflowFinding({
  workflowEvidence: { association }
}: Investigation): Finding {
  switch (association.outcome) {
    case "deployment_linked":
      return {
        strength: "Linked by GitHub",
        text: "GitHub names one production run as the source of a deployment made before the failure."
      };
    case "commit_associated":
      return {
        strength: "Same commit",
        text: "A production run and a deployment used the same commit. GitHub doesn’t say the run made that deployment."
      };
    case "run_observed":
      return {
        strength: "Run seen",
        text: "The production workflow ran shortly before the failure. Nothing links it to a deployment."
      };
    default:
      return {
        strength: STRENGTHS[association.outcome] ?? "Unclear",
        text: say(WORKFLOW_REASONS, association.reason ?? association.outcome)
      };
  }
}

const TRIGGERS: Words = {
  push: "A push",
  manual: "Started by hand",
  pull_request: "A pull request",
  upstream_workflow: "Another workflow",
  unknown: "Not recorded"
};

export const describeTrigger = (trigger: string, event: string | null) =>
  TRIGGERS[trigger] ?? readable(event ?? trigger);

const RUN_STATES: Words = {
  active: "Still running",
  completed: "Finished",
  unconfirmed: "Unknown; its end wasn’t recorded"
};

export const describeRunState = (state: string, conclusion: string | null) =>
  `${RUN_STATES[state] ?? readable(state)}${conclusion ? `, ${readable(conclusion)}` : ""}`;

const RUN_NOTES: Words = {
  pull_request_trigger:
    "Not compared with the failure, because a pull request started it.",
  workflow_run_skipped:
    "Not compared with the failure, because GitHub skipped it.",
  unverified_upstream_origin:
    "Not matched, because another workflow started it and GitHub doesn’t say which run.",
  conflicting_run_metadata: "Its events disagree about basic details.",
  conflicting_conclusion: "Its events report different results.",
  conflicting_completion_time: "Its events report different end times.",
  conflicting_mapping_version:
    "It matches more than one version of the deployment source.",
  overlapping_mapping_history: "Deployment sources overlapped when it started.",
  conflicting_deployment_link:
    "A deployment’s events disagree about whether it came from this run.",
  deployment_linked_to_skipped_run:
    "A deployment names this run, although GitHub skipped it."
};

export const describeRunNote = (code: string) => say(RUN_NOTES, code);

const PUSHES: Words = {
  triggering_push: "The push that started this run was recorded.",
  same_commit: "A push of this commit was recorded, but not as the trigger.",
  ambiguous: "Several pushes could have started this run.",
  not_observed: "No push of this commit was recorded.",
  commit_unavailable: "The run’s commit wasn’t recorded."
};

export const describePush = (status: string) => say(PUSHES, status);

export const describeBasis = (basis: string) =>
  basis === "workflow_run_id"
    ? "GitHub named this exact run"
    : basis === "same_commit"
      ? "Same commit only"
      : readable(basis);

const EVIDENCE: Record<string, [one: string, many: string]> = {
  workflow_run: ["workflow event", "workflow events"],
  deployment: ["deployment event", "deployment events"],
  push: ["push", "pushes"]
};

const EXCLUSIONS: Words = {
  unverified_provenance: "arrived without verified GitHub access",
  incomplete_run_evidence: "had details missing",
  run_timing_not_established: "had no reliable start time",
  no_active_mapping_at_run_start:
    "came from a run that started when this endpoint had no deployment source",
  installation_or_repository_mismatch:
    "came from a different repository or GitHub installation",
  workflow_not_selected_at_run_start:
    "came from a workflow that wasn’t the production workflow at the time",
  incomplete_deployment_link: "named a run without saying which attempt",
  conflicting_deployment_link: "contradicted each other about their run"
};

export function describeExclusion({
  evidence,
  reason,
  eventCount
}: Investigation["workflowEvidence"]["excluded"][number]): string {
  const [one, many] = EVIDENCE[evidence] ?? ["event", "events"];

  return `${eventCount.toLocaleString()} ${eventCount === 1 ? one : many} ${
    EXCLUSIONS[reason] ?? `left out: ${readable(reason)}`
  }.`;
}

/** What is missing from this page, if anything. */
export function describeGaps({
  truncation,
  workflowEvidence,
  deploymentStatuses
}: Investigation): string[] {
  const cut = workflowEvidence.truncation;
  const undated = deploymentStatuses.filter(
    ({ occurredAt, deploymentId }) => !occurredAt || !deploymentId
  ).length;

  return [
    truncation.healthChecks &&
      "Only the latest 500 health checks are loaded, plus the ones that opened and closed the incident.",
    truncation.deploymentStatuses &&
      "Only the latest 500 deployment events are loaded.",
    cut.workflowRuns && "Not all workflow events could be loaded.",
    cut.deployments && "Not all linked deployments could be loaded.",
    cut.pushes && "Not all pushes could be loaded.",
    undated > 0 &&
      `${undated.toLocaleString()} deployment ${undated === 1 ? "event has" : "events have"} no time or ID, so ${undated === 1 ? "it isn’t" : "they aren’t"} fully shown on the trail.`
  ].filter((line) => typeof line === "string");
}

/**
 * What a piece of evidence would say for itself. Dry, but only ever what was
 * recorded. Null is the health checks.
 */
export function statement(row: EvidenceRow | null, startedAt: string): string {
  if (row === null) return "I only knock, and write down what answers.";

  if (row.kind === "deployment") {
    const failure = Date.parse(startedAt);
    const live = row.statuses
      .filter(({ state, occurredAt }) => state === "success" && occurredAt)
      .map(({ occurredAt }) => Date.parse(occurredAt!));
    if (live.length === 0) {
      return "Nobody wrote down whether I succeeded. Awkward.";
    }
    const first = Math.min(...live);
    return first <= failure
      ? `I succeeded ${duration(failure - first)} before it failed. That’s timing, not a confession.`
      : "It was already failing when I succeeded. I’d like that noted.";
  }

  const { run, end } = row;
  if (run.deployments.some(({ basis }) => basis === "workflow_run_id")) {
    return "Yes, that deployment came from me. GitHub has the receipt.";
  }
  if (run.deployments.length > 0) {
    return "Same commit as that deployment. That’s all anyone can say.";
  }
  return end === null
    ? "I’d tell you when I finished, but nobody wrote it down."
    : "I was in the area. Nothing ties me to a deployment.";
}
