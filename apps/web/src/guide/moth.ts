import * as THREE from "three";

/**
 * A moth with wings cut from a receipt, seen from above. It only poses and
 * draws. Where it is on the page is up to the guide.
 */
export interface Moth {
  /** True when nothing is left to move. */
  step(delta: number, pose: Pose): boolean;
  draw(): void;
  /** Where its eyes point, each from -1 to 1. */
  look(x: number, y: number): void;
  dispose(): void;
}
export interface Pose {
  flying: boolean;
  /** Pixels a second. */
  speedX: number;
  speedY: number;
  /** Opens and closes its wings while it sits. */
  beating: boolean;
}

/** CSS pixels. The moth itself is about half as wide. */
export const SIZE = 176;
const INK = "#17143a";
const { damp, clamp } = THREE.MathUtils;

/** What a canvas and a three.js shape have in common. */
interface Pen {
  moveTo(x: number, y: number): unknown;
  bezierCurveTo(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    x: number,
    y: number
  ): unknown;
}
const forewing = (pen: Pen) => {
  pen.moveTo(0.04, 0.3);
  pen.bezierCurveTo(0.34, 0.74, 0.9, 1.02, 1.24, 0.9);
  pen.bezierCurveTo(1.36, 0.66, 1.12, 0.2, 0.84, 0.03);
  pen.bezierCurveTo(0.5, -0.09, 0.2, -0.02, 0.04, 0.04);
};
const hindwing = (pen: Pen) => {
  pen.moveTo(0.04, 0.12);
  pen.bezierCurveTo(0.4, 0.16, 0.88, 0.06, 0.88, -0.26);
  pen.bezierCurveTo(0.86, -0.64, 0.52, -0.86, 0.3, -0.68);
  pen.bezierCurveTo(0.14, -0.52, 0.06, -0.24, 0.04, -0.08);
};

const SHEET = 1.4;
const DOTS = 384;

