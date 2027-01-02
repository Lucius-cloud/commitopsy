import * as THREE from "three";

import { cutOut, glue, solid, type Spot } from "./card";
import { fractal, hash } from "./hash";

/*
 * The village. Some live under the hill, behind round doors, and some in
 * crooked houses that have been leaning on nothing for three hundred years.
 */

const { lerp } = THREE.MathUtils;

export const OLD = {
  wood: "#4b3321",
  plank: "#6d4c2c",
  plaster: "#dfcfa6",
  stone: "#8d8872",
  stones: ["#9a947c", "#7f7a66", "#8a8a78", "#a39a7d"],
  slate: ["#35524b", "#2d4741", "#406058", "#3a4f43"],
  clay: ["#7d5631", "#6a472a", "#8d6438", "#5f4329"],
  brass: "#e9a63a",
  turf: "#3c6f3a"
};

/** What is drawn together, and what is lit from inside at night. */
export interface Built {
  walls: THREE.BufferGeometry;
  lamps: THREE.BufferGeometry;
  /** Where the smoke comes out. */
  smoke: Spot;
}

export const pick = (colors: string[], seed: number) =>
  colors[Math.floor(hash(seed, 3.7) * colors.length)]!;

/** Gives every corner its own colour. */
export function paint(
  geometry: THREE.BufferGeometry,
  color: (x: number, y: number, z: number, into: THREE.Color) => void
) {
  const spots = geometry.attributes.position!;
  const colors = geometry.attributes.color!;
  const into = new THREE.Color();
  for (let index = 0; index < spots.count; index += 1) {
    color(spots.getX(index), spots.getY(index), spots.getZ(index), into);
    colors.setXYZ(index, into.r, into.g, into.b);
  }
  return geometry;
}

/** Nothing here was built with a spirit level. */
function warp(geometry: THREE.BufferGeometry, lean: number, seed: number) {
  const spots = geometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < spots.count; index += 1) {
    const y = spots.getY(index);
    const bow = Math.sin(y * 0.95 + seed) - Math.sin(seed);
    spots.setX(index, spots.getX(index) + (bow * 0.5 + y * 0.28) * lean);
    spots.setZ(index, spots.getZ(index) + Math.sin(y * 0.7) * lean * 0.3);
  }
  return geometry;
}

/** A beam in a wall that faces +z. */
export function beam(
  [x, y]: readonly [number, number],
  [toX, toY]: readonly [number, number],
  z: number,
  wide = 0.13
) {
  return solid(
    new THREE.BoxGeometry(Math.hypot(toX - x, toY - y), wide, 0.09),
    OLD.wood,
    {
      at: [(x + toX) / 2, (y + toY) / 2, z],
      turn: [0, 0, Math.atan2(toY - y, toX - x)]
    }
  );
}

/** The line of an old roof: shallow at the eaves and steep at the top. */
const slope = (share: number) => share * 0.66 + share * share * 0.34;

export function gable(half: number, peak: number) {
  const shape = new THREE.Shape();
  shape.moveTo(-half, 0);
  shape.lineTo(half, 0);
  for (let step = 1; step <= 10; step += 1) {
    shape.lineTo(half * (1 - step / 10), peak * slope(step / 10));
  }
  for (let step = 9; step > 0; step -= 1) {
    shape.lineTo(-half * (1 - step / 10), peak * slope(step / 10));
  }
  shape.closePath();
  return shape;
}

