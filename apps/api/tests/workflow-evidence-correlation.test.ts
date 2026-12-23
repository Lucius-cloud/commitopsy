import { describe, expect, it } from "vitest";

import {
  DEFAULT_CORRELATION_WINDOW_MS
} from "../src/incidents/correlate-incident.js";

import {
  correlateWorkflowEvidence,
  MAX_UNCONFIRMED_RUN_LOOKBACK_MS,
  normalizeGithubNumericId,
  type DeploymentEventForCorrelation,
  type PushEventForCorrelation,
  type WorkflowMappingForCorrelation,
  type WorkflowRunEventForCorrelation
} from "../src/incidents/correlate-workflow-evidence.js";

// -----------------------------------------------------------------------------
// Fixtures
//
// Times are minutes relative to the incident start. An explicit window keeps
// these tests independent of the product's default.
// -----------------------------------------------------------------------------

const MINUTE = 60_000;
const WINDOW = 30;
const LOOKBACK = MAX_UNCONFIRMED_RUN_LOOKBACK_MS / MINUTE;

const incident = {
  id: 1,
  endpointId: 10,
  startedAt: new Date("2026-12-19T12:00:00.000Z")
};

const at = (minutes: number) =>
  new Date(incident.startedAt.getTime() + minutes * MINUTE);

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

let nextId = 100;

function mapping(
  overrides: Partial<WorkflowMappingForCorrelation> = {}
): WorkflowMappingForCorrelation {
  return {
    id: 20,
    endpointId: 10,
    installationRecordId: "installation-a",
    repositoryId: "900",
    repositoryFullName: "example/service",
    environment: "production",
    productionWorkflowId: "2001",
    createdAt: at(-10_000),
    retiredAt: null,
    ...overrides
  };
}

function runEvent(
  overrides: Partial<WorkflowRunEventForCorrelation> = {}
): WorkflowRunEventForCorrelation {
  return {
    id: nextId++,
    installationRecordId: "installation-a",
    repositoryId: "900",
    repositoryFullName: "example/service",
    runId: "5001",
    runAttempt: 1,
    // Persisted webhook summaries hold a JSON number.
    workflowId: 2001,
    workflowName: "Deploy",
    action: "in_progress",
    status: "in_progress",
    conclusion: null,
    runStartedAt: at(-10),
    runUpdatedAt: at(-10),
    headSha: SHA,
    branch: "main",
    triggeringEvent: "push",
    htmlUrl: "https://github.com/example/service/actions/runs/5001",
    ...overrides
  };
}

function completed(
  start: number,
  end: number | null,
  overrides: Partial<WorkflowRunEventForCorrelation> = {}
) {
  return runEvent({
    action: "completed",
    status: "completed",
    conclusion: "success",
    runStartedAt: at(start),
    runUpdatedAt: end === null ? null : at(end),
    ...overrides
  });
}

function deployment(
  overrides: Partial<DeploymentEventForCorrelation> = {}
): DeploymentEventForCorrelation {
  return {
    id: nextId++,
    installationRecordId: "installation-a",
    repositoryId: "900",
    deploymentId: "7001",
    deploymentCreatedAt: at(-8),
    environment: "production",
    commitSha: SHA,
    workflowRunId: "5001",
    workflowRunAttempt: 1,
    ...overrides
  };
}

function push(
  overrides: Partial<PushEventForCorrelation> = {}
): PushEventForCorrelation {
  return {
    id: nextId++,
    installationRecordId: "installation-a",
    repositoryId: "900",
    ref: "refs/heads/main",
    commitSha: SHA,
    ...overrides
  };
}

function evaluate(
  workflowRunEvents: WorkflowRunEventForCorrelation[],
  rest: Partial<
    Parameters<typeof correlateWorkflowEvidence>[0]
  > = {}
) {
  return correlateWorkflowEvidence({
    incident,
    mappings: [mapping()],
    workflowRunEvents,
    deploymentEvents: [],
    pushEvents: [],
    windowMs: WINDOW * MINUTE,
    ...rest
  });
}

function permutations<T>(items: T[]): T[][] {
  return items.length < 2
    ? [items]
    : items.flatMap((item, index) =>
        permutations(items.filter((_, i) => i !== index)).map(
          (tail) => [item, ...tail]
        )
      );
}

const observed = (runId = "5001", runAttempt = 1) => ({
  outcome: "run_observed",
  runId,
  runAttempt
});

const noEligibleRun = {
  outcome: "unmatched",
  reason: "no_eligible_production_run"
};

// -----------------------------------------------------------------------------
// Workflow identity
// -----------------------------------------------------------------------------

describe("GitHub numeric ID normalization", () => {
  it.each([
    [2001, "2001"],
    [Number.MAX_SAFE_INTEGER, "9007199254740991"],
    ["2001", "2001"],
    ["9".repeat(30), "9".repeat(30)]
  ])("accepts %j", (value, expected) => {
    expect(normalizeGithubNumericId(value)).toBe(expected);
  });

  it.each([
    0, -1, 1.5, NaN, Infinity, 2 ** 53,
    "", "0", "02001", " 2001", "2e3", "9".repeat(31),
    null, undefined, true, {}
  ])("rejects %j", (value) => {
    expect(normalizeGithubNumericId(value)).toBeNull();
  });
});

describe("Workflow identity", () => {
  it.each([2001, "2001"])(
    "matches the persisted text ID with event ID %j",
    (workflowId) => {
      const result = evaluate([completed(-10, -5, { workflowId })]);

      expect(result.association).toEqual(observed());
      expect(result.runs[0]?.workflowId).toBe("2001");
    }
  );

  it("does not round text IDs that a number cannot represent", () => {
    // Both become 9007199254740992 if converted to numbers.
    const result = evaluate(
      [completed(-10, -5, { workflowId: "9007199254740993" })],
      {
        mappings: [
          mapping({ productionWorkflowId: "9007199254740992" })
        ]
      }
    );

    expect(result.association).toEqual(noEligibleRun);
  });

  it("ignores another workflow at the same time with the same name", () => {
    expect(
      evaluate([completed(-10, -5, { workflowId: 2002 })])
    ).toMatchObject({
      association: noEligibleRun,
      runs: [],
      excluded: []
    });
  });
});

