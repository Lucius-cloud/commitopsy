import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";

import { requestJson } from "../src/api/client";
import type { HealthCheck } from "../src/api/contracts";
import { safeReturnTo } from "../src/auth/return-to";
import {
  summarizeChecks,
  summarizeEndpoints
} from "../src/pages/endpoints/model";
import { byDay } from "../src/pages/incidents";
import { hang } from "../src/pages/investigation/silk";
import {
  describeChanges,
  describeHealth,
  describeIncidents,
  headline,
  nearestCheck,
  remarks,
  signalWindow
} from "../src/pages/overview-model";
import type { EvidenceRow } from "../src/pages/investigation/model";
import {
  columnAt,
  failures,
  healthLandscape,
  incidentLandscape,
  laneRow,
  placeIncidents
} from "../src/pages/landscape-model";
import { COLUMNS } from "../src/field/terrain";
import { barcode, COLUMNS as TILL_COLUMNS, toText } from "../src/paper/lines";
import { BILL } from "../src/pages/landing/bill";
import { NEXT, press, type Phase } from "../src/town/outage";
import { at, check, endpoint, incident, installation } from "./fixtures";

afterEach(() => vi.unstubAllGlobals());

describe("lists", () => {
  it("says how many endpoints are failing, and only then", () => {
    const states = (...kinds: string[]) =>
      kinds.map((kind) => ({ kind, text: "" })) as Parameters<
        typeof summarizeEndpoints
      >[0];

    expect(summarizeEndpoints(states("failing", "healthy", "paused"))).toEqual({
      failing: 1,
      text: "1 of 3 is failing"
    });
    expect(summarizeEndpoints(states("healthy", "healthy")).text).toBe(
      "All 2 latest checks were healthy"
    );
    // Nobody knows about the one that wasn't checked.
    expect(summarizeEndpoints(states("healthy", "stale")).text).toBe(
      "1 of 2 was healthy when last checked"
    );
    expect(summarizeEndpoints(states("paused")).text).toBe(
      "Every check is paused"
    );
  });

  it("puts open incidents first and the rest under their day", () => {
    const resolved = { status: "resolved", recoveredAt: at(5) } as const;
    const earlier = { startedAt: at(-60 * 48) };
    const groups = byDay([
      incident({ id: 4, ...resolved }),
      incident({ id: 3, ...resolved }),
      incident({ id: 2, ...resolved, ...earlier }),
      incident({ id: 1, ...earlier })
    ] as Parameters<typeof byDay>[0]);

    expect(groups[0]![0]).toBe("Still open");
    expect(groups.map(([, group]) => group.map(({ id }) => id))).toEqual([
      [1],
      [4, 3],
      [2]
    ]);
  });
});

it("pulls a thread straight without moving its ends", () => {
  expect(hang(20, 50, 0)).toBe("M20 0C30.000 0.333 40.000 0.667 50 1");
  for (const slack of [0.5, 1]) {
    expect(hang(20, 50, slack)).toMatch(/^M20 0C.* 50 1$/);
  }
});

