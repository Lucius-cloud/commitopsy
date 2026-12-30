import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import type { GithubEventRepository } from "../src/db/event-repository.js";

let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "commitopsy-web-"));
  await mkdir(join(folder, "assets"));
  await writeFile(join(folder, "index.html"), "<title>Web app</title>");
  await writeFile(join(folder, "theme.js"), "// theme");
  await writeFile(join(folder, "assets", "index-abc.js"), "// code");
});

afterAll(() => rm(folder, { recursive: true }));

const app = (webAppFolder?: string) =>
  createApp({
    githubWebhookSecret: "test-github-webhook-secret-for-unit-tests",
    eventRepository: {} as GithubEventRepository,
    ...(webAppFolder ? { webAppFolder } : {})
  });

const get = (path: string, accept = "text/html") =>
  request(app(folder)).get(path).set("Accept", accept);

describe("web app", () => {
  it.each(["/", "/w/some-workspace/incidents/7", "/apiary"])(
    "serves the document for %s and has the browser revalidate it",
    async (path) => {
      const response = await get(path);

      expect(response.status).toBe(200);
      expect(response.text).toContain("Web app");
      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(response.headers["content-security-policy"]).toContain(
        "script-src 'self'"
      );
    }
  );

  it("lets browsers keep hashed files", async () => {
    const response = await get("/assets/index-abc.js", "*/*");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable"
    );
    expect((await get("/theme.js")).headers["cache-control"]).toBe(
      "public, max-age=0"
    );
  });

  it.each(["/api", "/api/unknown", "/health/unknown", "/assets/gone.js"])(
    "answers %s with a JSON 404",
    async (path) => {
      const response = await get(path);

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_found" });
    }
  );

  it("keeps the health check", async () => {
    expect((await get("/health/live")).body).toEqual({ status: "ok" });
  });

  it("does not give the document to other methods or file requests", async () => {
    expect((await request(app(folder)).post("/")).status).toBe(404);
    expect((await get("/missing.png", "image/png")).status).toBe(404);
  });

  it("does not serve files outside the build", async () => {
    const response = await get("/..%2f..%2fpackage.json");
    expect(response.text).not.toContain("dependencies");
  });

  it("is off unless a folder is given", async () => {
    expect((await request(app()).get("/")).status).toBe(404);
  });

  it("refuses to start without a build", () => {
    expect(() => app(join(folder, "missing"))).toThrow("npm run build");
  });
});