// -----------------------------------------------------------------------------
// Association is independent of success and causation
// -----------------------------------------------------------------------------

describe("Association", () => {
  it.each([
    "success", "failure", "cancelled", "timed_out"
  ])("observes a single run that concluded with %s", (conclusion) => {
    const result = evaluate([completed(-10, -5, { conclusion })]);

    expect(result).toMatchObject({
      ruleVersion: "workflow-evidence-v1",
      causation: "not_established",
      association: observed(),
      runs: [
        {
          mappingId: 20,
          stateAtIncident: "completed",
          conclusionAtIncident: conclusion,
          windowOverlap: "confirmed",
          conflicts: []
        }
      ]
    });
  });

  it("does not infer a deployment from a successful run", () => {
    expect(
      evaluate([completed(-10, -5)]).runs[0]?.deployments
    ).toEqual([]);
  });

  it("observes a run without assuming that it is still going", () => {
    expect(evaluate([runEvent()])).toMatchObject({
      association: observed(),
      runs: [
        {
          stateAtIncident: "unconfirmed",
          completionEvidence: "unconfirmed",
          conclusionAtIncident: null,
          latestPhase: "in_progress",
          completedAt: null
        }
      ]
    });
  });

  it("reports several eligible runs as ambiguous", () => {
    const result = evaluate([
      completed(-20, -15, { runId: "5001", conclusion: "failure" }),
      completed(-10, -5, { runId: "5002" })
    ]);

    expect(result.association).toEqual({
      outcome: "ambiguous",
      reason: "multiple_eligible_runs"
    });

    expect(result.runs.map((run) => run.runId)).toEqual([
      "5001",
      "5002"
    ]);
  });

  it("uses the shared default window", () => {
    expect(
      correlateWorkflowEvidence({
        incident,
        mappings: [],
        workflowRunEvents: [],
        deploymentEvents: [],
        pushEvents: []
      }).correlationWindowMs
    ).toBe(DEFAULT_CORRELATION_WINDOW_MS);
  });

  it.each([0, 1.5, 24 * 60 * MINUTE + 1])(
    "rejects a window of %d ms",
    (windowMs) => {
      expect(() => evaluate([], { windowMs })).toThrow(RangeError);
    }
  );

  it("rejects invalid incident and mapping timestamps", () => {
    const invalid = new Date(NaN);

    expect(() =>
      evaluate([], {
        incident: { ...incident, startedAt: invalid }
      })
    ).toThrow(TypeError);

    for (const overrides of [
      { createdAt: invalid },
      { retiredAt: invalid },
      { createdAt: at(-5), retiredAt: at(-6) }
    ]) {
      expect(() =>
        evaluate([], { mappings: [mapping(overrides)] })
      ).toThrow(TypeError);
    }
  });
});

// -----------------------------------------------------------------------------
// Strength of the association
// -----------------------------------------------------------------------------

