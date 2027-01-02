import clsx from "clsx";
import { useScroll, useSpring, useTransform } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Receipt } from "../../paper/receipt";
import { NEXT, press, type Phase } from "../../town/outage";
import { useTown } from "../../town/use-town";
import { Button } from "../../ui/button";
import { Teeth } from "../../ui/teeth";
import { BILL } from "./bill";

interface Stop {
  title: string;
  text: string;
  /** As the receipt has it. */
  time?: string;
  entry?: string;
  before?: string;
}

/** What is said along the road. The first stop is the front door itself. */
const STOPS: Stop[] = [
  {
    title: "Every outage leaves a trail.",
    text: "This one is thirteen minutes long. Start where it hurts, and walk back."
  },
  {
    time: "16:52",
    entry: "First failed check",
    before: "00:00",
    title: "Checkout stopped answering.",
    text: "Two failed checks in a row, a minute apart. That opens an incident."
  },
  {
    time: "16:49",
    entry: "Deployment finished",
    before: "-03:00",
    title: "A deployment had just arrived.",
    text: "It reached production three minutes before the first failed check."
  },
  {
    time: "16:43",
    entry: "Deploy run started",
    before: "-08:30",
    title: "This workflow run made it.",
    text: "GitHub names the run behind the deployment, so the link between them is solid."
  },
  {
    time: "16:39",
    entry: "Commit 4f2c9d1",
    before: "-13:00",
    title: "It began with a commit.",
    text: "The message said “tiny change”. They always do."
  },
  {
    title: "It came first. That isn’t proof.",
    text: "GitHub ties the commit, the run and the deployment together. Nothing on record ties them to the failure."
  },
  {
    title: "Your turn.",
    text: "This service is made up, so go ahead. Roll it back, then deploy on a Friday like everybody else."
  }
];
const LAST = STOPS.length;
const ABOVE = LAST - 1;

/** What can be jumped to. */
const STRIP = [
  ...STOPS.flatMap(({ time, entry }, index) =>
    time ? [{ stop: index + 1, label: time, name: `${time}, ${entry}` }] : []
  ),
  { stop: ABOVE, label: "All", name: "All of it, from above" },
  { stop: LAST, label: "Try", name: "Try it yourself" }
];
const FIRST = STRIP[0]!.stop;

const SAYS: Record<Phase, string> = {
  open: "Two failed checks in a row. That’s an incident.",
  "rolled-back": "Rolling back. Nobody breathe.",
  recovering: "One good check. Don’t celebrate yet.",
  closed: "Two good checks in a row. Incident closed.",
  deployed: "It’s on its way. So far, so good.",
  failing: "One failed check. Could be nothing."
};
const ACTION: Record<Phase, string> = {
  open: "Roll it back",
  "rolled-back": "Rolling back…",
  recovering: "Checking again…",
  closed: "Deploy on a Friday",
  deployed: "Deploying…",
  failing: "Checking again…"
};

/** Stills for the wait, and for when the town can't be built. */
const stills = import.meta.glob<string>("../../town/stills/*.avif", {
  eager: true,
  query: "?url",
  import: "default"
});
const still = (name: string | number) =>
  stills[`../../town/stills/${name}.avif`];

const steady = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** It waits a little at every stop, so that there is time to read. */
const dwell = (raw: number) => {
  const stop = Math.floor(raw);
  const share = Math.min(Math.max((raw - stop - 0.14) / 0.72, 0), 1);
  return stop + share;
};

