import * as THREE from "three";

/* Chance that always falls the same way, so that the town never changes. */

const { lerp, smoothstep } = THREE.MathUtils;

export const hash = (x: number, y: number) => {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
};
export const noise = (x: number, y: number) => {
  const left = Math.floor(x);
  const low = Math.floor(y);
  const u = smoothstep(x - left, 0, 1);
  const v = smoothstep(y - low, 0, 1);
  return lerp(
    lerp(hash(left, low), hash(left + 1, low), u),
    lerp(hash(left, low + 1), hash(left + 1, low + 1), u),
    v
  );
};
/** Noise in noise. With `ridged`, its tops are sharp, as those of rock are. */
export const fractal = (
  x: number,
  y: number,
  octaves: number,
  ridged = false
) => {
  let sum = 0;
  let share = 0.5;
  let before = 1;
  for (let octave = 0; octave < octaves; octave += 1) {
    let value = noise(x, y);
    if (ridged) {
      value = (1 - Math.abs(value * 2 - 1)) ** 2;
      // Detail belongs on the ridges. Valleys fill up and are smooth.
      value *= before;
      before = Math.min(value * 1.6, 1);
    }
    sum += value * share;
    share *= 0.5;
    [x, y] = [x * 1.72 + y * 1.1 + 5.2, y * 1.72 - x * 1.1 + 1.3];
  }
  return sum;
};
