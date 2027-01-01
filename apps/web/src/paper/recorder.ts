import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { drawsSlowly } from "../ui/slow-graphics";
import { isMoving, paintTape, type Phase, type Tape } from "./tape";

/**
 * A chart recorder on a wall. Paper leaves its roll, passes under the needle
 * and runs on to the left edge of the page. One unit is a hundred CSS pixels.
 */
export interface Recorder {
  /** Runs until the tape has nothing more to tell. */
  run(): void;
  /** The button on the machine goes down. */
  press(): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

const UNIT = 100;
const VIEW_ANGLE = 20;
const SPEED = 150;
/** Seconds it goes on writing after something happened. */
const LISTENING = 4.5;
const PAPER = 2;
const ROLL = 0.52;
const COLUMNS = 160;
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;

/** The maker's name, for a brass plate. */
function engrave(text: string) {
  const plate = document.createElement("canvas");
  plate.width = 384;
  plate.height = 64;
  const context = plate.getContext("2d")!;
  context.font = '46px "Departure Mono", monospace';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#3a2500";
  context.fillText(text, 192, 34, 372);
  return plate;
}

/** Rejects when the browser can't provide WebGL, or only a slow one. */
export async function createRecorder(
  canvas: HTMLCanvasElement,
  tape: Tape,
  onReady: () => void
): Promise<Recorder> {
  await document.fonts.load('15px "Departure Mono"');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    failIfMajorPerformanceCaveat: true
  });
  // Not every browser counts drawing without a graphics card as a caveat.
  if (drawsSlowly(renderer.getContext())) {
    renderer.dispose();
    throw new Error("There is no graphics card");
  }
  const density = Math.min(window.devicePixelRatio, 2);
  renderer.setPixelRatio(density);
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 1, 100);
  const sky = new THREE.HemisphereLight("#ffffff", "#c9f2d4", 1.9);
  const key = new THREE.DirectionalLight("#ffffff", 2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 1024);
  key.shadow.radius = 6;
  key.shadow.normalBias = 0.04;
  scene.add(sky, key, key.target);

  const disposables: Array<{ dispose(): void }> = [];
  const material = (settings: THREE.MeshPhysicalMaterialParameters) => {
    const made = new THREE.MeshPhysicalMaterial(settings);
    disposables.push(made);
    return made;
  };
  const shell = material({
    color: "#231b86",
    roughness: 0.34,
    clearcoat: 0.8,
    clearcoatRoughness: 0.2
  });
  const dark = material({ color: "#15122f", roughness: 0.6 });
  const metal = material({
    color: "#d3d6e6",
    metalness: 0.3,
    roughness: 0.3,
    clearcoat: 1
  });
  const brass = material({
    color: "#f0ac22",
    metalness: 0.35,
    roughness: 0.28,
    clearcoat: 1
  });
  const yellow = material({
    color: "#ffcb2d",
    roughness: 0.35,
    clearcoat: 1,
    clearcoatRoughness: 0.15
  });
  const blank = material({ color: "#f4f8ea", roughness: 0.9 });
  const glass = material({
    color: "#ffd53d",
    emissive: "#ffd53d",
    emissiveIntensity: 0.5,
    roughness: 0.2
  });

  const machine = new THREE.Group();
  const add = (
    geometry: THREE.BufferGeometry,
    surface: THREE.Material,
    [x, y, z]: [number, number, number],
    parent: THREE.Object3D = machine
  ) => {
    const mesh = new THREE.Mesh(geometry, surface);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    disposables.push(geometry);
    parent.add(mesh);
    return mesh;
  };

  // The needle writes at x = 0. The body is to the right of it, and the paper
  // runs through between its top and its foot.
  add(new RoundedBoxGeometry(3.5, 3.1, 0.3, 4, 0.12), shell, [1.15, 0, 0.17]);
  add(new RoundedBoxGeometry(3.5, 0.5, 1.15, 5, 0.14), shell, [1.15, 1.3, 0.6]);
  add(
    new RoundedBoxGeometry(3.5, 0.5, 1.15, 5, 0.14),
    shell,
    [1.15, -1.3, 0.6]
  );
  add(new RoundedBoxGeometry(0.5, 2.5, 1.35, 5, 0.14), shell, [2.72, 0, 0.7]);
  const roll = add(
    new THREE.CylinderGeometry(ROLL, ROLL, PAPER * 0.995, 48),
    blank,
    [1.86, 0, 0.62]
  );
  for (const side of [1, -1]) {
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 32), metal, [
      1.86,
      side * 1.04,
      0.62
    ]);
  }

  // A knob, a plate and a lamp on the front of the foot and the top.
  const turned = (mesh: THREE.Mesh) => mesh.geometry.rotateX(Math.PI / 2);
  for (const x of [-0.2, 0.2]) {
    turned(
      add(new THREE.CylinderGeometry(0.11, 0.13, 0.14, 28), metal, [
        x,
        -1.3,
        1.22
      ])
    );
    add(new THREE.BoxGeometry(0.025, 0.16, 0.02), dark, [
      x,
      -1.3,
      1.295
    ]).rotation.z = x * 3;
  }
  add(
    new RoundedBoxGeometry(1.3, 0.25, 0.04, 2, 0.02),
    brass,
    [1.12, -1.3, 1.19]
  );
  const name = new THREE.CanvasTexture(engrave("COMMITOPSY"));
  name.colorSpace = THREE.SRGBColorSpace;
  disposables.push(name);
  const words = add(
    new THREE.PlaneGeometry(1.2, 0.2),
    material({ map: name, transparent: true, roughness: 0.5 }),
    [1.12, -1.3, 1.213]
  );
  words.castShadow = false;
  const lamp = add(
    new THREE.SphereGeometry(0.12, 28, 16),
    glass,
    [-0.24, 1.3, 1.2]
  );

  // Press this and regret it.
  turned(
    add(
      new THREE.CylinderGeometry(0.42, 0.46, 0.14, 48),
      dark,
      [2.3, -1.3, 1.22]
    )
  );
  const button = add(
    new THREE.SphereGeometry(0.36, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2),
    yellow,
    [2.3, -1.3, 1.28]
  );
  turned(button);
  button.scale.z = 0.72;

  // The bell that wakes somebody up.
  const dome = new THREE.Group();
  dome.position.set(1.7, 1.56, 0.6);
  machine.add(dome);
  add(
    new THREE.CylinderGeometry(0.05, 0.05, 0.3, 16),
    metal,
    [0, 0.1, 0],
    dome
  );
  add(
    new THREE.SphereGeometry(0.42, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2),
    brass,
    [0, 0.2, 0],
    dome
  );
  add(new THREE.SphereGeometry(0.06, 20, 12), metal, [0, 0.64, 0], dome);
  const hammer = new THREE.Group();
  hammer.position.set(1.05, 1.5, 0.6);
  machine.add(hammer);
  add(
    new THREE.CylinderGeometry(0.025, 0.025, 0.5, 12),
    metal,
    [0, 0.25, 0],
    hammer
  );
  add(new THREE.SphereGeometry(0.09, 24, 14), metal, [0, 0.5, 0], hammer);

  // The needle: an arm on a pivot, as long as it has to be to reach its tip.
  const pivot = new THREE.Group();
  pivot.position.set(1.62, 0, 1.24);
  machine.add(pivot);
  turned(
    add(
      new THREE.CylinderGeometry(0.17, 0.19, 0.14, 32),
      metal,
      [0, 0, 0],
      pivot
    )
  );
  turned(
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 20), dark, [0, 0, 0], pivot)
  );
  const arm = new THREE.Group();
  pivot.add(arm);
  const bar = new THREE.CylinderGeometry(0.02, 0.045, 1, 12);
  bar.rotateZ(Math.PI / 2).translate(-0.5, 0, 0);
  add(bar, metal, [0, 0, 0], arm);
  const nib = add(new THREE.ConeGeometry(0.07, 0.26, 20), dark, [0, 0, 0]);
  nib.geometry.rotateX(-Math.PI / 2);

  // ---------------------------------------------------------------------------
  // The paper, from the left edge of the page to the roll
  // ---------------------------------------------------------------------------

  const print = document.createElement("canvas");
  const context = print.getContext("2d")!;
  let texture = new THREE.CanvasTexture(print);
  const paper = new THREE.PlaneGeometry(1, 1, COLUMNS, 1);
  const paperMaterial = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    roughness: 0.9,
    alphaTest: 0.5
  });
  const sheet = new THREE.Mesh(paper, paperMaterial);
  sheet.castShadow = sheet.receiveShadow = true;
  // It moves without changing its bounds, and is always in view.
  sheet.frustumCulled = false;

  const wallShape = new THREE.PlaneGeometry(200, 200);
  const wallMaterial = new THREE.ShadowMaterial({
    color: "#0b4a2c",
    opacity: 0.34
  });
  const wall = new THREE.Mesh(wallShape, wallMaterial);
  wall.receiveShadow = true;
  const all = new THREE.Group();
  all.add(machine, sheet);
  scene.add(all, wall);
  disposables.push(paper, paperMaterial, wallShape, wallMaterial);

  let width = 0;
  let height = 0;
  let scale = 1;
  /** World units of paper to the left of the needle, and in all. */
  let before = 1;
  let long = 1;
  let running = false;
  let visible = false;
  let ready = false;
  let speed = 0;
  let until = 0;
  let clock = 0;
  let pressed = 0;
  let pressing = 0;
  let ringing = 0;
  let phase: Phase = tape.phase;
  let shake = 0;

  const bendPaper = () => {
    const spots = paper.getAttribute("position") as THREE.BufferAttribute;
    for (let index = 0; index < spots.count; index += 1) {
      const along = (index % (COLUMNS + 1)) / COLUMNS;
      const x = along * long - before;
      // Flat under the needle, loose where nothing holds it.
      const loose = smoothstep(-x, 0.7, 5);
      const wave =
        Math.sin(x * 0.85 + 0.6) * 0.34 +
        Math.sin(x * 1.9 - clock * 9) * shake * 0.12;
      const up = index <= COLUMNS ? PAPER / 2 : -PAPER / 2;
      spots.setXYZ(
        index,
        x,
        up + loose * Math.sin(x * 0.55) * 0.1,
        1.14 + loose * (wave - 0.25)
      );
    }
    spots.needsUpdate = true;
    paper.computeVertexNormals();
  };

  const pose = () => {
    const value = tape.samples.at(-1)?.value ?? 0;
    const tip = value * 0.33 * PAPER;
    const reach = pivot.position.x;
    arm.rotation.z = Math.atan2(-tip, reach);
    arm.scale.x = Math.hypot(tip, reach);
    nib.position.set(0, tip, 1.28);
    roll.rotation.y = (-tape.time * SPEED) / UNIT / ROLL;
    button.position.z = 1.28 - pressed * 0.14;

    const ring = ringing > 0 ? Math.sin(clock * 70) : 0;
    hammer.rotation.z = -0.1 - (ringing > 0 ? 0.24 + ring * 0.2 : 0);
    dome.rotation.z = ring * 0.05;
    machine.rotation.z = ring * 0.006;
    machine.position.y = Math.sin(clock * 90) * shake * 0.012;

    const bad = phase === "failing" || phase === "open";
    glass.color.set(bad ? "#ff3b24" : "#ffd53d");
    glass.emissive.copy(glass.color);
    glass.emissiveIntensity = bad ? 1.1 : 0.5;
    lamp.scale.setScalar(bad ? 1.15 : 1);
  };

  const draw = () => {
    if (!width || !height) return;
    // Very wide paper is printed a little less finely.
    const wide = long * UNIT * scale;
    paintTape(context, tape, {
      width: wide,
      height: PAPER * UNIT * scale,
      needle: (before / long) * wide,
      speed: SPEED * scale,
      density: print.width / wide
    });
    texture.needsUpdate = true;
    bendPaper();
    pose();
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      onReady();
    }
  };

  const timer = new THREE.Timer();
  timer.connect(document);
  const advance = (delta: number) => {
    clock += delta;
    if (tape.phase !== phase) {
      phase = tape.phase;
      until = clock + LISTENING;
      if (phase === "open") ringing = 1.1;
    }
    const listening = isMoving(phase) || clock < until;
    speed = damp(speed, listening ? 1 : 0, listening ? 7 : 2.4, delta);
    if (!listening && speed < 0.02) speed = 0;
    tape.step(delta * speed);

    pressing = Math.max(0, pressing - delta);
    ringing = Math.max(0, ringing - delta);
    pressed = damp(pressed, pressing > 0 ? 1 : 0, 26, delta);
    const last = tape.samples.at(-1);
    shake = damp(shake, last && !last.healthy ? speed : 0, 6, delta);
  };
  const frame = () => {
    timer.update();
    // Its seconds are real ones, however long a picture takes to draw.
    const passed = Math.min(timer.getDelta(), 1);
    const steps = Math.max(1, Math.ceil(passed * 20));
    for (let step = 0; step < steps; step += 1) advance(passed / steps);
    draw();

    if (speed === 0 && pressing === 0 && ringing === 0) {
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
    const wide = width >= 1024;
    scale = clamp(Math.min(height / 460, width / 620), 0.56, 1.1);
    const distance =
      height / UNIT / 2 / Math.tan(((VIEW_ANGLE / 2) * Math.PI) / 180);
    camera.aspect = width / height;
    // From a little above, so the machine has a top.
    camera.position.set(0, distance * 0.17, distance);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    // The machine keeps to the column of text, or to the edge of a phone.
    const column = Math.min(width, 1280) / 2 - (wide ? 32 : 4);
    const right = (column / UNIT) * 0.9 - 2.95 * scale;
    all.position.set(right, -0.02 * scale, 0);
    all.scale.setScalar(scale);
    before = ((width / UNIT) * 0.56 + right) / scale + 0.5;
    long = before + 1.86;

    print.width = Math.min(Math.round(long * UNIT * scale * density), 4096);
    print.height = Math.round((print.width / long) * PAPER);
    texture.dispose();
    texture = new THREE.CanvasTexture(print);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    paperMaterial.map = texture;
    paperMaterial.needsUpdate = true;

    const reach = width / UNIT / 2 + 2;
    Object.assign(key.shadow.camera, {
      left: -reach,
      right: reach,
      top: 4,
      bottom: -4,
      near: 1,
      far: 40
    });
    key.shadow.camera.updateProjectionMatrix();
    key.position.set(-4, 7, 11);
    // Resizing clears the canvas, so don't wait for the next frame.
    if (ready) draw();
    wake();
  };
  const size = new ResizeObserver(resize);
  size.observe(canvas);

  return {
    run: () => {
      until = clock + LISTENING;
      wake();
    },
    press: () => {
      pressing = 0.14;
      until = clock + lerp(1, LISTENING, 0.5);
      wake();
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
      texture.dispose();
      for (const item of disposables) item.dispose();
      key.dispose();
      sky.dispose();
      renderer.dispose();
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
