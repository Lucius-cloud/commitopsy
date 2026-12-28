import type { FieldShape } from "./scene";

/*
 * What every field is made of: ground that rises as time passes over it,
 * craters where something failed, and ridges of evidence. Across is time.
 */

export const COLUMNS = 104;
const MOST_ROWS = 46;

export const smooth = (value: number) => {
  const x = Math.min(Math.max(value, 0), 1);
  return x * x * (3 - 2 * x);
};

/** What never changes, worked out once: fields change on every frame. */
const ROUGH = new Float32Array(COLUMNS * MOST_ROWS);
const SURFACE = new Float32Array(COLUMNS * MOST_ROWS);
for (let index = 0; index < ROUGH.length; index += 1) {
  const column = index % COLUMNS;
  const row = (index - column) / COLUMNS;
  // A number for each post that looks random, between 0 and 1.
  const value = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
  ROUGH[index] = value - Math.floor(value);
  SURFACE[index] =
    Math.sin(column * 0.16 + row * 0.09) * 0.3 +
    Math.sin(column * 0.07 - row * 0.21) * 0.3 +
    ROUGH[index]! * 0.5;
}

/** Ground up to a column. What hasn't happened yet lies flat. */
export function createGround(rows: number, now: number): FieldShape {
  const heights = new Float32Array(COLUMNS * rows);

  for (let column = 0; column < COLUMNS; column += 1) {
    const past = smooth((now - column) / 6 + 0.5);
    // Now is a wave across the field.
    const wave = 1.3 * Math.exp(-(((column - now) / 2.6) ** 2));
    for (let row = 0; row < rows; row += 1) {
      const index = row * COLUMNS + column;
      heights[index] = SURFACE[index]! * past + wave;
    }
  }

  return { heights, tones: new Float32Array(COLUMNS * rows) };
}

/** Raises the ground along a row, higher where the profile is. */
export function addRange(
  { heights }: FieldShape,
  profile: Float32Array,
  { row: middle, width, now }: { row: number; width: number; now: number }
) {
  const reach = Math.ceil(width * 2.2);
  const rows = heights.length / COLUMNS;
  const first = Math.max(Math.ceil(middle - reach), 0);
  const last = Math.min(Math.floor(middle + reach), rows - 1);

  for (let column = 0; column < COLUMNS; column += 1) {
    const height = profile[column]! * smooth(now - column + 1);
    if (height <= 0) continue;
    for (let row = first; row <= last; row += 1) {
      const index = row * COLUMNS + column;
      heights[index]! +=
        height *
        Math.exp(-(((row - middle) / width) ** 2)) *
        (0.7 + ROUGH[index]! * 0.5);
    }
  }
}

/** Sinks the ground where something failed. */
export function addCrater(
  { heights, tones }: FieldShape,
  {
    from,
    to,
    row: middle,
    radius: full,
    size
  }: {
    from: number;
    to: number;
    row: number;
    radius: number;
    /** From 0 to 1, while it opens. */
    size: number;
  }
) {
  if (size <= 0) return;

  const rows = heights.length / COLUMNS;
  const begins = from + full;
  const ends = Math.max(begins, to);
  const radius = full * size;

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const index = row * COLUMNS + column;
      const rough = ROUGH[index]!;
      const along = column - Math.min(Math.max(column, begins), ends);
      const away =
        Math.hypot(along, (row - middle) * 0.9) + rough * full * 0.29;
      const inside = size * smooth((radius - away) / 2.4 + 0.5);
      if (inside <= 0.01) continue;

      const deep = 0.7 + 2.1 * smooth(1 - away / (radius + 1)) + rough * 0.5;
      heights[index] = heights[index]! * (1 - inside) - deep * inside;
      tones[index] = -inside;
    }
  }
}

/** Raises a recorded change out of the ground, as a block with straight edges. */
export function addEvidence(
  { heights, tones }: FieldShape,
  block: {
    from: number;
    to: number;
    firstRow: number;
    lastRow: number;
    height: number;
    /** Two up and two down. */
    dashed?: boolean;
    /** False for a change that nothing links to the failure. */
    linked?: boolean;
  }
) {
  const rows = heights.length / COLUMNS;
  const from = Math.max(Math.round(block.from), 0);
  const to = Math.min(Math.round(block.to), COLUMNS - 1);

  const firstRow = Math.max(block.firstRow, 0);
  const lastRow = Math.min(block.lastRow, rows - 1);

  for (let row = firstRow; row <= lastRow; row += 1) {
    for (let column = from; column <= to; column += 1) {
      const step =
        block.lastRow - block.firstRow > to - from
          ? row - block.firstRow
          : column - from;
      if (block.dashed && step % 4 >= 2) continue;
      const index = row * COLUMNS + column;
      heights[index] = block.height;
      tones[index] = block.linked === false ? 0 : 1;
    }
  }
}
