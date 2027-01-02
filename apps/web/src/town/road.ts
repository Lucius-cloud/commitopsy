import * as THREE from "three";

/*
 * The receipt as a road. It is a ribbon that is known by its length: the end
 * that was printed first lies nearest, and the rest follows the printer away.
 */

export const ROAD = 3.2;
/** How high above the road the paper leaves the printer. */
export const SLOT = 3.1;
/** The bend where the hanging paper meets the ground. */
const BEND = 1.5;
/** From the point where the paper touches the ground to the slot. */
export const HANGING = (BEND * Math.PI) / 2 + SLOT - BEND;
const LIFT = 0.05;
const STEP = 0.1;

interface RoadSpot {
  position: THREE.Vector3;
  /** Away from the visitor, along the road. */
  ahead: THREE.Vector3;
  right: THREE.Vector3;
}

/** Straight past the first stop, and winding after that. */
const heading = (at: number) =>
  at < 11 ? 0 : -0.5 * Math.sin((at - 11) / 8) * Math.min((at - 11) / 6, 1);

const course: Array<[x: number, z: number]> = [[0, 0]];
for (let at = 0; at < 80; at += STEP) {
  const [x, z] = course.at(-1)!;
  const angle = heading(at + STEP / 2);
  course.push([x + Math.sin(angle) * STEP, z - Math.cos(angle) * STEP]);
}

/** The middle of the road, this far along it. */
export function along(at: number): RoadSpot {
  const angle = heading(at);
  const ahead = new THREE.Vector3(Math.sin(angle), 0, -Math.cos(angle));
  const right = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
  const steps = THREE.MathUtils.clamp(at, 0, 79.5) / STEP;
  const index = Math.floor(steps);
  const [x, z] = course[index]!;
  const [nextX, nextZ] = course[index + 1]!;
  const share = steps - index;
  const position = new THREE.Vector3(
    x + (nextX - x) * share,
    0,
    z + (nextZ - z) * share
  );
  if (at < 0) position.z -= at;
  return { position, ahead, right };
}

/** The end of the paper still wants to be a roll. */
const CURLED = 1.9;
const curl: Array<[back: number, up: number, pitch: number]> = [];
{
  let back = 0;
  let up = 0;
  const steps = 60;
  for (let index = 0; index <= steps; index += 1) {
    const at = CURLED * (1 - index / steps);
    const pitch = 2.9 * (Math.exp(-at / 0.4) - Math.exp(-CURLED / 0.4));
    curl.push([back, up, pitch]);
    back += (Math.cos(pitch) * CURLED) / steps;
    up += (Math.sin(pitch) * CURLED) / steps;
  }
}

/** Part of the paper, with its own print. */
export interface Part {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  from: number;
  to: number;
  rows: number;
}

export function roadPart(
  from: number,
  to: number,
  material: THREE.Material,
  repeat = 1
): Part {
  const rows = Math.ceil((to - from) / (from < CURLED ? 0.045 : 0.12));
  const geometry = new THREE.BufferGeometry();
  const count = (rows + 1) * 3;
  const uv = new Float32Array(count * 2);
  const index: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const at = row * 3 + column;
      uv[at * 2] = column / 2;
      uv[at * 2 + 1] = (row / rows) * repeat;
      if (row < rows && column < 2) {
        index.push(at, at + 1, at + 3, at + 1, at + 4, at + 3);
      }
    }
  }
  for (const name of ["position", "normal"]) {
    geometry.setAttribute(
      name,
      new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(
        THREE.DynamicDrawUsage
      )
    );
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, from, to, rows };
}

/** Lays the paper down up to `front`. The rest hangs from the printer. */
export function lay(part: Part, front: number) {
  const { mesh, from, to, rows } = part;
  mesh.visible = from < front + HANGING;
  if (!mesh.visible) return;
  const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
  const normal = mesh.geometry.attributes.normal as THREE.BufferAttribute;
  const spots = position.array as Float32Array;
  const faces = normal.array as Float32Array;
  const foot = along(front);

  for (let row = 0; row <= rows; row += 1) {
    const at = from + ((to - from) * row) / rows;
    let place = foot;
    let forward = 0;
    let up = LIFT;
    let pitch = 0;

    if (at > front) {
      const past = at - front;
      pitch = Math.min(past / BEND, Math.PI / 2);
      forward = BEND * Math.sin(pitch);
      up += BEND * (1 - Math.cos(pitch));
      if (past > (BEND * Math.PI) / 2) {
        // What isn't printed yet waits inside the printer.
        up += Math.min(past - (BEND * Math.PI) / 2, SLOT - BEND + 0.5);
      }
    } else if (at < CURLED) {
      const steps = (1 - at / CURLED) * (curl.length - 1);
      const index = Math.min(Math.floor(steps), curl.length - 2);
      const share = steps - index;
      const [back, high, angle] = curl[index]!;
      const next = curl[index + 1]!;
      place = along(CURLED);
      forward = -(back + (next[0] - back) * share);
      up += high + (next[1] - high) * share;
      pitch = -(angle + (next[2] - angle) * share);
    } else {
      place = along(at);
      // Paper is never quite flat.
      const wave = 0.022;
      up += wave * (1 + Math.sin(at * 1.7));
      pitch = wave * 1.7 * Math.cos(at * 1.7);
    }

    const cos = Math.cos(pitch);
    const sin = Math.sin(pitch);
    for (let column = 0; column < 3; column += 1) {
      const index = (row * 3 + column) * 3;
      const aside = (column / 2 - 0.5) * ROAD;
      spots[index] =
        place.position.x + place.ahead.x * forward + place.right.x * aside;
      spots[index + 1] = up;
      spots[index + 2] =
        place.position.z + place.ahead.z * forward + place.right.z * aside;
      faces[index] = -place.ahead.x * sin;
      faces[index + 1] = cos;
      faces[index + 2] = -place.ahead.z * sin;
    }
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
}
