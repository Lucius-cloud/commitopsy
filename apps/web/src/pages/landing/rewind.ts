import type { FieldShape } from "../../field/scene";
import {
  addCrater,
  addEvidence,
  createGround,
  smooth
} from "../../field/terrain";

/*
 * The example incident as a landscape. Across the field is time, so it is the
 * same picture as the timeline further down the page: the run and the
 * deployment are ridges as long as they took, and the outage is a crater that
 * begins at the first failed check.
 *
 * All times are minutes from that check.
 */

export const ROWS = 46;
const PER_MINUTE = 3.4;
const FAILURE_COLUMN = 64;

/** Where a moment is, across the field. */
export const columnAt = (minute: number) =>
  FAILURE_COLUMN + minute * PER_MINUTE;

export const COMMIT = { at: -13, row: 15 };
export const RUN = { from: -8.5, to: -2.6, row: 15 };
export const DEPLOYMENT = { from: -4.5, to: -3, row: 22 };
export const OUTAGE_ROW = 18;

/** What each part of the story rewinds to. */
const STOPS = [7, 0, -3, -8.5, -13, 7];
export const LAST = STOPS.length - 1;

/** The moment on show at a point in the story, resting at each part. */
export function minuteAt(progress: number): number {
  const part = Math.min(Math.floor(progress), LAST - 1);
  const from = STOPS[part]!;
  return from + (STOPS[part + 1]! - from) * smooth(progress - part);
}

/** The first point in the story that shows a moment. */
export function progressAt(minute: number): number {
  const part = STOPS.findIndex(
    (_, index) => index < LAST - 1 && minute >= STOPS[index + 1]!
  );
  if (part < 0) return LAST - 1;

  const from = STOPS[part]!;
  const share = (minute - from) / (STOPS[part + 1]! - from);
  // The inverse of smooth().
  return part + 0.5 - Math.sin(Math.asin(1 - 2 * Math.max(share, 0)) / 3);
}

/** The field at a point in the story. */
export function landscape(progress: number): FieldShape {
  const minute = minuteAt(progress);
  const now = columnAt(minute);
  const shape = createGround(ROWS, now);

  // The outage reaches from its first failed check to now.
  addCrater(shape, {
    from: columnAt(0),
    to: now,
    row: OUTAGE_ROW,
    radius: 7.5,
    size: smooth((minute + 0.6) / 1.4)
  });

  // Found while rewinding, and kept when the outage comes back. Links come
  // first, so what they connect covers their ends.
  const found = (part: number) => progress >= part - 0.4;
  const block = (from: number, to: number, row: number, thick = 1) => ({
    from: columnAt(from),
    to: columnAt(to),
    firstRow: row - thick,
    lastRow: row + thick,
    height: thick ? 1.5 : 0.8
  });
  if (found(4)) {
    // Only the commit matches here, so this link is dashed.
    addEvidence(shape, {
      ...block(COMMIT.at, RUN.from, COMMIT.row, 0),
      dashed: true
    });
    const commit = block(COMMIT.at, COMMIT.at, COMMIT.row);
    addEvidence(shape, {
      ...commit,
      from: Math.round(commit.from) - 1,
      to: Math.round(commit.to) + 1
    });
  }
  if (found(3)) {
    // GitHub named the run, so this one is unbroken.
    addEvidence(shape, {
      ...block(DEPLOYMENT.from, DEPLOYMENT.from, RUN.row, 0),
      lastRow: DEPLOYMENT.row
    });
    addEvidence(shape, block(RUN.from, RUN.to, RUN.row));
  }
  if (found(2)) {
    addEvidence(
      shape,
      block(DEPLOYMENT.from, DEPLOYMENT.to, DEPLOYMENT.row)
    );
  }

  return shape;
}