/** A roof of single shingles. The ridge runs away from the visitor. */
export function shingles(
  half: number,
  peak: number,
  [front, back]: readonly [number, number],
  y: number,
  colors: string[]
) {
  const pieces: THREE.BufferGeometry[] = [];
  const depth = front - back;
  const rows = Math.round(Math.hypot(half, peak) / 0.3);
  const columns = Math.round(depth / 0.34);
  for (const side of [-1, 1]) {
    for (let row = -1; row < rows; row += 1) {
      const share = (row + 0.5) / rows;
      const next = (row + 1.5) / rows;
      const rise = peak * (slope(next) - slope(share));
      const run = half / rows;
      const angle = Math.atan2(rise, run);
      for (let column = 0; column < columns; column += 1) {
        const seed = row * 31 + column * 7.3 + side * 101 + half * 13;
        pieces.push(
          solid(
            new THREE.BoxGeometry(
              Math.hypot(run, rise) * 1.42,
              0.055,
              (depth / columns) * 0.97
            ),
            pick(colors, seed),
            {
              at: [
                side * half * (1 - share),
                y + peak * slope(share) + 0.05 + hash(seed, 5) * 0.02,
                back +
                  (column + 0.5 + (row % 2 ? 0.16 : -0.16)) * (depth / columns)
              ],
              turn: [0, 0, -side * (angle - 0.1 - hash(seed, 9) * 0.05)]
            }
          )
        );
      }
    }
  }
  pieces.push(
    solid(new THREE.BoxGeometry(0.24, 0.14, depth + 0.1), colors[1]!, {
      at: [0, y + peak + 0.06, (front + back) / 2]
    })
  );
  return pieces;
}

/** A chimney of stones that were lying around. */
export function chimney([x, y, z]: Spot, tall: number) {
  const pieces: THREE.BufferGeometry[] = [];
  for (let row = 0; row * 0.2 < tall; row += 1) {
    const wide = 0.5 - row * 0.008;
    pieces.push(
      solid(
        new THREE.BoxGeometry(wide + hash(row, x) * 0.07, 0.19, wide),
        pick(OLD.stones, row + x),
        {
          at: [x + (hash(row, 2) - 0.5) * 0.05, y + row * 0.2, z],
          turn: [0, hash(row, 4) * 0.2, 0]
        }
      )
    );
  }
  pieces.push(
    solid(new THREE.CylinderGeometry(0.13, 0.17, 0.36, 12), OLD.clay[2]!, {
      at: [x, y + tall + 0.16, z]
    })
  );
  return pieces;
}

/** Stones, more or less in rows. */
export function stones(width: number, height: number, z: number, seed: number) {
  const pieces: THREE.BufferGeometry[] = [];
  for (let row = 0; row * 0.24 < height - 0.1; row += 1) {
    let x = -width / 2;
    for (let stone = 0; x < width / 2 - 0.1; stone += 1) {
      const own = seed + row * 17 + stone * 3.1;
      const wide = Math.min(0.28 + hash(own, 1) * 0.3, width / 2 - x);
      pieces.push(
        solid(
          new THREE.BoxGeometry(wide - 0.03, 0.21, 0.08 + hash(own, 2) * 0.06),
          pick(OLD.stones, own),
          { at: [x + wide / 2, row * 0.24 + 0.12, z] }
        )
      );
      x += wide;
    }
  }
  return pieces;
}

/** A window with bars, and somebody's candle behind it. */
export function pane(
  [x, y, z]: Spot,
  [width, height]: readonly [number, number],
  walls: THREE.BufferGeometry[],
  lamps: THREE.BufferGeometry[]
) {
  walls.push(
    solid(new THREE.BoxGeometry(width + 0.16, height + 0.16, 0.07), OLD.wood, {
      at: [x, y, z]
    }),
    solid(new THREE.BoxGeometry(0.035, height, 0.03), OLD.wood, {
      at: [x, y, z + 0.06]
    }),
    solid(new THREE.BoxGeometry(width, 0.035, 0.03), OLD.wood, {
      at: [x, y + height * 0.12, z + 0.06]
    }),
    solid(new THREE.BoxGeometry(width + 0.3, 0.07, 0.18), OLD.plank, {
      at: [x, y - height / 2 - 0.08, z + 0.05]
    })
  );
  lamps.push(
    solid(new THREE.BoxGeometry(width, height, 0.03), "#ffffff", {
      at: [x, y, z + 0.035]
    })
  );
}

