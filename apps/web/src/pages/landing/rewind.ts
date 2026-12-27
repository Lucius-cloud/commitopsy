import type { FieldShape } from "../../field/scene";

/*
 * The example incident as a landscape. Across the field is time, so it is the
 * same picture as the timeline further down the page: the run and the
 * deployment are ridges as long as they took, and the outage is a crater that
 * begins at the first failed check.
 *
 * All times are minutes from that check.
 */

export const COLUMNS = 104;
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

const smooth = (value: number) => {
  const x = Math.min(Math.max(value, 0), 1);
  return x * x * (3 - 2 * x);
};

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

/** A number for a post that never changes, between 0 and 1. */
const grain = (column: number, row: number) => {
  const value = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** What never changes, worked out once: this runs on every frame of a scroll. */
const ROUGH = new Float32Array(COLUMNS * ROWS);
const SURFACE = new Float32Array(COLUMNS * ROWS);
for (let index = 0; index < ROUGH.length; index += 1) {
  const column = index % COLUMNS;
  const row = (index - column) / COLUMNS;
  ROUGH[index] = grain(column, row);
  SURFACE[index] =
    Math.sin(column * 0.16 + row * 0.09) * 0.3 +
    Math.sin(column * 0.07 - row * 0.21) * 0.3 +
    ROUGH[index]! * 0.5;
}

/** The field at a point in the story. */
export function landscape(progress: number): FieldShape {
  const minute = minuteAt(progress);
  const now = columnAt(minute);
  const heights = new Float32Array(COLUMNS * ROWS);
  const tones = new Float32Array(COLUMNS * ROWS);

  // Found while rewinding, and kept when the outage comes back.
  const found = (part: number) => progress >= part - 0.4;
  const ridge = (column: number, row: number) => {
    const within = (at: number, from: number, to: number) =>
      at >= Math.round(from) && at <= Math.round(to);
    const start = columnAt(DEPLOYMENT.from);

    if (found(2)) {
      if (
        Math.abs(row - DEPLOYMENT.row) <= 1 &&
        within(column, start, columnAt(DEPLOYMENT.to))
      )
        return 1.5;
    }
    if (found(3)) {
      if (
        Math.abs(row - RUN.row) <= 1 &&
        within(column, columnAt(RUN.from), columnAt(RUN.to))
      )
        return 1.5;
      // GitHub named the run, so this link is unbroken.
      if (
        column === Math.round(start) &&
        within(row, RUN.row, DEPLOYMENT.row)
      )
        return 0.8;
    }
    if (found(4)) {
      const commit = Math.round(columnAt(COMMIT.at));
      if (Math.abs(row - COMMIT.row) <= 1 && Math.abs(column - commit) <= 1)
        return 1.5;
      // Only the commit matches here, so this one is dashed.
      if (
        row === COMMIT.row &&
        within(column, commit, columnAt(RUN.from)) &&
        (column - commit) % 4 < 2
      )
        return 0.8;
    }
    return 0;
  };

  // The outage reaches from its first failed check to now.
  const wide = 7.5;
  const size = smooth((minute + 0.6) / 1.4);
  const begins = FAILURE_COLUMN + wide;
  const ends = Math.max(begins, now);

  for (let column = 0; column < COLUMNS; column += 1) {
    // What hasn't happened yet lies flat. Now is a wave across the field.
    const past = smooth((now - column) / 6 + 0.5);
    const wave = 1.3 * Math.exp(-(((column - now) / 2.6) ** 2));

    for (let row = 0; row < ROWS; row += 1) {
      const index = row * COLUMNS + column;
      const rough = ROUGH[index]!;
      let height = SURFACE[index]! * past + wave;

      const along = column - Math.min(Math.max(column, begins), ends);
      const away = Math.hypot(along, (row - OUTAGE_ROW) * 0.9) + rough * 2.2;
      const radius = wide * size;
      const inside = size * smooth((radius - away) / 2.4 + 0.5);
      if (inside > 0.01) {
        const deep = 0.7 + 2.1 * smooth(1 - away / (radius + 1)) + rough * 0.5;
        height = height * (1 - inside) - deep * inside;
        tones[index] = -inside;
      }

      const evidence = ridge(column, row);
      if (evidence > 0) {
        height = evidence;
        tones[index] = 1;
      }
      heights[index] = height;
    }
  }

  return { heights, tones };
}
