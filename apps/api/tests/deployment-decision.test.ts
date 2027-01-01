import { describe, expect, it } from "vitest";

import {
  correlateIncident,
  evaluateDeployments,
  type DeploymentCandidate,
  type DeploymentSourceForCorrelation,
  type DeploymentStatusForCorrelation
} from "../src/incidents/correlate-incident.js";

const START = Date.parse("2026-12-19T12:00:00.000Z");
const at = (minutes: number) => new Date(START + minutes * 60_000);

const incident = { id: 1, endpointId: 5, startedAt: at(0) };

const mapping: DeploymentSourceForCorrelation = {
  id: 20,
  endpointId: 5,
  installationRecordId: "installation-A",
  repositoryId: "77",
  repositoryFullName: "acme/checkout",
  environment: "production",
  createdAt: at(-600),
  retiredAt: null
};

let nextId = 1;

/** A successful deployment that fits, unless something is overridden. */
function status(
  deploymentId: string,
  minute: number,
  overrides: Partial<DeploymentStatusForCorrelation> = {}
): DeploymentStatusForCorrelation {
  const id = nextId++;

  return {
    id,
    installationRecordId: "installation-A",
    repositoryId: "77",
    repositoryFullName: "acme/checkout",
    sourceEventId: `status-${id}`,
    deploymentId,
    deploymentEnvironment: "production",
    deploymentState: "success",
    deploymentCreatedAt: at(minute - 1),
    commitSha: "a".repeat(40),
    occurredAt: at(minute),
    receivedAt: at(minute),
    ...overrides
  };
}

/** One deployment, in progress at one moment, with a result at another. */
const goingOut = (deploymentId: string, minute: number) =>
  status(deploymentId, minute, {
    deploymentState: "in_progress",
    deploymentCreatedAt: at(-20)
  });
const result = (
  deploymentId: string,
  minute: number,
  deploymentState: string
) =>
  status(deploymentId, minute, {
    deploymentState,
    deploymentCreatedAt: at(-20)
  });

const evaluate = (
  deploymentStatuses: DeploymentStatusForCorrelation[],
  nearbyStatuses: DeploymentStatusForCorrelation[] = [],
  mappings = [mapping]
) =>
  evaluateDeployments({
    incident,
    mappings,
    deploymentStatuses,
    nearbyStatuses
  });

/** "ruled_out: in_window failed", or just the verdict if all passed. */
const summary = ({ verdict, checks }: DeploymentCandidate) =>
  [
    verdict,
    ...checks
      .filter(({ outcome }) => outcome !== "passed")
      .map(({ check, outcome }) => `${check} ${outcome}`)
  ].join(", ");