describe("Association strength", () => {
  const commitOnly = {
    workflowRunId: null,
    workflowRunAttempt: null
  };

  const associationFor = (
    deploymentOverrides: Partial<DeploymentEventForCorrelation>,
    runOverrides: Partial<WorkflowRunEventForCorrelation> = {}
  ) =>
    evaluate([completed(-10, -5, runOverrides)], {
      deploymentEvents: [deployment(deploymentOverrides)]
    }).association;

  it("separates an exact deployment link from a shared commit", () => {
    const identity = {
      runId: "5001",
      runAttempt: 1,
      deploymentIds: ["7001"]
    };

    expect(associationFor({})).toEqual({
      outcome: "deployment_linked",
      ...identity
    });

    expect(associationFor(commitOnly)).toEqual({
      outcome: "commit_associated",
      ...identity
    });
  });

  it("names only the exact deployments when both kinds exist", () => {
    const result = evaluate([completed(-10, -5)], {
      deploymentEvents: [
        deployment({ deploymentId: "7001" }),
        deployment({ deploymentId: "7002", ...commitOnly })
      ]
    });

    expect(result.association).toMatchObject({
      outcome: "deployment_linked",
      deploymentIds: ["7001"]
    });

    expect(result.runs[0]?.deployments).toHaveLength(2);
  });

  it.each([
    ["to another environment", { environment: "staging" }],
    ["created after the incident", { deploymentCreatedAt: at(1) }],
    ["created before the run", { deploymentCreatedAt: at(-11) }],
    ["without a creation time", { deploymentCreatedAt: null }]
  ])(
    "shows a linked deployment %s without relying on it",
    (_label, overrides) => {
      const result = evaluate([completed(-10, -5)], {
        deploymentEvents: [deployment(overrides)]
      });

      expect(result.association).toEqual(observed());
      expect(result.runs[0]?.deployments).toHaveLength(1);
    }
  );

  it("does not treat a link as proof of success", () => {
    const result = evaluate(
      [completed(-10, -5, { conclusion: "failure" })],
      { deploymentEvents: [deployment()] }
    );

    expect(result).toMatchObject({
      causation: "not_established",
      association: { outcome: "deployment_linked" },
      runs: [{ conclusionAtIncident: "failure" }]
    });
  });

  describe("with a skipped run", () => {
    const skipped = (runId = "5001") =>
      completed(-9, -9, { runId, conclusion: "skipped" });

    it("shows it without associating it, even by commit", () => {
      expect(
        evaluate([skipped()], {
          deploymentEvents: [deployment(commitOnly)]
        })
      ).toMatchObject({
        association: noEligibleRun,
        runs: [
          {
            conclusionAtIncident: "skipped",
            associationExclusion: "workflow_run_skipped",
            conflicts: [],
            deployments: []
          }
        ]
      });
    });

    it("does not let it compete with the run that deployed", () => {
      expect(
        evaluate([completed(-10, -5), skipped("5002")], {
          deploymentEvents: [deployment()]
        })
      ).toMatchObject({
        association: { outcome: "deployment_linked", runId: "5001" },
        runs: [{ runId: "5001" }, { runId: "5002" }]
      });
    });

    it("keeps and flags an explicit deployment link to it", () => {
      const conflicting = {
        outcome: "ambiguous",
        reason: "conflicting_evidence"
      };

      const result = evaluate([skipped()], {
        deploymentEvents: [deployment()]
      });

      expect(result).toMatchObject({
        association: conflicting,
        excluded: [],
        runs: [
          {
            associationExclusion: "workflow_run_skipped",
            conflicts: ["deployment_linked_to_skipped_run"],
            deployments: [
              { deploymentId: "7001", basis: "workflow_run_id" }
            ]
          }
        ]
      });

      // It may have run after all, so another run is not singled out.
      expect(
        evaluate([completed(-10, -5), skipped("5002")], {
          deploymentEvents: [deployment({ workflowRunId: "5002" })]
        }).association
      ).toEqual(conflicting);
    });
  });

  describe("with a run started by another workflow", () => {
    const chained = (runId = "5001") =>
      completed(-10, -5, { runId, triggeringEvent: "workflow_run" });

    it("keeps its links but does not assert its origin", () => {
      expect(
        evaluate([chained()], { deploymentEvents: [deployment()] })
      ).toMatchObject({
        association: {
          outcome: "insufficient_evidence",
          reason: "unverified_upstream_origin"
        },
        runs: [
          {
            triggeringEvent: "workflow_run",
            trigger: "upstream_workflow",
            associationExclusion: "unverified_upstream_origin",
            deployments: [{ basis: "workflow_run_id" }]
          }
        ]
      });
    });

    it("never calls a push of its commit the trigger", () => {
      expect(
        evaluate([chained()], { pushEvents: [push()] }).runs[0]?.push
          .status
      ).toBe("same_commit");
    });

    it("still counts as a possible second production run", () => {
      expect(
        evaluate([completed(-10, -5), chained("5002")]).association
      ).toEqual({
        outcome: "ambiguous",
        reason: "multiple_eligible_runs"
      });
    });
  });

  it.each([
    "pull_request",
    "pull_request_target",
    "pull_request_review",
    "pull_request_review_comment"
  ])("shows a %s run and its link without association", (event) => {
    const result = evaluate(
      [completed(-10, -5, { triggeringEvent: event })],
      { deploymentEvents: [deployment()] }
    );

    expect(result).toMatchObject({
      association: noEligibleRun,
      runs: [
        {
          triggeringEvent: event,
          trigger: "pull_request",
          associationExclusion: "pull_request_trigger",
          deployments: [{ basis: "workflow_run_id" }]
        }
      ]
    });
  });

  it("does not let pull request runs make a production run ambiguous", () => {
    const pullRequest = { triggeringEvent: "pull_request" };

    expect(
      evaluate([
        completed(-10, -5),
        completed(-10, -5, { runId: "5002", ...pullRequest }),
        // Unconfirmed, and conflicted.
        runEvent({
          runId: "5003",
          runStartedAt: at(-90),
          ...pullRequest
        }),
        completed(-10, -60, { runId: "5004", ...pullRequest })
      ])
    ).toMatchObject({
      association: observed(),
      runs: [{}, {}, {}, {}]
    });
  });

  it.each([
    ["push", "push"],
    ["workflow_dispatch", "manual"],
    ["schedule", "other"],
    [null, "unknown"]
  ])("keeps the %s trigger distinguishable", (event, trigger) => {
    expect(
      evaluate([completed(-10, -5, { triggeringEvent: event })])
    ).toMatchObject({
      association: observed(),
      runs: [
        { triggeringEvent: event, trigger, associationExclusion: null }
      ]
    });
  });

  it.each(["workflowRuns", "deployments", "pushes"])(
    "never gives a definite result when %s were truncated",
    (kind) => {
      const truncation = { [kind]: true };

      const truncated = {
        association: {
          outcome: "insufficient_evidence",
          reason: "evidence_truncated"
        },
        truncation
      };

      expect(
        evaluate([completed(-10, -5)], {
          truncation,
          deploymentEvents: [deployment()]
        })
      ).toMatchObject(truncated);

      expect(evaluate([], { truncation })).toMatchObject(truncated);

      expect(
        evaluate(
          [completed(-10, -5), completed(-9, -4, { runId: "5002" })],
          { truncation }
        ).association.outcome
      ).toBe("ambiguous");
    }
  );
});

// -----------------------------------------------------------------------------
// Attempts and lifecycle
// -----------------------------------------------------------------------------

