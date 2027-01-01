import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import type { auth } from "../src/auth.js";
import {
  MAX_REQUESTS_PER_MINUTE,
  RequestLimiter
} from "../src/middleware/rate-limit.js";
import { createRequireAuth } from "../src/middleware/require-auth.js";

describe("request limit", () => {
  it("counts each person separately and starts again after a minute", () => {
    let now = 1_000_000;
    const limiter = new RequestLimiter(2, () => now);
    const ask = (person: string) => limiter.secondsToWait(person);

    expect([ask("a"), ask("a")]).toEqual([0, 0]);
    now += 15_000;
    expect([ask("a"), ask("b")]).toEqual([45, 0]);
    now += 44_999;
    expect(ask("a")).toBe(1);
    now += 1;
    expect(ask("a")).toBe(0);
  });

  it("is shared by every router, and answers with when to try again", async () => {
    let user = "one";
    const authStub = {
      api: { getSession: vi.fn(async () => ({ user: { id: user } })) }
    } as unknown as typeof auth;
    const app = express();
    for (const path of ["/first", "/second"]) {
      app.get(path, createRequireAuth(authStub), (_req, res) => {
        res.json({});
      });
    }
    const limiterSpy = vi
      .spyOn(RequestLimiter.prototype, "secondsToWait")
      .mockImplementation(function (this: RequestLimiter, person) {
        return seen.add(this) && person === "one" ? 42 : 0;
      });
    const seen = new Set<RequestLimiter>();

    await request(app).get("/first");
    const refused = await request(app).get("/second");
    expect(refused.status).toBe(429);
    expect(refused.headers["retry-after"]).toBe("42");
    expect(refused.body).toEqual({ error: "too_many_requests" });
    expect(seen.size).toBe(1);

    user = "two";
    expect((await request(app).get("/first")).status).toBe(200);
    limiterSpy.mockRestore();
  });

  it("leaves plenty of room for normal use", () => {
    expect(MAX_REQUESTS_PER_MINUTE).toBeGreaterThanOrEqual(120);
  });
});
