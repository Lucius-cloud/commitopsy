import { useCallback, useMemo, type ReactNode } from "react";

import type { Endpoint, HealthCheck, IncidentPage } from "../api/contracts";
import { Landscape, type Picture, type Sign } from "./landscape";
import {
  columnAt,
  healthLandscape,
  laneRow,
  type Span
} from "./landscape-model";
import { nearestCheck } from "./overview-model";
import { useSignals } from "./overview-signals";

const MOST_LANES = 4;
const MINUTE = 60_000;

/** The latest health checks of a workspace, as a landscape to go back over. */
export function WorkspaceLandscape({
  workspaceId,
  endpoints,
  incidents,
  children
}: {
  workspaceId: string;
  /** Left out while loading. */
  endpoints: Endpoint[] | undefined;
  incidents: IncidentPage["incidents"] | undefined;
  children: ReactNode;
}) {
  const { shown, results, window } = useSignals(
    workspaceId,
    endpoints ?? [],
    incidents ?? [],
    MOST_LANES
  );
  // Waits for everything, so the ground comes up in one piece.
  const loaded =
    endpoints !== undefined && results.every(({ isPending }) => !isPending);
  const lanes = results.map(({ data }) => data?.healthChecks ?? []);
  const names = shown.map(({ name }) => name);

  // Queries return new objects on every refresh, so compare what is drawn.
  const { start, end, live } = window;
  const version = JSON.stringify([
    loaded,
    start,
    end,
    names,
    lanes.map(([check]) => check?.id)
  ]);
  const known = useMemo(
    () => ({ lanes, names, span: { start, end } }),
    // `version` stands for the rest.
    [version]
  );

  const draw = useCallback(
    (moment: number): Picture => {
      const { lanes, names, span } = known;
      return {
        shape: healthLandscape(lanes, span, moment),
        signs: lanes.flatMap((checks, lane) =>
          sign(checks, names[lane]!, lane, lanes.length, span, moment)
        ),
        middle: columnAt(moment, span) - 5
      };
    },
    [known]
  );
  const arrival = useMemo(() => {
    const { lanes, span } = known;
    const lane = lanes.reduce(
      (latest, [check], index) =>
        check && check.checkedAt > (lanes[latest]?.[0]?.checkedAt ?? "")
          ? index
          : latest,
      0
    );
    const check = lanes[lane]?.[0];
    return check && loaded
      ? {
          id: check.id,
          column: columnAt(span.end, span) - 1,
          row: laneRow(lane, lanes.length)
        }
      : undefined;
  }, [known, loaded]);
  const marks = useMemo(() => minutes(known.lanes, known.span), [known]);

  return (
    <Landscape
      span={loaded ? known.span : undefined}
      draw={draw}
      arrival={arrival}
      player={
        marks.length > 1
          ? { label: "Rewind the health checks", marks, live }
          : undefined
      }
    >
      {children}
    </Landscape>
  );
}

/** What an endpoint last answered at a moment. */
function sign(
  checks: HealthCheck[],
  name: string,
  lane: number,
  lanes: number,
  span: Span,
  moment: number
): Sign[] {
  const past = checks.filter(
    ({ checkedAt }) => Date.parse(checkedAt) <= moment + MINUTE / 2
  );
  const check = nearestCheck(past, moment, { ...span, live: true });
  if (!check) return [];

  const failed = check.outcome === "unhealthy";
  return [
    {
      key: name + lane,
      text: `${name}, ${failed ? "failed" : `${check.latencyMs.toLocaleString()} ms`}`,
      tone: failed ? "fail" : "plain",
      column: columnAt(moment, span) - 1,
      row: laneRow(lane, lanes),
      height: failed ? 0.4 : 2.2
    }
  ];
}

/** One mark for each minute with a check. It failed if any endpoint did. */
function minutes(lanes: HealthCheck[][], { start, end }: Span) {
  const found = new Map<number, boolean>();
  for (const { checkedAt, outcome } of lanes.flat()) {
    const at = Date.parse(checkedAt);
    if (at < start || at > end) continue;
    const minute = Math.round((at - start) / MINUTE);
    found.set(minute, found.get(minute) || outcome === "unhealthy");
  }
  return [...found].map(([minute, failed]) => ({
    at: Math.min(start + minute * MINUTE, end),
    failed
  }));
}
