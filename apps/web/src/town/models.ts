import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { TEETH } from "../paper/print";
import { cutOut, glue, sheet, SHEET, solid, type Spot } from "./card";
import { shatter, type Point } from "./glass";
import { inHaze } from "./land";
import { SLOT } from "./road";
import { arched, beam, chimney, gable, OLD, shingles } from "./village";

const INK = {
  green: "#12372a",
  leaf: "#2c6a4e",
  moss: "#4f8a62",
  sage: "#8fac97",
  card: "#e8ddc3",
  tan: "#cbae76",
  paper: "#fbf8ef",
  brass: "#e9a63a",
  red: "#b3200f",
  dark: "#0b2118"
};

type Keep = <Item extends { dispose(): void }>(item: Item) => Item;

/** Words on a piece of paper. */
export function lettering(
  words: string,
  {
    width,
    height,
    color = INK.paper,
    ground,
    font = '800 100px "Mona Sans Variable"',
    size = 0.62,
    narrow = true
  }: {
    width: number;
    height: number;
    color?: string;
    ground: string;
    font?: string;
    /** Of the height, for one line. */
    size?: number;
    narrow?: boolean;
  },
  keep: Keep
) {
  const canvas = document.createElement("canvas");
  const scale = 512 / Math.max(width, height);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d")!;
  context.fillStyle = ground;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = color;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const lines = words.split("\n");
  const tall = (canvas.height * size) / lines.length;
  context.font = font.replace("100px", `${tall}px`);
  if (narrow) context.fontStretch = "condensed";
  lines.forEach((line, index) =>
    context.fillText(
      line,
      canvas.width / 2,
      canvas.height / 2 + (index - (lines.length - 1) / 2) * tall * 1.05,
      canvas.width * 0.9
    )
  );
  const map = keep(new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = keep(new THREE.MeshLambertMaterial({ map }));
  material.onBeforeCompile = inHaze;
  const mesh = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(width, height)),
    material
  );
  mesh.receiveShadow = true;
  return mesh;
}

/** The printer, on wheels: it lays the receipt down as it drives away. */
export function printer(material: THREE.Material, keep: Keep) {
  const group = new THREE.Group();
  const pieces: THREE.BufferGeometry[] = [];
  const box = (size: Spot, color: string, at: Spot, round = 0.1) =>
    pieces.push(
      solid(new RoundedBoxGeometry(...size, 5, round), color, { at })
    );
  box([4.7, 1.15, 2.3], "#5a4630", [0, SLOT + 0.62, -0.3], 0.12);
  box([4.2, 0.5, 0.34], "#6c553a", [0, SLOT + 0.84, 0.78], 0.05);
  // Planks, held together by bands of brass.
  for (const y of [0.24, 0.62, 1.02]) {
    box([4.72, 0.02, 2.32], "#3a2717", [0, SLOT + y, -0.3], 0.01);
  }
  for (const x of [-1.95, 1.95]) {
    box([0.16, 1.18, 2.36], "#c98b25", [x, SLOT + 0.62, -0.3], 0.03);
  }
  // It is out in all weathers, so it has a roof.
  const roof = shingles(1.62, 0.72, [2.44, -2.44], 0, OLD.slate);
  for (const shingle of roof) {
    pieces.push(shingle.rotateY(Math.PI / 2).translate(0, SLOT + 1.2, -0.3));
  }
  box([3.9, 0.2, 0.8], "#14201a", [0, SLOT + 0.05, 0.1], 0.05);

  const teeth = new THREE.Shape();
  const half = 1.85;
  teeth.moveTo(-half, 0.18);
  for (let tooth = 0; tooth < TEETH; tooth += 1) {
    teeth.lineTo(-half + (tooth / TEETH) * half * 2, 0);
    teeth.lineTo(-half + ((tooth + 0.5) / TEETH) * half * 2, -0.08);
  }
  teeth.lineTo(half, 0);
  teeth.lineTo(half, 0.18);
  pieces.push(
    cutOut(
      teeth,
      "#b9b49d",
      { at: [0, SLOT + 0.02, 0.55], edge: "#d6d2c0" },
      0.03
    )
  );
  // Feeds the paper, and lights up while it prints.
  pieces.push(
    solid(new THREE.CylinderGeometry(0.1, 0.1, 0.1, 20), INK.brass, {
      at: [1.85, SLOT + 0.82, 1],
      turn: [Math.PI / 2, 0, 0]
    })
  );
  for (const side of [-1, 1]) {
    const x = side * 2.24;
    for (const [z, lean] of [
      [0.42, 0.16],
      [-1, -0.16]
    ] as const) {
      pieces.push(
        solid(
          new THREE.CylinderGeometry(0.075, 0.075, SLOT - 0.3, 14),
          INK.brass,
          {
            at: [x, (SLOT + 0.5) / 2, z],
            turn: [-lean, 0, 0]
          }
        )
      );
    }
    box([0.12, 0.12, 2], "#c98b25", [x, 0.52, -0.3], 0.04);
  }
  const body = new THREE.Mesh(keep(glue(pieces)), material);
  body.castShadow = body.receiveShadow = true;
  group.add(body);

  const disc = keep(
    glue([
      solid(new THREE.CylinderGeometry(0.5, 0.5, 0.2, 36), INK.green, {
        turn: [0, 0, Math.PI / 2]
      }),
      solid(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 30), INK.card, {
        turn: [0, 0, Math.PI / 2]
      }),
      solid(new THREE.BoxGeometry(0.27, 0.6, 0.08), INK.brass),
      solid(new THREE.BoxGeometry(0.27, 0.08, 0.6), INK.brass)
    ])
  );
  const wheels = [-1, 1].flatMap((side) =>
    [0.66, -1.26].map((z) => {
      const wheel = new THREE.Mesh(disc, material);
      wheel.position.set(side * 2.42, 0.5, z);
      wheel.castShadow = true;
      group.add(wheel);
      return wheel;
    })
  );
  const roll = (distance: number) => {
    for (const wheel of wheels) wheel.rotation.x = -distance / 0.5;
  };
  return { group, roll };
}

