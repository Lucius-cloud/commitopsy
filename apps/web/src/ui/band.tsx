import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";

import { Teeth } from "./teeth";

/** Every area is a copy of its own colour. The overview's says how things are. */
export type Area = "calm" | "trouble" | "endpoints" | "incidents" | "github";

let last: Area | undefined;

/**
 * The sheet at the top of a page, as wide as the page, torn off at the bottom.
 * It is pulled down when somebody comes from another area, not within one.
 */
export function Band({
  area,
  children
}: {
  /** Left out while it isn't known yet. */
  area: Area | undefined;
  children: ReactNode;
}) {
  const [arrives] = useState(() => area !== last);
  useEffect(() => {
    last = area;
  }, [area]);

  return (
    <div
      data-sheet
      data-area={area}
      className={clsx(
        "relative ml-[calc(50%-50cqw)] w-[100cqw]",
        arrives && "band-in"
      )}
    >
      <div className="bg-surface text-ink">{children}</div>
      <Teeth className="-mt-px bg-surface" />
    </div>
  );
}
