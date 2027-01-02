import * as THREE from "three";

import { cutOut, glue, solid, type Spot } from "./card";
import { cat, horse, owl } from "./creatures";
import { hash } from "./hash";
import { lettering } from "./models";
import {
  arched,
  beam,
  burrow,
  chimney,
  OLD,
  pick,
  type Built
} from "./village";

/*
 * Where the receipt comes past on its way back: the cart that delivered, the
 * mill that made what it carried, and the desk where it all began.
 */

type Keep = <Item extends { dispose(): void }>(item: Item) => Item;

const KRAFT = "#b98a52";
const TWINE = "#efe0b8";

/** Something wrapped in paper, with twine around it. */
function parcel([x, y, z]: Spot, [w, h, d]: Spot, turn = 0, color = KRAFT) {
  const box = new THREE.Matrix4()
    .makeTranslation(x, y + h / 2, z)
    .multiply(new THREE.Matrix4().makeRotationY(turn));
  return [
    solid(new THREE.BoxGeometry(w, h, d), color),
    solid(new THREE.BoxGeometry(w + 0.012, h + 0.012, 0.03), TWINE),
    solid(new THREE.BoxGeometry(0.03, h + 0.012, d + 0.012), TWINE),
    solid(new THREE.TorusGeometry(0.05, 0.012, 5, 12), TWINE, {
      at: [0.05, h / 2 + 0.03, 0],
      turn: [1.2, 0, 0]
    }),
    solid(new THREE.TorusGeometry(0.05, 0.012, 5, 12), TWINE, {
      at: [-0.05, h / 2 + 0.03, 0],
      turn: [1.2, 0, 0]
    })
  ].map((piece) => piece.applyMatrix4(box));
}

const WHEEL = 0.62;

