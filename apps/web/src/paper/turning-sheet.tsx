import clsx from "clsx";
import { AnimatePresence, useIsPresent } from "motion/react";
import * as m from "motion/react-m";
import type { ReactNode } from "react";

import { byKeyboard } from "../ui/by-keyboard";

// A function, so it is asked when the sheet turns and not when it was drawn.
const turn = {
  over: () => ({
    rotateY: -100,
    transition: {
      duration: byKeyboard() ? 0 : 0.28,
      ease: [0.45, 0, 0.55, 1] as const
    }
  })
};

/** Turns like a page in a book when other content comes up. */
export const TurningSheet = ({
  page,
  className,
  children
}: {
  /** Says which content this is. */
  page: string;
  /** The margins of the sheet, which turn with it. */
  className: string;
  children: ReactNode;
}) => (
  <div className="relative [perspective:1800px]">
    <AnimatePresence initial={false}>
      <Sheet key={page} className={className}>
        {children}
      </Sheet>
    </AnimatePresence>
  </div>
);

/** The next sheet is already there, underneath the one that turns. */
function Sheet({
  className,
  children
}: {
  className: string;
  children: ReactNode;
}) {
  const current = useIsPresent();

  return (
    <m.div
      inert={!current}
      aria-hidden={!current || undefined}
      variants={turn}
      exit="over"
      className={clsx(
        "origin-left backface-hidden bg-raised",
        className,
        current ? "relative" : "absolute inset-x-0 top-0 z-10 shadow-float"
      )}
    >
      {children}
    </m.div>
  );
}
