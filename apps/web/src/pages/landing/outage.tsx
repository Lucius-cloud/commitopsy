import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useField } from "../../field/use-field";
import {
  COLUMNS,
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

const settings = async () => {
  const { distanceFor, lookPast, SPACING } = await import("../../field/scene");
  const xAt = (column: number) => (column - (COLUMNS - 1) / 2) * SPACING;

  return {
    columns: COLUMNS,
    rows: ROWS,
    view: (size: { width: number; height: number }, focus: number) => {
      const aspect = size.width / size.height;
      const wide = aspect > 1;
      const distance = Math.max(distanceFor(wide ? 47 : 19, aspect), 44);
      // A short screen looks across the field instead of down on it.
      const elevation = wide
        ? 0.42 + 0.2 * Math.min(Math.max((size.height - 540) / 260, 0), 1)
        : 0.62;
      // The field begins below the first text, however short the screen is.
      const horizon = wide ? 0.41 : 0.5;
      const lower = Math.max((wide ? 312 : 392) / size.height - horizon, 0);

      return {
        // Everything fits on a wide screen. A narrow one follows the moment.
        x: xAt(columnAt(wide ? -3 : focus - 0.6)),
        z: (wide ? -8.2 : -12) - lookPast(lower, distance, elevation),
        distance,
        elevation
      };
    }
  };
};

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
  const { canvas, scene, ready } = useField(settings);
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
    scene?.setFocus(focusAt(progress));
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
              <Label
                failed={index === 0}
                shown={ready && active >= at && (index > 0 || minute > -0.5)}
              >
                {text}
              </Label>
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
            minute={minute}
            untouched={progress < 0.1}
            onSeek={(to) => go(progressAt(to))}
          />
        </div>
      </div>
    </section>
  );
}

function Label({
  children,
  shown,
  failed
}: {
  children: ReactNode;
  shown: boolean;
  failed: boolean;
}) {
  return (
    <span
      className={clsx(
        "absolute bottom-0 left-0 flex -translate-x-1/2 flex-col items-center",
        "transition-opacity duration-300 ease-out",
        shown ? "opacity-100" : "opacity-0"
      )}
    >
      <span
        className={clsx(
          "rounded-md px-2 py-1 text-sm font-medium whitespace-nowrap text-surface",
          failed ? "bg-fail" : "bg-trail"
        )}
      >
        {children}
      </span>
      <span className={clsx("h-6 w-px", failed ? "bg-fail" : "bg-trail")} />
    </span>
  );
}

const FROM = -14;
const TO = 8;
const share = (minute: number) => ((minute - FROM) / (TO - FROM)) * 100;
const CHECKS = Array.from({ length: TO - FROM + 1 }, (_, index) => FROM + index);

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

/** The health checks as a player that can be dragged. */
function Player({
  minute,
  untouched,
  onSeek
}: {
  minute: number;
  untouched: boolean;
  onSeek: (minute: number) => void;
}) {
  return (
    <div className="pointer-events-auto absolute inset-x-4 bottom-4 hidden md:inset-x-8 md:bottom-6 tall:block">
      <div className="relative h-14 rounded-xl border border-line bg-raised">
        <div className="absolute inset-x-5 inset-y-0">
          <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
            {CHECKS.map((at) => (
              <svg key={at} x={`${share(at)}%`} y="50%" overflow="visible">
                <path
                  d={at < 0 ? "M0-6V6" : "M-3.5-3.5 3.5 3.5M3.5-3.5-3.5 3.5"}
                  className={clsx(
                    "transition-opacity duration-150",
                    at < 0 ? "stroke-ink-soft" : "stroke-fail",
                    at > minute + 0.02 && "opacity-35"
                  )}
                  strokeWidth={at < 0 ? 1.5 : 2}
                />
              </svg>
            ))}
          </svg>
          <input
            type="range"
            aria-label="Rewind the outage"
            aria-valuetext={spoken(minute)}
            min={-13}
            max={7}
            step={0.05}
            value={minute}
            onChange={({ target }) => onSeek(Number(target.value))}
            onKeyDown={(event) => {
              const by = {
                ArrowLeft: -0.5,
                ArrowDown: -0.5,
                ArrowRight: 0.5,
                ArrowUp: 0.5
              }[event.key];
              if (by === undefined) return;
              event.preventDefault();
              onSeek(Math.min(Math.max(minute + by, -13), 7));
            }}
            className="player absolute inset-y-0"
            style={{ left: `${share(-13)}%`, width: `${share(7) - share(-13)}%` }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-y-px left-0 w-full"
            style={{ transform: `translateX(${share(minute)}%)` }}
          >
            <span className="absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 bg-ink" />
            <span
              className={clsx(
                "absolute bottom-full left-0 mb-2 rounded-md bg-ink px-2 py-1 text-sm font-medium whitespace-nowrap text-surface",
                // Stays on screen next to the edge of a phone.
                untouched ? "-translate-x-3/4" : "-translate-x-1/2"
              )}
            >
              {untouched ? "Drag to rewind" : counter(minute)}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