/** The deployment: a horse, a cart and what it carries. It looks along +z. */
export function cart(material: THREE.Material, keep: Keep) {
  const group = new THREE.Group();
  const pieces: THREE.BufferGeometry[] = [];
  const W = 1.42;
  const FLOOR = 0.86;
  const BACK = -2.3;
  const FRONT = -0.1;
  for (let plank = 0; plank < 7; plank += 1) {
    pieces.push(
      solid(
        new THREE.BoxGeometry(W / 7 - 0.015, 0.06, FRONT - BACK),
        plank % 2 ? OLD.plank : "#7c5833",
        { at: [-W / 2 + (plank + 0.5) * (W / 7), FLOOR, (FRONT + BACK) / 2] }
      )
    );
  }
  for (const side of [-1, 1]) {
    const x = side * (W / 2 + 0.03);
    for (const y of [0.16, 0.38, 0.6]) {
      pieces.push(
        solid(
          new THREE.BoxGeometry(0.045, 0.16, FRONT - BACK + 0.06),
          y > 0.3 && y < 0.5 ? "#2c6a4e" : "#25563f",
          {
            at: [x + side * (y - 0.16) * 0.18, FLOOR + y, (FRONT + BACK) / 2],
            turn: [0, 0, -side * 0.18]
          }
        )
      );
    }
    for (let post = 0; post < 4; post += 1) {
      pieces.push(
        solid(new THREE.BoxGeometry(0.05, 0.78, 0.07), OLD.wood, {
          at: [
            x + side * 0.08,
            FLOOR + 0.34,
            BACK + 0.06 + (post * (FRONT - BACK - 0.12)) / 3
          ],
          turn: [0, 0, -side * 0.18]
        })
      );
    }
    // The shafts that the horse walks between.
    pieces.push(
      solid(new THREE.CylinderGeometry(0.035, 0.045, 2.5, 8), OLD.wood, {
        at: [side * 0.42, 0.95, 1.1],
        turn: [Math.PI / 2 - 0.05, 0, side * 0.05]
      }),
      // A lamp on each corner, for late deliveries.
      solid(new THREE.BoxGeometry(0.1, 0.16, 0.1), "#20302a", {
        at: [side * (W / 2 + 0.17), FLOOR + 0.78, FRONT]
      })
    );
  }
  for (const z of [BACK, FRONT]) {
    for (const y of [0.16, 0.36]) {
      pieces.push(
        solid(new THREE.BoxGeometry(W + 0.1, 0.16, 0.045), "#25563f", {
          at: [0, FLOOR + y, z]
        })
      );
    }
  }
  pieces.push(
    solid(new THREE.BoxGeometry(W + 0.3, 0.07, 0.4), OLD.plank, {
      at: [0, FLOOR + 0.62, FRONT - 0.18]
    }),
    solid(new THREE.CylinderGeometry(0.045, 0.045, W + 0.55, 10), "#2b2018", {
      at: [0, WHEEL, -1.25],
      turn: [0, 0, Math.PI / 2]
    }),
    // The parcel that matters, and a few that just came along.
    ...parcel([0.02, FLOOR + 0.03, -1.1], [0.92, 0.72, 0.8], 0.1),
    ...parcel([-0.38, FLOOR + 0.03, -1.9], [0.5, 0.42, 0.5], -0.2, "#cfa86c"),
    ...parcel([0.33, FLOOR + 0.03, -1.9], [0.52, 0.58, 0.48], 0.16),
    ...parcel([0.06, FLOOR + 0.76, -1.06], [0.46, 0.3, 0.4], -0.32, "#cfa86c")
  );
  const body = new THREE.Mesh(keep(glue(pieces)), material);
  body.castShadow = body.receiveShadow = true;
  group.add(body);

  const label = lettering(
    "to production",
    {
      width: 0.66,
      height: 0.25,
      ground: "#fbf8ef",
      color: "#12372a",
      size: 0.66
    },
    keep
  );
  label.position.set(0.06, FLOOR + 0.86, -0.84);
  label.rotation.set(-0.12, -0.32, 0);
  group.add(label);

  const rim = [
    solid(new THREE.TorusGeometry(WHEEL - 0.045, 0.05, 8, 40), OLD.wood, {
      turn: [0, Math.PI / 2, 0]
    }),
    solid(new THREE.TorusGeometry(WHEEL - 0.008, 0.02, 6, 40), "#3b3a34", {
      turn: [0, Math.PI / 2, 0]
    }),
    solid(new THREE.CylinderGeometry(0.1, 0.1, 0.17, 16), OLD.brass, {
      turn: [0, 0, Math.PI / 2]
    })
  ];
  for (let spoke = 0; spoke < 10; spoke += 1) {
    const angle = (spoke / 10) * Math.PI * 2;
    rim.push(
      solid(new THREE.BoxGeometry(0.045, WHEEL - 0.1, 0.05), "#c98b25", {
        at: [0, (Math.cos(angle) * WHEEL) / 2, (Math.sin(angle) * WHEEL) / 2],
        turn: [angle, 0, 0]
      })
    );
  }
  const wheel = keep(glue(rim));
  const wheels = [-1, 1].map((side) => {
    const mesh = new THREE.Mesh(wheel, material);
    mesh.position.set(side * (W / 2 + 0.2), WHEEL, -1.25);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  });
  const puller = horse(material, keep);
  puller.group.position.z = 1.15;
  group.add(puller.group);

  const roll = (distance: number, pace: number) => {
    for (const mesh of wheels) mesh.rotation.x = distance / WHEEL;
    puller.walk(distance, pace);
  };
  return { group, roll };
}

/** Rows of shingles around a cone. */
function hat(
  radius: number,
  tall: number,
  y: number,
  colors: string[]
): THREE.BufferGeometry[] {
  const rows = 9;
  const pieces = [
    solid(new THREE.ConeGeometry(radius * 0.97, tall, 24), colors[1]!, {
      at: [0, y + tall / 2, 0]
    }),
    solid(new THREE.SphereGeometry(0.11, 12, 10), OLD.brass, {
      at: [0, y + tall + 0.08, 0]
    })
  ];
  const lean = Math.atan2(tall, radius);
  for (let row = 0; row < rows; row += 1) {
    const share = (row + 0.3) / rows;
    const round = radius * (1 - share) + 0.03;
    const count = Math.max(Math.round((round * Math.PI * 2) / 0.32), 5);
    for (let index = 0; index < count; index += 1) {
      const angle = ((index + (row % 2) / 2) / count) * Math.PI * 2;
      const piece = solid(
        new THREE.BoxGeometry(
          ((round * Math.PI * 2) / count) * 0.96,
          (Math.hypot(radius, tall) / rows) * 1.35,
          0.05
        ),
        pick(colors, row * 31 + index * 7),
        { turn: [lean - Math.PI / 2 - 0.07, 0, 0] }
      );
      pieces.push(piece.translate(0, y + tall * share, round).rotateY(angle));
    }
  }
  return pieces;
}

