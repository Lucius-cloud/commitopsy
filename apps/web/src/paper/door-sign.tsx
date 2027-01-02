import clsx from "clsx";
import { X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";

import type { EndpointState } from "../pages/endpoints/model";

const WORDS: Record<EndpointState["kind"], string> = {
  healthy: "Healthy",
  failing: "Failing",
  paused: "Paused",
  waiting: "Waiting",
  stale: "Unknown"
};

/** The sign on an endpoint's door. It is turned over when the state changes. */
export function DoorSign({
  state: { kind, text },
  large = false
}: {
  state: EndpointState;
  large?: boolean;
}) {
  return (
    <span className="inline-flex flex-col items-center text-center">
      <svg
        aria-hidden
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
        className={clsx(
          "fill-none stroke-line-strong",
          large ? "h-9 w-32" : "h-5 w-16"
        )}
        strokeWidth="1.5"
      >
        <path d="M6 24 50 4l44 20" vectorEffect="non-scaling-stroke" />
        <circle cx="50" cy="3" r="2" className="fill-line-strong" />
      </svg>
      <span className="[perspective:40rem]">
        <AnimatePresence mode="wait" initial={false}>
          <m.span
            key={kind}
            initial={{ rotateX: -90 }}
            animate={{ rotateX: 0, transition: { duration: 0.18 } }}
            exit={{ rotateX: 90, transition: { duration: 0.1 } }}
            className={clsx(
              "poster flex items-center gap-2 border-2 bg-paper shadow-sign",
              large
                ? "rounded-lg px-6 py-3 text-display"
                : "rounded-md px-3 py-1.5 text-xl",
              kind === "failing"
                ? "border-stamp text-stamp"
                : kind === "healthy"
                  ? "border-print text-print"
                  : "border-dashed border-print/70 text-print/80"
            )}
          >
            {kind === "failing" ? (
              <X aria-hidden strokeWidth={4} className="size-[0.8em]" />
            ) : null}
            {WORDS[kind]}
          </m.span>
        </AnimatePresence>
      </span>
      {/* The sign already says the rest. */}
      {["healthy", "paused"].includes(kind) ? null : (
        <span
          className={clsx(
            "mt-2",
            large ? "text-base" : "text-sm",
            kind === "failing" ? "text-fail" : "text-ink-soft"
          )}
        >
          {text}
        </span>
      )}
    </span>
  );
}
