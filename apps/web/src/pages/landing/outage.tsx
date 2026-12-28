import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useField } from "../../field/use-field";
import { PinLabel } from "../../field/pin-label";
import { landscapeSettings } from "../../field/view";
import { Player } from "../../ui/player";
import {
  columnAt,
  COMMIT,
  DEPLOYMENT,
  landscape,
  LAST,
  minuteAt,
  OUTAGE_ROW,
  progressAt,
  ROWS,
  RUN
} from "./rewind";

const STEPS = [
  {
    title: "The first failed check.",
    text: "Your service stopped answering here. A second failure in a row opens an incident."
  },
  {
    title: "A deployment had just finished.",
    text: "It reached production three minutes before the first failure."
  },
  {
    title: "This workflow run made it.",
    text: "GitHub names the run behind the deployment, so the link between them is solid."
  },
  {
    title: "It began with a commit.",
    text: "Only the commit ties it to the run, so that link is dashed."
  },
  {
    title: "It came first. That isn’t proof.",
    text: "So the trail stops before the crater. Commitopsy shows you the gap, and never closes it for you."
  }
];

const PINS = [
  { text: "First failure", part: 1, column: columnAt(0) - 1, row: OUTAGE_ROW - 1, height: 0.7 },
  { text: "Deployment", part: 2, column: columnAt(DEPLOYMENT.to), row: DEPLOYMENT.row, height: 1.6 },
  { text: "Deploy run", part: 3, column: columnAt(RUN.from) + 2, row: RUN.row, height: 1.6 },
  { text: "4f2c9d1", part: 4, column: columnAt(COMMIT.at), row: COMMIT.row, height: 1.6 }
];

/** The moment in the middle of a narrow screen. */
const focusAt = (progress: number) =>
  progress > LAST - 1
    ? // The gap between the trail and the outage.
      Math.min(minuteAt(progress), -0.4)
    : Math.min(minuteAt(progress), 3);

/** The outage plays backwards as the page scrolls, or as the player is dragged. */
export function Outage({ children }: { children: ReactNode }) {
  const section = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);
  const { canvas, scene, ready } = useField(() =>
    landscapeSettings({
      rows: ROWS,
      middle: columnAt(-3),
      // The first text, which is the longest.
      above: (wide) => (wide ? 352 : 432)
    })
  );
  const labels = useRef<Array<HTMLSpanElement | null>>([]);

  const active = Math.round(progress);
  const minute = minuteAt(progress);

  useEffect(() => {
    const listeners = new AbortController();
    const { signal } = listeners;
    const steady = window.matchMedia("(prefers-reduced-motion: reduce)");
    const follow = () => {
      if (!section.current) return;
      const { top, height } = section.current.getBoundingClientRect();
      const travel = height - window.innerHeight;
      const share = travel > 0 ? Math.min(Math.max(-top / travel, 0), 1) : 0;
      const next = share * LAST;
      setProgress(steady.matches ? Math.round(next) : next);
    };

    follow();
    window.addEventListener("scroll", follow, { passive: true, signal });
    window.addEventListener("resize", follow, { signal });
    return () => listeners.abort();
  }, []);

  useEffect(() => {
    scene?.setShape(landscape(progress));
    scene?.setFocus(columnAt(focusAt(progress) - 0.6));
  }, [scene, progress]);
  useEffect(() => {
    scene?.setPins(
      PINS.flatMap((pin, index) => {
        const element = labels.current[index];
        return element ? [{ ...pin, element }] : [];
      })
    );
  }, [scene]);

  const go = (to: number) => {
    if (!section.current) return;
    const { top, height } = section.current.getBoundingClientRect();
    window.scrollTo({
      top:
        window.scrollY + top + ((height - window.innerHeight) * to) / LAST,
      behavior: "instant"
    });
  };

  // Only one text shows at a time where the scene has room to stay in view.
  const part = (index: number) =>
    clsx(
      "max-w-2xl py-10 transition-[opacity,translate] duration-300 ease-out",
      "tall:absolute tall:inset-x-4 tall:top-[5svh] tall:py-0 md:tall:inset-x-8 lg:tall:top-[8svh]",
      index !== active && "tall:pointer-events-none tall:opacity-0",
      index < active && "motion-safe:tall:-translate-y-3",
      index > active && "motion-safe:tall:translate-y-3"
    );

  return (
    <section
      ref={section}
      aria-label="How an outage is rewound"
      className="tall:h-[600svh]"
    >
      <div className="tall:sticky tall:top-16 tall:h-[calc(100svh-4rem)] tall:overflow-clip">
        <div className="hidden tall:absolute tall:inset-0 tall:block">
          <canvas
            ref={canvas}
            aria-hidden
            className={clsx(
              "size-full transition-opacity duration-700 ease-out",
              "mask-b-from-82% mask-b-to-98%",
              ready ? "opacity-100" : "opacity-0"
            )}
          />
          {PINS.map(({ text, part: at }, index) => (
            <span
              key={text}
              ref={(element) => {
                labels.current[index] = element;
              }}
              aria-hidden
              className="pointer-events-none absolute top-0 left-0"
            >
              <PinLabel
                tone={index === 0 ? "fail" : "trail"}
                shown={ready && active >= at && (index > 0 || minute > -0.5)}
              >
                {text}
              </PinLabel>
            </span>
          ))}
        </div>

        <div className="relative mx-auto h-full max-w-7xl px-4 md:px-8 tall:pointer-events-none">
          <div
            className={clsx(part(0), "pointer-events-auto")}
            // Its buttons can be reached by keyboard from further down.
            onFocus={() => {
              if (active > 0) go(0);
            }}
          >
            {children}
          </div>
          {STEPS.map(({ title, text }, index) => (
            <div key={title} className={part(index + 1)}>
              <h2 className="text-display font-semibold">{title}</h2>
              <p className="mt-4 max-w-md text-lg text-pretty text-ink-soft">
                {text}
              </p>
            </div>
          ))}
          <Player
            className="hidden tall:block"
            label="Rewind the outage"
            valueText={spoken(minute)}
            bubble={progress < 0.1 ? "Drag to rewind" : counter(minute)}
            axis={[-14, 8]}
            range={[-13, 7]}
            step={0.5}
            precision={0.05}
            value={minute}
            marks={CHECKS}
            onSeek={(to) => go(progressAt(to))}
          />
        </div>
      </div>
    </section>
  );
}

const CHECKS = Array.from({ length: 23 }, (_, index) => ({
  at: index - 14,
  failed: index >= 14
}));

const spoken = (minute: number) => {
  const rounded = Math.round(minute * 2) / 2;
  if (rounded === 0) return "First failure";
  return `${Math.abs(rounded)} min ${rounded < 0 ? "before" : "after"} the first failure`;
};

const counter = (minute: number) => {
  const seconds = Math.round(Math.abs(minute) * 60);
  const sign = seconds === 0 ? "" : minute < 0 ? "−" : "+";
  return `${sign}${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
