/*
 * The made-up service at the end of the road. The rule for incidents is the
 * real one: two failed checks in a row open one, two healthy ones close it.
 */

export type Phase =
  "deployed" | "failing" | "open" | "rolled-back" | "recovering" | "closed";

/** What follows by itself, after this many milliseconds. */
export const NEXT: Partial<Record<Phase, readonly [Phase, number]>> = {
  // As long as the cart is on its way.
  deployed: ["failing", 2450],
  failing: ["open", 1500],
  "rolled-back": ["recovering", 2450],
  recovering: ["closed", 1500]
};

/** What the button does. Nothing, while something is on its way. */
export const press = (phase: Phase): Phase =>
  phase === "open" ? "rolled-back" : phase === "closed" ? "deployed" : phase;
