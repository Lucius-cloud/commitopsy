import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type { Flight, Side, Stop } from "./flight";
import { showGuide, useGuideShown } from "./shoo";

/** A place for the moth to sit, and what it says there. Give it a position. */
export const Perch = ({
  says,
  sticks = false,
  note,
  className
}: {
  says: string;
  /** For places that stay on the screen while the page scrolls. */
  sticks?: boolean;
  /** Where its note covers nothing. By default the side with room. */
  note?: Side;
  className?: string;
}) => (
  <span
    aria-hidden
    data-perch={says}
    data-sticks={sticks ? "" : undefined}
    data-note={note}
    className={clsx("pointer-events-none block size-0", className)}
  />
);

/** On small screens it always opens above, towards the middle. */
const NOTES: Record<Side, string> = {
  left: "right-[45%] origin-bottom-right rotate-2 lg:top-1/2 lg:right-[80%] lg:bottom-auto lg:origin-right lg:-translate-y-1/2",
  right:
    "left-[45%] origin-bottom-left -rotate-2 lg:top-1/2 lg:bottom-auto lg:left-[80%] lg:origin-left lg:-translate-y-1/2",
  below:
    "right-[45%] origin-bottom-right rotate-2 lg:top-[78%] lg:right-[22%] lg:bottom-auto lg:max-w-52 lg:origin-top xl:right-auto xl:left-1/2 xl:-translate-x-1/2"
};

const READING = 7000;

const shoo = () => {
  showGuide(false);
  toast("Relay flew off.", {
    action: { label: "Call it back", onClick: () => showGuide(true) }
  });
};

/**
 * Relay, a moth that goes to whatever deserves attention next. Everything it
 * points out is also on the page, so without 3D it just isn't there.
 */
export function Guide() {
  const shown = useGuideShown();
  const [failed, setFailed] = useState(!window.WebGL2RenderingContext);
  return shown && !failed ? <Relay onFail={() => setFailed(true)} /> : null;
}

function Relay({ onFail }: { onFail: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const flight = useRef<Flight | null>(null);
  const fail = useRef(onFail);
  const [stop, setStop] = useState<Stop | null>(null);
  const [talking, setTalking] = useState(false);
  /** Whether its note was open when a press began, before that opened it. */
  const heard = useRef(false);

  useEffect(() => {
    const surface = canvas.current!;
    let gone = false;
    const give = () => fail.current();
    surface.addEventListener("webglcontextlost", give);

    // The page comes first, then the moth.
    const start = window.setTimeout(() => {
      import("./flight")
        .then(({ startFlight }) => {
          if (gone) return;
          flight.current = startFlight(body.current!, surface, {
            still: window.matchMedia("(prefers-reduced-motion: reduce)")
              .matches,
            onLand: (next) => {
              setStop(next);
              // On small screens its note would cover what it points at.
              setTalking(next.says !== "" && window.innerWidth >= 1024);
            },
            onLeave: () => setTalking(false)
          });
        })
        .catch(() => {
          if (!gone) give();
        });
    }, 600);

    return () => {
      gone = true;
      window.clearTimeout(start);
      surface.removeEventListener("webglcontextlost", give);
      flight.current?.dispose();
      flight.current = null;
    };
  }, []);

  useEffect(() => {
    if (!talking) return;
    // It waits for whoever is still on it.
    const timer = window.setInterval(() => {
      if (!body.current?.matches(":hover, :focus-within")) setTalking(false);
    }, READING);
    return () => window.clearInterval(timer);
  }, [talking, stop]);

  return (
    <aside
      aria-label="Guide"
      className="absolute inset-x-0 top-0 z-10 h-0 overflow-x-clip"
    >
      <div
        ref={body}
        onKeyDown={({ key }) => {
          if (key === "Escape") setTalking(false);
        }}
        className="pointer-events-none absolute top-0 left-0 size-44"
        // Off the page, until it flies in.
        style={{ transform: "translate3d(-200px, 0, 0)" }}
      >
        <canvas
          ref={canvas}
          aria-hidden
          className="size-full max-lg:scale-80"
        />
        {stop ? (
          <>
            <button
              type="button"
              onPointerEnter={({ pointerType }) => {
                if (pointerType !== "mouse") return;
                flight.current?.greet();
                setTalking(stop.says !== "");
              }}
              onFocus={() => setTalking(stop.says !== "")}
              onPointerDown={() => {
                heard.current = talking || stop.says === "";
              }}
              onClick={({ detail }) => {
                // A first tap only opens the note. By keyboard it already is.
                if (heard.current || detail === 0) flight.current?.next();
              }}
              className="pointer-events-auto absolute inset-0 m-auto h-16 w-20 cursor-pointer rounded-full"
            >
              <span className="sr-only">
                {stop.says ? `Relay, your guide, says: ${stop.says} ` : null}
                Next stop
              </span>
            </button>
            <div
              className={clsx(
                "absolute w-max max-w-64 bg-paper px-4 pt-3 pb-1 text-print shadow-float",
                "transition-[opacity,scale,visibility] duration-200 ease-out",
                "bottom-[72%]",
                NOTES[stop.side],
                talking ? "pointer-events-auto" : "invisible scale-95 opacity-0"
              )}
            >
              <p
                aria-hidden
                className="font-hand text-[1.625rem] leading-[0.95] text-balance"
              >
                {stop.says}
              </p>
              <button
                type="button"
                onClick={shoo}
                className="-ml-2 min-h-9 rounded px-2 text-sm underline decoration-print/40 underline-offset-4 hover:decoration-print pointer-coarse:min-h-11"
              >
                Shoo
                <span className="sr-only"> the guide away</span>
              </button>
            </div>
          </>
        ) : null}
      </div>
    </aside>
  );
}