describe("Run attempts", () => {
  it("accepts a re-run that has no requested event", () => {
    expect(
      evaluate([
        runEvent({ runAttempt: 2 }),
        completed(-10, -5, { runAttempt: 2 })
      ]).association
    ).toEqual(observed("5001", 2));
  });

  it("accepts a completed event on its own", () => {
    expect(evaluate([completed(-10, -5)]).association).toEqual(
      observed()
    );
  });

  it("keeps attempts of one run separate", () => {
    const result = evaluate([
      completed(-20, -15, { runAttempt: 1, conclusion: "failure" }),
      completed(-10, -5, { runAttempt: 2 })
    ]);

    expect(result.association).toMatchObject({
      reason: "multiple_eligible_runs"
    });

    expect(result.runs).toMatchObject([
      { runAttempt: 1, conclusionAtIncident: "failure" },
      { runAttempt: 2, conclusionAtIncident: "success" }
    ]);
  });

  it("ignores an attempt that ended before the window", () => {
    expect(
      evaluate([
        completed(-60, -50, { runAttempt: 1, conclusion: "failure" }),
        completed(-10, -5, { runAttempt: 2 })
      ])
    ).toMatchObject({
      association: observed("5001", 2),
      runs: [{ runAttempt: 2 }]
    });
  });

  it("treats a superseded attempt as ended when its completion is missing", () => {
    // Attempt 1 ended before attempt 2 started, before the window.
    expect(
      evaluate([
        runEvent({ runAttempt: 1, runStartedAt: at(-60) }),
        completed(-40, -5, { runAttempt: 2 })
      ]).runs.map((run) => run.runAttempt)
    ).toEqual([2]);

    // Here both attempts are inside the window.
    expect(
      evaluate([
        runEvent({ runAttempt: 1, runStartedAt: at(-20) }),
        completed(-10, -5, { runAttempt: 2 })
      ]).runs[0]
    ).toMatchObject({
      runAttempt: 1,
      stateAtIncident: "unconfirmed",
      conclusionAtIncident: null
    });
  });

  it("does not hide a run behind a later attempt with an earlier start", () => {
    expect(
      evaluate([
        runEvent({ runAttempt: 1, runStartedAt: at(-10) }),
        completed(-60, -50, { runAttempt: 2 })
      ]).association
    ).toEqual(observed("5001", 1));
  });

  it("gives the same result for every delivery order and tied timestamps", () => {
    // requested and in_progress carry the same start time.
    const events = [
      runEvent({ action: "requested", status: "queued" }),
      runEvent(),
      completed(-10, -10),
      completed(-9, -5, { runId: "5002" })
    ];

    const expected = evaluate(events);

    expect(expected.runs[0]).toMatchObject({
      latestPhase: "completed",
      stateAtIncident: "completed",
      conflicts: []
    });

    for (const order of permutations(events)) {
      expect(evaluate(order)).toEqual(expected);

      // Row IDs follow delivery order, so vary them as well.
      const renumbered = evaluate(
        order.map((event, id) => ({ ...event, id }))
      );

      expect(renumbered.association).toEqual(expected.association);

      expect(
        renumbered.runs.map((run) => ({ ...run, eventIds: [] }))
      ).toEqual(
        expected.runs.map((run) => ({ ...run, eventIds: [] }))
      );
    }
  });

  it("does not mutate its input", () => {
    const events = [completed(-10, -5, { id: 2 }), runEvent({ id: 1 })];
    const before = structuredClone(events);

    evaluate(events);

    expect(events).toEqual(before);
  });
});

// -----------------------------------------------------------------------------
// Window overlap and state at the incident
// -----------------------------------------------------------------------------

describe("Default window", () => {
  const MS = 1 / MINUTE;

  // A run counts by when it was executing: from its start to its completion.
  it.each([
    ["completed 1 ms before the window", -20, -15 - MS, false],
    ["completed at the window start", -20, -15, true],
    ["completed 1 ms inside the window", -20, -15 + MS, true],
    ["started 1 ms before the incident", -MS, 5, true],
    ["started at the incident", 0, 5, true],
    ["started 1 ms after the incident", MS, 5, false]
  ])("handles a run that %s", (_label, start, end, included) => {
    const result = correlateWorkflowEvidence({
      incident,
      mappings: [mapping()],
      workflowRunEvents: [completed(start, end)],
      deploymentEvents: [],
      pushEvents: []
    });

    expect(result.correlationWindowMs).toBe(900_000);
    expect(result.association).toEqual(
      included ? observed() : noEligibleRun
    );
  });
});

describe("Window overlap", () => {
  it("includes a long run that was active at the incident", () => {
    expect(
      evaluate([completed(-300, 5, { conclusion: "failure" })])
    ).toMatchObject({
      association: observed(),
      runs: [
        {
          windowOverlap: "confirmed",
          stateAtIncident: "active",
          conclusionAtIncident: null,
          latestPhase: "completed",
          latestConclusion: "failure",
          completedAt: at(5)
        }
      ]
    });
  });

  it("needs no lookback limit when completion was observed", () => {
    expect(
      evaluate([completed(-LOOKBACK - WINDOW - 60, -5)]).association
    ).toEqual(observed());
  });

  it("lists a long run without completion as insufficient evidence", () => {
    expect(
      evaluate([runEvent({ runStartedAt: at(-90) })])
    ).toMatchObject({
      association: {
        outcome: "insufficient_evidence",
        reason: "run_completion_not_observed"
      },
      runs: [
        {
          windowOverlap: "unconfirmed",
          completionEvidence: "unconfirmed",
          stateAtIncident: "unconfirmed"
        }
      ]
    });
  });

  it("stays ambiguous when an unconfirmed run may have been concurrent", () => {
    expect(
      evaluate([
        runEvent({ runId: "5002", runStartedAt: at(-90) }),
        completed(-10, -5)
      ]).association
    ).toEqual({
      outcome: "ambiguous",
      reason: "unconfirmed_concurrent_run"
    });
  });

  it("limits how long a missing completion keeps a run relevant", () => {
    const limit = -WINDOW - LOOKBACK;

    expect(
      evaluate([runEvent({ runStartedAt: at(limit) })]).runs
    ).toHaveLength(1);

    expect(
      evaluate([runEvent({ runStartedAt: at(limit - 1) })]).runs
    ).toEqual([]);
  });

  it.each([
    ["ends exactly at the window start", -60, -WINDOW, true],
    ["ends just before the window", -60, -WINDOW - 0.001, false],
    ["starts exactly at the incident", 0, 5, true],
    ["starts just after the incident", 0.001, 5, false]
  ])("handles a run that %s", (_label, start, end, included) => {
    expect(evaluate([completed(start, end)]).runs).toHaveLength(
      included ? 1 : 0
    );
  });

  it("treats completion exactly at the incident as completed", () => {
    expect(
      evaluate([completed(-10, 0)]).runs[0]?.stateAtIncident
    ).toBe("completed");
  });

  it("reports an unconfirmed state when completion has no time", () => {
    expect(
      evaluate([completed(-10, null, { conclusion: "failure" })])
    ).toMatchObject({
      association: observed(),
      runs: [
        {
          stateAtIncident: "unconfirmed",
          conclusionAtIncident: null,
          latestConclusion: "failure"
        }
      ]
    });
  });
});

