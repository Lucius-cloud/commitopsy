import type { HealthCheck, IncidentPage } from "../api/contracts";
import type { FieldShape } from "../field/scene";
import {
  addCrater,
  addEvidence,
  addRange,
  COLUMNS,
  createGround
} from "../field/terrain";
import type { Connector, EvidenceRow } from "./investigation/model";

/*
 * What a workspace has recorded, as the same landscape as on the public page.
 * Time runs across it. Each endpoint is a range of hills, higher where it took
 * longer to answer, and it sinks into a crater where its checks failed.
 */

export const ROWS = 46;
const FIRST = 14;
const LAST = 82;

export interface Span {
  start: number;
  end: number;
}

/** Where a moment is, across the field. */
export const columnAt = (moment: number, { start, end }: Span) =>
  FIRST + ((moment - start) / Math.max(end - start, 1)) * (LAST - FIRST);

/** The rows that endpoints stand on, the first one at the front. */
export const laneRow = (lane: number, lanes: number) =>
  Math.round(15 + ((lanes - 1) / 2 - lane) * 6.5);

/** Failed checks in a row, as the time from the first to the last of them. */
export function failures(checks: HealthCheck[]): Span[] {
  const spans: Span[] = [];
  let current: Span | null = null;

  const inOrder = checks.toSorted(
    (left, right) => Date.parse(left.checkedAt) - Date.parse(right.checkedAt)
  );
  for (const { checkedAt, outcome } of inOrder) {
    const moment = Date.parse(checkedAt);
    if (outcome === "healthy") {
      current = null;
    } else if (current) {
      current.end = moment;
    } else {
      current = { start: moment, end: moment };
      spans.push(current);
    }
  }

  return spans;
}

/** The health of each lane up to a moment. */
export function healthLandscape(
  lanes: HealthCheck[][],
  span: Span,
  moment: number
): FieldShape {
  const now = columnAt(moment, span);
  const shape = createGround(ROWS, now);
  const alone = lanes.length === 1;

  lanes.forEach((checks, lane) => {
    const row = laneRow(lane, lanes.length);
    const healthy = checks.filter(({ outcome }) => outcome === "healthy");
    const slowest = Math.max(1, ...healthy.map(({ latencyMs }) => latencyMs));
    const profile = new Float32Array(COLUMNS);

    for (const { checkedAt, latencyMs } of healthy) {
      const middle = columnAt(Date.parse(checkedAt), span);
      const height = 0.7 + 2.3 * (latencyMs / slowest);
      // Checks further apart than this stand alone, as they were recorded.
      for (let column = Math.ceil(middle - 1.5); column <= middle + 1.5; column += 1) {
        if (column >= 0 && column < COLUMNS) {
          profile[column] = Math.max(profile[column]!, height);
        }
      }
    }
    addRange(shape, profile, { row, width: alone ? 2.6 : 1.7, now });
  });

  lanes.forEach((checks, lane) => {
    for (const { start, end } of failures(checks)) {
      const from = columnAt(start, span);
      const to = columnAt(end, span);
      if (to < 0 || from > now) continue;

      addCrater(shape, {
        from,
        to: Math.min(to, now),
        row: laneRow(lane, lanes.length),
        radius: Math.min(3 + (to - from) / 5, alone ? 7 : 4),
        size: Math.min((now - from + 0.5) / 4, 1)
      });
    }
  });

  return shape;
}

const EVIDENCE_ROWS = [24, 30, 36];
export const MOST_EVIDENCE = EVIDENCE_ROWS.length;
export const evidenceRow = (index: number) => EVIDENCE_ROWS[index]!;

/** An incident with the changes recorded around it, up to a moment. */
export function incidentLandscape(
  checks: HealthCheck[],
  rows: EvidenceRow[],
  connectors: Connector[],
  linked: Set<string>,
  span: Span,
  moment: number
): FieldShape {
  const shape = healthLandscape([checks], span, moment);
  const at = (value: number) => columnAt(value, span);

  // Links come first, so what they connect covers their ends.
  for (const { from, to, at: created, exact } of connectors) {
    if (created > moment || Math.max(from, to) >= MOST_EVIDENCE) continue;
    addEvidence(shape, {
      from: at(created),
      to: at(created),
      firstRow: evidenceRow(Math.min(from, to)),
      lastRow: evidenceRow(Math.max(from, to)),
      height: 0.9,
      dashed: !exact
    });
  }

  rows.slice(0, MOST_EVIDENCE).forEach((row, index) => {
    if (row.start === null || row.start > moment || row.start > span.end) return;
    // Without a recorded end, only the beginning is known.
    const end = Math.min(row.end ?? row.start, moment);
    if (end < span.start) return;

    addEvidence(shape, {
      from: at(Math.max(row.start, span.start)),
      to: Math.max(at(end), at(row.start) + 1),
      firstRow: evidenceRow(index) - 1,
      lastRow: evidenceRow(index) + 1,
      height: linked.has(row.key) ? 1.7 : 1.3,
      linked: linked.has(row.key)
    });
  });

  return shape;
}

type Incident = IncidentPage["incidents"][number];

export interface Crater {
  incident: Incident;
  column: number;
  row: number;
  radius: number;
  lasted: number;
}

/** Every incident as a crater: where is when, and size is how long. */
export function placeIncidents(incidents: Incident[], now: number): Crater[] {
  const times = incidents.map(({ startedAt }) => Date.parse(startedAt));
  const start = Math.min(...times);
  const span = { start, end: Math.max(now, start + 60_000) };
  const lengths = incidents.map(
    ({ startedAt, recoveredAt }) =>
      (recoveredAt ? Date.parse(recoveredAt) : now) - Date.parse(startedAt)
  );
  const longest = Math.max(1, ...lengths);
  // Each endpoint keeps to a row of its own.
  const endpoints = [...new Set(incidents.map(({ endpoint }) => endpoint.id))];

  return incidents.map((incident, index) => ({
    incident,
    column: columnAt(times[index]!, span),
    row: 11 + ((endpoints.indexOf(incident.endpoint.id) * 8) % 24),
    radius: 2.4 + 4.6 * Math.sqrt(Math.max(lengths[index]!, 0) / longest),
    lasted: lengths[index]!
  }));
}

export function incidentsLandscape(craters: Crater[]): FieldShape {
  const shape = createGround(ROWS, COLUMNS + 10);
  for (const { column, row, radius } of craters) {
    addCrater(shape, {
      from: column - radius,
      to: column,
      row,
      radius,
      size: 1
    });
  }
  return shape;
}
