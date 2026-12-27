import clsx from "clsx";
import { useEffect } from "react";

import type { Endpoint, IncidentPage } from "../api/contracts";
import { useField } from "../field/use-field";
import { healthShape } from "./overview-model";
import { useSignals } from "./overview-signals";

const COLUMNS = 23;
const MOST_ROWS = 6;

/**
 * The latest health checks of each endpoint as a row of posts. The list below
 * it has the same checks in a form that can be read.
 */
export function HealthField({
  workspaceId,
  endpoints,
  incidents
}: {
  workspaceId: string;
  endpoints: Endpoint[];
  incidents: IncidentPage["incidents"];
}) {
  const { shown, results, window } = useSignals(
    workspaceId,
    endpoints,
    incidents,
    MOST_ROWS
  );
  const rows = shown.length;

  const { canvas, scene, ready } = useField(async () => {
    const { distanceFor } = await import("../field/scene");
    return {
      columns: COLUMNS,
      rows: MOST_ROWS,
      rowSpacing: 0.95,
      onPage: true,
      view: ({ width, height }) => ({
        x: 0,
        z: 0,
        distance: distanceFor(14, width / height),
        elevation: 0.6,
        turn: 0.38
      })
    };
  });

  // Waits for everything, so the posts come up together.
  const loaded = results.every(({ isPending }) => !isPending);
  const checks = results.map(({ data }) => data?.healthChecks ?? []);
  // Queries return new objects on every refresh, so compare what is drawn.
  const latest = checks.map(([check]) => check?.id ?? 0).join();
  useEffect(() => {
    if (!loaded) return;

    // Failing endpoints come first in the list, and stand in front here.
    const empty = Array.from({ length: Math.ceil((MOST_ROWS - rows) / 2) }, () => []);
    const placed = [...empty, ...checks.toReversed()];
    scene?.setShape(healthShape(placed, window, COLUMNS, MOST_ROWS));
  }, [scene, loaded, latest, rows]);

  return (
    <canvas
      ref={canvas}
      aria-hidden
      className={clsx(
        "size-full transition-opacity duration-500 ease-out",
        ready && loaded ? "opacity-100" : "opacity-0"
      )}
    />
  );
}