// -----------------------------------------------------------------------------
// Contradictory evidence
// -----------------------------------------------------------------------------

describe("Contradictory evidence", () => {
  const conflicting = {
    outcome: "ambiguous",
    reason: "conflicting_evidence"
  };

  it("flags an impossible completion time instead of hiding the run", () => {
    // The completion is before both the start and the window.
    expect(evaluate([completed(-10, -60)])).toMatchObject({
      association: conflicting,
      runs: [
        {
          completedAt: null,
          stateAtIncident: "unconfirmed",
          conflicts: ["conflicting_run_metadata"]
        }
      ]
    });
  });

  it("prefers a possible completion time but keeps the conflict", () => {
    expect(
      evaluate([completed(-10, -60), completed(-10, -5)]).runs[0]
    ).toMatchObject({
      completedAt: at(-5),
      stateAtIncident: "completed",
      conflicts: ["conflicting_run_metadata"]
    });
  });

  it.each([
    ["both before the incident", -10, -6, -5, "completed"],
    ["both after the incident", -10, 5, 6, "active"]
  ])(
    "accepts differing completion times %s",
    (_label, start, first, second, stateAtIncident) => {
      expect(
        evaluate([completed(start, second), completed(start, first)])
      ).toMatchObject({
        association: observed(),
        runs: [
          { completedAt: at(first), stateAtIncident, conflicts: [] }
        ]
      });
    }
  );

  it.each([
    ["the incident", -10, -5, 5],
    ["the window start", -60, -40, -5]
  ])(
    "flags completion times on both sides of %s",
    (_label, start, first, second) => {
      expect(
        evaluate([completed(start, first), completed(start, second)])
      ).toMatchObject({
        association: conflicting,
        runs: [
          {
            stateAtIncident: "unconfirmed",
            conclusionAtIncident: null,
            conflicts: ["conflicting_completion_time"]
          }
        ]
      });
    }
  );

  it("flags a completion that contradicts the next attempt's start", () => {
    expect(
      evaluate([
        completed(-20, 5, { runAttempt: 1 }),
        completed(-10, -5, { runAttempt: 2 })
      ]).runs[0]
    ).toMatchObject({
      runAttempt: 1,
      stateAtIncident: "unconfirmed",
      conflicts: ["conflicting_completion_time"]
    });
  });

  it("does not choose between contradictory conclusions", () => {
    expect(
      evaluate([
        completed(-10, -5),
        completed(-10, -5, { conclusion: "failure" })
      ])
    ).toMatchObject({
      association: conflicting,
      runs: [
        {
          latestConclusion: null,
          conclusionAtIncident: null,
          conflicts: ["conflicting_conclusion"]
        }
      ]
    });
  });

  it.each([
    { headSha: OTHER_SHA },
    { branch: "release" },
    { triggeringEvent: "schedule" },
    { workflowId: 2002 },
    { runStartedAt: at(1) }
  ])("flags inconsistent run metadata %j", (overrides) => {
    expect(
      evaluate([runEvent(overrides), runEvent()])
    ).toMatchObject({
      association: conflicting,
      runs: [{ conflicts: ["conflicting_run_metadata"] }]
    });
  });
});

// -----------------------------------------------------------------------------
// Incomplete evidence
// -----------------------------------------------------------------------------

