
import {
  describe,
  expect,
  it
} from "vitest";

import {
  InvalidGithubPayloadError,
  normalizeGithubEvent
} from "../src/github/normalize-event.js";

// -----------------------------------------------------------------------------
// Shared fixtures
// -----------------------------------------------------------------------------

const repository = {
  id: 987654321,
  full_name: "commitopsy-integration/deployment-test"
};

const deployment = {
  id: 123456789,
  sha: "a".repeat(40),
  ref: "main",
  task: "deploy",
  environment: "production",
  description: "Deploy Commitopsy to production",
  created_at: "2026-12-19T10:00:00.000Z",
  updated_at: "2026-12-19T10:00:00.000Z",
  production_environment: true,
  transient_environment: false
};

const sender = {
  login: "commitopsy-test"
};

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe("GitHub deployment event normalization", () => {
  // ---------------------------------------------------------------------------
  // Deployment creation
  // ---------------------------------------------------------------------------

  it("normalizes a deployment creation event", () => {
    const result = normalizeGithubEvent(
      "deployment",
      "11111111-1111-4111-8111-111111111111",
      {
        action: "created",
        repository,
        deployment,
        sender
      }
    );

    expect(result).not.toBeNull();

    if (!result) {
      throw new Error("Expected deployment event to be normalized");
    }

    expect(result).toMatchObject({
      eventName: "deployment",
      action: "created",
      repositoryId: "987654321",
      repositoryFullName:
        "commitopsy-integration/deployment-test",
      occurredAt: new Date("2026-12-19T10:00:00.000Z"),
      commitSha: "a".repeat(40),
      sourceEventId: "123456789",
      deploymentId: "123456789",
      deploymentEnvironment: "production",
      deploymentState: null
    });

    expect(result.summary).toMatchObject({
      deploymentId: "123456789",
      ref: "main",
      task: "deploy",
      environment: "production",
      productionEnvironment: true,
      transientEnvironment: false,
      senderLogin: "commitopsy-test"
    });
  });

  // ---------------------------------------------------------------------------
  // Deployment status
  // ---------------------------------------------------------------------------

  it("normalizes a successful deployment status event", () => {
    const result = normalizeGithubEvent(
      "deployment_status",
      "22222222-2222-4222-8222-222222222222",
      {
        action: "created",
        repository,
        deployment,
        deployment_status: {
          id: 987654321,
          state: "success",
          description: "Deployment completed successfully",
          target_url: "https://example.com/deployments/123",
          log_url: "https://example.com/logs/123",
          environment_url: "https://example.com",
          created_at: "2026-12-19T10:05:00.000Z",
          updated_at: "2026-12-19T10:05:00.000Z"
        },
        sender
      }
    );

    expect(result).not.toBeNull();

    if (!result) {
      throw new Error("Expected deployment status to be normalized");
    }

    expect(result).toMatchObject({
      eventName: "deployment_status",
      action: "created",
      repositoryId: "987654321",
      sourceEventId: "987654321",
      deploymentId: "123456789",
      deploymentEnvironment: "production",
      deploymentState: "success",
      commitSha: "a".repeat(40),
      occurredAt: new Date("2026-12-19T10:05:00.000Z")
    });

    expect(result.summary).toMatchObject({
      deploymentId: "123456789",
      deploymentStatusId: "987654321",
      state: "success",
      environment: "production",
      description: "Deployment completed successfully",
      targetUrl: "https://example.com/deployments/123",
      logUrl: "https://example.com/logs/123",
      environmentUrl: "https://example.com"
    });
  });

  it("preserves non-successful deployment status states", () => {
    const result = normalizeGithubEvent(
      "deployment_status",
      "33333333-3333-4333-8333-333333333333",
      {
        action: "created",
        repository,
        deployment,
        deployment_status: {
          id: 987654322,
          state: "failure",
          created_at: "2026-12-19T10:06:00.000Z"
        }
      }
    );

    expect(result).not.toBeNull();

    expect(result?.deploymentState).toBe("failure");
  });

  it("preserves an unknown future deployment status instead of rejecting it", () => {
    const result = normalizeGithubEvent(
      "deployment_status",
      "44444444-4444-4444-8444-444444444444",
      {
        action: "created",
        repository,
        deployment,
        deployment_status: {
          id: 987654323,
          state: "future_state",
          created_at: "2026-12-19T10:07:00.000Z"
        }
      }
    );

    expect(result).not.toBeNull();

    expect(result?.deploymentState).toBe("future_state");
  });

  // ---------------------------------------------------------------------------
  // Timestamp handling
  // ---------------------------------------------------------------------------

  it("does not substitute receipt time when the source timestamp is invalid", () => {
    const result = normalizeGithubEvent(
      "deployment_status",
      "55555555-5555-4555-8555-555555555555",
      {
        action: "created",
        repository,
        deployment,
        deployment_status: {
          id: 987654324,
          state: "success",
          created_at: "not-a-valid-date"
        }
      }
    );

    expect(result).not.toBeNull();

    expect(result?.occurredAt).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Payload validation
  // ---------------------------------------------------------------------------

  it("rejects a deployment event with an invalid deployment identifier", () => {
    expect(() =>
      normalizeGithubEvent(
        "deployment",
        "66666666-6666-4666-8666-666666666666",
        {
          action: "created",
          repository,
          deployment: {
            ...deployment,
            id: -1
          }
        }
      )
    ).toThrow(InvalidGithubPayloadError);
  });

  it("rejects a deployment status event missing its parent deployment", () => {
    expect(() =>
      normalizeGithubEvent(
        "deployment_status",
        "77777777-7777-4777-8777-777777777777",
        {
          action: "created",
          repository,
          deployment_status: {
            id: 987654325,
            state: "success"
          }
        }
      )
    ).toThrow(InvalidGithubPayloadError);
  });

  // ---------------------------------------------------------------------------
  // Unsupported events
  // ---------------------------------------------------------------------------

  it("returns null for an unsupported event", () => {
    expect(
      normalizeGithubEvent(
        "issues",
        "88888888-8888-4888-8888-888888888888",
        {}
      )
    ).toBeNull();
  });
});