describe("landscapes", () => {
  const span = { start: Date.parse(at(-15)), end: Date.parse(at(7.5)) };
  const between = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) =>
      check(index + 1, from + index)
    ) as HealthCheck[];
  const failed = ({ tones }: { tones: Float32Array }) =>
    tones.filter((tone) => tone < 0).length;

  it("finds failed checks that follow each other, in any order", () => {
    const checks = [check(1, -2), check(2, 0), check(3, 1), check(5, 3)];
    const recovered = { ...check(4, 2), outcome: "healthy" };
    const found = failures([...checks, recovered].reverse() as HealthCheck[]);

    expect(found).toEqual([
      { start: Date.parse(at(0)), end: Date.parse(at(1)) },
      { start: Date.parse(at(3)), end: Date.parse(at(3)) }
    ]);
  });

  it("sinks where checks failed, and not before that moment", () => {
    const checks = between(-15, 7);
    expect(failed(healthLandscape([checks], span, span.end))).toBeGreaterThan(
      0
    );
    expect(failed(healthLandscape([checks], span, Date.parse(at(-3))))).toBe(0);
    expect(failed(healthLandscape([between(-15, -1)], span, span.end))).toBe(0);
  });

  it("raises the ground where an endpoint was slow to answer", () => {
    const slow = { ...check(1, -5), latencyMs: 900 };
    const { heights } = healthLandscape(
      [[slow, check(2, -10)] as HealthCheck[]],
      span,
      span.end
    );
    const height = (minute: number) =>
      heights[
        laneRow(0, 1) * COLUMNS +
          Math.round(columnAt(Date.parse(at(minute)), span))
      ]!;
    expect(height(-5)).toBeGreaterThan(height(-10));
  });

  it("shows a change only from when it began, and marks what is linked", () => {
    const row = {
      kind: "run",
      key: "run-1",
      start: Date.parse(at(-9)),
      end: Date.parse(at(-3))
    } as EvidenceRow;
    const linked = (moment: number, keys: string[]) =>
      incidentLandscape(
        between(-15, 7),
        [row],
        [],
        new Set(keys),
        span,
        Date.parse(at(moment))
      ).tones.filter((tone) => tone > 0).length;

    expect(linked(-10, ["run-1"])).toBe(0);
    expect(linked(7, ["run-1"])).toBeGreaterThan(linked(-6, ["run-1"]));
    expect(linked(7, [])).toBe(0);
  });

  it("gives longer incidents larger craters", () => {
    const [short, long] = placeIncidents(
      [
        incident({ recoveredAt: at(3), status: "resolved" }),
        incident({ recoveredAt: at(90), status: "resolved" })
      ] as never,
      Date.parse(at(200))
    );
    expect(long!.radius).toBeGreaterThan(short!.radius);
  });
});

describe("the made-up service", () => {
  /** Everything that follows from a press of the button. */
  const after = (phase: Phase) => {
    const seen = [press(phase)];
    for (let next = NEXT[seen[0]!]; next; next = NEXT[next[0]]) {
      seen.push(next[0]);
    }
    return seen;
  };

  it("needs two failed checks to open and two good ones to close", () => {
    expect(after("closed")).toEqual(["deployed", "failing", "open"]);
    expect(after("open")).toEqual(["rolled-back", "recovering", "closed"]);
  });

  it("ignores the button while something is on its way", () => {
    for (const phase of Object.keys(NEXT) as Phase[]) {
      expect(press(phase)).toBe(phase);
    }
  });
});

describe("receipts", () => {
  it("fits the sample receipt on the paper", () => {
    for (const line of BILL) {
      if (line.kind === "center") {
        expect(line.text.length).toBeLessThanOrEqual(TILL_COLUMNS);
      } else if (line.kind === "item") {
        expect(line.left.length + (line.right?.length ?? 0)).toBeLessThan(
          TILL_COLUMNS
        );
      }
    }
  });

  it("prints barcodes that a scanner can read", () => {
    const { width, bars } = barcode("4f2c9d1");
    // Code 39: five bars for each character, with a star at both ends.
    expect(bars).toHaveLength(9 * 5);
    expect(new Set(bars.map((bar) => bar.width))).toEqual(new Set([1, 2.5]));
    expect(bars.at(-1)!.x + bars.at(-1)!.width).toBe(width);
  });

  it("copies as text that lines up", () => {
    const rows = toText([
      { kind: "item", left: "x".repeat(60), right: "-03:00", note: "success" },
      { kind: "rule" },
      { kind: "total", left: "OUTAGE", right: "9 MIN" }
    ]).split("\n");
    expect(rows[0]).toHaveLength(TILL_COLUMNS);
    expect(rows[0]).toMatch(/… -03:00$/);
    expect(rows[1]).toBe("  success");
    expect(rows[3]).toHaveLength(TILL_COLUMNS);
  });
});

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
  it("only calls it quiet when something is being checked", () => {
    const quiet = describeIncidents({
      incidents: [],
      page: { hasMore: false, nextCursor: null }
    });

    expect(remarks(undefined, quiet)).toEqual([]);
    expect(remarks([], quiet)[0]).toContain("Nothing to watch yet");
    expect(remarks([endpoint({ enabled: false })], quiet)[0]).toContain(
      "paused"
    );
    expect(remarks([endpoint()], quiet)[0]).toContain("All quiet");
  });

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
      describeChanges([github({ repositories: [{ repositoryId: "1" }] })])
        .detail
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
