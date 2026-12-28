import type { Investigation } from "../../api/contracts";
import type { Picture, Sign } from "../landscape";
import {
  columnAt,
  evidenceRow,
  incidentLandscape,
  laneRow,
  MOST_EVIDENCE
} from "../landscape-model";
import { buildAxis, buildConnectors, limitRows, type EvidenceRow } from "./model";
import { rowLabel } from "./trail";

/** The incident as a landscape, on the same clock as the trail below it. */
export function incidentPicture(
  investigation: Investigation,
  all: EvidenceRow[],
  associated: Set<string>,
  now: number
) {
  const axis = buildAxis(investigation, now);
  const span = { start: axis.start, end: axis.end };
  const checks = investigation.healthChecks.filter(({ checkedAt }) =>
    axis.contains(Date.parse(checkedAt))
  );
  // There is room for a few. What is linked comes first, then what is nearest.
  const inside = all.filter(
    ({ start, end }) =>
      start !== null && start <= axis.end && (end ?? start) >= axis.start
  );
  const linked = inside.filter(({ key }) => associated.has(key));
  const rows = (
    linked.length >= MOST_EVIDENCE
      ? linked
      : limitRows(inside, associated, MOST_EVIDENCE - linked.length)
  ).slice(0, MOST_EVIDENCE);
  const connectors = buildConnectors(rows, axis);

  const draw = (moment: number): Picture => {
    const signs: Sign[] = rows
      .filter(({ start }) => start! <= moment)
      .map((row) => ({
        key: row.key,
        text: rowLabel(row),
        tone: associated.has(row.key) ? "trail" : "plain",
        column: columnAt(Math.max(row.start!, axis.start), span) + 1,
        row: evidenceRow(rows.indexOf(row)),
        height: 1.8
      }));
    if (moment >= axis.failure) {
      signs.push({
        key: "failure",
        text: "First failure",
        tone: "fail",
        column: columnAt(axis.failure, span),
        row: laneRow(0, 1) - 2,
        height: 0.8
      });
    }

    return {
      shape: incidentLandscape(
        checks,
        rows,
        connectors,
        associated,
        span,
        moment
      ),
      signs,
      // What came before the failure matters more than how long it lasted.
      middle: columnAt(Math.min(moment, axis.failure), span) - 3
    };
  };

  return {
    span,
    draw,
    marks: checks.map(({ checkedAt, outcome }) => ({
      at: Date.parse(checkedAt),
      failed: outcome === "unhealthy"
    }))
  };
}
