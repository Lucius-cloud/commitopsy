import clsx from "clsx";
import type { ReactNode } from "react";

import { Perch } from "../guide/guide";

/** A raised area. Trails inside it are drawn on the same ground. */
export const panelClass =
  "overflow-hidden rounded-xl border border-line bg-raised [--trail-ground:var(--raised)]";
export const panelInset = "px-5 md:px-6";
/** The panel's own edge closes the last row. */
export const rowsClass = "border-t border-line [&>li:last-child]:border-b-0";

/** The top of a page that has no landscape. */
export const PageTop = ({ children }: { children: ReactNode }) => (
  <div className="pt-8 pb-10 md:pt-12 md:pb-14">{children}</div>
);

/** A part of a page, with its name beside it on wide screens. */
export function Section({
  id,
  title,
  note,
  aside,
  children
}: {
  id: string;
  title: string;
  note?: ReactNode;
  /** Actions that belong to the whole part. */
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-x-12 gap-y-6 border-t border-line py-10 md:py-14 lg:grid-cols-[17rem_minmax(0,1fr)]"
    >
      <div>
        <h2 id={id} className="text-xl font-semibold wrap-anywhere">
          {title}
        </h2>
        {note ? (
          <div className="mt-2 max-w-xl text-pretty text-ink-soft">{note}</div>
        ) : null}
        {aside ? (
          <div className="mt-5 flex flex-wrap gap-3">{aside}</div>
        ) : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** Names can be long, so those get a smaller size instead of many lines. */
export function PageTitle({ children }: { children: string }) {
  return (
    <h1
      className={clsx(
        "poster wrap-anywhere",
        children.length > 48 ? "text-display" : "text-hero"
      )}
    >
      {children}
    </h1>
  );
}

export function PageHeader({
  title,
  children,
  action,
  guide
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  /** What the guide says here. */
  guide?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="min-w-0">
        <div className="relative lg:w-fit">
          <PageTitle>{title}</PageTitle>
          {guide ? (
            <Perch
              says={guide}
              className="absolute top-1/2 left-[86%] lg:top-1/4 lg:left-full lg:ml-16"
            />
          ) : null}
        </div>
        {children ? (
          <p className="mt-3 max-w-2xl text-lg text-pretty text-ink-soft">
            {children}
          </p>
        ) : null}
      </div>
      {action}
    </div>
  );
}
