import { useReducedMotion, useScroll, useTransform } from "motion/react";
import * as m from "motion/react-m";
import { useRef } from "react";

import { Teeth } from "../../ui/teeth";

/** Left, width and height of each building, and its lit windows. */
const BUILDINGS = [
  [0, 120, 96],
  [112, 84, 168],
  [204, 150, 72],
  [360, 96, 140],
  [470, 70, 210],
  [548, 170, 88],
  [726, 92, 156],
  [828, 130, 110],
  [970, 76, 190],
  [1054, 160, 78],
  [1222, 88, 148],
  [1318, 130, 100]
] as const;
const GROUND = 240;

/** The same windows every time. About one in three has somebody working late. */
const WINDOWS = BUILDINGS.flatMap(([left, width, height], building) =>
  Array.from({ length: Math.floor((width - 16) / 18) }, (_, column) =>
    Array.from({ length: Math.floor((height - 20) / 22) }, (_, floor) => ({
      x: left + 12 + column * 18,
      y: GROUND - height + 14 + floor * 22,
      roll: (building * 7 + column * 5 + floor * 11) % 9
    }))
  ).flat()
).filter(({ roll }) => roll < 3);

/**
 * The office window while the outage is being repaired. Scrolling takes it from
 * afternoon to night, and the night is where the line-up begins.
 */
export function Sunset() {
  const view = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: view,
    offset: ["start 0.75", "end 0.6"]
  });
  const time = useTransform(scrollYProgress, (at) => (still ? 1 : at));
  const sky = useTransform(
    time,
    [0, 0.4, 0.7, 1],
    ["#dbe0c4", "#f0bd62", "#d98a3d", "#1d4d3c"]
  );
  const sun = useTransform(time, [0, 0.9], ["8%", "104%"]);
  const early = useTransform(time, [0.5, 0.65], [0, 1]);
  const late = useTransform(time, [0.7, 0.85], [0, 1]);

  return (
    <section ref={view} aria-label="Later that Friday" className="relative">
      <m.div
        className="relative h-[clamp(26rem,78svh,42rem)] overflow-clip"
        style={{ backgroundColor: sky }}
      >
        <m.div aria-hidden className="absolute inset-0" style={{ y: sun }}>
          <div className="absolute top-0 right-[18%] size-32 rounded-full bg-paper md:size-44" />
        </m.div>
        <svg
          aria-hidden
          viewBox={`0 0 1440 ${GROUND}`}
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-x-0 -bottom-px h-60 w-full fill-night"
        >
          {BUILDINGS.map(([left, width, height]) => (
            <rect
              key={left}
              x={left}
              y={GROUND - height}
              width={width}
              height={height}
            />
          ))}
          <rect y={GROUND - 34} width="1440" height="34" />
          {[early, late].map((lit, shift) => (
            <m.g key={shift} className="fill-marker" style={{ opacity: lit }}>
              {WINDOWS.filter(({ roll }) => (roll === 0) === (shift === 0)).map(
                ({ x, y }) => (
                  <rect key={`${x}-${y}`} x={x} y={y} width="8" height="11" />
                )
              )}
            </m.g>
          ))}
        </svg>
        {/* The frame of the window, which stays where it is. */}
        <div aria-hidden className="absolute inset-0">
          <span className="absolute inset-y-0 left-1/2 w-3 -translate-x-1/2 bg-bar md:left-1/3" />
          <span className="absolute inset-y-0 left-2/3 hidden w-3 -translate-x-1/2 bg-bar md:block" />
          <span className="absolute inset-x-0 top-[38%] h-3 bg-bar" />
          <span className="absolute inset-x-0 bottom-0 h-4 bg-bar" />
        </div>
        <div className="relative mx-auto flex h-full max-w-7xl items-center px-4 md:px-8">
          {/* Somebody stuck this on the glass. */}
          <div className="relative w-72 -rotate-2 bg-paper px-6 py-6 text-print shadow-float md:w-88">
            <span
              aria-hidden
              className="absolute -top-3 left-1/2 h-6 w-24 -translate-x-1/2 rotate-1 bg-marker/70"
            />
            <p className="font-print">Friday 13 Nov, 17:01</p>
            <p className="mt-3 font-hand text-[2.25rem] leading-none text-balance md:text-[2.625rem]">
              Down for nine minutes. Now everyone wants a name.
            </p>
          </div>
        </div>
        <Teeth className="absolute inset-x-0 top-0 bg-manila" />
      </m.div>
    </section>
  );
}