/** An outage, travelled back along its own receipt as the page scrolls. */
export function Journey({
  children
}: {
  children: (next: () => void) => ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cards = useRef<Array<HTMLDivElement | null>>([]);
  const { canvas, scene, ready, failed } = useTown(BILL);
  const [active, setActive] = useState(0);
  const [phase, setPhase] = useState<Phase>("open");
  const waiting = NEXT[phase];

  const { scrollYProgress } = useScroll({
    target: section,
    offset: ["start start", "end end"]
  });
  const needle = useSpring(
    useTransform(scrollYProgress, (share) =>
      Math.max(dwell(share * LAST) - FIRST, 0)
    ),
    { stiffness: 260, damping: 32 }
  );
  const top = useTransform(needle, (row) => `${row * 100}%`);

  useEffect(() => {
    const follow = (share: number) => {
      const at = dwell(share * LAST);
      setActive(Math.round(at));
      scene?.setProgress(steady() ? Math.round(at) : at);
    };
    follow(scrollYProgress.get());
    return scrollYProgress.on("change", follow);
  }, [scene, scrollYProgress]);

  useEffect(() => scene?.setPhase(phase), [scene, phase]);

  // Checks come by themselves, as they do for a real service.
  useEffect(() => {
    if (!waiting) return;
    const [next, after] = waiting;
    const timer = window.setTimeout(
      () => setPhase(next),
      failed || steady() ? 0 : after
    );
    return () => window.clearTimeout(timer);
  }, [waiting, failed]);

  const goTo = (stop: number, behavior: ScrollBehavior = "smooth") => {
    if (!section.current) return;
    // In a low window the stops are below each other, like any other text.
    if (!stage.current?.offsetHeight) {
      cards.current[stop - 1]?.scrollIntoView({ block: "center" });
      return;
    }
    const { top: from, height } = section.current.getBoundingClientRect();
    window.scrollTo({
      top:
        window.scrollY + from + ((height - window.innerHeight) * stop) / LAST,
      behavior: steady() ? "instant" : behavior
    });
  };
  /** What is reached by keyboard comes into view. */
  const reach = (stop: number) => () => {
    if (active !== stop && stage.current?.offsetHeight) goTo(stop, "instant");
  };

  return (
    <section
      ref={section}
      aria-label="How a receipt is read"
      className="bottle tall:h-[780svh]"
    >
      <div className="relative tall:sticky tall:top-0 tall:h-svh tall:overflow-clip">
        <div
          ref={stage}
          aria-hidden
          className="absolute inset-0 hidden tall:block"
        >
          <picture>
            <source media="(width < 64rem)" srcSet={still("0-narrow")} />
            <img
              src={still(0)}
              alt=""
              fetchPriority="high"
              // A short phone has the printer lower than in this picture.
              className="size-full object-cover max-lg:[@media(height<50rem)]:hidden lg:object-[72%_50%]"
            />
          </picture>
          {failed && active > 0 ? (
            <img
              src={still(
                active === LAST && phase === "closed" ? "7-closed" : active
              )}
              alt=""
              className="absolute inset-0 size-full object-cover object-[70%_50%]"
            />
          ) : null}
          {failed ? null : (
            <canvas
              ref={canvas}
              className={clsx(
                "absolute inset-0 size-full transition-opacity duration-500 ease-out",
                ready ? "opacity-100" : "opacity-0"
              )}
            />
          )}
          {/* Night enough behind the headline to read it. */}
          <div
            className={clsx(
              "absolute inset-0 bg-linear-to-b from-night/70 via-night/25 via-45% to-transparent to-60% transition-opacity duration-500 lg:bg-linear-to-r lg:from-night/60 lg:via-night/25",
              active > 0 && "opacity-0"
            )}
          />
        </div>

        <div className="relative mx-auto h-full max-w-7xl px-4 pt-20 md:px-8">
          <div
            onFocus={reach(0)}
            className={clsx(
              "py-10 transition-[opacity,translate] duration-300 ease-out lg:max-w-[52%]",
              "tall:absolute tall:inset-x-4 tall:top-18 tall:py-0 md:tall:inset-x-8 lg:tall:inset-y-0 lg:tall:right-auto lg:tall:flex lg:tall:flex-col lg:tall:justify-center lg:tall:pb-[6svh]",
              active > 0 &&
                "motion-safe:tall:-translate-y-4 tall:pointer-events-none tall:opacity-0"
            )}
          >
            {children(() => goTo(1))}
          </div>

          <nav
            aria-label="Along the receipt"
            onFocus={active < 1 ? reach(1) : undefined}
            className={clsx(
              "absolute z-10 hidden transition-opacity duration-300 tall:block",
              "inset-x-3 top-[4.75rem] lg:inset-x-auto lg:top-1/2 lg:left-5 lg:-translate-y-1/2",
              active < 1 && "pointer-events-none opacity-0"
            )}
          >
            <div className="max-lg:shadow-float">
              <ol className="relative grid grid-cols-6 bg-paper font-print text-sm text-print max-lg:rounded-sm lg:w-20 lg:grid-cols-1 lg:pt-3 lg:pb-2 lg:shadow-float">
                {STRIP.map(({ stop, label, name }) => (
                  <li key={stop}>
                    <button
                      type="button"
                      aria-current={active === stop ? "step" : undefined}
                      aria-label={name}
                      onClick={() => goTo(stop)}
                      className={clsx(
                        "h-11 w-full hover:bg-print/8",
                        // The needle shows it on wide screens.
                        active === stop && "max-lg:bg-marker/60"
                      )}
                    >
                      {label}
                    </button>
                  </li>
                ))}
                <m.li
                  aria-hidden
                  style={{ y: top }}
                  className={clsx(
                    "pointer-events-none absolute top-3 left-0 hidden h-11 w-full items-center transition-opacity duration-200 lg:flex",
                    active < FIRST && "opacity-0"
                  )}
                >
                  <span className="h-7 w-1.5 bg-marker" />
                  <span className="ml-auto h-0.5 w-3 bg-print" />
                </m.li>
              </ol>
              <Teeth className="bg-paper max-lg:hidden" />
            </div>
          </nav>

          {STOPS.map(({ title, text, time, entry, before }, index) => {
            const stop = index + 1;
            const here = stop === active;
            return (
              <div
                key={title}
                ref={(card) => {
                  cards.current[index] = card;
                }}
                onFocus={reach(stop)}
                className={clsx(
                  "mb-6 w-full max-w-[26rem]",
                  // The slot it is printed from, with room for its shadow.
                  "tall:absolute tall:inset-x-0 tall:bottom-0 tall:mx-auto tall:mb-0 tall:max-w-[30rem] tall:overflow-clip tall:px-4 tall:pb-5",
                  "md:tall:px-8 lg:tall:inset-x-auto lg:tall:top-1/2 lg:tall:bottom-auto lg:tall:left-28 lg:tall:w-[30rem] lg:tall:-translate-y-1/2",
                  !here && "tall:pointer-events-none"
                )}
              >
                <div
                  className={clsx(
                    "ease-out motion-safe:transition-[translate] tall:will-change-transform",
                    here
                      ? "duration-500"
                      : "tall:-translate-y-[110%] tall:duration-200"
                  )}
                >
                  <div className="bg-paper px-6 pt-5 pb-5 text-print shadow-float lg:px-8 lg:pt-7 lg:pb-7">
                    {time ? (
                      <p className="mb-4 flex justify-between gap-4 border-b-2 border-dashed border-print/50 pb-3 font-print text-sm">
                        <span>
                          {time} {entry}
                        </span>
                        <span>{before}</span>
                      </p>
                    ) : null}
                    <h2 className="poster text-[2.25rem] text-balance lg:text-[3rem]">
                      {title}
                    </h2>
                    <p className="mt-3 text-pretty lg:mt-4 lg:text-lg">
                      {text}
                    </p>
                    {stop === ABOVE ? (
                      <p className="mt-5">
                        <span
                          className={clsx(
                            "inline-block rounded-sm border-[3px] border-print px-3 py-1.5 font-print text-lg whitespace-nowrap max-[24rem]:text-base",
                            here && "stamp [animation-delay:600ms]"
                          )}
                        >
                          Cause: not established
                        </span>
                      </p>
                    ) : null}
                    {stop === LAST ? (
                      <>
                        <Button
                          variant="primary"
                          className="mt-5 min-w-52 bg-bottle text-paper hover:bg-recorder md:min-h-12"
                          pending={Boolean(waiting)}
                          onClick={() => setPhase(press(phase))}
                        >
                          {ACTION[phase]}
                        </Button>
                        <p
                          role="status"
                          className={clsx(
                            "mt-4 min-h-16 font-hand text-[2rem] leading-none",
                            (phase === "failing" || phase === "open") &&
                              "text-stamp"
                          )}
                        >
                          {SAYS[phase]}
                        </p>
                      </>
                    ) : null}
                  </div>
                  <Teeth className="bg-paper" />
                </div>
              </div>
            );
          })}

          {/* Where there is no room for the road, its receipt lies flat. */}
          <div
            aria-hidden
            className="mx-auto w-full max-w-80 pb-14 text-sm tall:hidden"
          >
            <Receipt lines={BILL} />
          </div>
        </div>
      </div>
    </section>
  );
}
