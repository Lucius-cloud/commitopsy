import { MathUtils } from "three";

const { lerp } = MathUtils;

/** What is left of a polygon on one side of a line along an axis. */
const cut = (
  shape: Point[],
  axis: 0 | 1,
  edge: number,
  keep: 1 | -1
): Point[] =>
  shape.flatMap((here, index) => {
    const before = shape.at(index - 1)!;
    const inside = (point: Point) => (point[axis] - edge) * keep >= 0;
    if (inside(here) === inside(before)) return inside(here) ? [here] : [];
    const share = (edge - before[axis]) / (here[axis] - before[axis]);
    const crossing: Point = [
      lerp(before[0], here[0], share),
      lerp(before[1], here[1], share)
    ];
    return inside(here) ? [crossing, here] : [crossing];
  });
export type Point = [number, number];

/** How a pane breaks when it is hit at [0, 0]. Always the same way. */
export function shatter(
  left: number,
  right: number,
  bottom: number,
  top: number
) {
  const SPOKES = 11;
  const RINGS = [0, 0.34, 0.95, 5];
  const at = (spoke: number, ring: number): Point => {
    const wobble = Math.sin((spoke % SPOKES) * 12.9 + ring * 4.1);
    const angle = ((spoke + wobble * 0.3) / SPOKES) * Math.PI * 2;
    const reach = RINGS[ring]! * (1 + wobble * 0.22);
    return [Math.cos(angle) * reach, Math.sin(angle) * reach];
  };
  return Array.from({ length: SPOKES }, (_, spoke) =>
    [1, 2, 3].map((ring) => {
      const corners: Point[] = [
        at(spoke, ring - 1),
        at(spoke, ring),
        at(spoke + 1, ring),
        ...(ring > 1 ? [at(spoke + 1, ring - 1)] : [])
      ];
      return cut(
        cut(cut(cut(corners, 0, left, 1), 0, right, -1), 1, bottom, 1),
        1,
        top,
        -1
      );
    })
  )
    .flat()
    .filter(({ length }) => length > 2);
}
