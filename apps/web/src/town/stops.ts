import * as THREE from "three";

import type { Hour } from "./sky";

/*
 * The stops of the story, from the failure back to the commit, then over the
 * whole road, and last to where the visitor may break things.
 */

/** What the camera does at a stop. */
export interface View {
  eye: [number, number, number];
  look: [number, number, number];
  /** Where on the screen `look` ends up, from -1 to 1. */
  wide: number;
  /** Degrees from top to bottom. */
  angle: number;
  /** On a phone, where the text is above or below the picture. */
  narrow: {
    eye?: [number, number, number];
    look?: [number, number, number];
    low: number;
    angle: number;
  };
  /** Which of the hours it is, from night (0) over evening (1) to day (2). */
  time: number;
}

export const STOP = {
  printer: 0,
  town: 1,
  shop: 2,
  cart: 3,
  mill: 4,
  desk: 5,
  above: 6,
  yours: 7
} as const;

export const VIEWS: View[] = [
  {
    eye: [-1.5, 2.7, 11.5],
    look: [0, 3.15, -3.2],
    wide: 0.44,
    angle: 30,
    narrow: { low: 0.45, angle: 46 },
    time: 0
  },
  {
    eye: [-5.2, 5.6, 5.5],
    look: [0.9, 3.5, -18],
    wide: 0.2,
    angle: 34,
    narrow: { look: [1.5, 3.5, -18], low: -0.3, angle: 52 },
    time: 0.8
  },
  {
    eye: [-2.4, 2.3, -3.4],
    look: [4.5, 3.05, -14.6],
    wide: 0.4,
    angle: 34,
    narrow: { low: -0.3, angle: 49 },
    time: 1.15
  },
  {
    eye: [-5.4, 1.9, -12.4],
    look: [-1.5, 1.5, -19.6],
    wide: 0.36,
    angle: 32,
    narrow: {
      eye: [-5.6, 2.1, -10],
      look: [-0.7, 1.6, -18.9],
      low: -0.28,
      angle: 50
    },
    time: 1.5
  },
  {
    eye: [-7.4, 2.1, -17.2],
    look: [-0.3, 4, -30.6],
    wide: 0.42,
    angle: 46,
    narrow: { low: -0.3, angle: 58 },
    time: 1.85
  },
  {
    eye: [-9.9, 1.75, -35.4],
    look: [-13, 1.45, -41.6],
    wide: 0.42,
    angle: 32,
    narrow: { low: -0.3, angle: 46 },
    time: 2
  },
  {
    eye: [-6.5, 18.5, 9.5],
    look: [-2.6, 1, -27],
    wide: 0.28,
    angle: 42,
    narrow: { look: [-0.4, 1, -27], low: -0.3, angle: 64 },
    time: 2
  },
  {
    eye: [-4.4, 3.3, -3.6],
    look: [2.2, 2.9, -18],
    wide: 0.42,
    angle: 38,
    narrow: {
      eye: [-5.6, 3.6, -3],
      look: [2.3, 2.6, -17.5],
      low: -0.34,
      angle: 54
    },
    time: 0.6
  }
];

const hour = (
  sun: number,
  stars: number,
  colors: Record<
    | "top"
    | "middle"
    | "low"
    | "glow"
    | "mist"
    | "lit"
    | "shade"
    | "key"
    | "air"
    | "earth",
    string
  >,
  key: number,
  air: number,
  lamps: number
) => ({
  sun,
  stars,
  ...(Object.fromEntries(
    Object.entries(colors).map(([name, color]) => [
      name,
      new THREE.Color(color)
    ])
  ) as Record<keyof typeof colors, THREE.Color>),
  strength: { key, air },
  lamps
});

/** The story is told backwards, so night turns into evening, and evening into day. */
export const HOURS = [
  hour(
    -3.5,
    1,
    {
      top: "#082433",
      middle: "#1f5a66",
      low: "#e58a4c",
      glow: "#8f4a24",
      mist: "#5b5a58",
      lit: "#d98763",
      shade: "#123442",
      key: "#ffd0a0",
      air: "#a7c0bb",
      earth: "#33503f"
    },
    2.9,
    0.95,
    1
  ),
  hour(
    1.6,
    0.28,
    {
      top: "#12383f",
      middle: "#3b6f6c",
      low: "#f0a04e",
      glow: "#e88434",
      mist: "#d08a4c",
      lit: "#ffb877",
      shade: "#4d6a6c",
      key: "#ffc98d",
      air: "#a9c6c0",
      earth: "#4a6a4f"
    },
    2.8,
    1.15,
    0.85
  ),
  hour(
    6,
    0,
    {
      top: "#3a8090",
      middle: "#9cc4b8",
      low: "#f4d08d",
      glow: "#f0b866",
      mist: "#e3c891",
      lit: "#ffe9c4",
      shade: "#8fa9a8",
      key: "#ffe3b5",
      air: "#cfe0d8",
      earth: "#64805a"
    },
    3.7,
    1.75,
    0.3
  )
] satisfies Array<Hour & { strength: object }>;
