import {
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue
} from "motion/react";
import * as m from "motion/react-m";
import { useRef, type ReactNode } from "react";

/** What the line-up was questioned about. Left and tilt are where it lands. */
const SLIPS = [
  { name: "Tests", time: "-09:00", left: 62, tilt: -7, out: 46 },
  { name: "4f2c9d1", time: "-13:00", left: 86, tilt: 8, out: 40 },
  { name: "DNS", time: "no record", left: 70, tilt: 4, out: 62 },
  { name: "Deploy run", time: "-02:36", left: 80, tilt: -5, out: 54 },
  { name: "Deployment", time: "-03:00", left: 74, tilt: 2, out: 34 }
];

/**
 * Everything on record ends up in one file. The slips fall in behind the folder
 * as the page is scrolled, and stay where they landed.
 */
export function Pour({ children }: { children: ReactNode }) {
  const file = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: file,
    offset: ["start 1", "start 0.4"]
  });

  return (
    <div ref={file} className="relative isolate">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-9 -z-10 hidden lg:block"
      >
        {SLIPS.map((slip, index) => (
          <Slip
            key={slip.name}
            {...slip}
            progress={scrollYProgress}
            start={index * 0.13}
          />
        ))}
      </div>
      {children}
    </div>
  );
}

function Slip({
  name,
  time,
  left,
  tilt,
  out,
  progress,
  start
}: (typeof SLIPS)[number] & { progress: MotionValue<number>; start: number }) {
  const still = useReducedMotion();
  const fall = useTransform(progress, [start, start + 0.48], [0, 1]);
  // Faster the further it falls.
  const y = useTransform(fall, (done) => -out - (1 - done * done) * 620);
  const rotate = useTransform(fall, [0, 1], [tilt * -3, tilt]);

  return (
    <m.p
      className="absolute w-32 rounded-t-sm bg-paper px-3 pt-2 pb-20 font-print text-sm text-print shadow-float"
      style={{
        left: `${left}%`,
        y: still ? -out : y,
        rotate: still ? tilt : rotate
      }}
    >
      <span className="block truncate">{name}</span>
      {time}
    </m.p>
  );
}