const HUB: Spot = [0, 6.15, 2.06];
const SAIL = 3.9;

/** The workflow run: a mill that grinds commits into parcels. */
export function mill(material: THREE.Material, keep: Keep) {
  const walls: THREE.BufferGeometry[] = [];
  const lamps: THREE.BufferGeometry[] = [];
  const LOW = 2;
  const HIGH = 6.6;
  const wide = (y: number) => 2.15 - (y / HIGH) * 0.62;

  walls.push(
    solid(new THREE.CylinderGeometry(wide(LOW), wide(0), LOW, 24), OLD.stone, {
      at: [0, LOW / 2, 0]
    }),
    solid(
      new THREE.CylinderGeometry(wide(HIGH), wide(LOW), HIGH - LOW, 8),
      OLD.plaster,
      { at: [0, (HIGH + LOW) / 2, 0], turn: [0, Math.PI / 8, 0] }
    )
  );
  for (let row = 0; row < 9; row += 1) {
    const y = 0.12 + row * 0.225;
    const count = 30;
    for (let index = 0; index < count; index += 1) {
      const angle = ((index + (row % 2) / 2) / count) * Math.PI * 2;
      // Nothing in front of the door.
      if (Math.abs(Math.sin(angle / 2)) < 0.24 && y < 1.95) continue;
      walls.push(
        solid(
          new THREE.BoxGeometry(
            0.34 + hash(row, index) * 0.09,
            0.19,
            0.08 + hash(index, row) * 0.07
          ),
          pick(OLD.stones, row * 17 + index)
        )
          .translate(0, y, wide(y))
          .rotateY(angle)
      );
    }
  }
  // Eight corners, held by beams.
  for (let corner = 0; corner < 8; corner += 1) {
    const turn = (corner / 8) * Math.PI * 2;
    const edge = turn + Math.PI / 8;
    const from = new THREE.Vector3(
      Math.sin(edge) * wide(LOW),
      LOW,
      Math.cos(edge) * wide(LOW)
    );
    const to = new THREE.Vector3(
      Math.sin(edge) * wide(HIGH),
      HIGH,
      Math.cos(edge) * wide(HIGH)
    );
    const stick = solid(
      new THREE.BoxGeometry(0.17, from.distanceTo(to), 0.17),
      OLD.wood
    );
    stick.applyMatrix4(
      new THREE.Matrix4().compose(
        from.clone().add(to).multiplyScalar(0.5),
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          to.clone().sub(from).normalize()
        ),
        new THREE.Vector3(1, 1, 1)
      )
    );
    walls.push(stick);
    for (const y of [LOW + 0.05, 4.25, HIGH - 0.08]) {
      const flat = wide(y) * Math.cos(Math.PI / 8);
      walls.push(
        solid(
          new THREE.BoxGeometry(
            2 * wide(y) * Math.sin(Math.PI / 8) + 0.1,
            0.17,
            0.1
          ),
          OLD.wood
        )
          .translate(0, y, flat + 0.03)
          .rotateY(turn)
      );
    }
    if (corner % 2) {
      const flat = wide(3.1) * Math.cos(Math.PI / 8);
      walls.push(
        beam([-0.55, 2.2], [0.5, 4.1], 0, 0.11)
          .rotateX(-0.09)
          .translate(0, 0.02, flat + 0.24)
          .rotateY(turn)
      );
    }
  }
  walls.push(
    ...hat(wide(HIGH) + 0.34, 2.15, HIGH - 0.1, OLD.slate),
    // What the sails are fixed to.
    solid(new THREE.CylinderGeometry(0.13, 0.13, 1.1, 12), OLD.wood, {
      at: [0, HUB[1], HUB[2] - 0.5],
      turn: [Math.PI / 2, 0, 0]
    })
  );
  // The door, and the window above it.
  const face = wide(0.9) + 0.08;
  walls.push(
    cutOut(
      arched(1.5, 2.06),
      OLD.wood,
      { at: [0, 0, face - 0.16], edge: OLD.wood },
      0.2
    ),
    solid(new THREE.BoxGeometry(1.9, 0.12, 1), OLD.stones[0]!, {
      at: [0, 0.06, face + 0.3]
    })
  );
  lamps.push(
    cutOut(arched(1.2, 1.88), "#d8a860", { at: [0, 0.05, face + 0.01] }, 0.05)
  );
  for (const side of [-1, 1]) {
    walls.push(
      cutOut(
        arched(1.2, 1.88),
        "#a9742a",
        {
          at: [side * 0.98, 0.05, face + 0.12],
          turn: [0, side * 0.5, 0],
          edge: OLD.wood
        },
        0.06
      )
    );
  }
  const attic = wide(3.3) * Math.cos(Math.PI / 8);
  walls.push(
    solid(new THREE.TorusGeometry(0.42, 0.075, 8, 28), OLD.plank, {
      at: [0, 3.3, attic + 0.07]
    }),
    solid(new THREE.BoxGeometry(0.8, 0.045, 0.05), OLD.plank, {
      at: [0, 3.3, attic + 0.08]
    }),
    solid(new THREE.BoxGeometry(0.045, 0.8, 0.05), OLD.plank, {
      at: [0, 3.3, attic + 0.08]
    })
  );
  lamps.push(
    solid(new THREE.CylinderGeometry(0.39, 0.39, 0.04, 26), "#ffffff", {
      at: [0, 3.3, attic + 0.05],
      turn: [Math.PI / 2, 0, 0]
    })
  );
  // What it has made, ready to be fetched.
  walls.push(
    ...parcel([-1.85, 0, 2.5], [0.9, 0.7, 0.8], 0.3),
    ...parcel([-1.75, 0.7, 2.5], [0.62, 0.5, 0.56], -0.15, "#cfa86c"),
    ...parcel([-2.6, 0, 1.9], [0.72, 0.56, 0.7], 0.9, "#cfa86c"),
    ...parcel([1.9, 0, 2.45], [0.8, 0.56, 0.72], -0.4, "#cfa86c"),
    ...parcel([1.95, 0.56, 2.42], [0.5, 0.42, 0.48], 0.1),
    solid(new THREE.CylinderGeometry(0.36, 0.32, 0.86, 14), OLD.plank, {
      at: [2.72, 0.43, 1.75]
    }),
    solid(new THREE.TorusGeometry(0.365, 0.02, 6, 22), "#3b3a34", {
      at: [2.72, 0.66, 1.75],
      turn: [Math.PI / 2, 0, 0]
    }),
    ...chimney([1.15, 5.6, -1.3], 2.1)
  );

  const sails: THREE.BufferGeometry[] = [
    solid(new THREE.CylinderGeometry(0.2, 0.2, 0.26, 16), OLD.brass, {
      turn: [Math.PI / 2, 0, 0]
    })
  ];
  for (let sail = 0; sail < 4; sail += 1) {
    const own = [
      solid(new THREE.BoxGeometry(0.13, SAIL, 0.11), OLD.wood, {
        at: [0, SAIL / 2, 0]
      }),
      solid(new THREE.BoxGeometry(0.05, SAIL - 0.85, 0.05), OLD.plank, {
        at: [0.86, (SAIL + 0.8) / 2, 0.01]
      }),
      solid(new THREE.BoxGeometry(0.05, SAIL - 0.85, 0.05), OLD.plank, {
        at: [0.44, (SAIL + 0.8) / 2, 0.01]
      })
    ];
    for (let slat = 0; slat < 9; slat += 1) {
      own.push(
        solid(new THREE.BoxGeometry(0.92, 0.045, 0.045), OLD.plank, {
          at: [0.42, 0.86 + (slat * (SAIL - 0.9)) / 8, 0.1]
        })
      );
    }
    // Cloth, patched once.
    const cloth = new THREE.PlaneGeometry(0.8, SAIL - 1.75, 3, 8);
    const spots = cloth.attributes.position!;
    for (let index = 0; index < spots.count; index += 1) {
      spots.setZ(
        index,
        0.05 +
          0.07 * Math.cos(spots.getX(index) * 3.6) +
          Math.sin(spots.getY(index) * 2.6) * 0.02
      );
    }
    cloth.computeVertexNormals();
    own.push(
      solid(cloth, sail % 2 ? "#dfcfa6" : "#ece0c2", {
        at: [0.45, (SAIL + 0.85) / 2 - 0.37, 0.02]
      })
    );
    for (const piece of own) {
      sails.push(piece.rotateZ((sail * Math.PI) / 2));
    }
  }
  const spin = new THREE.Mesh(keep(glue(sails)), material);
  spin.position.set(...HUB);
  spin.castShadow = spin.receiveShadow = true;

  const sign = lettering(
    "deploy run",
    { width: 1.7, height: 0.4, ground: "#12372a", size: 0.72 },
    keep
  );
  sign.position.set(0, 2.33, face + 0.2);
  sign.rotation.x = -0.06;
  return {
    built: {
      walls: glue(walls),
      lamps: glue(lamps),
      smoke: [1.15, 8.3, -1.3] as Spot
    } satisfies Built,
    spin,
    sign
  };
}

