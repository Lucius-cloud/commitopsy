import { useInfiniteQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { describeError } from "../../api/client";
import type { HealthCheck, HealthPage } from "../../api/contracts";
import { healthHistoryQuery } from "../../api/queries";
import { ChartPaper, Trace } from "../../paper/chart";
import { Button } from "../../ui/button";
import { HealthTable } from "../health-table";
import { dateTime } from "../../ui/time";
import { describeCheck } from "../investigation/wording";
import type { EndpointState } from "./model";

export function StateText({ state: { kind, text } }: { state: EndpointState }) {
  return (
    <span
      className={clsx(
        kind === "failing" && "font-medium text-fail",
        kind === "healthy" && "font-medium",
        !["failing", "healthy"].includes(kind) && "text-ink-soft"
      )}
    >
      {kind === "failing" ? (
        <X
          aria-hidden
          strokeWidth={3}
          className="mr-1 inline size-[1em] align-[-0.125em]"
        />
      ) : null}
      {text}
    </span>
  );
}

/** Fewer on phones, where sixty would run together. */
const chartChecks = () => (window.innerWidth < 768 ? 30 : 60);

/** Response time of each recent check. Checks are evenly spaced, not timed. */
export function ResponseChart({
  checks,
  children
}: {
  checks: HealthCheck[];
  /** The state of the endpoint now, above the chart. */
  children: ReactNode;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [most] = useState(chartChecks);
  const shown = checks.slice(0, most).reverse();
  const slowest = Math.max(
    1,
    ...shown
      .filter(({ outcome }) => outcome === "healthy")
      .map(({ latencyMs }) => latencyMs)
  );
  const failed = shown.filter(({ outcome }) => outcome === "unhealthy").length;
  const pointed = shown.find(({ id }) => id === active);

  return (
    <figure>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        {children}
        {/* The space is held, so pointing at a check moves nothing. */}
        <p aria-hidden className="hidden min-h-12 text-right md:block">
          {pointed ? (
            <>
              <span
                className={clsx(
                  "block text-lg font-semibold",
                  pointed.outcome === "unhealthy" && "text-fail"
                )}
              >
                {pointed.outcome === "healthy"
                  ? `${pointed.latencyMs.toLocaleString()} ms`
                  : describeCheck(pointed)}
              </span>
              <span className="block text-sm text-ink-soft">
                {dateTime(pointed.checkedAt)}
              </span>
            </>
          ) : null}
        </p>
      </div>
      <div
        role="img"
        aria-label={`Response times of the last ${shown.length} checks. ${failed} failed. The table below lists them.`}
        className="paper-shadow mt-6 h-52 md:h-72"
        onPointerLeave={() => setActive(null)}
      >
        <div className="relative h-full">
          <ChartPaper className="h-full rounded-l-sm">
            {/* The newest check is the one the needle has just drawn. */}
            <span
              className="trail-reveal absolute inset-y-4 right-18 left-3 ml-auto flex md:right-32"
              style={{ maxWidth: `${shown.length * 2.5}rem` }}
            >
              <Trace
                readings={shown.map(({ outcome, latencyMs }, index) => ({
                  x: index + 0.5,
                  height: outcome === "healthy" ? latencyMs / slowest : null
                }))}
                span={shown.length}
                apart={1}
                wide={1}
                className="absolute inset-0"
              />
              {shown.map(({ id }) => (
                <span
                  key={id}
                  className="relative h-full flex-1"
                  onPointerEnter={() => setActive(id)}
                >
                  {active === id ? (
                    <span className="absolute inset-y-0 left-1/2 w-px bg-ink" />
                  ) : null}
                </span>
              ))}
            </span>
          </ChartPaper>
          <Needle />
        </div>
      </div>
      <figcaption className="mt-3 text-sm text-ink-soft">
        Last {shown.length} checks, oldest first. Taller peaks took longer; the
        tallest is {slowest.toLocaleString()} ms. A red swing is a failed check.
      </figcaption>
    </figure>
  );
}

/** The end of the recorder, where the paper comes from. */
const Needle = () => (
  <span aria-hidden>
    <span className="absolute -inset-y-2 right-0 w-8 rounded-lg bg-recorder shadow-[inset_0_1px_0_rgb(255_255_255/0.25)] md:-inset-y-3 md:w-14 md:rounded-xl" />
    {["top-1 md:top-0", "bottom-1 md:bottom-0"].map((place) => (
      <span
        key={place}
        className={clsx(
          "absolute right-3 size-2 rounded-full bg-[#a9a58f] shadow-[inset_0_-1px_1px_rgb(10_31_23/0.5)] md:right-6",
          place
        )}
      />
    ))}
    {/* As far down as the line the needle rests on. */}
    <span className="absolute top-[calc((100%-2rem)*0.7+1rem)] right-4 h-1 w-14 -translate-y-1/2 rounded-full bg-[#a9a58f] md:right-7 md:w-25">
      <span className="absolute top-1/2 -left-1 size-2.5 -translate-y-1/2 rounded-full bg-pupil" />
      <span className="absolute top-1/2 right-0 size-5 translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-[#dcd8c9] bg-pupil md:size-7 md:border-[6px]" />
    </span>
  </span>
);

const COLLAPSED_ROWS = 8;

export function HealthHistory({
  workspaceId,
  endpointId,
  latest
}: {
  workspaceId: string;
  endpointId: string;
  latest: HealthPage;
}) {
  const [expanded, setExpanded] = useState(false);
  const history = useInfiniteQuery({
    ...healthHistoryQuery(workspaceId, endpointId),
    enabled: expanded
  });

  const checks = expanded
    ? [
        ...new Map(
          [
            ...latest.healthChecks,
            ...(history.data?.pages.flatMap((page) => page.healthChecks) ?? [])
          ].map((check) => [check.id, check])
        ).values()
      ].sort((left, right) => right.id - left.id)
    : latest.healthChecks.slice(0, COLLAPSED_ROWS);

  const more = expanded
    ? history.hasNextPage
    : latest.page.hasMore || latest.healthChecks.length > COLLAPSED_ROWS;

  return (
    <>
      <HealthTable checks={checks} dated />
      {history.isError ? (
        <p role="alert" className="mt-4">
          {describeError(history.error)}
        </p>
      ) : null}
      {more || history.isError ? (
        <Button
          className="mt-4"
          pending={history.isFetching}
          onClick={() => {
            if (!expanded) setExpanded(true);
            else if (history.data) void history.fetchNextPage();
            else void history.refetch();
          }}
        >
          {history.isFetching ? "Loading…" : "Show older checks"}
        </Button>
      ) : null}
    </>
  );
}
