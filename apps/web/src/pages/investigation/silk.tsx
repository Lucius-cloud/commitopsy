import clsx from "clsx";
import { useReducedMotion, useSpring, useTransform } from "motion/react";
import * as m from "motion/react-m";
import { useEffect } from "react";

import { byKeyboard } from "../../ui/by-keyboard";

/**
 * The thread between two pieces of evidence that GitHub links. It hangs loose,
 * and is pulled tight while one of its ends is selected.
 */
export function Silk({
  from,
  to,
  top,
  height,
  exact,
  tight
}: {
  /** Percent from the left. */
  from: number;
  to: number;
  top: string;
  height: string;
  /** Dashed when only the commit is the same. */
  exact: boolean;
  tight: boolean;
}) {
  const still = useReducedMotion();
  const pull = useSpring(tight ? 1 : 0, { stiffness: 620, damping: 24 });
  const path = useTransform(pull, (force) => hang(from, to, 1 - force));

  useEffect(() => {
    const next = tight ? 1 : 0;
    if (still || byKeyboard()) pull.jump(next);
    else pull.set(next);
  }, [pull, tight, still]);

  return (
    <svg
      viewBox="0 0 100 1"
      preserveAspectRatio="none"
      className="absolute inset-x-0 w-full overflow-visible fill-none stroke-trail"
      style={{ top, height }}
    >
      <m.path
        d={path}
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        strokeDasharray={exact ? undefined : "7 6"}
        className={clsx(tight ? "stroke-[3.5]" : "stroke-2")}
      />
    </svg>
  );
}

/** Straight without slack. With it, the thread bows out to the left. */
export function hang(from: number, to: number, slack: number): string {
  const wide = to - from;
  const mix = (tight: number, loose: number) =>
    (tight + (loose - tight) * slack).toFixed(3);

  return [
    `M${from} 0C${mix(from + wide / 3, from - 1.2)} ${mix(1 / 3, 0.35)}`,
    `${mix(from + (wide * 2) / 3, to - wide * 0.5 - 2.4)} ${mix(2 / 3, 0.9)}`,
    `${to} 1`
  ].join(" ");
}
