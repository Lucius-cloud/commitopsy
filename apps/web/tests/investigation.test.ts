import { describe, expect, it } from "vitest";

import { investigationSchema, type Investigation } from "../src/api/contracts";
import {
  associatedKeys,
  buildAxis,
  buildConnectors,
  buildRows,
  limitRows,
  sourceAtFailure
} from "../src/pages/investigation/model";
import { toText } from "../src/paper/lines";
import { incidentReceipt, offset } from "../src/pages/investigation/receipt";
import {
  describeCheckedRule,
  describeDecision,
  describeExclusion,
  describeGaps,
  oneCheckAway,
  statement,
  timingFinding,
  workflowFinding
} from "../src/pages/investigation/wording";
import { duration } from "../src/ui/time";
import {
  at,
  candidate,
  deploymentStatus,
  investigation,
  linkedDeployment,
  run
} from "./fixtures";

const parse = (value: unknown): Investigation =>
  investigationSchema.parse({ investigation: value }).investigation;

const withRuns = (runs: unknown[], over = {}) => {
  const value = investigation(over);
  Object.assign(value.workflowEvidence, { runs });
  return parse(value);
};

const keys = (value: Investigation) => buildRows(value).map(({ key }) => key);

describe("the decision", () => {
  const value = parse(investigation());
  const say = (
    check: string,
    outcome: string,
    over: Parameters<typeof candidate>[0] = {}
  ) => describeCheckedRule({ check, outcome }, candidate(over), value).text;

  it("compares the recorded values", () => {
    expect(say("environment", "failed", { environment: "staging" })).toBe(
      "It went to staging. This address uses production."
    );
    expect(say("succeeded", "failed", { state: "in_progress" })).toBe(
      "Its last report said “in progress”."
    );
    expect(say("in_window", "passed")).toBe(
      "It last reported 3 min 30 sec before the failure."
    );
    expect(say("in_window", "failed", { reportedAt: at(-19) })).toBe(
      "It last reported 19 min before the failure, 4 min too early."
    );
    expect(say("in_window", "failed", { reportedAt: at(-15.001) })).toBe(
      "It last reported 15 min before the failure, just too early."
    );
    expect(say("in_window", "failed", { reportedAt: at(2) })).toBe(
      "It last reported 2 min after the failure began."
    );
  });

  it("guesses nothing that wasn’t recorded", () => {
    expect(say("in_window", "unknown", { reportedAt: null })).toBe(
      "When it reported wasn’t recorded."
    );
    expect(say("linked", "unknown", { createdAt: null })).toBe(
      "When it was created wasn’t recorded."
    );
  });

  it("says that a deployment was going out, whatever came of it", () => {
    const going = { goingOut: true, reportedAt: at(1) };

    expect(say("in_window", "passed", going)).toBe(
      "It was going out when the failure began."
    );
    expect(
      say("succeeded", "unknown", { goingOut: true, state: "in_progress" })
    ).toBe("No result was recorded soon after the failure began.");
    expect(oneCheckAway(candidate(going, { succeeded: "failed" }), value)).toBe(
      true
    );

    const { correlation } = value;
    const finding = timingFinding({
      ...value,
      correlation: {
        ...correlation,
        deployment: { ...correlation.deployment!, successfulStatusAt: at(0.5) }
      }
    });
    expect(finding.text).toBe(
      "One deployment to production was going out when the failure began. It succeeded 30 sec later. That is timing only."
    );
  });

  it("copes with a check it doesn’t know", () => {
    expect(
      describeCheckedRule(
        { check: "signed_commit", outcome: "failed" },
        candidate(),
        value
      )
    ).toEqual({ name: "signed commit", text: "failed" });
  });

  it("points out a deployment that one check rules out", () => {
    const away = (
      over: Parameters<typeof candidate>[0],
      outcomes: Record<string, string>
    ) => oneCheckAway(candidate(over, outcomes), value);

    expect(away({}, {})).toBe(false);
    expect(away({}, { environment: "failed" })).toBe(true);
    expect(away({}, { linked: "unknown" })).toBe(false);
    expect(away({}, { environment: "failed", linked: "failed" })).toBe(false);
    // It came after the failure, so it isn’t nearly anything.
    expect(away({ reportedAt: at(2) }, { in_window: "failed" })).toBe(false);
  });

  it("sums up every answer without naming a cause", () => {
    const sum = (correlation: unknown) =>
      describeDecision(parse(investigation({ correlation })));
    const several = (deploymentIds: string[]) =>
      sum({
        outcome: "ambiguous",
        reason: "multiple_successful_deployments",
        deploymentIds
      });

    expect(describeDecision(value)).toMatch(/^One fits.*not a cause\.$/);
    expect(several(["1", "2"])).toBe(
      "Two fit equally well, so neither is singled out."
    );
    expect(several(["1", "2", "3"])).toMatch(/^3 fit equally well/);
    expect(
      sum({ outcome: "ambiguous", reason: "conflicting_status_order" })
    ).toMatch(/none is singled out/);
    expect(
      sum({ outcome: "insufficient_evidence", reason: "anything" })
    ).toMatch(/none is singled out/);
    expect(sum({ outcome: "unmatched", reason: "anything" })).toMatch(
      /^None fits/
    );
  });
});