describe("Incomplete run evidence", () => {
  const insufficient = {
    outcome: "insufficient_evidence",
    reason: "incomplete_run_evidence"
  };

  it.each([
    { runAttempt: null },
    { runAttempt: 0 },
    { runId: null },
    { runId: "invalid" },
    { workflowId: null },
    { workflowId: 2 ** 53 },
    { runStartedAt: null }
  ])("reports a run in the window with %j", (overrides) => {
    const event = completed(-10, -5, overrides);

    expect(evaluate([event])).toMatchObject({
      association: insufficient,
      runs: [],
      excluded: [
        {
          evidence: "workflow_run",
          reason: "incomplete_run_evidence",
          eventCount: 1,
          eventIds: [event.id]
        }
      ]
    });
  });

  it.each([
    completed(-60, -50, { runAttempt: null }),
    completed(-60, -50, { runStartedAt: null }),
    completed(-60, -50, { workflowId: null }),
    runEvent({
      runAttempt: null,
      runStartedAt: at(-WINDOW - LOOKBACK - 1)
    }),
    completed(5, 10, { runAttempt: null }),
    completed(0, LOOKBACK + 1, { runStartedAt: null })
  ])("ignores an incomplete event outside the window (%#)", (event) => {
    expect(evaluate([event])).toMatchObject({
      association: noEligibleRun,
      excluded: []
    });
  });

  const unidentifiedRun = {
    outcome: "ambiguous",
    reason: "unidentified_concurrent_run"
  };

  it.each([
    { runAttempt: null },
    { runId: null },
    { workflowId: null },
    { runStartedAt: null },
    // It may have ended before the window.
    { runAttempt: null, runStartedAt: at(-90), action: "in_progress", status: "in_progress" },
    // It may have started after the incident.
    { runStartedAt: null, runUpdatedAt: at(5) }
  ])(
    "does not single out a run beside another with %j",
    (overrides) => {
      const other = completed(-9, -4, { runId: "5002", ...overrides });

      for (const deploymentEvents of [[], [deployment()]]) {
        expect(
          evaluate([completed(-10, -5), other], { deploymentEvents })
        ).toMatchObject({
          association: unidentifiedRun,
          runs: [{ runId: "5001" }],
          excluded: [{ eventIds: [other.id] }]
        });
      }
    }
  );

  it("does not let an event of the same attempt block it", () => {
    for (const event of [
      runEvent({ runAttempt: null }),
      completed(-10, -5, { runAttempt: null }),
      completed(-10, -5, { runAttempt: null, runStartedAt: null })
    ]) {
      expect(
        evaluate([completed(-10, -5), event]).association
      ).toEqual(observed());
    }
  });

  it("treats a different start or attempt of the same run as another", () => {
    for (const event of [
      completed(-4, -2, { runAttempt: null }),
      completed(-4, -2, { runAttempt: 2, workflowId: null })
    ]) {
      expect(
        evaluate([completed(-10, -5), event]).association
      ).toEqual(unidentifiedRun);
    }
  });

  it.each([
    { triggeringEvent: "pull_request" },
    { conclusion: "skipped" },
    { workflowId: 2002 }
  ])("is not blocked by an incomplete run with %j", (overrides) => {
    const event = completed(-9, -4, {
      runId: "5002",
      runAttempt: null,
      ...overrides
    });

    expect(
      evaluate([completed(-10, -5), event]).association
    ).toEqual(observed());

    expect(evaluate([event]).association).toEqual(noEligibleRun);
  });

  it("ignores an incomplete run of a version not active at its start", () => {
    expect(
      evaluate(
        [
          completed(-10, -5),
          completed(-9, -4, {
            runId: "5002",
            runAttempt: null,
            workflowId: 2002
          })
        ],
        {
          mappings: [
            mapping({
              id: 19,
              productionWorkflowId: "2002",
              createdAt: at(-20_000),
              retiredAt: at(-10_000)
            }),
            mapping()
          ]
        }
      ).association
    ).toEqual(observed());
  });

  it.each([
    [runEvent({ runAttempt: null, runStartedAt: at(-90) }), unidentifiedRun],
    [completed(0, 5, { runStartedAt: null }), unidentifiedRun],
    // Without any time it would otherwise affect every incident.
    [
      runEvent({ runStartedAt: null, runUpdatedAt: null }),
      observed("5002")
    ]
  ])(
    "reports an event it cannot place in the window (%#)",
    (event, besideAnotherRun) => {
      expect(evaluate([event])).toMatchObject({
        association: noEligibleRun,
        excluded: [
          {
            reason: "run_timing_not_established",
            eventIds: [event.id]
          }
        ]
      });

      expect(
        evaluate([event, completed(-10, -5, { runId: "5002" })])
          .association
      ).toEqual(besideAnotherRun);
    }
  );

  it("fills gaps from other events of the same attempt", () => {
    expect(
      evaluate([
        runEvent({ workflowId: null }),
        completed(-10, -5, { runStartedAt: null })
      ]).association
    ).toEqual(observed());
  });

  it("ignores incomplete events of other workflows", () => {
    expect(
      evaluate([
        completed(-10, -5, { runAttempt: null, workflowId: 2002 })
      ]).excluded
    ).toEqual([]);
  });
});

// -----------------------------------------------------------------------------
// Mapping history
// -----------------------------------------------------------------------------

describe("Mapping history", () => {
  // The selected workflow changes ten minutes before the incident.
  const history = [
    mapping({ id: 20, retiredAt: at(-10) }),
    mapping({
      id: 21,
      productionWorkflowId: "2002",
      createdAt: at(-10)
    })
  ];

  it.each([
    [2001, -11, 20],
    [2002, -10, 21]
  ])(
    "attributes workflow %d started at %d to mapping %d",
    (workflowId, start, mappingId) => {
      expect(
        evaluate([completed(start, -5, { workflowId })], {
          mappings: history
        })
      ).toMatchObject({
        association: observed(),
        runs: [{ mappingId }]
      });
    }
  );

  it.each([
    [2001, -10],
    [2002, -10.001]
  ])(
    "excludes workflow %d started at %d under the other version",
    (workflowId, start) => {
      expect(
        evaluate([completed(start, -5, { workflowId })], {
          mappings: history
        })
      ).toMatchObject({
        association: noEligibleRun,
        excluded: [{ reason: "workflow_not_selected_at_run_start" }]
      });
    }
  );

  it("maps each attempt by its own start", () => {
    const result = evaluate(
      [
        completed(-20, -15, { runAttempt: 1 }),
        completed(-5, -2, { runAttempt: 2 })
      ],
      { mappings: history }
    );

    // Workflow 2001 was no longer selected when attempt 2 started.
    expect(result.association).toEqual(observed("5001", 1));

    expect(result.excluded).toMatchObject([
      { reason: "workflow_not_selected_at_run_start" }
    ]);
  });

  it("does not apply a later selection to a legacy mapping's runs", () => {
    expect(
      evaluate([completed(-20, -15)], {
        mappings: [
          mapping({ productionWorkflowId: null, retiredAt: at(-10) }),
          mapping({ id: 21, createdAt: at(-10) })
        ]
      }).excluded
    ).toMatchObject([
      { reason: "workflow_not_selected_at_run_start" }
    ]);
  });

  it("excludes runs from gaps in the mapping history", () => {
    expect(
      evaluate([completed(-10, -5)], {
        mappings: [mapping({ createdAt: at(-8) })]
      }).excluded
    ).toMatchObject([{ reason: "no_active_mapping_at_run_start" }]);
  });

  it("flags overlapping mapping versions", () => {
    expect(
      evaluate([completed(-10, -5)], {
        mappings: [mapping(), mapping({ id: 21 })]
      })
    ).toMatchObject({
      association: { reason: "conflicting_evidence" },
      runs: [
        {
          mappingId: null,
          conflicts: ["overlapping_mapping_history"]
        }
      ]
    });
  });

  it("flags start times that select different mapping versions", () => {
    expect(
      evaluate(
        [
          runEvent({ runStartedAt: at(-11) }),
          runEvent({ runStartedAt: at(-9) })
        ],
        { mappings: history }
      ).runs
    ).toMatchObject([
      { mappingId: null, conflicts: ["conflicting_mapping_version"] }
    ]);
  });

  it("does not list a conflicted run that no applicable version selected", () => {
    expect(
      evaluate(
        [
          runEvent({ runStartedAt: at(-11) }),
          runEvent({ runStartedAt: at(-9) })
        ],
        {
          mappings: [
            mapping({ id: 19, retiredAt: at(-100) }),
            mapping({
              id: 20,
              productionWorkflowId: "2003",
              createdAt: at(-100),
              retiredAt: at(-10)
            }),
            mapping({
              id: 21,
              productionWorkflowId: "2002",
              createdAt: at(-10)
            })
          ]
        }
      )
    ).toMatchObject({
      association: noEligibleRun,
      runs: [],
      excluded: [{ reason: "workflow_not_selected_at_run_start" }]
    });
  });

  it.each([
    ["no_deployment_mapping", []],
    ["no_deployment_mapping", [mapping({ endpointId: 11 })]],
    [
      "no_verified_deployment_mapping",
      [mapping({ installationRecordId: null })]
    ],
    [
      "no_production_workflow_configured",
      [mapping({ productionWorkflowId: null })]
    ]
  ])("returns unmatched with %s", (reason, mappings) => {
    expect(
      evaluate([completed(-10, -5)], { mappings }).association
    ).toEqual({ outcome: "unmatched", reason });
  });
});

