import clsx from "clsx";
import type { ReactNode } from "react";

const TONES = {
  fail: ["bg-fail text-surface", "bg-fail"],
  trail: ["bg-trail text-surface", "bg-trail"],
  plain: ["bg-raised text-ink border border-line-strong", "bg-line-strong"]
} as const;

/** What a pin in the field says, on a stem that stands at its place. */
export function PinLabel({
  children,
  shown,
  tone
}: {
  children: ReactNode;
  shown: boolean;
  tone: keyof typeof TONES;
}) {
  const [box, stem] = TONES[tone];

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
          "max-w-52 translate-x-(--nudge,0) truncate rounded-md px-2 py-1 text-sm font-medium",
          box
        )}
      >
        {children}
      </span>
      <span className={clsx("h-[calc(1.5rem+var(--lift,0px))] w-px", stem)} />
    </span>
  );
}