describe("the receipt", () => {
  const print = (value: Investigation, now = Date.parse(at(30))) =>
    toText(incidentReceipt(value, buildRows(value), now));

  it("lists what was recorded, with its time from the first failure", () => {
    const text = print(
      withRuns([run({ startedAt: at(-6), deployments: [linkedDeployment()] })])
    );
    expect(text).toMatch(/-06:00/);
    expect(text).toMatch(/First failed check +00:00/);
    expect(text).toMatch(/Cause +not established/);
  });

  it("says where to start, but only with a linked deployment before it", () => {
    const value = investigation() as Investigation;
    expect(print(value)).toMatch(
      /Check first +-03:30\n +Deployed to production/
    );
    expect(print(value)).toMatch(/Cause +not established/);

    // The same records without a link are only nearby.
    const unlinked = {
      ...value,
      correlation: { outcome: "unknown", reason: "x" },
      workflowEvidence: {
        ...value.workflowEvidence,
        association: { outcome: "unknown", reason: "x" }
      }
    } as unknown as Investigation;
    expect(print(unlinked)).toMatch(/Deployed to production/);
    expect(print(unlinked)).not.toMatch(/Check first/);
  });

  it("singles out no deployment when several fit equally well", () => {
    const text = print(
      withRuns([run({ deployments: [] })], {
        deploymentStatuses: [
          deploymentStatus(),
          deploymentStatus({ id: 32, deploymentId: "7002", occurredAt: at(-2) })
        ],
        correlation: {
          outcome: "ambiguous",
          reason: "multiple_deployments",
          deploymentIds: ["7001", "7002"]
        }
      })
    );
    expect(text).toMatch(/Check first +2 deployments\n +Too close to call/);
  });

  it("says so when nothing was recorded, and never makes up a commit", () => {
    const value = withRuns([], { deploymentStatuses: [] });
    const lines = incidentReceipt(value, buildRows(value), Date.parse(at(30)));
    expect(toText(lines)).toMatch(/Changes +none recorded/);
    expect(lines.some(({ kind }) => kind === "bars")).toBe(false);
  });

  it.each([
    [0, "00:00"],
    [-180_000, "-03:00"],
    [61_000, "+01:01"],
    [-3_900_000, "-1:05:00"]
  ])("prints %i ms as %s", (milliseconds, text) => {
    expect(offset(milliseconds)).toBe(text);
  });
});

describe("rows", () => {
  it("puts a deployment below the run it is linked to, whatever its time", () => {
    const value = withRuns([
      run({ runId: "2", startedAt: at(-6), deployments: [] }),
      run({ deployments: [linkedDeployment({ createdAt: at(-4) })] })
    ]);

    expect(keys(value)).toEqual(["run-5001-1", "deployment-7001", "run-2-1"]);
  });

  it("merges statuses and links of one deployment", () => {
    const rows = buildRows(
      withRuns([run()], {
        deploymentStatuses: [
          deploymentStatus({ id: 1, state: "in_progress", occurredAt: at(-4) }),
          deploymentStatus({ id: 2 })
        ]
      })
    );

    expect(rows[1]).toMatchObject({
      start: Date.parse(at(-5)),
      end: Date.parse(at(-3.5)),
      statuses: [{ id: 1 }, { id: 2 }],
      links: [{ runKey: "run-5001-1" }]
    });
  });

  it("keeps undated deployments, last, and skips events without an ID", () => {
    const value = withRuns([run({ deployments: [] })], {
      deploymentStatuses: [
        deploymentStatus({ occurredAt: null, deploymentCreatedAt: null }),
        deploymentStatus({ id: 32, deploymentId: null })
      ]
    });

    expect(keys(value)).toEqual(["run-5001-1", "deployment-7001"]);
    expect(describeGaps(value)).toEqual([
      expect.stringMatching(/^2 deployment events have no time or ID/)
    ]);
  });

  it("never hides associated evidence when shortening the list", () => {
    const value = withRuns(
      Array.from({ length: 12 }, (_, index) =>
        run({
          runId: String(index),
          startedAt: at(index - 14),
          deployments: []
        })
      ),
      { deploymentStatuses: [] }
    );
    const shown = limitRows(buildRows(value), new Set(["run-0-1"]), 3);

    expect(shown.map(({ key }) => key)).toEqual([
      "run-0-1",
      "run-9-1",
      "run-10-1",
      "run-11-1"
    ]);
  });
});