// -----------------------------------------------------------------------------
// Provenance
// -----------------------------------------------------------------------------

describe("Provenance", () => {
  it("counts unverified events without exposing their IDs", () => {
    expect(
      evaluate([
        completed(-10, -5, { installationRecordId: null }),
        completed(-10, -5, {
          installationRecordId: null,
          runAttempt: null
        })
      ])
    ).toMatchObject({
      // Not "unmatched": a run may have happened.
      association: {
        outcome: "insufficient_evidence",
        reason: "unverified_provenance"
      },
      runs: [],
      excluded: [
        {
          reason: "unverified_provenance",
          eventCount: 2,
          eventIds: []
        }
      ]
    });
  });

  it.each([
    { triggeringEvent: "pull_request" },
    { conclusion: "skipped" },
    { workflowId: 2002 },
    { runStartedAt: at(-90), runUpdatedAt: at(-80) }
  ])("draws nothing from an unverified run with %j", (overrides) => {
    expect(
      evaluate([
        completed(-10, -5, { installationRecordId: null, ...overrides })
      ]).association
    ).toEqual(noEligibleRun);
  });

  it("does not let unverified events affect a verified run", () => {
    expect(
      evaluate([
        completed(-10, -5),
        completed(-9, -4, { runId: "5002", installationRecordId: null })
      ]).association
    ).toEqual(observed());
  });

  it("never combines unverified events with a verified attempt", () => {
    expect(
      evaluate([
        runEvent(),
        completed(-10, -5, { installationRecordId: null })
      ]).runs
    ).toMatchObject([
      { latestPhase: "in_progress", stateAtIncident: "unconfirmed" }
    ]);
  });

  it.each([
    { installationRecordId: "installation-foreign" },
    { repositoryId: "901" }
  ])("ignores events outside the mapping history %j", (overrides) => {
    expect(
      evaluate([completed(-10, -5, overrides)], {
        deploymentEvents: [deployment(overrides)],
        pushEvents: [push(overrides)]
      })
    ).toMatchObject({
      association: noEligibleRun,
      runs: [],
      excluded: []
    });
  });

  it("excludes a run from an earlier version's installation", () => {
    expect(
      evaluate([completed(-10, -5)], {
        mappings: [
          mapping({ retiredAt: at(-20) }),
          mapping({
            id: 21,
            installationRecordId: "installation-b",
            createdAt: at(-20)
          })
        ]
      }).excluded
    ).toMatchObject([
      { reason: "installation_or_repository_mismatch" }
    ]);
  });
});

// -----------------------------------------------------------------------------
// Deployment links
// -----------------------------------------------------------------------------