/** A door with a round top. */
export function arched(width: number, height: number) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(width / 2, height - width / 2);
  shape.absarc(0, height - width / 2, width / 2, 0, Math.PI, false);
  shape.closePath();
  return shape;
}

/** Two floors, of which the upper one wanted a better view. */
export function cottage(
  width: number,
  height: number,
  roof: string[],
  lean: number,
  seed: number
): Built {
  const depth = width * 1.05;
  const low = 1.55;
  const out = 0.24;
  const half = width / 2;
  const peak = width * 0.86;
  const walls: THREE.BufferGeometry[] = [
    solid(new THREE.BoxGeometry(width - 0.2, low, depth), OLD.stone, {
      at: [0, low / 2, -depth / 2]
    }),
    ...stones(width - 0.12, low, 0, seed),
    solid(
      new THREE.BoxGeometry(width, height - low, depth + out),
      OLD.plaster,
      { at: [0, (height + low) / 2, (out - depth) / 2] }
    ),
    cutOut(
      gable(half, peak),
      OLD.plaster,
      { at: [0, height, -depth], edge: OLD.plaster },
      depth + out
    ),
    ...shingles(
      half + 0.24,
      peak + 0.1,
      [out + 0.28, -depth - 0.2],
      height - 0.1,
      roof
    ),
    ...chimney([half * 0.55, height + peak * 0.25, -depth * 0.55], peak * 0.95)
  ];
  const lamps: THREE.BufferGeometry[] = [];
  const face = out + 0.01;
  const edge = half - 0.07;
  walls.push(
    beam([-half - 0.05, low], [half + 0.05, low], face, 0.17),
    beam([-half - 0.05, height], [half + 0.05, height], face, 0.17),
    beam([-edge, low], [-edge, height], face),
    beam([edge, low], [edge, height], face),
    beam([0, low], [0, height + peak * 0.9], face),
    beam([-edge, low + 0.1], [-half * 0.45, height], face, 0.1),
    beam([edge, low + 0.1], [half * 0.45, height], face, 0.1),
    beam(
      [-half * 0.55, height + peak * 0.3],
      [half * 0.55, height + peak * 0.3],
      face,
      0.1
    )
  );
  const middle = (low + height) / 2 + 0.02;
  for (const side of [-1, 1]) {
    pane([side * half * 0.46, middle, out + 0.03], [0.5, 0.66], walls, lamps);
  }
  pane([half * 0.45, 0.88, 0.07], [0.56, 0.56], walls, lamps);
  const x = -half * 0.42;
  walls.push(
    cutOut(
      arched(0.98, 1.44),
      OLD.wood,
      { at: [x, 0, 0.02], edge: OLD.wood },
      0.08
    ),
    cutOut(arched(0.78, 1.32), pick(["#2c6a4e", "#a9742a", "#55707a"], seed), {
      at: [x, 0, 0.07],
      edge: OLD.wood
    }),
    solid(new THREE.SphereGeometry(0.045, 10, 8), OLD.brass, {
      at: [x + 0.25, 0.68, 0.17]
    }),
    solid(new THREE.BoxGeometry(1.15, 0.1, 0.5), OLD.stones[0]!, {
      at: [x, 0.05, 0.28]
    })
  );
  const top = height + peak * 1.2 + 0.5;
  const moved = glue([
    solid(new THREE.BoxGeometry(0.01, 0.01, 0.01), "#fff", {
      at: [half * 0.55, top, -depth * 0.55]
    })
  ]);
  warp(moved, lean, seed);
  const spots = moved.attributes.position!;
  const smoke: Spot = [spots.getX(0), spots.getY(0), spots.getZ(0)];
  moved.dispose();
  return {
    walls: warp(glue(walls), lean, seed),
    lamps: warp(glue(lamps), lean, seed),
    smoke
  };
}

