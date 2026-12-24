import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { memo, useState, type PointerEvent, type ReactNode } from "react";

import type { Endpoint, HealthCheck, IncidentPage } from "../api/contracts";
import { latestHealthQuery } from "../api/queries";
import { signalStage } from "../stage/model";
import { Stage } from "../stage/stage";
import { clock, dateTime } from "../ui/time";
import { Cross, StateText } from "./endpoints/health";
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
/** More rows than this can't be told apart in the distance. */
const STAGE_LANES = 6;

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

/** The same checks as the list below it, standing on the stage. */
export function SignalStage({
  workspaceId,
  endpoints,
  incidents,
  tall,
  children
}: {
  workspaceId: string;
  endpoints: Endpoint[] | undefined;
  incidents: Incident[] | undefined;
  tall?: boolean;
  children: ReactNode;
}) {
  const { shown, results, window } = useSignals(
    workspaceId,
    endpoints ?? [],
    incidents ?? [],
    STAGE_LANES
  );
  // Waits for everything, so the marks rise together.
  const loaded =
    endpoints && incidents && results.every(({ isPending }) => !isPending);

  return (
    <Stage
      model={
        loaded
          ? signalStage(
              shown.map(({ id }, index) => ({
                endpointId: id,
                checks: results[index]!.data?.healthChecks ?? []
              })),
              incidents,
              window
            )
          : undefined
      }
      tall={tall ?? false}
      start={
        loaded && window.end
          ? "Each mark is a health check. Taller took longer to answer, and a cross failed."
          : null
      }
      end={loaded && window.live ? "Now" : null}
    >
      {children}
    </Stage>
  );
}

/**
 * Every endpoint on one clock, so failures that happened together line up.
 * Taller marks took longer to answer. A cross is a failed check.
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
    ? "md:grid-cols-[18rem_minmax(0,1fr)_11rem]"
    : "md:grid-cols-[12rem_minmax(0,1fr)_11rem]";
  const { shown, results, window } = useSignals(
    workspaceId,
    endpoints,
    incidents,
    limit
  );
  const moment =
    pointed === null ? null : window.start + pointed * (window.end - window.start);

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
          const near = moment === null ? null : nearestCheck(checks, moment, window);

          return (
            <li key={endpoint.id} className="border-t border-line">
              <Link
                to="/w/$workspaceId/endpoints/$endpointId"
                params={{ workspaceId, endpointId: String(endpoint.id) }}
                className={clsx(
                  "grid items-center gap-x-6 gap-y-2 px-5 py-3 hover:bg-hover md:px-6",
                  columns
                )}
              >
                <span className="min-w-0">
                  <span
                    className={clsx(
                      "block font-medium",
                      detailed ? "wrap-anywhere" : "truncate"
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
                  className={clsx("relative block h-14", PLOT)}
                  onPointerMove={point}
                  onPointerLeave={() => setPointed(null)}
                >
                  <Marks
                    checks={checks}
                    start={window.start}
                    end={window.end}
                    incidents={incidents}
                    endpointId={endpoint.id}
                  />
                  {pointed === null ? null : (
                    <span
                      className="absolute inset-y-0 w-px bg-ink-soft"
                      style={{ left: `${pointed * 100}%` }}
                    />
                  )}
                </span>
                <span className="min-h-6 md:col-start-3 md:text-right">
                  {near ? (
                    <span
                      className={clsx(
                        "text-sm",
                        near.outcome === "healthy" ? "text-ink-soft" : "text-fail"
                      )}
                    >
                      {near.outcome === "healthy"
                        ? `${near.latencyMs.toLocaleString()} ms`
                        : describeCheck(near)}{" "}
                      at {clock(near.checkedAt)}
                    </span>
                  ) : health.data ? (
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
      <div
        className={clsx(
          "grid gap-x-6 border-t border-line px-5 py-3 text-sm text-ink-soft md:px-6",
          columns
        )}
      >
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
  const inside = checks.filter(({ checkedAt }) => Date.parse(checkedAt) >= start);
  const healthy = inside.filter(({ outcome }) => outcome === "healthy");
  const slowest = Math.max(1, ...healthy.map(({ latencyMs }) => latencyMs));

  return (
    <span className="trail-reveal absolute inset-0 overflow-hidden rounded-sm">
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
              className="absolute inset-y-0 border-l-2 border-fail bg-fail/15"
              style={{ left: `${from}%`, width: `${Math.max(to - from, 0)}%` }}
            />
          );
        })}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full stroke-line-strong"
      >
        <path
          strokeWidth="2.5"
          vectorEffect="non-scaling-stroke"
          d={healthy
            .map(({ checkedAt, latencyMs }) => {
              const height = 14 + (latencyMs / slowest) * 74;
              return `M${place(Date.parse(checkedAt)).toFixed(2)} 96V${(96 - height).toFixed(1)}`;
            })
            .join("")}
        />
      </svg>
      {inside
        .filter(({ outcome }) => outcome === "unhealthy")
        .map(({ id, checkedAt }) => (
          <span
            key={id}
            className="absolute bottom-0.5 -translate-x-1/2"
            style={{ left: `${place(Date.parse(checkedAt))}%` }}
          >
            <Cross className="size-2.5" />
          </span>
        ))}
    </span>
  );
});
