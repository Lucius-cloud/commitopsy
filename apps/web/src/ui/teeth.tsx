import clsx from "clsx";

/** The part before this one, torn off along its edge. Colour it like that part. */
export const Teeth = ({ className }: { className: string }) => (
  <div
    aria-hidden
    className={clsx(
      "torn pointer-events-none -mt-px h-3.25 text-2xl",
      className
    )}
  />
);