/** Blades of grass that hang over an edge or stand on a mound. */
function turf(
  spots: Array<readonly [THREE.Vector3, THREE.Vector3]>,
  seed: number
) {
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const dark = new THREE.Color("#2d5a30");
  const light = new THREE.Color("#6f9a4a");
  const tip = new THREE.Color();
  const aside = new THREE.Vector3();
  const end = new THREE.Vector3();
  spots.forEach(([at, out], index) => {
    const own = seed + index * 1.7;
    aside
      .set(hash(own, 1) - 0.5, 0, hash(own, 2) - 0.5)
      .normalize()
      .multiplyScalar(0.022);
    end
      .copy(at)
      .addScaledVector(out, 0.1 + hash(own, 3) * 0.16)
      .add({
        x: (hash(own, 4) - 0.5) * 0.12,
        y: 0.03,
        z: (hash(own, 5) - 0.5) * 0.12
      });
    position.push(at.x - aside.x, at.y - 0.02, at.z - aside.z);
    position.push(at.x + aside.x, at.y - 0.02, at.z + aside.z);
    position.push(end.x, end.y, end.z);
    tip.lerpColors(dark, light, hash(own, 6));
    for (let corner = 0; corner < 3; corner += 1) {
      normal.push(out.x, out.y, out.z);
      const shade = corner === 2 ? tip : dark;
      color.push(shade.r, shade.g, shade.b);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(position, 3)
  );
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  return geometry;
}

/** A bush, or what is in a window box. */
function bush([x, y, z]: Spot, size: number, bloom: string, seed: number) {
  const pieces = [
    paint(
      solid(new THREE.IcosahedronGeometry(size, 1), OLD.turf, {
        at: [x, y, z]
      }),
      (px, py, pz, into) =>
        into
          .set("#234a2b")
          .lerp(
            new THREE.Color("#5f8d46"),
            THREE.MathUtils.clamp(
              (py - y) / size + 0.4 + (hash(px * 9, pz * 9) - 0.5) * 0.5,
              0,
              1
            )
          )
    )
  ];
  for (let index = 0; index < 8; index += 1) {
    const angle = hash(seed + index, 1) * Math.PI;
    const up = hash(seed + index, 2) * 0.9;
    const flat = Math.sqrt(1 - up * up);
    pieces.push(
      solid(new THREE.IcosahedronGeometry(size * 0.15, 0), bloom, {
        at: [
          x + Math.cos(angle) * flat * size,
          y + up * size,
          z + Math.sin(angle) * flat * size
        ]
      })
    );
  }
  return pieces;
}

/** A home in a hill, with a round door and grass on the roof. */
export function burrow(
  door: string,
  seed: number,
  /** When somebody left the door open, which is then this large. */
  open?: { radius: number; up: number }
): Built {
  const walls: THREE.BufferGeometry[] = [];
  const lamps: THREE.BufferGeometry[] = [];
  const A = 3.9;
  const B = open ? 3.2 : 2.85;
  const C = 3.9;
  const BACK = -1.5;

  const hill = new THREE.SphereGeometry(
    1,
    44,
    20,
    0,
    Math.PI * 2,
    0,
    Math.PI / 2
  );
  const spots = hill.attributes.position as THREE.BufferAttribute;
  const blades: Array<readonly [THREE.Vector3, THREE.Vector3]> = [];
  for (let index = 0; index < spots.count; index += 1) {
    const [x, y, z] = [spots.getX(index), spots.getY(index), spots.getZ(index)];
    const bump = 1 + (fractal(x * 1.6 + seed, z * 1.6 + 7, 3) - 0.45) * 0.2;
    spots.setXYZ(
      index,
      x * A * bump,
      y * B * bump - 0.02,
      // Cut off in front, where the door is.
      Math.min(z * C * bump + BACK, 0)
    );
  }
  hill.computeVertexNormals();
  if (open) {
    // Nor does any earth lie in the doorway.
    const corners = [...hill.index!.array];
    hill.setIndex(
      corners.filter((_, index) => {
        const first = index - (index % 3);
        return [0, 1, 2].some((next) => spots.getZ(corners[first + next]!) < 0);
      })
    );
  }
  const normals = hill.attributes.normal!;
  for (let index = 0; index < 1100; index += 1) {
    const from = Math.floor(hash(seed + index, 1) * spots.count);
    const at = new THREE.Vector3(
      spots.getX(from),
      spots.getY(from),
      spots.getZ(from)
    );
    const out = new THREE.Vector3(
      normals.getX(from),
      normals.getY(from),
      normals.getZ(from)
    );
    const near = Math.min(
      from + 1 + Math.floor(hash(index, 2) * 45),
      spots.count - 1
    );
    at.lerp(
      new THREE.Vector3(spots.getX(near), spots.getY(near), spots.getZ(near)),
      hash(index, 3)
    );
    if (at.z > -0.04 && at.y < 0.5) continue;
    // None in an open door.
    if (open && Math.hypot(at.x / A, at.y / B) < 0.86) continue;
    blades.push([at, out.lerp(new THREE.Vector3(0, 1, 0), 0.35).normalize()]);
  }
  walls.push(
    paint(solid(hill, OLD.turf), (x, y, z, into) =>
      into
        .set("#2f5b33")
        .lerp(
          new THREE.Color("#5b8242"),
          THREE.MathUtils.clamp(
            fractal(x * 0.9 + seed, z * 0.9 + y, 3) * 1.5 - 0.25,
            0,
            1
          )
        )
    )
  );

  // The front of the house, under a fringe of grass.
  const front = new THREE.Shape();
  front.absellipse(0, 0, A * 0.84, B * 0.83, 0, Math.PI, false);
  front.closePath();
  const R = open?.radius ?? 0.9;
  const UP = open?.up ?? 0.98;
  if (open) {
    front.holes.push(new THREE.Path().absarc(0, UP, R, 0, Math.PI * 2, true));
  }
  walls.push(
    cutOut(front, OLD.plaster, { at: [0, 0, 0.01], edge: OLD.stone }, 0.1)
  );
  for (let index = 0; index <= 420; index += 1) {
    const angle = (index / 420) * Math.PI;
    const deep = hash(index, 8) * 0.16;
    blades.push([
      new THREE.Vector3(
        Math.cos(angle) * (A * 0.85 + deep * 0.3),
        Math.sin(angle) * (B * 0.85 + deep * 0.3),
        0.13 - deep
      ),
      new THREE.Vector3(
        Math.cos(angle) * 0.25,
        0.1 - hash(index, 9) * 0.9,
        0.55
      ).normalize()
    ]);
  }
  walls.push(turf(blades, seed));
  // Stones around it, as an arch.
  for (let index = 0; index < 34; index += 1) {
    const angle = ((index + 0.5) / 34) * Math.PI;
    walls.push(
      solid(
        new THREE.BoxGeometry(0.2 + hash(index, 3) * 0.08, 0.27, 0.16),
        pick(OLD.stones, index + seed),
        {
          at: [Math.cos(angle) * A * 0.81, Math.sin(angle) * B * 0.8, 0.1],
          turn: [0, 0, angle]
        }
      )
    );
  }
  walls.push(
    ...stones(A * 1.55, 0.34, 0.1, seed).filter((piece) => {
      piece.computeBoundingBox();
      return (
        Math.abs(piece.boundingBox!.getCenter(new THREE.Vector3()).x) > R + 0.1
      );
    })
  );

  // The door, which is round, with its handle in the very middle.
  const leaf = [
    solid(new THREE.CylinderGeometry(R, R, 0.1, 40), door, {
      turn: [Math.PI / 2, 0, 0]
    }),
    solid(new THREE.SphereGeometry(0.085, 14, 10), OLD.brass, {
      at: [0, 0, 0.11]
    })
  ];
  for (let plank = -3; plank <= 3; plank += 1) {
    const x = (plank * 0.23 * R) / 0.9;
    for (const face of [-0.055, 0.055]) {
      leaf.push(
        solid(
          new THREE.BoxGeometry(
            0.018,
            2 * Math.sqrt(R * R - x * x) - 0.03,
            0.012
          ),
          "#1d2a20",
          { at: [x, 0, face] }
        )
      );
    }
  }
  for (const piece of leaf) {
    if (open) piece.translate(R, 0, 0.1).rotateY(-2.1).translate(-R, 0, 0.05);
    walls.push(piece.translate(0, UP, 0.1));
  }
  walls.push(
    solid(new THREE.TorusGeometry(R + 0.09, 0.13, 8, 48), OLD.plank, {
      at: [0, UP, 0.13]
    })
  );
  for (const side of [-1, 1]) {
    const x = side * (open ? 2.16 : 1.95);
    walls.push(
      solid(new THREE.TorusGeometry(0.47, 0.085, 8, 30), OLD.plank, {
        at: [x, 1.08, 0.13]
      }),
      solid(new THREE.BoxGeometry(0.9, 0.05, 0.05), OLD.plank, {
        at: [x, 1.08, 0.15]
      }),
      solid(new THREE.BoxGeometry(0.05, 0.9, 0.05), OLD.plank, {
        at: [x, 1.08, 0.15]
      })
    );
    lamps.push(
      solid(new THREE.CylinderGeometry(0.43, 0.43, 0.04, 30), "#ffffff", {
        at: [x, 1.08, 0.11],
        turn: [Math.PI / 2, 0, 0]
      })
    );
    // Or the door would stand in the flowers.
    for (let index = open && side < 0 ? 2 : 0; index < 4; index += 1) {
      walls.push(
        ...bush(
          [side * (1.25 + index * 0.5), 0.17, 0.42 + hash(index, seed) * 0.16],
          0.22 + hash(index + seed, 4) * 0.1,
          index % 2 ? "#f3e7c4" : "#e9b44c",
          seed + index * 13 + side
        )
      );
    }
    // A fence, which keeps nobody out.
    for (let post = 0; post < 7 && !open; post += 1) {
      walls.push(
        solid(
          new THREE.BoxGeometry(0.09, 0.62 + hash(post, seed) * 0.1, 0.06),
          OLD.plank,
          {
            at: [side * (0.95 + post * 0.44), 0.3, 1.55],
            turn: [0, 0, (hash(post, 6) - 0.5) * 0.16]
          }
        )
      );
    }
    for (const y of open ? [] : [0.24, 0.46]) {
      walls.push(
        solid(new THREE.BoxGeometry(2.8, 0.06, 0.04), OLD.wood, {
          at: [side * 2.26, y, 1.53],
          turn: [0, 0, side * 0.015]
        })
      );
    }
  }
  for (let step = 0; step < 6; step += 1) {
    walls.push(
      solid(
        new THREE.CylinderGeometry(0.34, 0.37, 0.08, 9),
        pick(OLD.stones, step + seed),
        {
          at: [(hash(step, seed) - 0.5) * 0.35, 0.03, 0.45 + step * 0.5],
          turn: [0, step, 0]
        }
      )
    );
  }
  walls.push(...chimney([1.35, 2.1, -1.5], 1.15));
  return { walls: glue(walls), lamps: glue(lamps), smoke: [1.35, 3.6, -1.5] };
}

/** An old tree: a bent trunk, and leaves all over. */
export function oak(light: string, seed: number) {
  const pieces: THREE.BufferGeometry[] = [
    warp(
      solid(new THREE.CylinderGeometry(0.11, 0.25, 1.7, 9, 7), OLD.wood, {
        at: [0, 0.85, 0]
      }),
      0.2,
      seed
    )
  ];
  const crowns: Array<[x: number, y: number, z: number, size: number]> = [
    [0.1, 2.25, 0, 0.85],
    [-0.62, 1.85, 0.2, 0.6],
    [0.75, 1.9, 0.1, 0.62],
    [0.1, 1.95, 0.62, 0.55],
    [0, 1.9, -0.6, 0.6]
  ];
  const bright = new THREE.Color(light);
  const dark = new THREE.Color("#1d3f29");
  const shade = (y: number, own: number, into: THREE.Color) =>
    into.lerpColors(
      dark,
      bright,
      THREE.MathUtils.clamp((y - 1.3) / 1.6 + (own - 0.5) * 0.55, 0, 1)
    );
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const own = new THREE.Color();
  for (const [x, y, z, size] of crowns) {
    pieces.push(
      paint(
        solid(new THREE.IcosahedronGeometry(size * 0.93, 1), light, {
          at: [x, y, z]
        }),
        (px, py, pz, into) => shade(py - 0.25, hash(px * 7, pz * 7 + py), into)
      )
    );
    for (let leaf = 0; leaf < 170; leaf += 1) {
      const from = seed + leaf * 1.37 + x * 91 + y * 17;
      const up = hash(from, 1) * 2 - 1;
      const around = hash(from, 2) * Math.PI * 2;
      const flat = Math.sqrt(1 - up * up);
      const out = new THREE.Vector3(
        Math.cos(around) * flat,
        up,
        Math.sin(around) * flat
      );
      const far = size * lerp(0.92, 1.12, hash(from, 3));
      const at = new THREE.Vector3(x, y, z).addScaledVector(out, far);
      shade(at.y, hash(from, 4), own);
      for (let corner = 0; corner < 3; corner += 1) {
        position.push(
          at.x + (hash(from, 5 + corner) - 0.5) * 0.3,
          at.y + (hash(from, 9 + corner) - 0.5) * 0.24,
          at.z + (hash(from, 13 + corner) - 0.5) * 0.3
        );
        normal.push(out.x, out.y, out.z);
        color.push(own.r, own.g, own.b);
      }
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(position, 3)
  );
  leaves.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  leaves.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  return glue([...pieces, leaves]);
}

/** A lantern on a crooked post. Its light is at `LIGHT`. */
export const LIGHT: Spot = [0.42, 1.78, 0];
export function lantern() {
  const [x, y] = LIGHT;
  const wood: THREE.BufferGeometry[] = [
    warp(
      solid(new THREE.CylinderGeometry(0.045, 0.075, 2.2, 7, 6), OLD.wood, {
        at: [0, 1.1, 0]
      }),
      0.08,
      2
    ),
    solid(new THREE.BoxGeometry(0.62, 0.06, 0.06), OLD.wood, {
      at: [0.24, 2.13, 0],
      turn: [0, 0, 0.06]
    }),
    solid(new THREE.CylinderGeometry(0.01, 0.01, 0.14, 5), OLD.wood, {
      at: [x, y + 0.27, 0]
    }),
    solid(new THREE.ConeGeometry(0.17, 0.14, 6), "#20302a", {
      at: [x, y + 0.2, 0]
    }),
    solid(new THREE.CylinderGeometry(0.13, 0.11, 0.05, 6), "#20302a", {
      at: [x, y - 0.16, 0]
    })
  ];
  for (let bar = 0; bar < 6; bar += 1) {
    const angle = (bar / 6) * Math.PI * 2;
    wood.push(
      solid(new THREE.BoxGeometry(0.016, 0.3, 0.016), "#20302a", {
        at: [x + Math.cos(angle) * 0.115, y, Math.sin(angle) * 0.115]
      })
    );
  }
  return {
    walls: glue(wood),
    lamps: glue([
      solid(new THREE.CylinderGeometry(0.1, 0.09, 0.26, 6), "#ffffff", {
        at: [x, y, 0]
      })
    ])
  };
}
