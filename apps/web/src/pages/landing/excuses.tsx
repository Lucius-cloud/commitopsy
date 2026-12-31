import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { Words } from "../../ui/words";

const EXCUSES = [
  "It works on my machine.",
  "It’s probably DNS.",
  "It was like that before.",
  "Did you clear your cache?",
  "It’s only a config change.",
  "Nobody touched anything."
];

const SPOKEN = 1500;
const STRUCK = 700;
const ERASED = 220;

/** Excuses that get said, struck out and erased. The title answers each one. */
export function Excuses() {
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"said" | "struck" | "erased">("said");
  // It plays through once. After that, or after a click, it waits for more.
  const [playing, setPlaying] = useState(
    () => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
  const last = index === EXCUSES.length - 1;

  useEffect(() => {
    if (phase === "said") {
      const timer = window.setTimeout(() => setPhase("struck"), SPOKEN);
      return () => window.clearTimeout(timer);
    }
    if (!playing || last) return;

    const timer = window.setTimeout(
      () => {
        if (phase === "struck") {
          setPhase("erased");
        } else {
          setIndex(index + 1);
          setPhase("said");
        }
      },
      phase === "struck" ? STRUCK : ERASED
    );
    return () => window.clearTimeout(timer);
  }, [phase, playing, last, index]);

  return (
    <div className="mb-2 flex min-h-11 items-center gap-2 font-hand text-[clamp(1.5rem,8vw,2.25rem)] leading-none md:text-[2.75rem]">
      <p
        aria-live={playing ? "off" : "polite"}
        className={clsx(
          "relative whitespace-nowrap transition-[clip-path] ease-out",
          phase === "erased"
            ? "[clip-path:inset(0_100%_0_0)] duration-200"
            : "[clip-path:inset(-20%_-3%)] duration-0"
        )}
      >
        <Words key={index}>{`“${EXCUSES[index]!}”`}</Words>
        <span
          aria-hidden
          className={clsx(
            "absolute top-1/2 -right-1 -left-1 h-[3px] origin-left -rotate-1 rounded-full bg-fail",
            phase === "said"
              ? "scale-x-0"
              : "scale-x-100 transition-transform duration-300 ease-out"
          )}
        />
      </p>
      <button
        type="button"
        onClick={() => {
          setPlaying(false);
          setIndex((index + 1) % EXCUSES.length);
          setPhase("said");
        }}
        className="group grid size-11 shrink-0 place-items-center rounded-lg hover:text-ink md:size-10"
      >
        <RefreshCw
          aria-hidden
          size={18}
          className="transition-transform duration-300 ease-out group-active:motion-safe:rotate-180"
        />
        <span className="sr-only">Another excuse</span>
      </button>
    </div>
  );
}
