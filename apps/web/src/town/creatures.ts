import * as THREE from "three";

import { glue, solid, type Spot } from "./card";
import { hash } from "./hash";
import { paint } from "./village";

/*
 * Who lives here. A horse that delivers what was built, an owl that has seen
 * everything and a cat that has seen nothing.
 */

type Keep = <Item extends { dispose(): void }>(item: Item) => Item;

/** A cross-section: where its middle is, how wide and how tall. */
type Ring = readonly [at: Spot, wide: number, tall: number];

/** A body, drawn through its cross-sections from one end to the other. */
function loft(rings: Ring[], color: string, round = 14) {
  const curve = new THREE.CatmullRomCurve3(
    rings.map(([at]) => new THREE.Vector3(...at))
  );
  const rows = (rings.length - 1) * 4;
  const spots: number[] = [];
  const index: number[] = [];
  const side = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3();
  for (let row = 0; row <= rows; row += 1) {
    const share = row / rows;
    const from = Math.min(
      Math.floor(share * (rings.length - 1)),
      rings.length - 2
    );
    const between = THREE.MathUtils.smoothstep(
      share * (rings.length - 1) - from,
      0,
      1
    );
    const wide = THREE.MathUtils.lerp(
      rings[from]![1],
      rings[from + 1]![1],
      between
    );
    const tall = THREE.MathUtils.lerp(
      rings[from]![2],
      rings[from + 1]![2],
      between
    );
    const middle = curve.getPoint(share);
    up.crossVectors(curve.getTangent(share), side).normalize();
    for (let corner = 0; corner < round; corner += 1) {
      const angle = (corner / round) * Math.PI * 2;
      const at = middle
        .clone()
        .addScaledVector(side, Math.cos(angle) * wide)
        .addScaledVector(up, Math.sin(angle) * tall);
      spots.push(at.x, at.y, at.z);
      if (row === rows) continue;
      const here = row * round + corner;
      const next = row * round + ((corner + 1) % round);
      index.push(here, next, here + round, next, next + round, here + round);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(spots, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return solid(geometry, color);
}

const COAT = "#8a5330";
const MANE = "#2e1d13";

/** Looks along +z, and stands on the road between the shafts of a cart. */
export function horse(material: THREE.Material, keep: Keep) {
  const group = new THREE.Group();
  const fur = (geometry: THREE.BufferGeometry) =>
    paint(geometry, (x, y, z, into) =>
      into
        .set("#5f3820")
        .lerp(
          new THREE.Color(COAT),
          THREE.MathUtils.clamp(
            (y - 0.7) * 1.6 + hash(x * 20, z * 20) * 0.12,
            0,
            1
          )
        )
    );
  const pieces = [
    fur(
      loft(
        [
          [[0, 1.0, -0.86], 0.03, 0.03],
          [[0, 1.03, -0.78], 0.2, 0.22],
          [[0, 1.07, -0.56], 0.28, 0.31],
          [[0, 1.02, -0.22], 0.28, 0.31],
          [[0, 1.0, 0.1], 0.29, 0.32],
          [[0, 1.05, 0.42], 0.26, 0.33],
          [[0, 1.1, 0.62], 0.19, 0.25],
          [[0, 1.12, 0.74], 0.04, 0.06]
        ],
        COAT
      )
    ),
    // The neck, and the head that it nods with.
    fur(
      loft(
        [
          [[0, 1.05, 0.42], 0.17, 0.28],
          [[0, 1.36, 0.66], 0.14, 0.23],
          [[0, 1.64, 0.85], 0.11, 0.17],
          [[0, 1.8, 0.94], 0.08, 0.12]
        ],
        COAT
      )
    ),
    fur(
      loft(
        [
          [[0, 1.86, 0.84], 0.05, 0.06],
          [[0, 1.81, 0.94], 0.115, 0.15],
          [[0, 1.68, 1.08], 0.1, 0.135],
          [[0, 1.53, 1.22], 0.07, 0.09],
          [[0, 1.44, 1.3], 0.078, 0.082],
          [[0, 1.4, 1.34], 0.02, 0.03]
        ],
        COAT
      )
    ),
    // A white blaze down its nose.
    loft(
      [
        [[0, 1.86, 1.05], 0.02, 0.012],
        [[0, 1.74, 1.16], 0.035, 0.02],
        [[0, 1.6, 1.27], 0.026, 0.02],
        [[0, 1.51, 1.33], 0.01, 0.01]
      ],
      "#efe6cf",
      8
    ),
    loft(
      [
        [[0, 1.16, -0.78], 0.05, 0.05],
        [[0, 1.08, -0.94], 0.09, 0.08],
        [[0, 0.72, -1.02], 0.1, 0.07],
        [[0, 0.38, -0.98], 0.03, 0.03]
      ],
      MANE,
      9
    )
  ];
  for (const side of [-1, 1]) {
    pieces.push(
      solid(new THREE.ConeGeometry(0.042, 0.17, 8), COAT, {
        at: [side * 0.07, 1.98, 0.88],
        turn: [-0.1, 0, -side * 0.2]
      }),
      solid(new THREE.SphereGeometry(0.024, 10, 8), "#120b07", {
        at: [side * 0.1, 1.79, 1.0]
      }),
      solid(new THREE.SphereGeometry(0.016, 8, 6), "#120b07", {
        at: [side * 0.045, 1.47, 1.325]
      }),
      // The reins and the traces.
      solid(new THREE.CylinderGeometry(0.012, 0.012, 1.5, 6), "#2b2018", {
        at: [side * 0.29, 1.1, -0.1],
        turn: [Math.PI / 2 - 0.06, 0, 0]
      })
    );
  }
  for (let lock = 0; lock < 15; lock += 1) {
    const share = lock / 14;
    pieces.push(
      solid(
        new THREE.BoxGeometry(0.05, 0.25 + hash(lock, 3) * 0.1, 0.1),
        MANE,
        {
          at: [
            0.045 + hash(lock, 5) * 0.03,
            1.36 + share * 0.53,
            0.43 + share * 0.39
          ],
          turn: [0.5, 0, 0.35 + hash(lock, 7) * 0.25]
        }
      )
    );
  }
  pieces.push(
    solid(new THREE.BoxGeometry(0.06, 0.2, 0.06), MANE, {
      at: [0, 1.9, 0.99],
      turn: [-0.6, 0, 0.1]
    }),
    // The collar it pulls with.
    solid(new THREE.TorusGeometry(0.27, 0.055, 9, 26), "#3a2717", {
      at: [0, 1.19, 0.5],
      turn: [-0.5, 0, 0]
    }),
    solid(new THREE.TorusGeometry(0.315, 0.016, 7, 26), "#e9a63a", {
      at: [0, 1.19, 0.5],
      turn: [-0.5, 0, 0]
    }),
    solid(new THREE.TorusGeometry(0.315, 0.028, 7, 26), "#3a2717", {
      at: [0, 1.01, -0.06]
    }),
    solid(new THREE.BoxGeometry(0.44, 0.06, 0.34), "#2c6a4e", {
      at: [0, 1.31, -0.06]
    })
  );
  const body = new THREE.Mesh(keep(glue(pieces)), material);
  body.castShadow = body.receiveShadow = true;
  group.add(body);

  const legs = (
    [
      [-0.15, 0.48, 0],
      [0.15, 0.48, Math.PI],
      [-0.16, -0.58, Math.PI],
      [0.16, -0.58, 0]
    ] as const
  ).map(([x, z, phase]) => {
    const back = z < 0 ? 1 : 0;
    const leg = new THREE.Mesh(
      keep(
        glue([
          fur(
            loft(
              [
                [[0, 0.02, 0.02], 0.1, 0.15],
                [[0, -0.2, 0.01 - back * 0.02], 0.085, 0.12],
                [[0, -0.46, 0.02 - back * 0.07], 0.05, 0.062],
                [[0, -0.7, -back * 0.05], 0.036, 0.04],
                [[0, -0.84, 0.01 - back * 0.02], 0.05, 0.055]
              ],
              COAT,
              10
            ).translate(0, 0.95, 0)
          ).translate(0, -0.95, 0),
          loft(
            [
              [[0, -0.72, -back * 0.05], 0.045, 0.05],
              [[0, -0.84, 0.02], 0.072, 0.082]
            ],
            "#e6d8ba",
            10
          ),
          solid(new THREE.CylinderGeometry(0.062, 0.086, 0.1, 12), "#241a14", {
            at: [0, -0.9, 0.03]
          })
        ])
      ),
      material
    );
    leg.position.set(x, 0.95, z);
    leg.castShadow = true;
    group.add(leg);
    return { leg, phase };
  });

  /** Steps along with the distance it has come. */
  const walk = (distance: number, pace: number) => {
    for (const { leg, phase } of legs) {
      leg.rotation.x = Math.sin(distance * 3.4 + phase) * 0.42 * pace;
    }
    body.position.y = Math.abs(Math.sin(distance * 3.4)) * 0.03 * pace;
  };
  return { group, walk };
}

/** An owl on its own two feet. Its head follows whoever moves. */
export function owl(material: THREE.Material, keep: Keep) {
  const group = new THREE.Group();
  const body = new THREE.SphereGeometry(0.2, 20, 16);
  body.scale(1, 1.38, 0.92);
  const pieces = [
    paint(solid(body, "#8a6a45"), (x, y, z, into) => {
      // A pale chest with dark flecks.
      const chest = THREE.MathUtils.clamp(z * 9 - Math.abs(x) * 5, 0, 1);
      const fleck = hash(Math.round(x * 30), Math.round(y * 26)) > 0.62;
      into
        .set("#6f5132")
        .lerp(new THREE.Color(fleck ? "#9c7b52" : "#e9dcbd"), chest);
    })
  ];
  for (const side of [-1, 1]) {
    const wing = new THREE.SphereGeometry(0.16, 12, 10);
    wing.scale(0.36, 1.35, 0.85);
    pieces.push(
      solid(wing, "#54391f", {
        at: [side * 0.17, -0.03, -0.04],
        turn: [0.12, 0, side * 0.14]
      }),
      solid(new THREE.BoxGeometry(0.07, 0.03, 0.12), "#d59a35", {
        at: [side * 0.08, -0.28, 0.07]
      })
    );
  }
  pieces.push(
    solid(new THREE.BoxGeometry(0.16, 0.24, 0.04), "#54391f", {
      at: [0, -0.3, -0.15],
      turn: [0.3, 0, 0]
    })
  );
  const trunk = new THREE.Mesh(keep(glue(pieces)), material);
  trunk.castShadow = true;

  const skull = new THREE.SphereGeometry(0.185, 20, 16);
  skull.scale(1.08, 0.92, 0.95);
  const face = [solid(skull, "#76573a")];
  for (const side of [-1, 1]) {
    face.push(
      solid(new THREE.CylinderGeometry(0.095, 0.1, 0.03, 22), "#eadfc2", {
        at: [side * 0.078, 0.01, 0.155],
        turn: [Math.PI / 2, 0, side * -0.28]
      }),
      solid(new THREE.CylinderGeometry(0.056, 0.056, 0.03, 20), "#f0b33f", {
        at: [side * 0.076, 0.016, 0.17],
        turn: [Math.PI / 2, 0, side * -0.28]
      }),
      solid(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 16), "#0d0f0c", {
        at: [side * 0.075, 0.016, 0.178],
        turn: [Math.PI / 2, 0, side * -0.28]
      }),
      solid(new THREE.ConeGeometry(0.045, 0.14, 6), "#54391f", {
        at: [side * 0.12, 0.17, 0.03],
        turn: [0, 0, -side * 0.45]
      })
    );
  }
  face.push(
    solid(new THREE.ConeGeometry(0.026, 0.08, 6), "#d59a35", {
      at: [0, -0.04, 0.19],
      turn: [Math.PI * 0.86, 0, 0]
    })
  );
  const head = new THREE.Mesh(keep(glue(face)), material);
  head.position.y = 0.33;
  head.castShadow = true;
  group.add(trunk, head);
  return { group, head };
}

/** A cat, curled up on a rug. It had nothing to do with it. */
export function cat([x, y, z]: Spot) {
  const COLOR = "#c07a3a";
  const ears = [-1, 1].map((side) =>
    solid(new THREE.ConeGeometry(0.035, 0.07, 4), COLOR, {
      at: [x + 0.17 + side * 0.045, y + 0.21, z + 0.13]
    })
  );
  const lump = new THREE.SphereGeometry(0.2, 16, 10);
  lump.scale(1.15, 0.62, 0.9);
  return [
    solid(lump, COLOR, { at: [x, y + 0.11, z] }),
    solid(new THREE.SphereGeometry(0.085, 12, 9), COLOR, {
      at: [x + 0.17, y + 0.13, z + 0.13]
    }),
    solid(new THREE.TorusGeometry(0.2, 0.035, 7, 20, 3.3), "#8f5424", {
      at: [x, y + 0.045, z],
      turn: [Math.PI / 2, 0, -0.3]
    }),
    ...ears
  ];
}
