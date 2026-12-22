import {
  describe,
  expect,
  it,
  vi
} from "vitest";

import request from "supertest";

import {
  createApp
} from "../src/app.js";

import type {
  auth
} from "../src/auth.js";

import type {
  GithubEventRepository
} from "../src/db/event-repository.js";

import type {
  DrizzleWorkspaceEndpointRepository
} from "../src/db/workspace-endpoint-repository.js";

import type {
  DrizzleIncidentInvestigationRepository
} from "../src/db/incident-investigation-repository.js";

describe("Application security middleware", () => {
  it("applies global security headers to incident investigation routes", async () => {
    const authStub = {
      api: {
        getSession: vi.fn().mockResolvedValue(null)
      },
      handler: vi.fn()
    } as unknown as typeof auth;

    const app = createApp({
      githubWebhookSecret:
        "test-github-webhook-secret-for-unit-tests",

      eventRepository:
        {} as GithubEventRepository,

      auth: authStub,

      workspaceEndpointRepository:
        {} as DrizzleWorkspaceEndpointRepository,

      incidentInvestigationRepository:
        {} as DrizzleIncidentInvestigationRepository
    });

    const response = await request(app)
      .get(
        "/api/workspaces/00000000-0000-4000-8000-000000000001/incidents/1/investigation"
      );

    // The route must still enforce authentication.
    expect(response.status).toBe(401);

    expect(response.body).toEqual({
      error: "unauthorized"
    });

    // Global Helmet middleware must run before the route.
    expect(
      response.headers["x-content-type-options"]
    ).toBe("nosniff");

    // Express must not disclose its framework header.
    expect(
      response.headers["x-powered-by"]
    ).toBeUndefined();
  });
});