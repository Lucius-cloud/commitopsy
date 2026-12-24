import clsx from "clsx";
import { useId } from "react";

// Horizontal positions only. Small screens get a narrower drawing instead of
// a scaled-down one, which would make its text unreadable.
const WIDE = {
  className: "hidden md:block",
  width: 640,
  nodes: [130, 204, 312],
  end: 392,
  firstCheck: 116,
  checkGap: 23,
  checks: 22,
  failingFrom: 16,
  notes: true
};

const NARROW: typeof WIDE = {
  className: "md:hidden",
  width: 344,
  nodes: [104, 142, 190],
  end: 226,
  firstCheck: 98,
  checkGap: 14,
  checks: 18,
  failingFrom: 11,
  notes: false
};

/**
 * Explains how Commitopsy draws evidence, using an invented incident.
 *
 * Solid means GitHub named the exact run. Dashed means only the commit
 * matches. No line ever reaches the failure.
 */
export function TrailDiagram() {
  return (
    <figure>
      <Drawing {...WIDE} />
      <Drawing {...NARROW} />
      <figcaption className="mt-2 text-sm text-ink-soft">
        An example trail. It stops where the evidence does.
      </figcaption>
    </figure>
  );
}

function Drawing(shape: typeof WIDE) {
  const id = useId();
  const [commit, run, deployment] = shape.nodes as [number, number, number];
  const failureX = shape.firstCheck + shape.failingFrom * shape.checkGap;

  // Along one lane, then down to the next.
  const step = (from: number, y: number, to: number) =>
    `M${from} ${y}H${to - 34}q14 0 14 14v36q0 14 14 14H${to}`;

  return (
    <svg
      viewBox={`0 0 ${shape.width} 264`}
      role="img"
      aria-labelledby={`${id}-title ${id}-description`}
      className={clsx("w-full", shape.className)}
      fill="none"
      strokeWidth="2.5"
      strokeLinecap="round"
    >
      <title id={`${id}-title`}>Example of an incident trail</title>
      <desc id={`${id}-description`}>
        A commit is linked to a workflow run by a dashed line because only the
        commit matches. The run is linked to a production deployment by a solid
        line because GitHub named that run. Health checks then start failing.
        The trail stops before the failure because the cause is not established.
      </desc>

      <g className="fill-ink-soft text-[15px]" stroke="none">
        <text x="0" y="41">Commit</text>
        <text x="0" y="105">Workflow</text>
        <text x="0" y="169">Deployment</text>
        <text x="0" y="249">Health</text>
      </g>

      <g className="trail-reveal">
        <path
          d={step(commit, 36, run)}
          className="stroke-trail"
          strokeDasharray="6 7"
          strokeLinecap="butt"
        />
        <path
          d={`${step(run, 100, deployment)}H${shape.end}`}
          className="stroke-trail"
        />
        <g className="fill-trail">
          <circle cx={commit} cy="36" r="6" />
          <circle cx={run} cy="100" r="6" />
          <circle cx={deployment} cy="164" r="6" />
        </g>
        {shape.notes ? (
          <g className="fill-ink text-[15px]" stroke="none">
            <text x={run - 8} y="41">same commit</text>
            <text x={deployment - 2} y="105">run named by GitHub</text>
          </g>
        ) : null}
        {Array.from({ length: shape.checks }, (_, index) => {
          const x = shape.firstCheck + index * shape.checkGap;

          return index < shape.failingFrom ? (
            <path key={x} d={`M${x} 236v16`} className="stroke-line-strong" />
          ) : (
            <path
              key={x}
              d={`m${x - 4.5} 239.5 9 9m0-9-9 9`}
              className="stroke-fail"
            />
          );
        })}
      </g>

      <path
        d={`M${failureX} 20v196`}
        className="stroke-fail"
        strokeWidth="1.5"
      />
      <g className="text-[15px]" stroke="none">
        <text x={failureX + 8} y="32" className="fill-fail font-semibold">
          First failure
        </text>
        <text x={failureX + 8} y="169" className="fill-ink">
          Cause not
        </text>
        <text x={failureX + 8} y="188" className="fill-ink">
          established
        </text>
      </g>
    </svg>
  );
}
