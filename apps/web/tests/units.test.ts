import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

import { requestJson } from "../src/api/client";
import { safeReturnTo } from "../src/auth/return-to";
import { summarizeChecks } from "../src/pages/endpoints/model";
import {
  describeChanges,
  describeHealth,
  describeIncidents,
  headline,
  nearestCheck,
  signalWindow
} from "../src/pages/overview-model";
import { at, check, endpoint, incident, installation } from "./fixtures";

afterEach(() => vi.unstubAllGlobals());

describe("safeReturnTo", () => {
  it.each(["/", "/w/abc?tab=1#x"])("keeps %s", (path) => {
    expect(safeReturnTo(path)).toBe(path);
  });

  it.each([
    "https://attacker.example",
    "//attacker.example",
    "/\\attacker.example",
    "/\t/attacker.example",
    "/..//attacker.example",
    "javascript:alert(1)",
    "/sign-in?returnTo=/",
    "",
    undefined,
    42
  ])("rejects %j", (value) => {
    expect(safeReturnTo(value)).toBe("/");
  });
});

describe("requestJson", () => {
  const schema = z.object({ ok: z.boolean() });
  const respond = (body: string, status = 200) =>
    vi.stubGlobal("fetch", async () => new Response(body, { status }));

  it("returns validated data", async () => {
    respond('{"ok":true,"extra":1}');
    await expect(requestJson("/x", schema)).resolves.toEqual({ ok: true });
  });

  it.each([
    ['{"error":"workspace_not_found"}', 404, "workspace_not_found"],
    ["<html>Bad gateway</html>", 502, "service_unavailable"],
    ["", 500, "service_unavailable"],
    ["<html></html>", 200, "unexpected_response"]
  ])("maps %s with status %i to %s", async (body, status, code) => {
    respond(body, status);
    await expect(requestJson("/x", schema)).rejects.toMatchObject({
      status,
      code
    });
  });

  it("rejects data that breaks the contract", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    respond('{"ok":"yes"}');
    await expect(requestJson("/x", schema)).rejects.toMatchObject({
      code: "unexpected_response"
    });
  });

  it("reports an unreachable API", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("failed")));
    await expect(requestJson("/x", schema)).rejects.toMatchObject({
      status: 0,
      code: "network_error"
    });
  });
});

describe("overview signals", () => {
  const now = Date.parse(at(0));

  it("ends now while checks are running", () => {
    expect(signalWindow([at(-1), at(-30)], now)).toEqual({
      start: Date.parse(at(-45)),
      end: now,
      live: true
    });
  });

  it("falls back to the last checks when they are old or missing", () => {
    expect(signalWindow([at(-300)], now)).toMatchObject({
      end: Date.parse(at(-300)),
      live: false
    });
    expect(signalWindow([], now)).toMatchObject({ end: 0, live: false });
  });

  it("finds the check under the pointer, but not a distant one", () => {
    const window = signalWindow([at(0)], now);
    const checks = [check(2, 0), check(1, -10)] as never;

    expect(nearestCheck(checks, Date.parse(at(-9)), window)?.id).toBe(1);
    expect(nearestCheck(checks, Date.parse(at(-30)), window)).toBeNull();
    expect(nearestCheck([], now, window)).toBeNull();
  });
});

describe("overview descriptions", () => {
  const github = (over = {}) => installation(over) as never;
  const incidents = (items: unknown[], hasMore = false) =>
    ({ incidents: items, page: { hasMore } }) as never;

  it("separates every GitHub state", () => {
    expect(describeChanges(null).title).toMatch(/set up on this server/);
    expect(describeChanges([]).title).toBe("GitHub isn’t connected");
    expect(describeChanges([github({ status: "removed" })]).title).toBe(
      "GitHub isn’t connected"
    );
    expect(describeChanges([github({ status: "suspended" })]).title).toBe(
      "GitHub access is suspended"
    );
    expect(
      describeChanges([github({ repositoriesSyncedAt: null })]).state
    ).toBe("gap");
    expect(describeChanges([github()])).toMatchObject({
      state: "recorded",
      detail: expect.stringContaining("2 repositories")
    });
    expect(
      describeChanges([github({ repositories: [{ repositoryId: "1" }] })]).detail
    ).toContain("1 repository ");
  });

  it("does not count paused endpoints as monitored", () => {
    expect(describeHealth([]).title).toBe("No endpoints are monitored");
    expect(describeHealth([endpoint({ enabled: false })])).toMatchObject({
      state: "gap",
      title: "All checks are paused"
    });
    expect(
      describeHealth([endpoint(), endpoint({ enabled: false })])
    ).toMatchObject({
      title: "Checking 1 endpoint",
      detail: "1 more is paused."
    });
  });

  it("says when older incidents were not looked at", () => {
    expect(describeIncidents(incidents([])).title).toBe("No open incidents");
    expect(
      describeIncidents(incidents([incident({ status: "resolved" })], true))
        .detail
    ).toBe("Among the latest 1 incident.");
  });

  it("puts an open incident ahead of everything else", () => {
    const open = describeIncidents(incidents([incident()]));

    expect(headline(describeChanges([]), describeHealth([]), open)).toBe(
      "1 open incident"
    );
    expect(headline(undefined, undefined, undefined)).toBe(
      "What’s being recorded"
    );
  });
});

describe("summarizeChecks", () => {
  it("counts results and ignores failed checks when timing", () => {
    const timed = [900, 100, 300, 200].map((latencyMs, index) => ({
      ...check(index + 1, index === 0 ? 0 : -1),
      latencyMs
    }));

    expect(summarizeChecks(timed)).toEqual({
      total: 4,
      healthy: 3,
      typicalMs: 200
    });
  });

  it("has no typical time when nothing answered", () => {
    expect(summarizeChecks([check(1, 0)])).toEqual({
      total: 1,
      healthy: 0,
      typicalMs: null
    });
    expect(summarizeChecks([])).toBeNull();
  });
});
