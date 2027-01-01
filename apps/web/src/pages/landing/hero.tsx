import clsx from "clsx";
import { Scissors } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Perch } from "../../guide/guide";
import { Receipt } from "../../paper/receipt";
import type { StripView } from "../../paper/strip";
import { useStrip } from "../../paper/use-strip";
import { Button } from "../../ui/button";
import {
  bill,
  CAUSE_LINE,
  COMMIT_LINE,
  DEPLOYMENT_LINE,
  FAILURE_LINE,
  RUN_LINE
} from "./bill";

const STEPS = [
  {
    title: "The first failed check.",
    text: "Your service stopped answering here. A second failure in a row opens an incident.",
    line: FAILURE_LINE
  },
  {
    title: "A deployment had just finished.",
    text: "It reached production three minutes before the first failure.",
    line: DEPLOYMENT_LINE
  },
  {
    title: "This workflow run made it.",
    text: "GitHub names the run behind the deployment, so the link between them is solid.",
    line: RUN_LINE
  },
  {
    title: "It began with a commit.",
    text: "Thirteen minutes earlier. The message said “tiny change”. They always do.",
    line: COMMIT_LINE
  }
];
const VERDICT = {
  title: "It came first. That isn’t proof.",
  text: "A receipt says what and when. It never says why, so Commitopsy doesn’t either. That part stays yours."
};
const LAST = STEPS.length + 1;

/** Pixels, for a canvas that is a column on wide screens and a band on phones. */
const view = ({
  width,
  height
}: {
  width: number;
  height: number;
}): StripView => {
  if (height > 520 && width > 420) {
    const paper = Math.min(width * 0.56, height * 0.5, 400);
    return { paper, slot: paper * 0.46, look: height * 0.44, whole: true };
  }
  const paper = Math.min(width * 0.64, 280);
  return { paper, slot: paper * 0.45, look: height * 0.38, whole: false };
};

/** An outage comes out of a printer, and is read backwards as the page scrolls. */
export function Hero({ children }: { children: ReactNode }) {
  const section = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);
  const { canvas, scene, ready, failed } = useStrip({
    lines: bill,
    stops: [
      {},
      ...STEPS.map(({ line }) => ({ line, mark: [line, line] as const })),
      { line: CAUSE_LINE }
    ],
    stamp: "Not established",
    stampLine: CAUSE_LINE,
    view
  });
  const active = Math.round(progress);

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

  useEffect(() => scene?.setProgress(progress), [scene, progress]);

  // Only one text shows at a time where the paper has room to stay in view.
  const part = (index: number) =>
    clsx(
      "max-w-xl py-10 transition-[opacity,translate] duration-300 ease-out",
      "tall:absolute tall:inset-x-4 tall:py-0 md:tall:inset-x-8",
      index === 0
        ? "tall:top-[2svh]"
        : "tall:top-0 tall:flex tall:h-[55%] tall:flex-col tall:justify-center",
      "lg:tall:inset-y-0 lg:tall:h-auto lg:tall:right-auto lg:tall:flex lg:tall:w-[52%] lg:tall:max-w-none lg:tall:flex-col lg:tall:justify-center lg:tall:pb-[10svh]",
      index !== active && "tall:pointer-events-none tall:opacity-0",
      index < active && "motion-safe:tall:-translate-y-3",
      index > active && "motion-safe:tall:translate-y-3"
    );

  return (
    <section
      ref={section}
      aria-label="How a receipt is read"
      className="tall:h-[620svh]"
    >
      <div className="tall:sticky tall:top-16 tall:h-[calc(100svh-4rem)] tall:overflow-clip">
        {failed ? null : (
          <canvas
            ref={canvas}
            aria-hidden
            // The button does the same for everyone else.
            onClick={() => scene?.tear()}
            className={clsx(
              "absolute right-0 bottom-0 hidden cursor-pointer h-[45%] w-full transition-[opacity,translate] duration-300 ease-out tall:block",
              // Its shadow falls past the text column, and fades on huge screens.
              "lg:tall:right-auto lg:tall:left-1/2 lg:tall:h-full lg:tall:w-[min(50vw,56rem)] lg:tall:mask-r-from-90%",
              // On short phones it starts below the button, then moves up to be
              // read. 122% of its own height is the part of the screen above it.
              active === 0 &&
                "max-lg:translate-y-[max(0px,29.5rem-122%)] max-lg:min-[22.5rem]:translate-y-[max(0px,25.5rem-122%)]",
              ready ? "opacity-100" : "opacity-0"
            )}
          />
        )}
        <div className="relative mx-auto h-full max-w-7xl px-4 md:px-8">
          <div
            className={part(0)}
            // Its buttons can be reached by keyboard from further down.
            onFocus={() => {
              if (active === 0 || !section.current) return;
              const { top } = section.current.getBoundingClientRect();
              window.scrollTo({
                top: window.scrollY + top,
                behavior: "instant"
              });
            }}
          >
            {children}
          </div>
          {[...STEPS, VERDICT].map(({ title, text }, index) => (
            <div key={title} className={part(index + 1)}>
              <h2 className="poster max-w-[13ch] text-hero">{title}</h2>
              <p className="mt-5 max-w-md text-lg text-pretty text-ink-soft">
                {text}
              </p>
            </div>
          ))}
          {/* Where the paper can't hang, it lies flat. */}
          <div
            aria-hidden
            className={clsx(
              "mx-auto w-full max-w-80 pb-14 text-sm",
              failed
                ? "tall:absolute tall:right-8 tall:top-0 tall:hidden lg:tall:block"
                : "tall:hidden"
            )}
          >
            <Receipt lines={bill(0)} />
          </div>
        </div>
        {scene ? (
          <Perch
            sticks
            note="below"
            says={
              active === 0
                ? "Tear off the receipt. It feels better than it should."
                : active === LAST
                  ? "Before isn’t because. Lawyers love this part."
                  : ""
            }
            className={clsx(
              "absolute right-12 lg:right-[8.5%] lg:bottom-[56%]",
              // On the printer, which starts below the button on phones.
              active === 0 ? "bottom-[min(38%,100%-31.5rem)]" : "bottom-[38%]"
            )}
          />
        ) : null}
        {scene ? (
          // Laid over the canvas, to stay just right of the paper.
          <div className="pointer-events-none absolute bottom-8 left-1/2 hidden w-[min(50vw,56rem)] lg:tall:block">
            <div
              className={clsx(
                "relative left-[min(50%+18svh+1rem,100%-9rem)] w-fit transition-opacity duration-200 ease-out",
                active > 0 ? "opacity-0" : "pointer-events-auto"
              )}
            >
              <Button
                tabIndex={active > 0 ? -1 : undefined}
                onClick={() => scene.tear()}
              >
                <Scissors aria-hidden size={16} />
                Tear it off
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
