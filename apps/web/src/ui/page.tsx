import clsx from "clsx";
import type { ReactNode } from "react";

/** A raised area. Trails inside it are drawn on the same ground. */
export const panelClass =
  "overflow-hidden rounded-xl border border-line bg-raised [--trail-ground:var(--raised)]";
export const panelInset = "px-5 md:px-6";
/** The panel's own edge closes the last row. */
export const rowsClass = "border-t border-line [&>li:last-child]:border-b-0";

/** The top of a workspace page, with room beside it for a drawing. */
export function PageTop({
  children,
  drawing
}: {
  children: ReactNode;
  drawing?: ReactNode;
}) {
  return (
    <div
      className={clsx(
        "pt-10 pb-10 md:pt-14",
        drawing && "grid items-center gap-x-12 lg:grid-cols-[minmax(0,1fr)_28rem] lg:py-8"
      )}
    >
      <div className="min-w-0">{children}</div>
      {drawing ? <div className="hidden lg:block">{drawing}</div> : null}
    </div>
  );
}

/** Names can be long, so those get a smaller size instead of many lines. */
export function PageTitle({ children }: { children: string }) {
  return (
    <h1
      className={clsx(
        "font-semibold wrap-anywhere",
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
