import type { FieldOptions } from "./scene";
import { COLUMNS } from "./terrain";

/**
 * How a landscape is looked at: from above its near edge, with the text of the
 * page over the haze behind it.
 */
export async function landscapeSettings({
  rows,
  middle,
  above
}: {
  rows: number;
  /** The column in the middle of a wide screen. */
  middle: number;
  /** How much of the top belongs to text, in pixels. */
  above: (wide: boolean) => number;
}): Promise<FieldOptions> {
  const { distanceFor, lookPast, SPACING } = await import("./scene");
  const xAt = (column: number) => (column - (COLUMNS - 1) / 2) * SPACING;

  return {
    columns: COLUMNS,
    rows,
    view: (size, focus) => {
      const aspect = size.width / size.height;
      const wide = aspect > 1;
      const distance = Math.max(distanceFor(wide ? 47 : 19, aspect), 44);
      // A short screen looks across the field instead of down on it.
      const elevation = wide
        ? 0.42 + 0.2 * Math.min(Math.max((size.height - 540) / 260, 0), 1)
        : 0.62;
      // The field begins below the text, however short the screen is.
      const horizon = wide ? 0.41 : 0.5;
      const lower = Math.max(above(wide) / size.height - horizon, 0);

      return {
        // Everything fits on a wide screen. A narrow one follows the moment.
        x: xAt(wide ? middle : focus),
        z: (wide ? -8.2 : -12) - lookPast(lower, distance, elevation),
        distance,
        elevation
      };
    }
  };
}
