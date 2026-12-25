import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import {
  coreMaterial,
  floorShader,
  glowMaterial,
  horizonMaterial,
  nodeMaterial,
  type TrailUniforms
} from "./materials";
import type { StageModel } from "./model";
import { createSpace, STARS } from "./space";

/*
 * Recorded data standing on the landing page's ground, under the same light.
 * Time runs left to right. It only draws while something is changing.
 */

const DISTANCE = 22;
/** World units covered by the height of the band, at the nearest row. */
const BAND_UNITS = 8.5;
const EYE = 4.5;
const GAZE = 1.65;
const LANE_GAP = 2.3;
const RISE_SECONDS = 1.9;
const SWEEP_SECONDS = 1.8;

const { clamp, damp } = THREE.MathUtils;

export interface StageScene {
  setModel(model: StageModel): void;
  setPointer(x: number, y: number): void;
  dispose(): void;
}

/** The usual distance between neighbours, so marks don't pile up. */
function typicalGap({ marks }: StageModel) {
  const gaps = marks
    .toSorted((left, right) => left.lane - right.lane || left.at - right.at)
    .flatMap((mark, index, sorted) => {
      const next = sorted[index + 1];
      return next?.lane === mark.lane ? [next.at - mark.at] : [];
    })
    .sort((left, right) => left - right);

  return gaps[Math.floor(gaps.length / 2)] ?? 1;
}

const markMaterial = (
  color: THREE.Color,
  tip: THREE.Color,
  ground: THREE.Color,
  clock: { uRise: THREE.IUniform<number>; uSweep: THREE.IUniform<number> }
) =>
  new THREE.ShaderMaterial({
    uniforms: {
      ...clock,
      uColor: { value: color },
      uTip: { value: tip },
      uGround: { value: ground },
      uHalf: { value: 1 }
    },
    vertexShader: /* glsl */ `
uniform float uRise;
uniform float uSweep;
uniform float uHalf;
varying float vUp;
varying float vLit;
varying float vDepth;
void main() {
  vec4 place = instanceMatrix * vec4(position, 1.0);
  // 0 at the left edge, 1 at the right.
  float at = instanceMatrix[3].x / uHalf * 0.5 + 0.5;
  float up = clamp((uRise * 1.75 - at) / 0.75, 0.0, 1.0);
  up = 1.0 - pow(1.0 - up, 4.0);
  place.y *= up;
  vUp = clamp(place.y / 3.4, 0.0, 1.0);
  vLit = 1.0 - smoothstep(0.0, 0.07, abs(at - uSweep));
  vec4 view = modelViewMatrix * place;
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform vec3 uTip;
uniform vec3 uGround;
varying float vUp;
varying float vLit;
varying float vDepth;
void main() {
  vec3 lit = mix(uColor, uTip, clamp(vUp * 0.9 + vLit * 0.8, 0.0, 1.0));
  gl_FragColor = vec4(mix(lit, uGround, smoothstep(22.0, 58.0, vDepth)), 1.0);
  #include <colorspace_fragment>
}`
  });

/** Light lying on the ground, or a column of it. Fades away from its middle. */
const washMaterial = (color: THREE.Color, column: boolean, strength: number) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: color }, uStrength: { value: strength } },
    vertexShader: /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying vec2 vAt;