describe("Deployment decision", () => {
  it("shows that every check passed for the associated deployment", () => {
    const { correlation, candidates } = evaluate([status("A", -4)]);

    expect(correlation.outcome).toBe("associated");
    expect(candidates).toMatchObject([
      {
        deploymentId: "A",
        environment: "production",
        state: "success",
        reportedAt: at(-4),
        createdAt: at(-5),
        verdict: "fits"
      }
    ]);
    expect(candidates[0]!.checks).toEqual(
      [
        "environment",
        "github_access",
        "recorded",
        "records_agree",
        "succeeded",
        "in_window",
        "linked"
      ].map((check) => ({ check, outcome: "passed" }))
    );
  });

  it.each<[string, DeploymentStatusForCorrelation[], string]>([
    [
      "another environment",
      [status("A", -4, { deploymentEnvironment: "staging" })],
      "ruled_out, environment failed"
    ],
    [
      "a failed deployment",
      [
        status("A", -6),
        status("A", -4, {
          deploymentState: "failure",
          deploymentCreatedAt: at(-7)
        })
      ],
      "ruled_out, succeeded failed"
    ],
    [
      "one going out when the incident began, which then succeeded",
      [goingOut("A", -1), result("A", 1, "success")],
      "fits"
    ],
    [
      "one going out since the start of the window, with a result at its end",
      [goingOut("A", -15), result("A", 15, "success")],
      "fits"
    ],
    [
      "one that went out too early to count",
      [goingOut("A", -15 - 1 / 60_000), result("A", 1, "success")],
      "ruled_out, succeeded failed, in_window failed"
    ],
    [
      "a result that came too late to count",
      [goingOut("A", -1), result("A", 15 + 1 / 60_000, "success")],
      "unclear, succeeded unknown"
    ],
    [
      "one going out that never reported a result",
      [goingOut("A", -1), result("A", 2, "in_progress")],
      "unclear, succeeded unknown"
    ],
    [
      "one going out that then failed",
      [goingOut("A", -1), result("A", 1, "error")],
      "ruled_out, succeeded failed"
    ],
    [
      "one going out that succeeded and was replaced soon after",
      [
        goingOut("A", -1),
        result("A", 1, "success"),
        result("A", 9, "inactive")
      ],
      "fits"
    ],
    [
      "one going out with two results at the same moment",
      [
        goingOut("A", -1),
        result("A", 1, "success"),
        result("A", 1, "failure")
      ],
      "unclear, succeeded unknown"
    ],
    [
      "one that was only queued when the incident began",
      [
        status("A", -1, {
          deploymentState: "queued",
          deploymentCreatedAt: at(-20)
        }),
        result("A", 1, "success")
      ],
      "ruled_out, succeeded failed"
    ],
    [
      "one that had already failed, and then succeeded",
      [
        status("A", -1, {
          deploymentState: "failure",
          deploymentCreatedAt: at(-20)
        }),
        result("A", 1, "success")
      ],
      "ruled_out, succeeded failed"
    ],
    [
      "just too early",
      [status("A", -15 - 1 / 60_000)],
      "ruled_out, in_window failed"
    ],
    ["exactly at the limit", [status("A", -15)], "fits"],
    ["exactly when the incident began", [status("A", 0)], "fits"],
    [
      "after the incident began",
      [status("A", 1 / 60_000)],
      "ruled_out, in_window failed"
    ],
    [
      "created before the link existed",
      [status("A", -4, { deploymentCreatedAt: at(-601) })],
      "ruled_out, linked failed"
    ],
    [
      "no time",
      [status("A", -4, { occurredAt: null })],
      "unclear, recorded unknown, succeeded unknown, in_window unknown"
    ],
    [
      "no creation time",
      [status("A", -4, { deploymentCreatedAt: null })],
      "unclear, recorded unknown, linked unknown"
    ],
    [
      "contradicting creation times",
      [status("A", -4), status("A", -3)],
      "unclear, records_agree unknown, linked unknown"
    ],
    [
      "different results at the same moment",
      [status("A", -4), status("A", -4, { deploymentState: "failure" })],
      "unclear, succeeded unknown"
    ]
  ])("explains %s", (_case, statuses, expected) => {
    expect(evaluate(statuses).candidates.map(summary)).toEqual([expected]);
  });

  it("associates a deployment that was going out, and says so", () => {
    const { correlation, candidates } = evaluate([
      goingOut("A", -1),
      result("A", 1, "success")
    ]);

    expect(correlation).toMatchObject({
      outcome: "associated",
      deployment: { deploymentId: "A", successfulStatusAt: at(1) }
    });
    expect(candidates).toMatchObject([
      { goingOut: true, state: "success", reportedAt: at(1) }
    ]);
    expect(evaluate([status("A", -1)]).candidates).toMatchObject([
      { goingOut: false }
    ]);
  });

  it("singles out nothing while a deployment has no result", () => {
    expect(
      evaluate([status("A", -4), goingOut("B", -1)]).correlation
    ).toEqual({
      outcome: "ambiguous",
      reason: "rollout_result_not_recorded",
      deploymentIds: ["B"]
    });
  });

  it("does not let a later deployment change the result", () => {
    const { correlation, candidates } = evaluate([
      status("A", -4),
      status("B", 3, { deploymentState: "in_progress" }),
      status("B", 5, { deploymentCreatedAt: at(2) }),
      status("C", 6, { deploymentId: null })
    ]);

    expect(correlation).toMatchObject({
      outcome: "associated",
      deployment: { deploymentId: "A" }
    });
    expect(candidates.map(({ verdict }) => verdict)).toEqual([
      "fits",
      "ruled_out",
      "ruled_out"
    ]);
  });

  const DAY = 24 * 60;

  it.each([
    ["just before the window", -15 - 1 / 60_000, "associated"],
    ["when the window starts", -15, "insufficient_evidence"],
    ["a week after the incident", 7 * DAY, "insufficient_evidence"],
    ["later than that", 7 * DAY + 1 / 60_000, "associated"]
  ])(
    "judges an event without a time by its arrival: %s",
    (_case, minute, outcome) => {
      const undated = { occurredAt: null, receivedAt: at(minute) };

      expect(
        evaluate([status("A", -4), status("B", -4, undated)]).correlation
          .outcome
      ).toBe(outcome);
    }
  );

  it("explains links that overlapped, or came through other access", () => {
    expect(
      evaluate(
        [status("A", -4)],
        [],
        [mapping, { ...mapping, id: 21 }]
      ).candidates.map(summary)
    ).toEqual(["unclear, linked unknown"]);

    expect(
      evaluate(
        [status("A", -4, { installationRecordId: "installation-B" })],
        [],
        [
          mapping,
          {
            ...mapping,
            id: 21,
            installationRecordId: "installation-B",
            environment: "staging"
          }
        ]
      ).candidates.map(summary)
    ).toEqual(["ruled_out, github_access failed"]);
  });

  it("never lists events that may belong to someone else", () => {
    const others = [
      status("B", -3, { installationRecordId: null }),
      status("C", -3, { installationRecordId: "installation-Z" }),
      status("D", -3, { repositoryId: "78" })
    ];

    expect(
      evaluate([status("A", -4), ...others], others).candidates.map(
        ({ deploymentId }) => deploymentId
      )
    ).toEqual(["A"]);
  });

  it("lists a deployment once, from the events that decide", () => {
    const { candidates } = evaluate(
      [status("A", -4)],
      [status("A", -20), status("A", 5), status("B", -3)]
    );

    // B could decide the result, so it must not arrive as a nearby event.
    expect(candidates.map(summary)).toEqual(["fits"]);
  });

  it("lists nothing without a verified link", () => {
    for (const mappings of [[], [{ ...mapping, installationRecordId: null }]]) {
      expect(evaluate([status("A", -4)], [], mappings).candidates).toEqual([]);
    }
  });

  // Seeded, so a failure can be repeated.
  it("always agrees with the result, whatever happened", () => {
    let seed = 20261219;
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const pick = <T>(...values: T[]) =>
      values[Math.floor(random() * values.length)]!;
    const outcomes = new Set<string>();

    for (let round = 0; round < 3_000; round += 1) {
      const messy = random() < 0.2;
      const mappings = Array.from({ length: pick(1, 1, 2, 3) }, (_, index) => {
        const created = pick(-600, -14, -6);
        return {
          ...mapping,
          id: index + 1,
          installationRecordId: pick("installation-A", "installation-B"),
          environment: pick("production", "production", "staging"),
          createdAt: at(created),
          retiredAt: pick(null, at(created + pick(4, 700)))
        };
      });
      const events = (times: number[], environments: string[]) =>
        Array.from({ length: pick(0, 1, 2, 4) }, () => {
          const deployment = pick(1, 2, 3, 4);
          return status(String(deployment), pick(...times), {
            installationRecordId: pick("installation-A", "installation-B"),
            deploymentEnvironment: pick(...environments),
            deploymentState: pick(
              "success",
              "success",
              "failure",
              "in_progress"
            ),
            deploymentCreatedAt:
              messy && random() < 0.3 ? null : at(-16 - deployment),
            ...(messy && random() < 0.3 ? { occurredAt: null } : {})
          });
        });

      const statuses = events(
        [-15, -9, -5, -5, 0, 2, 9],
        ["production", "production", "staging"]
      );
      const nearby = events([-90, -16, 4], ["production", "staging", "test"]);

      const { correlation, candidates } = evaluate(statuses, nearby, mappings);
      outcomes.add(
        `${correlation.outcome} ${"reason" in correlation ? correlation.reason : ""}`
      );

      // Nearby events and the order of events change nothing.
      expect(
        correlateIncident({ incident, mappings, deploymentStatuses: statuses })
      ).toEqual(correlation);
      const reversed = evaluate(
        statuses.toReversed(),
        nearby.toReversed(),
        mappings
      );
      expect(reversed.candidates).toEqual(candidates);
      expect(reversed.correlation.outcome).toBe(correlation.outcome);

      // The result can be read off the verdicts.
      const fits = candidates.filter(({ verdict }) => verdict === "fits");
      const unclear = candidates.filter(({ verdict }) => verdict === "unclear");

      expect(correlation.outcome).toBe(
        unclear.some(({ checks }) =>
          checks.some(
            ({ check, outcome }) =>
              check === "recorded" && outcome === "unknown"
          )
        )
          ? "insufficient_evidence"
          : unclear.length > 0 || fits.length > 1
            ? "ambiguous"
            : fits.length === 1
              ? "associated"
              : "unmatched"
      );

      // Nothing is ruled out without naming a failed check.
      for (const { verdict, checks } of candidates) {
        expect(checks.every(({ outcome }) => outcome === "passed")).toBe(
          verdict === "fits"
        );
        if (verdict === "ruled_out") {
          expect(checks.some(({ outcome }) => outcome === "failed")).toBe(true);
        }
      }
    }

    // Otherwise this test would prove less than it says.
    expect(outcomes.size).toBe(9);
  }, 30_000);
});
