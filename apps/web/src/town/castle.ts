import * as THREE from "three";

import { cutOut, glue, solid, type Spot } from "./card";
import { fractal, hash } from "./hash";

/*
 * The castle on the rock: production, seen from where the code is written.
 */

const STONE = ["#8b8672", "#7d7966", "#979079"];
const SLATE = ["#2f4a48", "#28403f", "#385451"];

const pick = (colors: string[], seed: number) =>
  colors[Math.floor(hash(seed, 1.9) * colors.length)]!;

/** A cliff on all sides, with cracks that run down it. */
function crag(
  [x, z]: readonly [number, number],
  [wide, deep]: readonly [number, number],
  tall: number,
  seed: number
) {
  const AROUND = 116;
  const ROWS = 24;
  const geometry = new THREE.CylinderGeometry(1, 1, 1, AROUND, ROWS, false);
  const spots = geometry.attributes.position as THREE.BufferAttribute;
  for (let index = 0; index < spots.count; index += 1) {
    const down = 0.5 - spots.getY(index);
    const [sin, cos] = [spots.getX(index), spots.getZ(index)];
    const angle = Math.atan2(sin, cos);
    // The same at both ends of the circle.
    const [u, v] = [Math.cos(angle) * 3.4 + seed, Math.sin(angle) * 3.4];
    const cracks = fractal(u + down * 0.5, v, 4, true);
    const ledges = fractal(u * 0.7, v * 0.7 + down * 5, 3);
    const far =
      1 +
      down * 0.42 +
      down * down * 0.35 +
      (cracks - 0.45) * 0.3 * Math.min(down * 6 + 0.25, 1) +
      (ledges - 0.5) * 0.28;
    spots.setXYZ(
      index,
      sin * wide * far,
      -down * tall + (down > 0.01 ? (cracks - 0.5) * 0.5 : 0),
      cos * deep * far
    );
  }
  const flat = solid(geometry, "#ffffff", { at: [x, 0.05, z] });
  // Every face has an edge, as broken stone does.
  flat.computeVertexNormals();
  const normals = flat.attributes.normal!;
  const colors = flat.attributes.color!;
  const placed = flat.attributes.position!;
  const color = new THREE.Color();
  const moss = new THREE.Color("#3c6b3c");
  for (let index = 0; index < colors.count; index += 1) {
    const face = Math.floor(index / 3);
    color
      .set(["#75715f", "#68665a", "#827c67"][Math.floor(hash(face, seed) * 3)]!)
      .lerp(moss, THREE.MathUtils.smoothstep(normals.getY(index), 0.45, 0.75))
      .multiplyScalar(1 + placed.getY(index) * 0.03);
    color.toArray(colors.array, index * 3);
  }
  return flat;
}