/** Prints a wing on a square sheet, which the shape is then cut from. */
function printWing(
  trace: (pen: Pen) => void,
  color: string,
  decorate: (context: CanvasRenderingContext2D) => void
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = DOTS;
  const context = canvas.getContext("2d")!;
  // The same units as the shape, with up being up.
  context.setTransform(DOTS / SHEET, 0, 0, -DOTS / SHEET, 0, DOTS * 0.72);
  context.fillStyle = color;
  context.fillRect(0, -1, SHEET, 3);
  context.fillStyle = context.strokeStyle = INK;
  decorate(context);
  context.beginPath();
  trace(context);
  context.closePath();
  context.lineWidth = 0.11;
  context.lineJoin = "round";
  context.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** An eyespot, like the eyes of the suspects. */
const eyespot = (
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number
) => {
  for (const [share, color] of [
    [1, INK],
    [0.8, "#ffcb2d"],
    [0.52, INK],
    [0.18, "#ffffff"]
  ] as const) {
    context.fillStyle = color;
    context.beginPath();
    context.arc(
      share < 0.2 ? x - size * 0.18 : x,
      share < 0.2 ? y + size * 0.2 : y,
      size * share,
      0,
      Math.PI * 2
    );
    context.fill();
  }
};

/** Throws when the browser can't provide WebGL, or only a slow one. */
export function createMoth(canvas: HTMLCanvasElement): Moth {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    failIfMajorPerformanceCaveat: true
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(SIZE, SIZE, false);
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 1, 30);
  camera.position.z = 10;
  const sky = new THREE.HemisphereLight("#ffffff", "#d9d4ff", 2.1);
  const key = new THREE.DirectionalLight("#ffffff", 2);
  key.position.set(-2.4, 4.2, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, {
    left: -2.5,
    right: 2.5,
    top: 2.5,
    bottom: -2.5,
    near: 1,
    far: 16
  });
  scene.add(sky, key);

  const disposables: Array<{ dispose(): void }> = [sky, key];
  const moth = new THREE.Group();
  const part = (
    geometry: THREE.BufferGeometry,
    settings: THREE.MeshStandardMaterialParameters,
    parent: THREE.Object3D = moth
  ) => {
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.7,
      ...settings
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    disposables.push(geometry, material);
    parent.add(mesh);
    return mesh;
  };

  // ---------------------------------------------------------------------------
  // Wings
  // ---------------------------------------------------------------------------

  const cut = (trace: (pen: Pen) => void) => {
    const shape = new THREE.Shape();
    trace(shape);
    const geometry = new THREE.ShapeGeometry(shape, 16);
    const position = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    for (let at = 0; at < position.count; at += 1) {
      uv.setXY(at, position.getX(at) / SHEET, 0.28 + position.getY(at) / SHEET);
    }
    return geometry;
  };
  const upper = printWing(forewing, "#fdfdfb", (context) => {
    // Lines of print, and a barcode along the edge.
    context.globalAlpha = 0.75;
    for (const [x, y, width] of [
      [0.3, 0.44, 0.2],
      [0.26, 0.34, 0.3],
      [0.24, 0.24, 0.22],
      [0.24, 0.14, 0.34]
    ] as const) {
      context.fillRect(x, y, width, 0.035);
    }
    context.globalAlpha = 1;
    [0.02, 0.045, 0.02, 0.03, 0.05, 0.02, 0.03].reduce((x, width, index) => {
      context.fillRect(x, 0.68, width, 0.34);
      return x + width + (index % 2 ? 0.022 : 0.03);
    }, 0.62);
    eyespot(context, 0.84, 0.42, 0.18);
  });
  const lower = printWing(hindwing, "#ff8fab", (context) => {
    eyespot(context, 0.56, -0.32, 0.14);
  });
  disposables.push(upper, lower);
  const shapes = [cut(forewing), cut(hindwing)] as const;

  const wings = [1, -1].map((side) => {
    const half = new THREE.Group();
    half.scale.x = side;
    const hind = new THREE.Group();
    const fore = new THREE.Group();
    hind.position.z = -0.03;
    fore.position.z = 0.03;
    part(shapes[1], { map: lower, side: THREE.DoubleSide }, hind);
    part(shapes[0], { map: upper, side: THREE.DoubleSide }, fore);
    half.add(hind, fore);
    moth.add(half);
    return { hind, fore };
  });

  // ---------------------------------------------------------------------------
  // Body
  // ---------------------------------------------------------------------------

  const FUR = "#4b42bd";
  const ball = (radius: number) => new THREE.SphereGeometry(radius, 28, 20);
  const chest = part(ball(0.2), { color: FUR });
  chest.scale.set(1, 1.35, 1);
  chest.position.set(0, 0.12, 0.06);
  // Each ring is a little smaller than the one before.
  for (let ring = 0; ring < 5; ring += 1) {
    const size = 0.17 - ring * 0.022;
    const segment = part(ball(size), {
      color: ring % 2 ? FUR : "#ffcb2d"
    });
    segment.scale.y = 0.72;
    segment.position.set(0, -0.14 - ring * 0.125, 0.05);
  }
  const collar = part(ball(0.19), { color: "#fdfdfb", roughness: 1 });
  collar.scale.set(1.1, 0.62, 0.95);
  collar.position.set(0, 0.34, 0.08);

  const head = new THREE.Group();
  head.position.set(0, 0.5, 0.12);
  part(ball(0.19), { color: FUR }, head);
  const pupils = [-1, 1].map((side) => {
    const eye = part(ball(0.125), { color: "#ffffff", roughness: 0.25 }, head);
    eye.position.set(side * 0.115, 0.06, 0.13);
    const pupil = part(ball(0.068), { color: INK, roughness: 0.2 }, head);
    pupil.position.set(side * 0.115, 0.06, 0.215);
    return { pupil, x: side * 0.115 };
  });
  const feelers = [-1, 1].map((side) => {
    const feeler = new THREE.Group();
    const path = new THREE.CatmullRomCurve3(
      [
        [0.06, 0.14, 0],
        [0.14, 0.34, 0.05],
        [0.3, 0.5, 0.08],
        [0.46, 0.52, 0.06]
      ].map(([x, y, z]) => new THREE.Vector3(x! * side, y, z))
    );
    part(new THREE.TubeGeometry(path, 20, 0.022, 8), { color: FUR }, feeler);
    const tip = part(ball(0.045), { color: "#ffcb2d" }, feeler);
    tip.position.set(0.46 * side, 0.52, 0.06);
    head.add(feeler);
    return feeler;
  });
  moth.add(head);

  const wallShape = new THREE.PlaneGeometry(12, 12);
  const wallMaterial = new THREE.ShadowMaterial({ color: INK, opacity: 0.26 });
  const wall = new THREE.Mesh(wallShape, wallMaterial);
  wall.receiveShadow = true;
  disposables.push(wallShape, wallMaterial);
  scene.add(moth, wall);

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  let time = 0;
  let lift = 0;
  let spread = 0.2;
  const gaze = { x: 0, y: -0.2 };
  const eyes = { x: 0, y: -0.2 };

  const pose = () => {
    for (const { fore, hind } of wings) {
      fore.rotation.y = -spread;
      // The lower pair follows a little behind.
      hind.rotation.y = -spread * 0.8 + 0.05;
    }
    for (const { pupil, x } of pupils) {
      pupil.position.x = x + eyes.x * 0.045;
      pupil.position.y = 0.06 + eyes.y * 0.05;
    }
    moth.scale.setScalar(1 + lift * 0.14);
    wall.position.z = -0.24 - lift * 0.75;
  };
  const rest = () => {
    moth.rotation.set(-0.22, 0, -0.12);
    pose();
  };
  rest();

  return {
    step: (delta, { flying, speedX, speedY, beating }) => {
      time += delta;
      lift = damp(lift, flying ? 1 : 0, flying ? 9 : 7, delta);
      if (flying) {
        spread = 0.42 + Math.sin(time * 56) * 0.92;
      } else {
        const open = beating ? 0.62 + Math.sin(time * 9) * 0.5 : 0.2;
        spread = damp(spread, open, beating ? 16 : 9, delta);
      }

      // It leans into turns, and points where it goes without turning over.
      const turn = flying ? clamp(-speedX / 900, -0.85, 0.85) : -0.12;
      moth.rotation.z = damp(moth.rotation.z, turn, 7, delta);
      moth.rotation.y = damp(
        moth.rotation.y,
        flying ? clamp(speedX / 1400, -0.5, 0.5) : 0,
        7,
        delta
      );
      moth.rotation.x = damp(
        moth.rotation.x,
        -0.22 + (flying ? clamp(-speedY / 1600, -0.45, 0.45) : 0),
        7,
        delta
      );
      moth.position.y = flying ? Math.sin(time * 56 + 1.4) * 0.035 * lift : 0;
      eyes.x = damp(eyes.x, gaze.x, 14, delta);
      eyes.y = damp(eyes.y, gaze.y, 14, delta);
      feelers.forEach((feeler, index) => {
        const swing = flying ? Math.sin(time * 22 + index) * 0.12 : 0;
        feeler.rotation.z = damp(feeler.rotation.z, swing, 10, delta);
      });
      pose();

      return (
        !flying &&
        !beating &&
        lift < 0.004 &&
        Math.abs(spread - 0.2) < 0.004 &&
        Math.abs(moth.rotation.z + 0.12) < 0.004 &&
        Math.hypot(eyes.x - gaze.x, eyes.y - gaze.y) < 0.01
      );
    },
    draw: () => renderer.render(scene, camera),
    look: (x, y) => {
      gaze.x = clamp(x, -1, 1);
      gaze.y = clamp(y, -1, 1);
    },
    dispose: () => {
      for (const item of disposables) item.dispose();
      renderer.dispose();
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
