import { expect, it } from "vitest";

import { BEAT, Tape, type Phase } from "../src/paper/tape";

const record = () => {
  const phases: Phase[] = [];
  return { phases, tape: new Tape((phase) => phases.push(phase)) };
};

it("opens an incident after two failed checks, and closes it after two good ones", () => {
  const { phases, tape } = record();
  tape.step(BEAT * 20);
  expect(phases).toEqual([]);

  tape.deploy();
  tape.step(BEAT * 20);
  expect(phases).toEqual(["deployed", "failing", "open"]);

  tape.rollBack();
  tape.step(BEAT * 20);
  expect(phases.slice(3)).toEqual(["rolled-back", "recovering", "closed"]);
});

it("marks the deployment before the first failed check", () => {
  const { tape } = record();
  tape.deploy();
  tape.step(BEAT * 4);

  const [deployed, opened] = tape.marks;
  const failed = tape.checks.filter(({ healthy }) => !healthy);
  expect(deployed).toMatchObject({ text: "Deployed" });
  expect(opened).toMatchObject({ text: "Incident opened" });
  expect(deployed!.at).toBeLessThan(failed[0]!.at);
  expect(opened!.at).toBe(failed[1]!.at);
});

it("ignores what makes no sense yet, and does not grow for ever", () => {
  const { phases, tape } = record();
  tape.rollBack();
  tape.deploy();
  tape.deploy();
  expect(phases).toEqual(["deployed"]);

  const size = tape.samples.length;
  tape.step(300);
  expect(tape.samples.length).toBeLessThanOrEqual(size + 1);
  expect(tape.checks.length).toBeLessThan(40);
});
