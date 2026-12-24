import { useInfiniteQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useState } from "react";

import { describeError } from "../../api/client";
import type { HealthCheck, HealthPage } from "../../api/contracts";
import { healthHistoryQuery } from "../../api/queries";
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
      {text}
    </span>
  );
}

export const Cross = ({ className }: { className: string }) => (
  <svg viewBox="0 0 10 10" className={clsx("stroke-fail", className)}>
    <path d="m1 1 8 8m0-8-8 8" strokeWidth="2.25" />
  </svg>
);

const CHART_CHECKS = 60;

/** Response time of each recent check. Checks are evenly spaced, not timed. */
export function ResponseChart({ checks }: { checks: HealthCheck[] }) {
  const [active, setActive] = useState<number | null>(null);
  const shown = checks.slice(0, CHART_CHECKS).reverse();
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
      <div
        role="img"
        aria-label={`Response times of the last ${shown.length} checks. ${failed} failed. The table below lists them.`}
        className="flex h-40 items-end md:h-52 border-b border-line-strong"
        onPointerLeave={() => setActive(null)}
      >
        {shown.map((check) => (
          <span
            key={check.id}
            className={clsx(
              "flex h-full max-w-5 flex-1 items-end justify-center",
              active === check.id && "bg-hover"
            )}
            onPointerEnter={() => setActive(check.id)}
          >
            {check.outcome === "healthy" ? (
              <span
                className="w-3/5 rounded-t-xs bg-line-strong"
                style={{
                  height: `${Math.max(3, (check.latencyMs / slowest) * 100)}%`
                }}
              />
            ) : (
              <Cross className="mb-1 w-full max-w-2.5" />
            )}
          </span>
        ))}
      </div>
      <figcaption className="mt-2 min-h-10 text-sm text-ink-soft">
        {pointed
          ? `${dateTime(pointed.checkedAt)}: ${describeCheck(pointed)}, ${pointed.latencyMs.toLocaleString()} ms`
          : `Last ${shown.length} checks, oldest first. Taller bars took longer; the tallest is ${slowest.toLocaleString()} ms. A cross is a failed check.`}
      </figcaption>
    </figure>
  );
}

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