void main() {
  float across = 1.0 - abs(vAt.${column ? "x" : "y"} * 2.0 - 1.0);
  float shape = pow(across, 2.0)${column ? " * pow(1.0 - vAt.y, 1.6)" : ""};
  gl_FragColor = vec4(uColor * shape * uStrength, 1.0);
  #include <colorspace_fragment>
}`
  });

/**
 * `band` is the part of the canvas the rows are framed in. Whatever is above
 * it shows only sky, so text can sit there at any length.
 * Throws when the browser can't provide WebGL.
 */
export function createStage(
  canvas: HTMLCanvasElement,
  band: HTMLElement,
  {
    still,
    onReady,
    onFailurePlaced
  }: {
    /** No movement at all: every change is drawn once, finished. */
    still: boolean;
    onReady: () => void;
    /** Where the first failure is, in pixels from the left. */
    onFailurePlaced: (left: number | null) => void;
  }
): StageScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));

  const style = getComputedStyle(canvas);
  const token = (name: string) =>
    new THREE.Color(style.getPropertyValue(`--${name}`).trim());
  const surface = token("surface");
  const trail = token("trail");
  const fail = token("fail");
  const trailLight = trail.clone().offsetHSL(0, 0.1, -0.1);
  const failLight = fail.clone().offsetHSL(0, 0.1, -0.1);

  const scene = new THREE.Scene();
  scene.background = surface;
  const camera = new THREE.PerspectiveCamera(
    THREE.MathUtils.radToDeg(2 * Math.atan(BAND_UNITS / 2 / DISTANCE)),
    1,
    0.1,
    400
  );

  const horizonColor = trailLight.clone();
  const horizon = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 250),
    horizonMaterial(horizonColor)
  );
  // Brightest exactly where the ground ends.
  horizon.position.set(0, 0.5, -245);

  const floor = new Reflector(new THREE.PlaneGeometry(900, 280), {
    shader: floorShader,
    color: surface,
    multisample: 0
  });
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.02, -110);
  const space = createSpace({
    distance: 262,
    radius: 34,
    surface,
    ink: token("ink"),
    light: horizonColor,
    scale: renderer.getPixelRatio()
  });
  space.group.position.set(0, 2, DISTANCE - 262);
  space.setQuiet(true);
  camera.layers.enable(STARS);
  // The mirror copies the camera, which sees the stars.
  floor.getReflectionCamera(camera).layers.disable(STARS);
  scene.add(horizon, floor, space.group);

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------

  const clock = { uRise: { value: still ? 1 : 0 }, uSweep: { value: -1 } };
  const drawn = { value: still ? 1 : 0 };
  const tick = markMaterial(
    token("line-strong").multiplyScalar(0.42),
    token("ink"),
    surface,
    clock
  );
  const cross = markMaterial(fail, fail.clone().lerp(new THREE.Color(1, 1, 1), 0.35), surface, clock);
  const bandWash = washMaterial(failLight, false, 0.55);
  const failureWash = washMaterial(failLight, false, 0.9);
  const failureColumn = washMaterial(failLight, true, 1.5);
  const laneLine = new THREE.MeshBasicMaterial({
    color: token("line").multiplyScalar(0.8)
  });
  const shared = [
    tick,
    cross,
    bandWash,
    failureWash,
    failureColumn,
    laneLine
  ];

  let model: StageModel | undefined;
  let width = 0;
  let data = new THREE.Group();
  scene.add(data);

  const clear = () => {
    data.traverse((part) => {
      if (!(part instanceof THREE.Mesh)) return;
      part.geometry.dispose();
      if (part instanceof THREE.InstancedMesh) part.dispose();
      for (const material of [part.material].flat()) {
        if (!shared.includes(material)) material.dispose();
      }
    });
    scene.remove(data);
  };

  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    data.add(mesh);
    return mesh;
  };

  const flat = (across: number, deep: number) =>
    new THREE.PlaneGeometry(across, deep).rotateX(-Math.PI / 2);

  const addLight = (
    curve: THREE.Curve<THREE.Vector3>,
    color: THREE.Color,
    light: THREE.Color,
    dashed: boolean,
    radius = 0.11
  ) => {
    const uniforms: TrailUniforms = {
      uDrawn: drawn,
      uDashed: { value: new THREE.Vector2(dashed ? -1 : 2, 2) },
      uDashes: { value: curve.getLength() / 0.7 },
      uTime: { value: 0 },
      uPulse: { value: 0 }
    };
    add(
      new THREE.TubeGeometry(curve, 48, radius, 10),
      coreMaterial(uniforms, color, surface),
      0,
      0,
      0
    );
    add(
      new THREE.TubeGeometry(curve, 48, radius * 3.6, 12),
      glowMaterial(uniforms, light, false),
      0,
      0,
      0
    );
  };

  const build = () => {
    clear();
    data = new THREE.Group();
    scene.add(data);
    if (!model) return;

    const half = width / 2;
    const placeX = (at: number) => (at - 0.5) * width;
    const placeZ = (lane: number) => -lane * LANE_GAP;
    tick.uniforms.uHalf!.value = half;
    cross.uniforms.uHalf!.value = half;

    for (let lane = 0; lane < model.lanes; lane++) {
      add(flat(width, 0.03), laneLine, 0, 0, placeZ(lane));
    }
    for (const { lane, from, to } of model.bands) {
      add(
        flat((to - from) * width, 1.9),
        bandWash,
        placeX((from + to) / 2),
        0.01,
        placeZ(lane)
      );
    }

    // Marks
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const place = new THREE.Vector3();
    const forward = new THREE.Vector3(0, 0, 1);
    const healthy = model.marks.filter(({ failed }) => !failed);
    const failed = model.marks.filter((mark) => mark.failed);
    const gap = typicalGap(model) * width;
    const thick = clamp(gap * 0.3, 0.05, 0.17);

    if (healthy.length > 0) {
      const ticks = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
        tick,
        healthy.length
      );
      turn.identity();
      healthy.forEach(({ lane, at, height }, index) => {
        place.set(placeX(at), 0, placeZ(lane));
        scale.set(thick, 0.45 + height * 2.7, thick);
        ticks.setMatrixAt(index, matrix.compose(place, turn, scale));
      });
      ticks.frustumCulled = false;
      data.add(ticks);
    }
    if (failed.length > 0) {
      const size = clamp(gap * 0.85, 0.3, 1.1);
      const crosses = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        cross,
        failed.length * 2
      );
      failed.forEach(({ lane, at }, index) => {
        [-1, 1].forEach((lean, arm) => {
          turn.setFromAxisAngle(forward, (lean * Math.PI) / 4);
          place.set(placeX(at), size * 0.62, placeZ(lane));
          scale.set(size * 0.15, size * 1.35, size * 0.15);
          crosses.setMatrixAt(
            index * 2 + arm,
            matrix.compose(place, turn, scale)
          );
        });
      });
      crosses.frustumCulled = false;
      data.add(crosses);
    }

    // Beams
    const HEIGHT = 0.42;
    for (const { lane, from, to, tone, open } of model.beams) {
      const [color, light] =
        tone === "trail" ? [trail, trailLight] : [fail, failLight];
      const start = new THREE.Vector3(placeX(from), HEIGHT, placeZ(lane));
      const end = new THREE.Vector3(
        Math.max(placeX(to), start.x + 0.05),
        HEIGHT,
        start.z
      );
      const length = end.x - start.x;

      addLight(
        new THREE.LineCurve3(start, end),
        light,
        light,
        open && tone === "trail"
      );
      add(
        flat(length, 2),
        glowMaterial(
          {
            uDrawn: drawn,
            uDashed: { value: new THREE.Vector2(2, 2) },
            uDashes: { value: 1 },
            uTime: { value: 0 },
            uPulse: { value: 0 }
          },
          light,
          true
        ),
        (start.x + end.x) / 2,
        0.015,
        start.z
      );
      for (const point of open ? [start] : [start, end]) {
        for (const halo of [false, true]) {
          add(
            new THREE.SphereGeometry(halo ? 0.62 : 0.24, 28, 18),
            nodeMaterial(halo ? light : color, halo),
            point.x,
            point.y,
            point.z
          );
        }
      }
    }
    for (const { from, to, at, exact } of model.links) {
      const start = new THREE.Vector3(placeX(at), HEIGHT, placeZ(from));
      const end = new THREE.Vector3(placeX(at), HEIGHT, placeZ(to));
      const middle = start.clone().lerp(end, 0.5).setY(HEIGHT + 1.1);
      addLight(
        new THREE.QuadraticBezierCurve3(start, middle, end),
        trailLight,
        trailLight,
        !exact,
        0.07
      );
    }

    if (model.failure !== null) {
      const deep = model.lanes * LANE_GAP + 3;
      const x = placeX(model.failure);
      add(
        new THREE.PlaneGeometry(deep, 1.1)
          .rotateX(-Math.PI / 2)
          .rotateY(Math.PI / 2),
        failureWash,
        x,
        0.02,
        -deep / 2 + 2
      );
      add(
        new THREE.PlaneGeometry(0.7, 6.4).translate(0, 3.2, 0),
        failureColumn,
        x,
        0,
        // On the health checks, which are the furthest row.
        placeZ(model.lanes - 1)
      );
    }
  };

  // ---------------------------------------------------------------------------
  // Size
  // ---------------------------------------------------------------------------

  const resize = () => {
    const wide = canvas.clientWidth;
    const high = canvas.clientHeight;
    const framed = band.clientHeight;
    if (!wide || !high || !framed) return;

    renderer.setSize(wide, high, false);
    floor.getRenderTarget().setSize(Math.ceil(wide / 2), Math.ceil(high / 2));
    camera.aspect = wide / framed;
    // Keeps the framing of the band, and adds sky above it.
    camera.setViewOffset(wide, framed, 0, framed - high, wide, high);

    // Up on the right, where titles seldom reach. Narrow screens lose it.
    space.planet.position.set(Math.min(camera.aspect * 34, 150), 40, 0);

    // The nearest row lines up with the page's text.
    const next = (band.clientWidth / framed) * BAND_UNITS;
    if (Math.abs(next - width) > 0.05) {
      width = next;
      build();
    }
    placeFailure();
    wake();
  };

  /** Where the light at the first failure appears on the page. */
  const placeFailure = () => {
    if (model?.failure == null) return onFailurePlaced(null);
    const away = DISTANCE + (model.lanes - 1) * LANE_GAP;
    onFailurePlaced(
      (0.5 + (model.failure - 0.5) * (DISTANCE / away)) * band.clientWidth
    );
  };

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0 };
  const timer = new THREE.Timer();
  timer.connect(document);
  let running = false;
  let ready = false;
  let lit = 0;

  const draw = () => {
    camera.position.set(eased.x * 1.5, EYE - eased.y * 0.5, DISTANCE);
    camera.lookAt(eased.x * 0.35, GAZE, 0);
    horizonColor.lerpColors(trailLight, failLight, lit);
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      onReady();
    }
  };

  const frame = () => {
    timer.update();
    const delta = Math.min(timer.getDelta(), 0.05);
    const alarm = model?.alarm ? 1 : 0;

    if (model) {
      clock.uRise.value = Math.min(clock.uRise.value + delta / RISE_SECONDS, 1);
      drawn.value = 1.02 * (1 - (1 - clock.uRise.value) ** 3);
    }
    if (clock.uSweep.value < 1.2) clock.uSweep.value += delta / SWEEP_SECONDS;
    lit = damp(lit, alarm, 3, delta);
    eased.x = damp(eased.x, pointer.x, 3, delta);
    eased.y = damp(eased.y, pointer.y, 3, delta);
    draw();

    const settled =
      (!model || clock.uRise.value === 1) &&
      clock.uSweep.value >= 1.2 &&
      Math.abs(lit - alarm) < 0.004 &&
      Math.abs(eased.x - pointer.x) + Math.abs(eased.y - pointer.y) < 0.004;
    if (settled) {
      running = false;
      renderer.setAnimationLoop(null);
    }
  };

  function wake() {
    if (still) {
      lit = model?.alarm ? 1 : 0;
      draw();
    } else if (!running) {
      running = true;
      timer.reset();
      renderer.setAnimationLoop(frame);
    }
  }

  clock.uSweep.value = 1.2;
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  observer.observe(band);

  return {
    setModel: (next) => {
      const first = !model;
      model = next;
      build();
      placeFailure();
      // Later changes are new records, so light passes over them once.
      if (!first) clock.uSweep.value = -0.1;
      wake();
    },
    setPointer: (x, y) => {
      if (still) return;
      pointer.x = x;
      pointer.y = y;
      wake();
    },
    dispose: () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      timer.dispose();
      clear();
      shared.forEach((material) => material.dispose());
      floor.geometry.dispose();
      floor.dispose();
      horizon.geometry.dispose();
      space.dispose();
      horizon.material.dispose();
      renderer.dispose();
      // Browsers allow only a few contexts, so a page that is gone gives its
      // back. In development React reuses the canvas, which is still there.
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