export function castle() {
  const walls: THREE.BufferGeometry[] = [];
  const lamps: THREE.BufferGeometry[] = [];

  const slit = ([x, y, z]: Spot, turn: number, tall: number, seed: number) => {
    // Somebody is always still awake.
    const awake = hash(seed, 7.7) > 0.3;
    (awake ? lamps : walls).push(
      solid(
        new THREE.BoxGeometry(0.15, tall, 0.05),
        awake ? "#ffffff" : "#1b2722",
        { at: [x, y, z], turn: [0, turn, 0] }
      )
    );
  };

  const tower = (
    x: number,
    z: number,
    round: number,
    tall: number,
    hat: number,
    seed: number,
    from = -3.5
  ) => {
    const color = pick(STONE, seed);
    walls.push(
      solid(
        new THREE.CylinderGeometry(round, round * 1.1, tall - from, 14),
        color,
        {
          at: [x, (tall + from) / 2, z]
        }
      ),
      // It gets wider where the watchman stands.
      solid(new THREE.CylinderGeometry(round * 1.22, round, 0.4, 14), color, {
        at: [x, tall - 0.1, z]
      }),
      solid(
        new THREE.CylinderGeometry(round * 1.22, round * 1.22, 0.32, 14),
        color,
        {
          at: [x, tall + 0.24, z]
        }
      ),
      // A hat with a brim.
      solid(
        new THREE.CylinderGeometry(round * 0.86, round * 1.46, hat * 0.2, 14),
        pick(SLATE, seed),
        {
          at: [x, tall + 0.38 + hat * 0.1, z]
        }
      ),
      solid(
        new THREE.ConeGeometry(round * 0.88, hat * 0.84, 14),
        pick(SLATE, seed + 1),
        {
          at: [x, tall + 0.36 + hat * 0.6, z]
        }
      ),
      solid(new THREE.CylinderGeometry(0.015, 0.03, 0.5, 5), "#20302a", {
        at: [x, tall + hat + 0.55, z]
      })
    );
    for (
      let y = tall + 0.24, row = 0;
      y > 0.8;
      y -= row ? 1.05 : 0.85, row += 1
    ) {
      const wide = row ? round * 1.035 : round * 1.23;
      for (const angle of row % 2 ? [-0.1, 0.75] : [-0.55, 0.35]) {
        if (round < 0.5 && angle > 0.5) continue;
        slit(
          [x + Math.sin(angle) * wide, y, z + Math.cos(angle) * wide],
          angle,
          row ? 0.34 : 0.2,
          seed * 31 + row * 7 + angle * 13
        );
      }
    }
  };

  /** A little tower that hangs on a bigger one. */
  const turret = (x: number, y: number, z: number, seed: number) => {
    walls.push(
      solid(new THREE.ConeGeometry(0.34, 0.8, 10), STONE[1]!, {
        at: [x, y - 0.4, z],
        turn: [Math.PI, 0, 0]
      }),
      solid(new THREE.CylinderGeometry(0.34, 0.34, 1.1, 10), STONE[0]!, {
        at: [x, y + 0.55, z]
      }),
      solid(new THREE.ConeGeometry(0.48, 1.3, 10), pick(SLATE, seed), {
        at: [x, y + 1.75, z]
      })
    );
    slit([x, y + 0.6, z + 0.34], 0, 0.26, seed);
  };

  /** A long house with a steep roof, its ridge across the view. */
  const hall = (
    x: number,
    z: number,
    [wide, tall, deep]: Spot,
    windows: number,
    high: number
  ) => {
    walls.push(
      solid(new THREE.BoxGeometry(wide, tall + 3.5, deep), STONE[2]!, {
        at: [x, (tall - 3.5) / 2, z]
      })
    );
    const roof = new THREE.Shape();
    roof.moveTo(-deep / 2 - 0.15, 0);
    roof.lineTo(deep / 2 + 0.15, 0);
    roof.lineTo(0, deep * 0.95);
    roof.closePath();
    walls.push(
      cutOut(
        roof,
        STONE[0]!,
        {
          at: [x - wide / 2 - 0.08, tall, z],
          turn: [0, Math.PI / 2, 0],
          edge: SLATE[0]!
        },
        wide + 0.16
      )
    );
    for (let index = 0; index < windows; index += 1) {
      const at = x + ((index + 0.5) / windows - 0.5) * (wide - 0.3);
      lamps.push(
        solid(new THREE.BoxGeometry(0.22, high, 0.05), "#ffffff", {
          at: [at, tall * 0.56, z + deep / 2 + 0.02]
        }),
        solid(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 12), "#ffffff", {
          at: [at, tall * 0.56 + high / 2, z + deep / 2 + 0.02],
          turn: [Math.PI / 2, 0, 0]
        })
      );
    }
    for (let index = 0; index <= windows; index += 1) {
      const at = x + (index / windows - 0.5) * (wide - 0.3);
      walls.push(
        solid(new THREE.BoxGeometry(0.13, tall + 3.2, 0.34), STONE[1]!, {
          at: [at, (tall - 3.2) / 2 - 0.1, z + deep / 2 + 0.12]
        }),
        solid(new THREE.ConeGeometry(0.1, 0.55, 4), STONE[0]!, {
          at: [at, tall + 0.15, z + deep / 2 + 0.16]
        })
      );
    }
  };

  /** A wall with teeth. */
  const rampart = (x: number, toX: number, z: number, tall: number) => {
    const wide = toX - x;
    walls.push(
      solid(new THREE.BoxGeometry(wide, tall + 3.5, 0.5), STONE[1]!, {
        at: [x + wide / 2, (tall - 3.5) / 2, z]
      })
    );
    const teeth = Math.round(wide / 0.42);
    for (let index = 0; index < teeth; index += 1) {
      walls.push(
        solid(new THREE.BoxGeometry(0.22, 0.24, 0.5), STONE[0]!, {
          at: [x + ((index + 0.5) / teeth) * wide, tall + 0.1, z]
        })
      );
    }
  };

  tower(0.3, -1.4, 1.05, 7, 3.6, 1);
  tower(1.9, -0.9, 0.62, 5.5, 2.6, 2);
  tower(-1.5, -0.8, 0.7, 4.9, 2.5, 3);
  tower(-3.3, -0.5, 0.85, 3.5, 2.2, 4);
  tower(-5.1, 0.2, 0.6, 4.3, 2.3, 5);
  tower(4, -0.6, 0.75, 4.1, 2.5, 6);
  tower(5.4, 0.3, 0.55, 2.5, 1.9, 7);
  tower(-2.3, 1.9, 0.5, 1.9, 1.5, 8);
  tower(1.5, 2.1, 0.45, 1.7, 1.4, 9);
  tower(-0.35, -2.6, 0.4, 8.1, 2.1, 10);
  turret(1.25, 5.3, -0.7, 11);
  turret(-0.75, 4.2, -0.7, 12);
  turret(4.65, 2.7, 0, 13);
  hall(-0.4, 0.9, [3.2, 2.3, 1.7], 6, 1.05);
  hall(3, 0.5, [2, 1.8, 1.4], 4, 0.7);
  hall(-4.2, -0.3, [1.7, 2.2, 1.3], 3, 0.7);
  rampart(-5.3, -2.3, 1.7, 0.7);
  rampart(1.5, 5.5, 1.9, 0.6);
  rampart(-2.2, 1.5, 2.3, 0.3);

  walls.push(
    crag([0, 0], [6.9, 5], 11, 2.3),
    crag([16.2, -1.1], [1.5, 1.5], 12, 8.1)
  );
  tower(16.2, -1.1, 0.85, 2.6, 2.1, 14);
  tower(17.2, -0.5, 0.45, 1.4, 1.3, 15);

  // The bridge across the gorge, on tall arches.
  const ARCHES = 7;
  const LONG = 10.5;
  const bridge = new THREE.Shape();
  bridge.moveTo(0, -7);
  bridge.lineTo(LONG, -7);
  bridge.lineTo(LONG, 0);
  bridge.lineTo(0, 0);
  bridge.closePath();
  for (let index = 0; index < ARCHES; index += 1) {
    const span = LONG / ARCHES;
    const middle = (index + 0.5) * span;
    const half = span * 0.36;
    const hole = new THREE.Path();
    hole.moveTo(middle - half, -6.95);
    hole.lineTo(middle - half, -0.45 - half);
    hole.absarc(middle, -0.45 - half, half, Math.PI, 0, true);
    hole.lineTo(middle + half, -6.95);
    hole.closePath();
    bridge.holes.push(hole);
  }
  walls.push(
    cutOut(
      bridge,
      STONE[2]!,
      { at: [5.2, 0.1, 0.9], turn: [0, 0.18, 0], edge: STONE[1]! },
      0.7
    )
  );
  return { walls: glue(walls), lamps: glue(lamps) };
}
