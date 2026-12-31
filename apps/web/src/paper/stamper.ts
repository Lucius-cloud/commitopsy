import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/**
 * A rubber stamp in front of a wall. One unit is a hundred CSS pixels on the
 * wall, so a place on the page is a place in the scene. The ink belongs to the
 * page: the scene only says when the rubber touches.
 */
export interface Stamper {
  /** Pixels from the top left. Null puts it back where it rests. */
  follow(at: Point | null): void;
  press(at: Point, onTouch: () => void): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}
interface Point {
  x: number;
  y: number;
}

const UNIT = 100;
const VIEW_ANGLE = 22;
/** Seconds: coming down, held, and going up again. */
const DOWN = 0.13;
const HELD = 0.1;
const UP = 0.32;
const { damp, clamp, lerp } = THREE.MathUtils;

/** Rejects when the browser can't provide WebGL, or only a slow one. */
export function createStamper(
  canvas: HTMLCanvasElement,
  rest: (size: { width: number; height: number }) => Point & { scale: number },
  onReady: () => void
): Stamper {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    failIfMajorPerformanceCaveat: true
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 1, 200);
  const sky = new THREE.HemisphereLight("#ffffff", "#ffe2a0", 1.7);
  const key = new THREE.DirectionalLight("#ffffff", 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 6;
  key.shadow.normalBias = 0.04;
  Object.assign(key.shadow.camera, {
    left: -5,
    right: 5,
    top: 5,
    bottom: -5,
    near: 1,
    far: 40
  });
  scene.add(sky, key, key.target);

  const disposables: Array<{ dispose(): void }> = [];
  const stamp = new THREE.Group();
  const part = (
    geometry: THREE.BufferGeometry,
    settings: THREE.MeshPhysicalMaterialParameters
  ) => {
    const material = new THREE.MeshPhysicalMaterial(settings);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    disposables.push(geometry, material);
    stamp.add(mesh);
    return mesh;
  };

  // The rubber lies on the wall at z = 0, and the handle points at the reader.
  part(new RoundedBoxGeometry(2.72, 0.92, 0.12, 3, 0.04), {
    color: "#a3170f",
    roughness: 0.8
  }).position.z = 0.06;
  part(new RoundedBoxGeometry(2.9, 1.08, 0.42, 4, 0.08), {
    color: "#d99a55",
    roughness: 0.55
  }).position.z = 0.33;
  part(new THREE.CylinderGeometry(0.3, 0.34, 0.12, 40), {
    color: "#d9dbe6",
    metalness: 0.7,
    roughness: 0.3
  })
    .rotateX(Math.PI / 2)
    .position.set(0, 0, 0.6);
  // A turned handle: a waist, then a knob that fits a palm.
  const outline = new THREE.SplineCurve(
    [
      [0.27, 0],
      [0.19, 0.25],
      [0.17, 0.55],
      [0.3, 0.92],
      [0.46, 1.22],
      [0.44, 1.52],
      [0.24, 1.72],
      [0.001, 1.77]
    ].map(([x, y]) => new THREE.Vector2(x, y))
  );
  part(new THREE.LatheGeometry(outline.getPoints(48), 56), {
    color: "#1b1470",
    roughness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.12
  })
    .rotateX(Math.PI / 2)
    .position.set(0, 0, 0.62);

  const wallShape = new THREE.PlaneGeometry(200, 200);
  const wallMaterial = new THREE.ShadowMaterial({
    color: "#7a4b00",
    opacity: 0.36
  });
  const wall = new THREE.Mesh(wallShape, wallMaterial);
  wall.receiveShadow = true;
  scene.add(stamp, wall);

  let width = 0;
  let height = 0;
  let resting = { x: 0, y: 0, scale: 1 };
  let target: Point | null = null;
  let press: { at: Point; since: number; onTouch: (() => void) | null } | null =
    null;
  /** Stays where it stamped until it is told to go somewhere. */
  let left: Point | null = null;
  const place = new THREE.Vector2();
  const speed = new THREE.Vector2();
  let running = false;
  let visible = false;
  let ready = false;

  const toWorld = ({ x, y }: Point) => ({
    x: (x - width / 2) / UNIT,
    y: (height / 2 - y) / UNIT
  });

  /** Lifted: 1 in the air, leaning back to show its handle. 0 on the wall. */
  const pose = (lifted: number, squash = 0) => {
    const { scale } = resting;
    // In the air it is held up and aside, clear of the place it points at.
    stamp.position.set(
      place.x + lifted * 0.75 * scale,
      place.y + lifted * 0.95 * scale,
      lifted * 0.9
    );
    stamp.rotation.set(
      -lifted * 0.95 - clamp(speed.y * 0.03, -0.25, 0.25),
      lifted * 0.42 + clamp(speed.x * 0.03, -0.3, 0.3),
      0.07 + lifted * 0.12
    );
    stamp.scale.set(scale, scale, scale * (1 - squash * 0.07));
    key.position.set(place.x - 5, place.y + 7, 11);
    key.target.position.set(place.x, place.y, 0);
  };

  /** True when there is nothing left to move. */
  const advance = (delta: number) => {
    if (press) {
      press.since += delta;
      const { since } = press;
      const goal = toWorld(press.at);
      place.x = damp(place.x, goal.x, 38, delta);
      place.y = damp(place.y, goal.y, 38, delta);
      speed.multiplyScalar(0.7);
      if (since < DOWN) {
        const fall = since / DOWN;
        pose(1 - fall * fall);
      } else if (since < DOWN + HELD) {
        place.set(goal.x, goal.y);
        speed.set(0, 0);
        press.onTouch?.();
        press.onTouch = null;
        pose(0, Math.sin(((since - DOWN) / HELD) * Math.PI));
      } else {
        const rise = clamp((since - DOWN - HELD) / UP, 0, 1);
        pose(1 - (1 - rise) ** 3);
        if (rise === 1) {
          left = press.at;
          press = null;
        }
      }
      return false;
    }

    const goal = toWorld(target ?? left ?? resting);
    // Held up, it leans to the right, and shouldn't lean out of the picture.
    goal.x = Math.min(goal.x, width / UNIT / 2 - 3.1 * resting.scale);
    // A spring, a little heavy, so it swings along behind the pointer.
    speed.x += ((goal.x - place.x) * 130 - speed.x * 17) * delta;
    speed.y += ((goal.y - place.y) * 130 - speed.y * 17) * delta;
    place.addScaledVector(speed, delta);
    const still =
      speed.length() < 0.01 &&
      Math.hypot(goal.x - place.x, goal.y - place.y) < 0.002;
    if (still) {
      place.set(goal.x, goal.y);
      speed.set(0, 0);
    }
    pose(1);
    return still;
  };

  const draw = () => {
    if (!width || !height) return;
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      onReady();
    }
  };

  const timer = new THREE.Timer();
  timer.connect(document);
  const frame = () => {
    timer.update();
    const done = advance(Math.min(timer.getDelta(), 1 / 30));
    draw();
    if (done) {
      running = false;
      renderer.setAnimationLoop(null);
    }
  };
  const wake = () => {
    if (!visible || running) return;
    running = true;
    timer.reset();
    renderer.setAnimationLoop(frame);
  };

  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.position.z =
      height / UNIT / 2 / Math.tan(((VIEW_ANGLE / 2) * Math.PI) / 180);
    camera.updateProjectionMatrix();
    resting = rest({ width, height });
    left = null;
    if (!press) {
      const { x, y } = toWorld(resting);
      place.set(x, y);
      pose(1);
    }
    // Resizing clears the canvas, so don't wait for the next frame.
    if (ready) draw();
    wake();
  };
  const size = new ResizeObserver(resize);
  size.observe(canvas);

  return {
    follow: (at) => {
      if (!at && !target && !left) return;
      target = at;
      left = null;
      wake();
    },
    press: (at, onTouch) => {
      // Stamping faster than it can move still leaves every mark.
      press?.onTouch?.();
      press = {
        at,
        // Already on the way up: skip part of the fall.
        since: lerp(0, DOWN, press ? 0.4 : 0),
        onTouch
      };
      if (visible) wake();
      else onTouch();
    },
    setVisible: (next) => {
      visible = next;
      if (visible) wake();
      else {
        running = false;
        renderer.setAnimationLoop(null);
      }
    },
    dispose: () => {
      renderer.setAnimationLoop(null);
      size.disconnect();
      timer.dispose();
      for (const item of disposables) item.dispose();
      wallShape.dispose();
      wallMaterial.dispose();
      key.dispose();
      sky.dispose();
      renderer.dispose();
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
