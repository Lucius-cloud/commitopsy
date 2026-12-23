import { describe, expect, it } from "vitest";

import {
  InvalidGithubPayloadError,
  normalizeGithubEvent
} from "../src/github/normalize-event.js";

const deliveryId = "11111111-1111-4111-8111-111111111111";

const repository = {
  id: 987654321,
  full_name: "commitopsy-integration/workflow-test"
};

const workflowRun = {
  id: 5001,
  name: "Deploy",
  run_number: 12,
  run_attempt: 2,
  workflow_id: 2001,
  head_branch: "main",
  head_sha: "a".repeat(40),
  html_url: "https://github.com/example/service/actions/runs/5001",
  path: ".github/workflows/deploy.yml",
  event: "push",
  status: "completed",
  conclusion: "failure",
  created_at: "2026-12-19T09:00:00Z",
  run_started_at: "2026-12-19T10:00:00Z",
  updated_at: "2026-12-19T10:05:00Z"
};

const deployment = {
  id: 7001,
  sha: "a".repeat(40),
  environment: "production",
  created_at: "2026-12-19T10:01:00Z"
};

function normalizeRun(overrides: Record<string, unknown> = {}) {
  return normalizeGithubEvent("workflow_run", deliveryId, {
    action: "completed",
    repository,
    workflow_run: { ...workflowRun, ...overrides }
  });
}

function normalizeDeployment(
  eventName: string,
  extra: Record<string, unknown> = {}
) {
  return normalizeGithubEvent(eventName, deliveryId, {
    action: "created",
    repository,
    deployment,
    ...(eventName === "deployment_status"
      ? {
          deployment_status: {
            id: 8001,
            state: "success",
            created_at: "2026-12-19T10:04:00Z"
          }
        }
      : {}),
    ...extra
  });
}

describe("Workflow run normalization", () => {
  it("adds the run attempt without changing any existing field", () => {
    expect(normalizeRun()).toEqual({
      deliveryId,
      eventName: "workflow_run",
      action: "completed",
      repositoryId: "987654321",
      repositoryFullName: repository.full_name,
      occurredAt: new Date("2026-12-19T10:05:00Z"),
      commitSha: "a".repeat(40),
      sourceEventId: null,
      deploymentId: null,
      deploymentEnvironment: null,
      deploymentState: null,
      summary: {
        runId: "5001",
        workflowId: 2001,
        workflowName: "Deploy",
        runNumber: 12,
        runAttempt: 2,
        branch: "main",
        workflowPath: ".github/workflows/deploy.yml",
        triggeringEvent: "push",
        status: "completed",
        conclusion: "failure",
        runCreatedAt: "2026-12-19T09:00:00.000Z",
        runStartedAt: "2026-12-19T10:00:00.000Z",
        runUpdatedAt: "2026-12-19T10:05:00.000Z",
        htmlUrl: workflowRun.html_url,
        senderLogin: null
      }
    });
  });

  it.each([undefined, null, 0, -1, 1.5, "2", {}])(
    "stores a missing or malformed attempt %j as null",
    (run_attempt) => {
      expect(
        normalizeRun({ run_attempt })?.summary
      ).toMatchObject({ runId: "5001", runAttempt: null });
    }
  );

  it("still rejects a workflow ID beyond the safe integer range", () => {
    expect(() =>
      normalizeRun({ workflow_id: 2 ** 53 })
    ).toThrow(InvalidGithubPayloadError);
  });
});

describe.each(["deployment", "deployment_status"])(
  "Workflow run link on %s events",
  (eventName) => {
    it("stores the run ID as text together with its attempt", () => {
      expect(
        normalizeDeployment(eventName, {
          workflow_run: { id: 5001, run_attempt: 2, status: "queued" }
        })?.summary
      ).toMatchObject({
        workflowRunId: "5001",
        workflowRunAttempt: 2
      });
    });

    it("changes nothing else when the link is present", () => {
      const without = normalizeDeployment(eventName);

      const linked = normalizeDeployment(eventName, {
        workflow_run: { id: 5001, run_attempt: 2 }
      });

      expect(linked).toEqual({
        ...without,
        summary: {
          ...without?.summary,
          workflowRunId: "5001",
          workflowRunAttempt: 2
        }
      });
    });

    it.each([
      undefined,
      null,
      "malformed",
      42,
      [],
      {},
      { id: null, run_attempt: 1 },
      { id: -5, run_attempt: 1 },
      { id: 2 ** 53, run_attempt: 1 }
    ])("accepts the deployment when the link is %j", (workflow_run) => {
      const result = normalizeDeployment(eventName, { workflow_run });

      expect(result).toMatchObject({
        eventName,
        deploymentId: "7001",
        commitSha: "a".repeat(40),
        deploymentEnvironment: "production",
        summary: {
          workflowRunId: null,
          workflowRunAttempt: null
        }
      });
    });

    it("keeps a valid run ID when only the attempt is malformed", () => {
      expect(
        normalizeDeployment(eventName, {
          workflow_run: { id: 5001, run_attempt: "two" }
        })?.summary
      ).toMatchObject({
        workflowRunId: "5001",
        workflowRunAttempt: null
      });
    });

    it("still rejects an invalid deployment", () => {
      expect(() =>
        normalizeDeployment(eventName, {
          deployment: {},
          workflow_run: { id: 5001, run_attempt: 1 }
        })
      ).toThrow(InvalidGithubPayloadError);
    });
  }
);
