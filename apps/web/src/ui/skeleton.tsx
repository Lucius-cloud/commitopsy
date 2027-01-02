import clsx from "clsx";

const Bar = ({ className }: { className: string }) => (
  <span className={clsx("block rounded bg-line/60", className)} />
);

/**
 * The shape of what is coming, so nothing jumps when it arrives. It waits a
 * moment before showing, because most pages are there by then.
 */
export function Skeleton({
  title = false,
  rows = 3,
  className
}: {
  /** With the title of a page above it. */
  title?: boolean;
  rows?: number;
  className?: string;
}) {
  return (
    <div role="status" className={clsx("late", className)}>
      <span className="sr-only">Loading…</span>
      <div aria-hidden>
        {title ? (
          <div className="pt-10 pb-8 md:pt-16 md:pb-10">
            <Bar className="h-14 w-72 max-w-full" />
            <Bar className="mt-5 h-5 w-md max-w-full" />
          </div>
        ) : null}
        <div className="grid gap-4">
          {Array.from({ length: rows }, (_, row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-8 rounded-sm bg-raised/70 px-5 py-7"
            >
              <Bar className="h-5 w-48" />
              <Bar className="h-5 w-24" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
