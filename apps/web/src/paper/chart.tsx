import clsx from "clsx";
import type { ReactNode } from "react";

export interface Reading {
  /** From the left of the drawing, in its own units. */
  x: number;
  /** From 0 to 1, or null when the check failed. */
  height: number | null;
}

/** Percent from the top of the paper. */
const BASE = 70;
const TOP = 12;
/** Without a height, the needle swings as far as it goes. */
const SWING = [
  [-0.3, BASE],
  [-0.2, 16],
  [-0.07, 92],
  [0.06, 10],
  [0.18, 86],
  [0.28, 44],
  [0.36, BASE]
] as const;

/**
 * What a needle draws for some checks: a peak for an answer, as tall as it was
 * slow, and a swing for a failure. Gaps without checks stay blank.
 */
function trace(readings: Reading[], apart: number, wide: number) {
  let healthy = "";
  let failed = "";
  const at = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(1)}`;

  for (const { x, height } of readings) {
    const from = at(x - apart / 2, BASE);
    const to = at(x + apart / 2, BASE);
    if (height === null) {
      failed += `M${from}L${SWING.map(([dx, y]) => at(x + dx * wide, y)).join("L")}L${to}`;
    } else {
      const peak = BASE - 8 - height * (BASE - 8 - TOP);
      healthy += `M${from}L${at(x - wide * 0.24, BASE)}L${at(x - wide * 0.04, peak)}L${at(x + wide * 0.14, BASE + 6)}L${at(x + wide * 0.26, BASE)}L${to}`;
    }
  }
  return { healthy, failed };
}

/** Paper from a chart recorder. It looks the same in any theme. */
export const ChartPaper = ({
  className,
  children
}: {
  className?: string;
  children?: ReactNode;
}) => (
  <span
    className={clsx("chart-paper relative block overflow-hidden", className)}
  >
    {children}
  </span>
);

export function Trace({
  readings,
  span,
  apart,
  wide,
  className
}: {
  readings: Reading[];
  /** The width of the drawing, in its own units. */
  span: number;
  /** Between two checks. */
  apart: number;
  /** One peak. */
  wide: number;
  className?: string;
}) {
  const { healthy, failed } = trace(readings, apart, wide);

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${span} 100`}
      preserveAspectRatio="none"
      className={clsx("size-full fill-none", className)}
      strokeLinejoin="round"
      strokeLinecap="round"
      strokeWidth="1.75"
    >
      <path
        d={healthy}
        className="stroke-ink"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={failed}
        className="stroke-fail"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
