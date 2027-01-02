import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { memo, useState, type PointerEvent } from "react";

import type { Endpoint, HealthCheck, IncidentPage } from "../api/contracts";
import { latestHealthQuery } from "../api/queries";
import { ChartPaper, Trace } from "../paper/chart";
import { DoorSign } from "../paper/door-sign";
import { clock, dateTime } from "../ui/time";
import { StateText } from "./endpoints/health";
import { describeEndpoint } from "./endpoints/model";
import { describeCheck } from "./investigation/wording";
import {
  nearestCheck,
  signalWindow,
  SIGNAL_MINUTES,
  type SignalWindow
} from "./overview-model";

type Incident = IncidentPage["incidents"][number];

const PLOT = "md:col-start-2";

/** The endpoints to show, failing ones first, with their latest checks. */
export function useSignals(
  workspaceId: string,
  endpoints: Endpoint[],
  incidents: Incident[],
  limit: number
) {
  const failing = new Set(
    incidents
      .filter(({ status }) => status === "open")
      .map(({ endpoint }) => endpoint.id)
  );
  const rank = ({ id, enabled }: Endpoint) =>
    failing.has(id) ? 0 : enabled ? 1 : 2;
  const shown = endpoints
    .toSorted((left, right) => rank(left) - rank(right))
    .slice(0, limit);
  const results = useQueries({
    queries: shown.map(({ id }) =>
      latestHealthQuery(workspaceId, String(id), 100)
    )
  });
  const window = signalWindow(
    results.flatMap(({ data }) => data?.healthChecks[0]?.checkedAt ?? []),
    Math.max(0, ...results.map(({ dataUpdatedAt }) => dataUpdatedAt))
  );

  return { shown, results, window };
}

/**
 * Every endpoint on one clock, so failures that happened together line up.
 * Taller peaks took longer to answer. A red swing is a failed check.
 */
