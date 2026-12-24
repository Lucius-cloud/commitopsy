import { describe, expect, it } from "vitest";

import { investigationSchema, type Investigation } from "../src/api/contracts";
import {
  buildAxis,
  buildConnectors,
  buildRows
} from "../src/pages/investigation/model";
import { evidenceStage, outageStage, signalStage } from "../src/stage/model";
import { at, check, incident, investigation, linkedDeployment, run } from "./fixtures";

const parse = (value: unknown): Investigation =>
  investigationSchema.parse({ investigation: value }).investigation;

const evidence = (value: Investigation) => {
  const rows = buildRows(value);
  const axis = buildAxis(value, Date.parse(at(5)));
  return evidenceStage(
    rows,
    buildConnectors(rows, axis),
    value.healthChecks,
    axis,
    value.incident.status === "open"
  );
};

describe("signals", () => {
  const window = { start: Date.parse(at(-10)), end: Date.parse(at(10)), live: true };

  it("places checks on the clock and leaves out older ones", () => {
    const { marks } = signalStage(
      [{ endpointId: 1, checks: [check(2, 0), check(1, -20)] }],
      [],
      window
    );
    expect(marks).toMatchObject([{ lane: 0, at: 0.5 }]);
  });

  it("lights an open outage up to now, and only for a shown endpoint", () => {
    const open = incident({ status: "open", startedAt: at(0), recoveredAt: null });
    const lanes = [{ endpointId: open.endpoint.id, checks: [] }];

    expect(signalStage(lanes, [open], window)).toMatchObject({
      bands: [{ lane: 0, from: 0.5, to: 1 }],
      alarm: true
    });
    expect(signalStage([], [open], window).bands).toEqual([]);
  });
});

describe("outages", () => {
  it("runs an open one off the edge without letting it set the scale", () => {
    const { beams } = outageStage(
      [
        incident({ status: "open", startedAt: at(0), recoveredAt: null }),
        incident({ status: "resolved", startedAt: at(0), recoveredAt: at(4) }),
        incident({ status: "resolved", startedAt: at(0), recoveredAt: at(2) })
      ],
      6
    );
    expect(beams[0]!.to).toBeGreaterThan(1);
    expect(beams[1]!.to).toBeCloseTo(0.85);
    expect(beams[2]!.to).toBeCloseTo(0.425);
  });
});

describe("evidence", () => {
  const withRuns = (runs: unknown[]) => {
    const value = investigation();
    Object.assign(value.workflowEvidence, { runs });
    return parse(value);
  };

  it("keeps a link by commit apart from one GitHub named", () => {
    const linked = (basis: string) =>
      evidence(
        withRuns([run({ deployments: [linkedDeployment({ basis })] })])
      ).links.map(({ exact }) => exact);

    expect(linked("workflow_run_id")).toEqual([true]);
    expect(linked("same_commit")).toEqual([false]);
  });

  it("doesn’t draw an end that wasn’t recorded", () => {
    const { beams } = evidence(
      withRuns([run({ completedAt: null, deployments: [] })])
    );
    expect(beams.some(({ open }) => open)).toBe(true);
  });

  it("never links anything to the failure", () => {
    const { links, failure } = evidence(parse(investigation()));
    expect(failure).not.toBeNull();
    expect(links.every(({ at }) => at < failure!)).toBe(true);
  });
});