const PANE = { width: 2.3, height: 1.55, x: -0.68, y: 0.95 };
const HIT: Point = [0.25, 0.2];
const FALL = 1;

/** The shop: a service that visitors came to, until it stopped answering. */
export function shop(material: THREE.Material, keep: Keep) {
  const group = new THREE.Group();
  const W = 4.6;
  const H = 3.6;
  const D = 3.2;
  const PEAK = 2.7;
  /** How far the attic stands out. */
  const JUT = 0.3;

  const front = sheet(W, H, [
    [PANE.x - PANE.width / 2, PANE.y, PANE.width, PANE.height]
  ]);
  const doorway = new THREE.Path(
    arched(0.95, 2.17)
      .getPoints(16)
      .map(({ x, y }) => new THREE.Vector2(x + 1.425, y + 0.01))
  );
  front.holes.push(doorway);
  const pieces = [
    cutOut(front, OLD.plaster, { edge: OLD.wood }, 0.1),
    ...[-1, 1].map((side) =>
      cutOut(sheet(D, H), side < 0 ? "#cdbd94" : "#c2b189", {
        at: [side * (W / 2 - SHEET / 2) - SHEET / 2, 0, -D / 2],
        turn: [0, Math.PI / 2, 0]
      })
    ),
    cutOut(sheet(W, H), INK.tan, { at: [0, 0, -D] }),
    // The attic leans out over the street, as attics did.
    cutOut(
      gable(W / 2 + 0.06, PEAK),
      OLD.plaster,
      { at: [0, H, -D], edge: OLD.plaster },
      D + JUT
    ),
    solid(new THREE.BoxGeometry(W + 0.12, 0.1, D + JUT), OLD.wood, {
      at: [0, H, (JUT - D) / 2]
    }),
    ...shingles(
      W / 2 + 0.34,
      PEAK + 0.14,
      [JUT + 0.34, -D - 0.25],
      H - 0.12,
      OLD.slate
    ),
    ...chimney([-1.35, H + 1, -1.9], 1.9),
    beam([-W / 2 - 0.1, H + 0.02], [W / 2 + 0.1, H + 0.02], JUT + 0.03, 0.2),
    beam([0, H], [0, H + 0.62], JUT + 0.02),
    beam([0, H + 1.5], [0, H + PEAK * 0.94], JUT + 0.02),
    beam([-W * 0.4, H + 0.06], [-0.52, H + 1.28], JUT + 0.02, 0.12),
    beam([W * 0.4, H + 0.06], [0.52, H + 1.28], JUT + 0.02, 0.12),
    beam([-W / 2 + 0.08, 0], [-W / 2 + 0.08, H], 0.12, 0.18),
    beam([W / 2 - 0.08, 0], [W / 2 - 0.08, H], 0.12, 0.18),
    beam([0.72, 0], [0.72, 2.78], 0.12, 0.14),
    beam([-W / 2, 2.76], [W / 2, 2.76], 0.12, 0.13),
    solid(new THREE.TorusGeometry(0.44, 0.08, 8, 28), OLD.plank, {
      at: [0, H + 1.05, JUT + 0.05]
    }),
    solid(new THREE.BoxGeometry(0.84, 0.045, 0.04), OLD.plank, {
      at: [0, H + 1.05, JUT + 0.08]
    }),
    solid(new THREE.BoxGeometry(0.045, 0.84, 0.04), OLD.plank, {
      at: [0, H + 1.05, JUT + 0.08]
    }),
    // The sill, the plinth and the step.
    solid(new THREE.BoxGeometry(PANE.width + 0.3, 0.09, 0.3), INK.paper, {
      at: [PANE.x, PANE.y - 0.04, 0.16]
    }),
    solid(new THREE.BoxGeometry(2.72, 0.62, 0.08), INK.leaf, {
      at: [PANE.x - 0.02, 0.38, 0.13]
    }),
    solid(new THREE.BoxGeometry(1.25, 0.12, 0.6), INK.paper, {
      at: [1.42, 0.06, 0.36]
    }),
    // The pavement.
    solid(new THREE.BoxGeometry(W + 1.1, 0.06, 1.7), "#8f8c78", {
      at: [0, 0.03, 0.85]
    })
  ];

  // The door, ajar, since nobody is queueing.
  const door = arched(0.9, 2.1);
  pieces.push(
    cutOut(door, INK.leaf, { at: [1.42, 0.04, 0.02] }, 0.07),
    solid(new THREE.SphereGeometry(0.05, 14, 10), INK.brass, {
      at: [1.1, 1, 0.16]
    })
  );

  // The awning: strips of paper, folded down over the edge.
  const strips = 11;
  const wide = (PANE.width + 0.5) / strips;
  for (let index = 0; index < strips; index += 1) {
    const color = index % 2 ? INK.paper : INK.leaf;
    const x = PANE.x + (index - (strips - 1) / 2) * wide;
    const lap = new THREE.Shape();
    lap.moveTo(-wide / 2, 0);
    lap.lineTo(wide / 2, 0);
    lap.lineTo(wide / 2, -0.16);
    lap.absarc(0, -0.16, wide / 2, 0, -Math.PI, true);
    lap.closePath();
    pieces.push(
      cutOut(
        sheet(wide, 1.05),
        color,
        {
          at: [x, 2.42, 0.98],
          turn: [-1.16, 0, 0]
        },
        0.04
      ),
      cutOut(lap, color, { at: [x, 2.45, 0.98] }, 0.04)
    );
  }

  const shell = new THREE.Mesh(keep(glue(pieces)), material);
  shell.castShadow = shell.receiveShadow = true;
  group.add(shell);

  // What is inside: a counter with a till on it, lit while the shop is open.
  const inside = keep(
    glue([
      solid(new THREE.BoxGeometry(W - 0.3, H - 0.4, 0.05), "#f2cf8a", {
        at: [0, H / 2 - 0.15, -1.7]
      }),
      solid(new THREE.BoxGeometry(W - 0.3, 0.05, 1.6), "#9c7a3c", {
        at: [0, 0.05, -0.9]
      }),
      solid(new THREE.CylinderGeometry(0.41, 0.41, 0.04, 28), "#ffcf7d", {
        at: [0, H + 1.05, JUT + 0.03],
        turn: [Math.PI / 2, 0, 0]
      }),
      solid(new THREE.BoxGeometry(2.1, 1.25, 0.6), "#8a5a22", {
        at: [PANE.x, 0.65, -1.05]
      }),
      solid(new THREE.BoxGeometry(2.3, 0.08, 0.75), INK.paper, {
        at: [PANE.x, 1.3, -1.05]
      }),
      solid(new THREE.BoxGeometry(0.72, 0.34, 0.5), INK.green, {
        at: [PANE.x - 0.3, 1.5, -1.05]
      }),
      solid(new THREE.BoxGeometry(0.62, 0.36, 0.1), INK.green, {
        at: [PANE.x - 0.3, 1.82, -1.15],
        turn: [-0.25, 0, 0]
      }),
      solid(new THREE.BoxGeometry(0.5, 0.22, 0.02), INK.paper, {
        at: [PANE.x - 0.3, 1.84, -1.08],
        turn: [-0.25, 0, 0]
      }),
      // Shelves with boxes that somebody would like to buy.
      ...[0, 1].flatMap((shelf) => [
        solid(new THREE.BoxGeometry(2.2, 0.05, 0.3), "#8a5a22", {
          at: [PANE.x + 0.1, 1.72 + shelf * 0.5, -1.52]
        }),
        ...[0, 1, 2, 3, 4].map((box) =>
          solid(
            new THREE.BoxGeometry(
              0.26,
              0.2 + ((box * 7 + shelf) % 3) * 0.07,
              0.2
            ),
            [INK.leaf, INK.card, "#c98b25"][(box + shelf) % 3]!,
            { at: [PANE.x - 0.8 + box * 0.42, 1.88 + shelf * 0.5, -1.5] }
          )
        )
      ])
    ])
  );
  const lit = keep(
    new THREE.MeshBasicMaterial({ vertexColors: true, color: "#ffffff" })
  );
  group.add(new THREE.Mesh(inside, lit));

  const sign = lettering(
    "checkout",
    { width: 3.5, height: 0.62, ground: INK.green, size: 0.78 },
    keep
  );
  sign.position.set(-0.1, H - 0.42, 0.115);
  group.add(sign);
  const note = lettering(
    "back in\n9 min",
    {
      width: 0.42,
      height: 0.42,
      color: INK.green,
      ground: "#f4d892",
      font: '400 100px "Reenie Beanie"',
      size: 0.82,
      narrow: false
    },
    keep
  );
  note.position.set(1.62, 0.72, 0.11);
  note.rotation.z = -0.08;
  group.add(note);

  // The sign on the door has two sides, as they do.
  const plate = new THREE.Group();
  const size = { width: 1, height: 0.46 };
  const failing = lettering(
    "✕ Failing",
    { ...size, ground: INK.red, size: 0.66 },
    keep
  );
  const healthy = lettering(
    "Healthy",
    { ...size, ground: INK.paper, color: INK.green, size: 0.66 },
    keep
  );
  failing.position.z = 0.012;
  healthy.position.z = -0.012;
  healthy.rotation.y = Math.PI;
  failing.castShadow = true;
  plate.add(failing, healthy);
  plate.position.set(1.42, 1.5, 0.17);
  group.add(plate);

  // The window, and what becomes of it.
  const clear = keep(
    new THREE.MeshLambertMaterial({
      color: "#eef7ef",
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
      // Or it is drawn twice, and prepared again every time.
      forceSinglePass: true,
      depthWrite: false
    })
  );
  const broken = keep(clear.clone());
  broken.opacity = 0.5;
  const pane = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(PANE.width, PANE.height)),
    clear
  );
  pane.position.set(PANE.x, PANE.y + PANE.height / 2, 0.06);
  group.add(pane);
  const shards = new THREE.Group();
  shards.position.set(PANE.x + HIT[0], PANE.y + PANE.height / 2 + HIT[1], 0.07);
  group.add(shards);
  const flights = shatter(
    -PANE.width / 2 - HIT[0],
    PANE.width / 2 - HIT[0],
    -PANE.height / 2 - HIT[1],
    PANE.height / 2 - HIT[1]
  ).map((corners, index) => {
    const x = corners.reduce((sum, corner) => sum + corner[0], 0);
    const y = corners.reduce((sum, corner) => sum + corner[1], 0);
    const middle: Point = [x / corners.length, y / corners.length];
    const geometry = keep(
      new THREE.BufferGeometry().setFromPoints(
        corners.map(
          (corner) =>
            new THREE.Vector3(corner[0] - middle[0], corner[1] - middle[1], 0)
        )
      )
    );
    geometry.setIndex(
      corners.slice(2).flatMap((_, third) => [0, third + 1, third + 2])
    );
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, broken);
    mesh.castShadow = true;
    shards.add(mesh);
    const far = Math.hypot(...middle);
    return {
      mesh,
      middle,
      // The outermost pieces stay in the frame.
      stays: far > 0.8 && index % 4 !== 1,
      out: 0.5 + ((index * 37) % 10) / 8,
      aside: middle[0] * 0.6,
      spin: Math.sin(index * 7.3) * 5
    };
  });

  /** From 0, whole, to 1, with the pieces on the pavement. */
  const crack = (share: number) => {
    const time = share * FALL;
    pane.visible = share === 0;
    shards.visible = note.visible = share > 0;
    lit.color.set(share > 0 ? "#3a4a3c" : "#ffffff");
    const floor = 0.1 - shards.position.y;
    for (const { mesh, middle, stays, out, aside, spin } of flights) {
      if (stays) {
        mesh.position.set(middle[0], middle[1], 0);
        continue;
      }
      const drop = middle[1] + 0.5 * time - 5.4 * time * time;
      const lands = Math.max(drop, floor);
      // Once down, a piece lies still where it fell.
      const until = Math.min(
        time,
        (0.5 + Math.sqrt(0.25 + 21.6 * (middle[1] - floor))) / 10.8
      );
      mesh.position.set(middle[0] + aside * until, lands, out * until * 1.5);
      const down = drop <= floor;
      mesh.rotation.set(
        down ? -Math.PI / 2 : spin * until,
        down ? 0 : spin * 0.6 * until,
        spin * until
      );
    }
  };
  /** From 0, healthy, to 1, failing. */
  const flip = (share: number) => {
    plate.rotation.y = Math.PI * (1 - share);
  };
  crack(0);
  flip(0);
  const smoke: Spot = [-1.35, H + 3.35, -1.9];
  return { group, crack, flip, smoke };
}