/** Light from one lamp, worked out once for every corner. */
function lit(pieces: THREE.BufferGeometry[], lamps: readonly Spot[]) {
  const whole = glue(pieces);
  const spots = whole.attributes.position!;
  const faces = whole.attributes.normal!;
  const colors = whole.attributes.color!;
  const at = new THREE.Vector3();
  const face = new THREE.Vector3();
  const ray = new THREE.Vector3();
  const WARM = new THREE.Color("#ffc983");
  for (let index = 0; index < spots.count; index += 1) {
    at.fromBufferAttribute(spots as THREE.BufferAttribute, index);
    face.fromBufferAttribute(faces as THREE.BufferAttribute, index);
    let light = 0.17;
    for (const lamp of lamps) {
      ray.set(...lamp).sub(at);
      const far = ray.length();
      light +=
        (Math.max(ray.normalize().dot(face), 0) * 0.85 + 0.15) *
        (1.9 / (0.75 + far * far));
    }
    colors.setXYZ(
      index,
      colors.getX(index) * light * WARM.r,
      colors.getY(index) * light * WARM.g,
      colors.getZ(index) * light * WARM.b
    );
  }
  return whole;
}

/** How large the open door is. */
const DOOR = 1.22;
const DOOR_UP = 1.3;

/** The commit: a home with its round door open, and somebody's desk in it. */
export function study(keep: Keep) {
  const { walls, lamps, smoke } = burrow("#a9742a", 17, {
    radius: DOOR,
    up: DOOR_UP
  });
  const room: THREE.BufferGeometry[] = [];
  const DEEP = -2.9;
  const LAMP: Spot = [0.66, 1.56, -2.1];
  const wall = (w: number, h: number, color: string, at: Spot, turn: Spot) =>
    room.push(
      solid(new THREE.PlaneGeometry(w, h, 22, 14), color, { at, turn })
    );
  wall(4.2, 2.5, "#dcbf85", [0, 1.25, DEEP], [0, 0, 0]);
  wall(3, 2.5, "#cfae74", [-2.05, 1.25, -1.45], [0, Math.PI / 2, 0]);
  wall(3, 2.5, "#cfae74", [2.05, 1.25, -1.45], [0, -Math.PI / 2, 0]);
  wall(4.2, 3, "#6d4c2c", [0, 2.42, -1.45], [Math.PI / 2, 0, 0]);
  for (let plank = 0; plank < 13; plank += 1) {
    room.push(
      solid(
        new THREE.BoxGeometry(0.31, 0.05, 2.95, 1, 1, 10),
        plank % 2 ? "#8a6238" : "#7c5631",
        { at: [-1.95 + plank * 0.325, 0.04, -1.44] }
      )
    );
  }
  // Ribs that hold the hill up.
  for (const x of [-1.5, 0, 1.5]) {
    room.push(
      solid(new THREE.BoxGeometry(0.14, 0.12, 2.9, 1, 1, 8), OLD.wood, {
        at: [x * 0.86, 2.32, -1.45]
      }),
      solid(new THREE.BoxGeometry(0.13, 2.4, 0.08, 1, 10, 1), OLD.wood, {
        at: [x, 1.2, DEEP + 0.05]
      })
    );
  }
  // The rug, and who sleeps on it.
  room.push(
    solid(new THREE.CylinderGeometry(0.85, 0.85, 0.02, 32), "#7c2d1c", {
      at: [-0.2, 0.08, -1]
    }),
    solid(new THREE.CylinderGeometry(0.66, 0.66, 0.022, 32), "#d9b36a", {
      at: [-0.2, 0.082, -1]
    }),
    solid(new THREE.CylinderGeometry(0.5, 0.5, 0.024, 32), "#2c5a45", {
      at: [-0.2, 0.084, -1]
    }),
    ...cat([-0.62, 0.09, -0.78])
  );
  // The desk.
  const TOP = 1;
  room.push(
    solid(new THREE.BoxGeometry(2.1, 0.08, 0.86, 16, 1, 7), "#9a6b3a", {
      at: [0.12, TOP - 0.04, -2.34]
    }),
    solid(new THREE.BoxGeometry(0.56, 0.84, 0.74, 3, 5, 3), "#7f5630", {
      at: [0.84, 0.5, -2.36]
    })
  );
  for (const y of [0.3, 0.55, 0.8]) {
    room.push(
      solid(new THREE.BoxGeometry(0.48, 0.2, 0.03, 3, 2, 1), "#956a3c", {
        at: [0.84, y, -1.98]
      }),
      solid(new THREE.SphereGeometry(0.026, 8, 6), OLD.brass, {
        at: [0.84, y, -1.95]
      })
    );
  }
  for (const z of [-2, -2.68]) {
    room.push(
      solid(new THREE.BoxGeometry(0.08, 0.96, 0.08, 1, 5, 1), "#7f5630", {
        at: [-0.86, 0.48, z]
      })
    );
  }
  // The computer, on which it was all a matter of seconds.
  room.push(
    solid(new THREE.BoxGeometry(0.74, 0.03, 0.48, 6, 1, 4), "#c9c3b2", {
      at: [-0.12, TOP + 0.015, -2.24]
    }),
    solid(new THREE.BoxGeometry(0.6, 0.012, 0.24, 6, 1, 3), "#3a3f3a", {
      at: [-0.12, TOP + 0.035, -2.3]
    }),
    solid(new THREE.BoxGeometry(0.78, 0.52, 0.03, 6, 4, 1), "#b9b3a2", {
      at: [-0.12, TOP + 0.28, -2.53],
      turn: [-0.18, 0, 0]
    })
  );
  // Coffee, which went cold over it.
  room.push(
    solid(new THREE.CylinderGeometry(0.07, 0.058, 0.15, 16), "#fbf8ef", {
      at: [0.4, TOP + 0.075, -2.08]
    }),
    solid(new THREE.CylinderGeometry(0.06, 0.06, 0.006, 16), "#2c1a10", {
      at: [0.4, TOP + 0.147, -2.08]
    }),
    solid(new THREE.TorusGeometry(0.042, 0.012, 6, 14), "#fbf8ef", {
      at: [0.485, TOP + 0.08, -2.08]
    }),
    // Paper, and more paper.
    solid(new THREE.BoxGeometry(0.3, 0.05, 0.4), "#efe6cf", {
      at: [-0.72, TOP + 0.025, -2.3],
      turn: [0, 0.2, 0]
    }),
    solid(new THREE.BoxGeometry(0.28, 0.012, 0.38), "#fbf8ef", {
      at: [-0.7, TOP + 0.06, -2.28],
      turn: [0, -0.12, 0]
    }),
    // The lamp: a foot, two arms and a shade.
    solid(new THREE.CylinderGeometry(0.1, 0.12, 0.035, 18), OLD.brass, {
      at: [0.9, TOP + 0.02, -2.5]
    }),
    solid(new THREE.CylinderGeometry(0.014, 0.014, 0.46, 8), OLD.brass, {
      at: [0.92, TOP + 0.25, -2.48],
      turn: [0, 0, -0.1]
    }),
    solid(new THREE.CylinderGeometry(0.014, 0.014, 0.42, 8), OLD.brass, {
      at: [0.8, TOP + 0.58, -2.34],
      turn: [0.7, 0, 0.9]
    })
  );
  // A chair that was pushed back in a hurry.
  room.push(
    solid(new THREE.BoxGeometry(0.5, 0.05, 0.48, 3, 1, 3), "#6f4a28", {
      at: [-0.62, 0.52, -1.62],
      turn: [0, 0.55, 0]
    })
  );
  for (const [x, z] of [
    [-0.2, -0.19],
    [0.2, -0.19],
    [-0.2, 0.19],
    [0.2, 0.19]
  ] as const) {
    const at = new THREE.Vector3(x, 0, z).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      0.55
    );
    const back = z > 0;
    room.push(
      solid(
        new THREE.BoxGeometry(0.045, back ? 1.08 : 0.5, 0.045, 1, 5, 1),
        "#6f4a28",
        { at: [at.x - 0.62, back ? 0.56 : 0.27, at.z - 1.62] }
      )
    );
  }
  for (const y of [0.78, 0.94, 1.07]) {
    room.push(
      solid(new THREE.BoxGeometry(0.44, 0.07, 0.03, 4, 1, 1), "#7f5630", {
        at: [-0.62 + 0.19 * Math.sin(0.55), y, -1.62 + 0.19 * Math.cos(0.55)],
        turn: [0, 0.55, 0]
      })
    );
  }
  // Shelves with everything that was ever going to be read.
  const BOOKS = ["#7c2d1c", "#2c5a45", "#c98b25", "#3f4f5a", "#e8ddc3"];
  for (const [x, y, count] of [
    [-1.02, 1.62, 11],
    [-1.02, 2.02, 9],
    [0.78, 2.02, 10]
  ] as const) {
    room.push(
      solid(new THREE.BoxGeometry(1.1, 0.045, 0.24, 8, 1, 2), OLD.plank, {
        at: [x, y, DEEP + 0.15]
      })
    );
    let left = x - 0.5;
    for (let book = 0; book < count; book += 1) {
      const wide = 0.05 + hash(book, x * 9 + y) * 0.045;
      const tall = 0.2 + hash(book, y * 7) * 0.09;
      room.push(
        solid(
          new THREE.BoxGeometry(wide, tall, 0.17),
          pick(BOOKS, book * 3 + x * 11 + y * 5),
          {
            at: [left + wide / 2, y + 0.025 + tall / 2, DEEP + 0.14],
            turn: [0, 0, hash(book, 31) > 0.82 ? -0.16 : 0]
          }
        )
      );
      left += wide + 0.008;
    }
  }
  // The hill is round, and so is the ceiling.
  for (const piece of room) {
    const spots = piece.attributes.position!;
    for (let index = 0; index < spots.count; index += 1) {
      const [x, z] = [spots.getX(index), spots.getZ(index) + 1.5];
      const vault = 1 - (x * x + z * z) / 15.2;
      spots.setY(
        index,
        Math.min(spots.getY(index), 2.72 * Math.sqrt(Math.max(vault, 0)))
      );
    }
  }
  const inside = new THREE.Mesh(
    keep(
      lit(room, [
        LAMP,
        // The fire is somewhere to the left.
        [-1.5, 0.75, -0.9]
      ])
    ),
    keep(
      // From outside, the walls of the room can't be seen.
      new THREE.MeshBasicMaterial({ vertexColors: true })
    )
  );
  const shade = new THREE.Mesh(
    keep(
      glue([
        solid(
          new THREE.CylinderGeometry(0.06, 0.15, 0.17, 20, 1, true),
          "#2c6a4e",
          { at: [0.66, 1.68, -2.2], turn: [0.25, 0, 0] }
        ),
        solid(new THREE.SphereGeometry(0.062, 12, 10), "#fff1cf", {
          at: [0.66, 1.61, -2.18]
        })
      ])
    ),
    inside.material
  );
  const screen = lettering(
    "git commit -m\n“tiny change”",
    {
      width: 0.72,
      height: 0.45,
      ground: "#0f2a20",
      color: "#f2e9d2",
      font: '400 100px "Departure Mono"',
      size: 0.36,
      narrow: false
    },
    keep
  );
  // A screen gives its own light.
  const bright = screen.material as THREE.MeshLambertMaterial;
  bright.emissive.set("#ffffff");
  bright.emissiveMap = bright.map;
  bright.emissiveIntensity = 0.95;
  bright.color.set("#000000");
  screen.position.set(-0.12, TOP + 0.285, -2.508);
  screen.rotation.x = -0.18;
  screen.receiveShadow = false;
  inside.add(shade, screen);
  return { built: { walls, lamps, smoke } satisfies Built, inside, LAMP };
}

