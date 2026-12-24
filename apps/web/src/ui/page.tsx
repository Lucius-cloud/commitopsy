import clsx from "clsx";
import { useId, type ReactNode } from "react";

/** A raised area. Trails inside it are drawn on the same ground. */
export const panelClass =
  "overflow-hidden rounded-xl bg-raised [--trail-ground:var(--raised)]";
export const panelInset = "px-5 md:px-6";
/** The panel's own edge closes the last row. */
export const rowsClass = "border-t border-line [&>li:last-child]:border-b-0";

/** Names can be long, so those get a smaller size instead of many lines. */
export function PageTitle({ children }: { children: string }) {
  return (
    <h1
      className={clsx(
        "font-bold tracking-tight wrap-anywhere",
        children.length > 48 ? "text-xl" : "text-title"
      )}
    >
      {children}
    </h1>
  );
}

export function PageHeader({
  title,
  children,
  action
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="min-w-0">
        <PageTitle>{title}</PageTitle>
        {children ? (
          <p className="mt-3 max-w-2xl text-ink-soft">{children}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

/** Failed checks, running off into the distance. Grey once it's over. */
export function CrossField({ over = false }: { over?: boolean }) {
  const id = useId();

  return (
    <svg
      aria-hidden
      className={clsx(
        "absolute inset-y-0 right-0 hidden h-full w-1/2 mask-l-from-10% opacity-20 md:block",
        over ? "stroke-line-strong" : "stroke-fail"
      )}
    >
      <defs>
        <pattern id={id} width="34" height="34" patternUnits="userSpaceOnUse">
          <path d="m11 11 12 12m0-12-12 12" strokeWidth="2.5" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} stroke="none" />
    </svg>
  );
}