describe("axis", () => {
  it("covers the correlation window and cuts long incidents short", () => {
    const value = parse(investigation());
    const long = buildAxis(value, 0);

    expect(long.start).toBe(Date.parse(at(-15)));
    expect(long.end).toBe(Date.parse(at(7.5)));
    expect(long.continues).toBe(true);
    expect(long.position(0)).toBe(0);
    expect(long.position(long.failure)).toBeCloseTo(66.67, 1);
  });

  it("uses the current time for an open incident", () => {
    const value = investigation() as Investigation;
    Object.assign(value.incident, { status: "open", resolvedAt: null });

    const axis = buildAxis(parse(value), Date.parse(at(4)));
    expect(axis.end).toBe(Date.parse(at(4)));
    expect(axis.continues).toBe(false);
  });
});

describe("connectors", () => {
  const connectors = (value: Investigation) =>
    buildConnectors(buildRows(value), buildAxis(value, 0));

  it("is exact only when GitHub named the run", () => {
    expect(connectors(withRuns([run()]))).toEqual([
      { from: 0, to: 1, at: Date.parse(at(-5)), exact: true }
    ]);
    expect(
      connectors(
        withRuns([
          run({ deployments: [linkedDeployment({ basis: "same_commit" })] })
        ])
      )
    ).toMatchObject([{ exact: false }]);
  });

  it("draws nothing without a recorded creation time", () => {
    expect(
      connectors(
        withRuns(
          [run({ deployments: [linkedDeployment({ createdAt: null })] })],
          {
            deploymentStatuses: []
          }
        )
      )
    ).toEqual([]);
  });
});

it("marks only what the API associated", () => {
  expect(associatedKeys(parse(investigation()))).toEqual(
    new Set(["run-5001-1", "deployment-7001"])
  );
});

it("uses the deployment source in effect when the failure began", () => {
  const [source] = investigation().deploymentSources;
  const value = parse(
    investigation({
      deploymentSources: [
        { ...source, id: 1, retiredAt: at(-60) },
        { ...source, id: 2, createdAt: at(-60), retiredAt: at(5) },
        { ...source, id: 3, createdAt: at(5) }
      ]
    })
  );

  expect(sourceAtFailure(value)?.id).toBe(2);
});

describe("wording", () => {
  const all = (value: Investigation) =>
    [timingFinding(value), workflowFinding(value)]
      .map(({ strength, text }) => `${strength} ${text}`)
      .join(" ");

  it.each([
    "deployment_linked",
    "commit_associated",
    "run_observed",
    "ambiguous",
    "insufficient_evidence",
    "unmatched"
  ])("never claims a cause for %s", (outcome) => {
    const value = investigation() as Investigation;
    Object.assign(value.workflowEvidence, { association: { outcome } });

    expect(all(parse(value))).not.toMatch(
      /caus|because of|broke|led to|due to/i
    );
  });

  it("shows a reason it does not know yet instead of failing", () => {
    const value = investigation({
      correlation: { outcome: "ambiguous", reason: "brand_new_reason" }
    });

    expect(timingFinding(parse(value))).toEqual({
      strength: "Unclear",
      text: "Reported as “brand new reason”."
    });
  });

  it("agrees in number", () => {
    const reason = "unverified_provenance";

    expect(describeExclusion({ evidence: "push", reason, eventCount: 1 })).toBe(
      "1 push arrived without verified GitHub access."
    );
    expect(describeExclusion({ evidence: "push", reason, eventCount: 2 })).toBe(
      "2 pushes arrived without verified GitHub access."
    );
  });
});

it.each([
  [0, "0 sec"],
  [59_000, "59 sec"],
  [720_000, "12 min"],
  [3_725_000, "1 hr 2 min"],
  [2 * 86_400_000 + 3_600_000, "2 days 1 hr"],
  [86_400_000 + 5_000, "1 day"]
])("writes %d ms as %s", (milliseconds, text) => {
  expect(duration(milliseconds)).toBe(text);
});

describe("statements", () => {
  const says = (runs: unknown[], over = {}) =>
    buildRows(withRuns(runs, over)).map((row) => statement(row, at(0)));

  it("says how strongly a run is linked", () => {
    expect(says([run()])[0]).toContain("GitHub has the receipt");
    expect(
      says([
        run({ deployments: [linkedDeployment({ basis: "same_commit" })] })
      ])[0]
    ).toContain("Same commit");
    expect(says([run({ deployments: [] })])[0]).toContain(
      "Nothing ties me to a deployment"
    );
  });

  it("puts a deployment before or after the failure, or neither", () => {
    const status = (over: object) =>
      says([], { deploymentStatuses: [deploymentStatus(over)] })[0];

    expect(status({ occurredAt: at(-3.5) })).toBe(
      "I succeeded 3 min 30 sec before it failed. That’s timing, not a confession."
    );
    expect(status({ occurredAt: at(2) })).toContain("already failing");
    expect(status({ state: "in_progress" })).toContain("still going out");
    expect(status({ state: "in_progress", occurredAt: at(2) })).toContain(
      "Nobody wrote down"
    );
    expect(status({ state: "queued" })).toContain("Nobody wrote down");
  });

  it("lets the health checks speak too", () => {
    expect(statement(null, at(0))).toContain("write down what answers");
  });
});