/** The roads that were closed, since nothing recorded leads there. */
export function crossing(material: THREE.Material, keep: Keep) {
  const group = new THREE.Group();
  const wood = [
    solid(new THREE.CylinderGeometry(0.07, 0.1, 3.1, 8), OLD.wood, {
      at: [0, 1.55, 0],
      turn: [0, 0, 0.03]
    }),
    // A plank across the side road.
    ...[-0.9, 0.9].flatMap((x) => [
      solid(new THREE.BoxGeometry(0.1, 1.15, 0.1), OLD.wood, {
        at: [2 + x, 0.55, -0.2],
        turn: [0.16, 0, 0]
      }),
      solid(new THREE.BoxGeometry(0.1, 1.15, 0.1), OLD.wood, {
        at: [2 + x, 0.55, -0.4],
        turn: [-0.16, 0, 0]
      })
    ])
  ];
  for (let stripe = 0; stripe < 10; stripe += 1) {
    wood.push(
      solid(
        new THREE.BoxGeometry(0.24, 0.24, 0.07),
        stripe % 2 ? "#fbf8ef" : "#2c6a4e",
        { at: [0.92 + stripe * 0.24, 0.92, -0.18] }
      )
    );
  }
  const signs = (
    [
      ["DNS: no record", 2.55, 0.16, 1],
      ["Cosmic rays: no record", 2.05, -0.12, -1]
    ] as const
  ).map(([words, y, turn, side]) => {
    const arm = new THREE.Group();
    const shape = new THREE.Shape();
    const long = 2.1;
    shape.moveTo(side * -0.2, 0);
    shape.lineTo(side * long, 0);
    shape.lineTo(side * (long + 0.24), 0.2);
    shape.lineTo(side * long, 0.4);
    shape.lineTo(side * -0.2, 0.4);
    shape.closePath();
    const board = new THREE.Mesh(
      keep(cutOut(shape, "#7c5833", { edge: OLD.wood }, 0.07)),
      material
    );
    board.castShadow = true;
    const text = lettering(
      words,
      {
        width: 2,
        height: 0.32,
        ground: "#7c5833",
        color: "#f7eed8",
        size: 0.66
      },
      keep
    );
    text.position.set(side * 0.98, 0.2, 0.078);
    arm.add(board, text);
    arm.position.set(0, y, 0.08);
    arm.rotation.y = turn;
    return arm;
  });
  const post = new THREE.Mesh(keep(glue(wood)), material);
  post.castShadow = post.receiveShadow = true;
  const watcher = owl(material, keep);
  watcher.group.position.set(-0.05, 3.42, 0);
  group.add(post, ...signs, watcher.group);
  return { group, head: watcher.head };
}
