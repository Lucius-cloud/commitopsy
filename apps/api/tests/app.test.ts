import { createHmac } from "node:crypto";

import {
  describe,
  expect,
  it,
  vi
} from "vitest";

import express from "express";
import request from "supertest";

import {
  redirectBrowserOutcome
} from "../src/middleware/redirect-browser-outcome.js";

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

const webhookSecret = "test-github-webhook-secret-for-unit-tests";

function createTestApp(
  eventRepository = {} as GithubEventRepository
) {
  const authStub = {
    api: {
      getSession: vi.fn().mockResolvedValue(null)
    },
    handler: vi.fn()
  } as unknown as typeof auth;

  return createApp({
    githubWebhookSecret: webhookSecret,

    eventRepository,

    auth: authStub,

    workspaceEndpointRepository:
      {} as DrizzleWorkspaceEndpointRepository,

    incidentInvestigationRepository:
      {} as DrizzleIncidentInvestigationRepository
  });
}

describe("Application security middleware", () => {
  it("applies global security headers to incident investigation routes", async () => {
    const app = createTestApp();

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

  it("registers security headers once, before everything else", () => {
    const app = createTestApp();

    const names = (
      app.router.stack as Array<{ name: string }>
    ).map((layer) => layer.name);

    expect(names[0]).toBe("helmetMiddleware");
    expect(
      names.filter((name) => name === "helmetMiddleware")
    ).toHaveLength(1);
    expect(app.disabled("x-powered-by")).toBe(true);
  });

  it.each([
    ["get", "/health/live", 200],
    ["get", "/api/me", 401],
    ["get", "/api/workspaces/1/endpoints", 401],
    ["get", "/unknown", 404],
    ["post", "/api/webhooks/github", 400]
  ] as const)(
    "applies security headers to %s %s",
    async (method, path, status) => {
      const response = await request(createTestApp())[method](path);

      expect(response.status).toBe(status);
      expect(response.headers).toMatchObject({
        "x-content-type-options": "nosniff",
        "content-security-policy": expect.any(String)
      });
      expect(response.headers).not.toHaveProperty("x-powered-by");
    }
  );

  it("verifies webhook signatures against the exact bytes received", async () => {
    const saveOnce = vi.fn().mockResolvedValue(true);

    const app = createTestApp({
      saveOnce
    } as unknown as GithubEventRepository);

    // Parsing and re-serializing this JSON would change its bytes.
    const body = `{ "ref": "refs/heads/main",
      "before": "${"a".repeat(40)}", "after": "${"b".repeat(40)}",
      "repository": { "id": 1, "full_name": "acme\\/service" },
      "commits": [] }`;

    const send = (signed: string) =>
      request(app)
        .post("/api/webhooks/github")
        .set("content-type", "application/json")
        .set("x-github-event", "push")
        .set(
          "x-github-delivery",
          "11111111-1111-4111-8111-111111111111"
        )
        .set(
          "x-hub-signature-256",
          `sha256=${createHmac("sha256", webhookSecret)
            .update(signed)
            .digest("hex")}`
        )
        .send(body);

    expect((await send(body)).status).toBe(202);
    expect(saveOnce).toHaveBeenCalledTimes(1);

    const reserialized = JSON.stringify(JSON.parse(body));
    expect((await send(reserialized)).status).toBe(401);
    expect(saveOnce).toHaveBeenCalledTimes(1);
  });
});

describe("Browser outcomes of the GitHub connection callbacks", () => {
  const app = express();

  app.get("/callback", redirectBrowserOutcome, (req, res) => {
    const body = JSON.parse(String(req.query.body));

    res.status(body.error ? 400 : 200).json(body);
  });

  const open = (body: unknown, accept: string) =>
    request(app)
      .get("/callback")
      .query({ body: JSON.stringify(body) })
      .set("Accept", accept);

  const browser = "text/html,application/xhtml+xml,*/*;q=0.8";

  it.each([
    [
      { connected: true, status: "connected", installationId: "42" },
      "/github/connection?status=connected"
    ],
    [
      { status: "connected", repositorySync: { status: "pending" } },
      "/github/connection?status=connected&sync=pending"
    ],
    [
      { error: "unauthorized" },
      "/github/connection?error=unauthorized"
    ],
    [
      { error: "https://attacker.example" },
      "/github/connection?error=github_connection_failed"
    ]
  ])("redirects browsers for %j", async (body, location) => {
    const response = await open(body, browser);

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(location);
    expect(response.headers.vary).toContain("Accept");
  });

  it.each(["application/json", "*/*"])(
    "keeps JSON for clients accepting %s",
    async (accept) => {
      const response = await open({ error: "unauthorized" }, accept);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "unauthorized" });
    }
  );
});