describe("Deployment links", () => {
  const linksFor = (
    deploymentEvents: DeploymentEventForCorrelation[],
    runEvents = [completed(-10, -5)]
  ) => evaluate(runEvents, { deploymentEvents });

  it("links by run ID and attempt, merging lifecycle events", () => {
    const events = [deployment(), deployment()];

    expect(linksFor(events).runs[0]?.deployments).toEqual([
      {
        deploymentId: "7001",
        basis: "workflow_run_id",
        eventIds: events.map((event) => event.id),
        createdAt: at(-8),
        environment: "production",
        matchesMappedEnvironment: true,
        matchesRunCommit: true,
        sameMappingVersion: true
      }
    ]);
  });

  it("links a re-run's deployment only to that attempt", () => {
    const result = linksFor(
      [deployment({ workflowRunAttempt: 2 })],
      [
        completed(-20, -15, { runAttempt: 1 }),
        completed(-10, -5, { runAttempt: 2 })
      ]
    );

    expect(
      result.runs.map((run) => run.deployments.length)
    ).toEqual([0, 1]);
  });

  it("falls back to the weaker commit link without a run ID", () => {
    expect(
      linksFor([
        deployment({ workflowRunId: null, workflowRunAttempt: null })
      ]).runs[0]?.deployments
    ).toMatchObject([{ basis: "same_commit" }]);
  });

  it("does not use the commit when GitHub names another run", () => {
    expect(
      linksFor([deployment({ workflowRunId: "5999" })]).runs[0]
        ?.deployments
    ).toEqual([]);
  });

  it("does not link a different commit created during the run", () => {
    expect(
      linksFor([
        deployment({
          workflowRunId: null,
          workflowRunAttempt: null,
          commitSha: OTHER_SHA
        })
      ]).runs[0]?.deployments
    ).toEqual([]);
  });

  it.each([
    [
      "incomplete_deployment_link",
      [deployment({ workflowRunAttempt: null })]
    ],
    [
      "unverified_provenance",
      [deployment({ installationRecordId: null })]
    ]
  ])("excludes a deployment with %s", (reason, events) => {
    const result = linksFor(events);

    expect(result.association).toEqual(observed());
    expect(result.runs[0]?.deployments).toEqual([]);

    expect(result.excluded).toMatchObject([
      { evidence: "deployment", reason }
    ]);
  });

  it.each([
    [{}, { workflowRunId: "5999" }],
    [{}, { workflowRunAttempt: 2 }],
    [{}, { commitSha: OTHER_SHA }],
    [{}, { deploymentCreatedAt: at(-7) }],
    [{}, { environment: "staging" }],
    // One event refers to the run only by commit.
    [
      { workflowRunId: null, workflowRunAttempt: null },
      { workflowRunId: "5999", commitSha: OTHER_SHA }
    ]
  ])("is ambiguous when deployment events disagree (%#)", (first, second) => {
    const events = [deployment(first), deployment(second)];

    for (const order of permutations(events)) {
      // Another, consistent deployment does not settle it.
      for (const others of [[], [deployment({ deploymentId: "7002" })]]) {
        const result = linksFor([...order, ...others]);

        expect(result).toMatchObject({
          association: {
            outcome: "ambiguous",
            reason: "conflicting_evidence"
          },
          runs: [{ conflicts: ["conflicting_deployment_link"] }],
          excluded: [
            {
              evidence: "deployment",
              reason: "conflicting_deployment_link",
              eventIds: events.map((event) => event.id)
            }
          ]
        });

        expect(result.runs[0]?.deployments).toHaveLength(others.length);
      }
    }
  });

  it("ignores contradictions that do not involve the run", () => {
    expect(
      linksFor([
        deployment({ workflowRunId: "5998" }),
        deployment({ workflowRunId: "5999" })
      ])
    ).toMatchObject({
      association: observed(),
      runs: [{ conflicts: [] }],
      excluded: []
    });
  });

  it("shows when the deployed commit is not the run's", () => {
    const matches = (commitSha: string | null) =>
      linksFor([deployment({ commitSha })]).runs[0]?.deployments[0]
        ?.matchesRunCommit;

    expect([SHA, OTHER_SHA, null].map(matches)).toEqual([
      true,
      false,
      null
    ]);
  });

  it("shows when a linked deployment targets another environment", () => {
    expect(
      linksFor([deployment({ environment: "staging" })]).runs[0]
        ?.deployments
    ).toMatchObject([
      { environment: "staging", matchesMappedEnvironment: false }
    ]);
  });

  it("crosses mapping versions only with an exact run link", () => {
    const mappings = [
      mapping({ retiredAt: at(-9) }),
      mapping({ id: 21, createdAt: at(-9) })
    ];

    const linked = (overrides = {}) =>
      evaluate([completed(-10, -5)], {
        mappings,
        deploymentEvents: [deployment(overrides)]
      }).runs[0]?.deployments;

    expect(linked()).toMatchObject([{ sameMappingVersion: false }]);

    expect(
      linked({ workflowRunId: null, workflowRunAttempt: null })
    ).toEqual([]);
  });
});

// -----------------------------------------------------------------------------
// Push links
// -----------------------------------------------------------------------------

describe("Push links", () => {
  const pushFor = (
    pushEvents: PushEventForCorrelation[],
    overrides: Partial<WorkflowRunEventForCorrelation> = {}
  ) =>
    evaluate([completed(-10, -5, overrides)], { pushEvents })
      .runs[0]?.push;

  it.each([
    ["main", "refs/heads/main"],
    ["v1.0.0", "refs/tags/v1.0.0"]
  ])("links the push that triggered a run on %s", (branch, ref) => {
    const event = push({ ref });

    expect(pushFor([event], { branch })).toEqual({
      status: "triggering_push",
      links: [{ eventId: event.id, basis: "triggering_push", ref }]
    });
  });

  it.each([
    [{ triggeringEvent: "workflow_dispatch" }, {}],
    [{ triggeringEvent: "pull_request" }, {}],
    [{}, { ref: "refs/heads/release" }]
  ])(
    "uses the weaker link for run %j and push %j",
    (runOverrides, pushOverrides) => {
      expect(
        pushFor([push(pushOverrides)], runOverrides)
      ).toMatchObject({
        status: "same_commit",
        links: [{ basis: "same_commit" }]
      });
    }
  );

  it("reports several triggering pushes as ambiguous", () => {
    expect(pushFor([push(), push()])).toMatchObject({
      status: "ambiguous",
      links: [{}, {}]
    });
  });

  it.each([
    { commitSha: OTHER_SHA },
    { commitSha: SHA.slice(0, 7) },
    { commitSha: null }
  ])("does not link a push with %j", (overrides) => {
    expect(pushFor([push(overrides)])).toEqual({
      status: "not_observed",
      links: []
    });
  });

  it.each([null, SHA.slice(0, 7), "0".repeat(40)])(
    "links no push when the run's commit is %j",
    (headSha) => {
      expect(
        pushFor([push({ commitSha: headSha })], { headSha })
      ).toEqual({ status: "commit_unavailable", links: [] });
    }
  );

  it("counts an unverified push without linking it", () => {
    expect(
      evaluate([completed(-10, -5)], {
        pushEvents: [push({ installationRecordId: null })]
      })
    ).toMatchObject({
      association: observed(),
      runs: [{ push: { status: "not_observed", links: [] } }],
      excluded: [
        {
          evidence: "push",
          reason: "unverified_provenance",
          eventCount: 1,
          eventIds: []
        }
      ]
    });
  });
});