export function Signals({
  workspaceId,
  endpoints,
  incidents,
  limit,
  detailed = false
}: {
  workspaceId: string;
  endpoints: Endpoint[];
  incidents: Incident[];
  /** Each lane is a request of its own. */
  limit: number;
  /** Shows addresses, and whole names. */
  detailed?: boolean;
}) {
  const [pointed, setPointed] = useState<number | null>(null);
  const columns = detailed
    ? "md:grid-cols-[15rem_minmax(0,1fr)_9rem] @min-[62rem]:grid-cols-[22rem_minmax(0,1fr)_10rem]"
    : "md:grid-cols-[11rem_minmax(0,1fr)_10rem]";
  const { shown, results, window } = useSignals(
    workspaceId,
    endpoints,
    incidents,
    limit
  );
  const moment =
    pointed === null
      ? null
      : window.start + pointed * (window.end - window.start);

  const point = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPointed(
      Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1)
    );
  };

  return (
    <div>
      <ul>
        {shown.map((endpoint, index) => {
          const health = results[index]!;
          const checks = health.data?.healthChecks ?? [];
          const near =
            moment === null ? null : nearestCheck(checks, moment, window);

          return (
            <li key={endpoint.id} className="border-b border-line">
              <Link
                to="/w/$workspaceId/endpoints/$endpointId"
                params={{ workspaceId, endpointId: String(endpoint.id) }}
                className={clsx(
                  "-mx-4 grid items-center gap-x-8 gap-y-3 rounded-lg px-4 hover:bg-hover",
                  detailed ? "py-6" : "py-4",
                  columns
                )}
              >
                <span className="min-w-0">
                  <span
                    className={clsx(
                      "block font-semibold",
                      detailed ? "text-xl wrap-anywhere" : "truncate text-lg"
                    )}
                  >
                    {endpoint.name}
                  </span>
                  {detailed ? (
                    <span className="block truncate font-mono text-sm text-ink-soft">
                      {endpoint.url}
                    </span>
                  ) : null}
                </span>
                <span
                  aria-hidden
                  className={clsx(
                    "relative block",
                    detailed ? "h-28" : "h-20",
                    PLOT
                  )}
                  onPointerMove={point}
                  onPointerLeave={() => setPointed(null)}
                >
                  <ChartPaper className="h-full">
                    <Marks
                      checks={checks}
                      start={window.start}
                      end={window.end}
                      incidents={incidents}
                      endpointId={endpoint.id}
                    />
                  </ChartPaper>
                  {pointed === null ? null : (
                    <span
                      className="absolute inset-y-0 w-px bg-pupil"
                      style={{ left: `${pointed * 100}%` }}
                    />
                  )}
                </span>
                <span
                  className={clsx(
                    "min-h-6 md:col-start-3 md:text-right",
                    detailed && "md:min-h-28"
                  )}
                >
                  {detailed && health.data ? (
                    <span className="block md:pb-2">
                      <DoorSign
                        state={describeEndpoint(
                          endpoint,
                          checks,
                          health.dataUpdatedAt
                        )}
                      />
                    </span>
                  ) : null}
                  {near ? (
                    <span
                      className={clsx(
                        "text-sm",
                        near.outcome === "healthy"
                          ? "text-ink-soft"
                          : "text-fail"
                      )}
                    >
                      {near.outcome === "healthy"
                        ? `${near.latencyMs.toLocaleString()} ms`
                        : describeCheck(near)}{" "}
                      at {clock(near.checkedAt)}
                    </span>
                  ) : health.data && detailed ? null : health.data ? (
                    <StateText
                      state={describeEndpoint(
                        endpoint,
                        checks,
                        health.dataUpdatedAt
                      )}
                    />
                  ) : (
                    <span className="text-ink-soft">
                      {health.isError ? "Health couldn’t load" : "Loading…"}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className={clsx("grid gap-x-8 pt-3 text-sm text-ink-soft", columns)}>
        <p className={clsx("flex justify-between gap-4", PLOT)}>
          <span>
            {window.live
              ? `${SIGNAL_MINUTES} minutes ago`
              : window.end
                ? `Last recorded checks, up to ${dateTime(window.end)}`
                : "No checks recorded yet"}
          </span>
          {window.live ? <span>Now</span> : null}
        </p>
        {endpoints.length > limit && !detailed ? (
          <p className="md:col-start-3 md:text-right">
            {endpoints.length - limit} more in Endpoints
          </p>
        ) : null}
      </div>
    </div>
  );
}

const Marks = memo(function Marks({
  checks,
  start,
  end,
  incidents,
  endpointId
}: Pick<SignalWindow, "start" | "end"> & {
  checks: HealthCheck[];
  incidents: Incident[];
  endpointId: number;
}) {
  const place = (moment: number) => ((moment - start) / (end - start)) * 100;
  const inside = checks.filter(
    ({ checkedAt }) => Date.parse(checkedAt) >= start
  );
  const healthy = inside.filter(({ outcome }) => outcome === "healthy");
  const slowest = Math.max(1, ...healthy.map(({ latencyMs }) => latencyMs));

  const places = inside.map(({ checkedAt }) => place(Date.parse(checkedAt)));
  // The usual time between checks. Longer breaks stay blank.
  const gaps = places
    .slice(1)
    .map((at, index) => Math.abs(at - places[index]!))
    .sort((left, right) => left - right);
  const apart = Math.min((gaps[Math.floor(gaps.length / 2)] ?? 2) * 1.1, 12);

  return (
    <span className="trail-reveal absolute inset-0 overflow-hidden">
      {incidents
        .filter(
          ({ endpoint, recoveredAt }) =>
            endpoint.id === endpointId &&
            (recoveredAt === null || Date.parse(recoveredAt) > start)
        )
        .map(({ id, startedAt, recoveredAt }) => {
          const from = Math.max(place(Date.parse(startedAt)), 0);
          const to = recoveredAt ? place(Date.parse(recoveredAt)) : 100;
          return (
            <span
              key={id}
              className="absolute inset-y-0 border-l-[3px] border-fail bg-fail/12"
              style={{ left: `${from}%`, width: `${Math.max(to - from, 0)}%` }}
            />
          );
        })}
      <Trace
        readings={inside.map(({ outcome, latencyMs }, index) => ({
          x: places[index]!,
          height: outcome === "healthy" ? latencyMs / slowest : null
        }))}
        span={100}
        apart={apart}
        wide={Math.min(apart, 1.6)}
        className="absolute inset-x-0 inset-y-3 h-[calc(100%-1.5rem)]"
      />
    </span>
  );
});
