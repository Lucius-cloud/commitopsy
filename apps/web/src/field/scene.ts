import * as THREE from "three";

/*
 * A field of posts that rise and sink. What they stand for is up to the page:
 * the scene only moves each one to where it should be, and rests in between.
 */

export interface FieldShape {
  /** How far each post is out of the ground, row by row. */
  heights: Float32Array;
  /** -1 is a failure, 0 is neutral and 1 is evidence. */
  tones: Float32Array;
}

export interface FieldView {
  /** The point on the ground in the middle of the picture. */
  x: number;
  z: number;
  distance: number;
  /** Radians above the ground. */
  elevation: number;
}

export interface FieldOptions {
  columns: number;
  rows: number;
  /** The size is in CSS pixels. */
  view: (
    size: { width: number; height: number },
    focus: number
  ) => FieldView;
}

/** An element that stays at a place in the field. */
export interface Pin {
  element: HTMLElement;
  column: number;
  row: number;
  height: number;
}

export interface FieldScene {
  setShape(shape: FieldShape): void;
  /** Passed on to the view, eased. */
  setFocus(focus: number): void;
  setPins(pins: Pin[]): void;
  /** From -1 to 1 across the canvas, or null when the pointer is elsewhere. */
  setPointer(point: { x: number; y: number } | null): void;
  /** Sends a wave through the ground from a point like the pointer's. */
  strike(point: { x: number; y: number }): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

export const SPACING = 0.5;
const WIDTH = SPACING;
const BEVEL = 0.035;
const LENGTH = 6;
const VIEW_ANGLE = 28;
/** Seconds for the field to come up, from one side to the other. */
const ARRIVAL = 0.9;
/** How near to an edge a label may come, in pixels. */
const EDGE = 8;
/** Heights of a pin's stem and label, and the space between two labels. */
const STEM = 24;
const LABEL = 30;
const LABEL_GAP = 4;
/** How fast a wave runs through the ground, and for how long. */
const WAVE_SPEED = 17;
const WAVE_LASTS = 1.3;

const { clamp, damp, degToRad, lerp } = THREE.MathUtils;

/**
 * One post, with the middle of its top at the origin. There are thousands, so
 * it has only the faces that can be seen: a top, its bevel and four sides.
 */
function postGeometry() {
  const outer = WIDTH / 2;
  const inner = outer - BEVEL;
  const positions: number[] = [];
  const face = (a: number[], b: number[], c: number[], d: number[]) =>
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  const corners = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1]
  ] as const;
  const ring = (size: number, y: number) =>
    corners.map(([x, z]) => [x * size, y, z * size]);

  const top = ring(inner, 0);
  const edge = ring(outer, -BEVEL);
  const foot = ring(outer, -LENGTH);
  face(top[0]!, top[1]!, top[2]!, top[3]!);
  for (let side = 0; side < 4; side += 1) {
    const next = (side + 1) % 4;
    face(edge[side]!, edge[next]!, top[next]!, top[side]!);
    face(foot[side]!, foot[next]!, edge[next]!, edge[side]!);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.computeVertexNormals();
  return geometry;
}

/** Whether pictures are worked out by the processor, without a graphics card. */
const isSlow = (context: WebGLRenderingContext | WebGL2RenderingContext) => {
  const details = context.getExtension("WEBGL_debug_renderer_info");
  const name = String(
    context.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER)
  );
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(name);
};

/** Throws when the browser can't provide WebGL. */
export function createField(
  canvas: HTMLCanvasElement,
  options: FieldOptions,
  { still, onReady }: { still: boolean; onReady: () => void }
): FieldScene {
  const { columns, rows } = options;
  const count = columns * rows;
  const place = {
    x: (column: number) => (column - (columns - 1) / 2) * SPACING,
    z: (row: number) => (row - (rows - 1) / 2) * SPACING
  };

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 1, 200);
  const sky = new THREE.HemisphereLight();
  scene.add(sky);

  const wide = (columns * SPACING) / 2 + 1;
  const deep = (rows * SPACING) / 2 + 1;
  const key = new THREE.DirectionalLight(0xffffff, 1);
  // The light is low, which shows the relief.
  key.position.set(-20, 18, -10);
  key.castShadow = true;
  key.shadow.mapSize.set(1536, 1024);
  key.shadow.radius = 4;
  key.shadow.normalBias = 0.03;
  const reach = Math.max(wide, deep);
  Object.assign(key.shadow.camera, {
    left: -reach,
    right: reach,
    top: Math.min(reach, deep + 5),
    bottom: -Math.min(reach, deep + 5),
    near: 1,
    far: 70
  });
  scene.add(key);

  const geometry = postGeometry();
  const material = new THREE.MeshLambertMaterial();
  const posts = new THREE.InstancedMesh(geometry, material, count);
  posts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  posts.castShadow = true;
  posts.receiveShadow = true;
  posts.frustumCulled = false;
  const matrix = new THREE.Matrix4();
  /** Posts start below the ground, unless nothing may move. */
  const start = still ? 0 : -1.6;
  // The front is drawn first, so what it hides costs next to nothing.
  const slot = (index: number) => count - 1 - index;
  for (let index = 0; index < count; index += 1) {
    posts.setMatrixAt(
      slot(index),
      matrix.makeTranslation(
        place.x(index % columns),
        start,
        place.z(Math.floor(index / columns))
      )
    );
    posts.setColorAt(index, new THREE.Color(0xffffff));
  }
  const spots = posts.instanceMatrix.array as Float32Array;
  const paint = posts.instanceColor!.array as Float32Array;
  scene.add(posts);

  // Closes the gaps between the posts, which would let the page through.
  const floorShape = new THREE.PlaneGeometry(
    wide * 2 - 3,
    deep * 2 - 3
  ).rotateX(-Math.PI / 2);
  const floorColor = new THREE.MeshBasicMaterial({ toneMapped: false });
  const floor = new THREE.Mesh(floorShape, floorColor);
  floor.position.y = -3.7;
  scene.add(floor);
  const fog = new THREE.Fog(0xffffff, 1, 2);
  scene.fog = fog;

  // ---------------------------------------------------------------------------
  // Colours
  // ---------------------------------------------------------------------------

  const colors = {
    post: new THREE.Color(),
    /** Neutral posts turn towards this as they rise, like hills on a map. */
    high: new THREE.Color(),
    trail: new THREE.Color(),
    fail: new THREE.Color()
  };

  let repaint = true;
  const readColors = () => {
    const style = getComputedStyle(canvas);
    const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
    const night = style.colorScheme.includes("dark");

    colors.post.set(night ? "#3a3543" : "#e9e6ee");
    colors.high.set(night ? "#b3aac1" : "#aaa3b6");
    // On a dark page the text colours would look washed out on a solid shape.
    colors.trail.set(night ? "#2b6bf0" : token("trail"));
    colors.fail.set(night ? "#e03a20" : token("fail"));
    floorColor.color.copy(colors.post).multiplyScalar(0.25);
    fog.color.set(token("surface"));
    sky.groundColor.set(night ? "#524b5e" : "#c5bfcf");
    sky.intensity = night ? 2.3 : 2.05;
    key.intensity = night ? 3.2 : 2.2;
    repaint = true;
  };

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  let shape: FieldShape = {
    heights: new Float32Array(count),
    tones: new Float32Array(count)
  };
  const height = new Float32Array(count).fill(start);
  const tone = new Float32Array(count);
  let focus: number | null = null;
  let focusTo = 0;
  let age = 0;
  let pins: Pin[] = [];
  let pointer: { x: number; y: number } | null = null;
  const lift = { x: 0, z: 0, amount: 0 };
  let waves: Array<{ x: number; z: number; age: number }> = [];

  let visible = true;
  let running = false;
  let ready = false;
  let slowFrames = 0;

  const ray = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const point = new THREE.Vector3();
  const color = new THREE.Color();

  const lookAround = () => {
    const { x, z, distance, elevation } = options.view(
      { width: canvas.clientWidth, height: canvas.clientHeight },
      focus ?? focusTo
    );
    camera.position.set(
      x,
      Math.sin(elevation) * distance,
      z + Math.cos(elevation) * distance
    );
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld();
    fog.near = distance * 0.92;
    fog.far = distance * 1.2;
  };

  /** Moves everything along. Returns whether it has arrived. */
  const advance = (delta: number) => {
    let left = 0;
    age += delta;

    focus = still ? focusTo : damp(focus ?? focusTo, focusTo, 7, delta);
    left = Math.abs(focusTo - focus);
    lookAround();

    // A hand over the field: the posts beneath it come up.
    if (pointer) {
      ray.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
      if (ray.ray.intersectPlane(ground, point)) {
        lift.x = lift.amount < 0.02 ? point.x : damp(lift.x, point.x, 12, delta);
        lift.z = lift.amount < 0.02 ? point.z : damp(lift.z, point.z, 12, delta);
        left = Math.max(left, Math.abs(lift.x - point.x) / 4);
      }
    }
    const raised = pointer ? 1 : 0;
    lift.amount = damp(lift.amount, raised, 7, delta);
    left = Math.max(left, Math.abs(raised - lift.amount) / 4);

    for (const wave of waves) wave.age += delta;
    waves = waves.filter(({ age: since }) => since < WAVE_LASTS);
    if (waves.length > 0) left = 1;

    const step = 1 - Math.exp(-7.5 * delta);
    for (let index = 0; index < count; index += 1) {
      const column = index % columns;
      if (!still && age < (column / columns) * ARRIVAL) {
        left = 1;
        if (repaint) colors.post.toArray(paint, slot(index) * 3);
        continue;
      }

      const row = (index - column) / columns;
      let to = shape.heights[index]!;
      if (lift.amount > 0.01 && to > -0.4) {
        const across = place.x(column) - lift.x;
        const along = place.z(row) - lift.z;
        const away = across * across + along * along;
        if (away < 14) to += 0.75 * lift.amount * Math.exp(-away / 2.6);
      }

      for (const wave of waves) {
        const away = Math.hypot(
          place.x(column) - wave.x,
          place.z(row) - wave.z
        );
        const front = (away - wave.age * WAVE_SPEED) / 1.5;
        if (Math.abs(front) < 2.5) {
          to +=
            3.4 * (1 - wave.age / WAVE_LASTS) * Math.exp(-front * front);
        }
      }

      const from = height[index]!;
      const moves = from !== to;
      if (moves) {
        const rest = still || Math.abs(to - from) < 0.002;
        const next = rest ? to : lerp(from, to, step);
        height[index] = next;
        spots[slot(index) * 16 + 13] = next;
        left = Math.max(left, Math.abs(to - next));
      }

      const toneFrom = tone[index]!;
      const toneTo = shape.tones[index]!;
      if (toneFrom !== toneTo || moves || repaint) {
        const rest = still || Math.abs(toneTo - toneFrom) < 0.01;
        const shown = rest ? toneTo : lerp(toneFrom, toneTo, step);
        tone[index] = shown;
        left = Math.max(left, Math.abs(toneTo - shown) / 4);
        color
          .copy(colors.post)
          .lerp(colors.high, clamp((height[index]! - 0.9) / 2.2, 0, 1))
          .lerp(shown < 0 ? colors.fail : colors.trail, Math.abs(shown));
        color.toArray(paint, slot(index) * 3);
      }
    }
    repaint = false;
    posts.instanceMatrix.needsUpdate = true;
    posts.instanceColor!.needsUpdate = true;

    return left < 0.003;
  };

  let drawn = 0;
  const draw = () => {
    if (canvas.width === 0 || canvas.height === 0) return;
    // Shadows take as long as everything else, so while things move they are
    // renewed on every other frame.
    drawn += 1;
    renderer.shadowMap.needsUpdate = !running || drawn % 2 === 0;
    renderer.render(scene, camera);

    const placed = pins
      .map(({ element, column, row, height: above }) => {
        point.set(place.x(column), above, place.z(row)).project(camera);
        return {
          element,
          x: ((point.x + 1) / 2) * canvas.clientWidth,
          y: ((1 - point.y) / 2) * canvas.clientHeight
        };
      })
      .sort((left, right) => right.y - left.y);
    const labels: Array<{ left: number; right: number; top: number }> = [];

    for (const { element, x, y } of placed) {
      const visible = x >= EDGE && x <= canvas.clientWidth - EDGE;
      element.style.visibility = visible ? "visible" : "hidden";
      // Near an edge the label moves in, and its stem stays in place.
      const half = (element.firstElementChild?.clientWidth ?? 0) / 2 + EDGE;
      const nudge =
        Math.max(0, half - x) - Math.max(0, x + half - canvas.clientWidth);
      element.style.setProperty("--nudge", `${nudge.toFixed(1)}px`);
      // A label behind another one gets a longer stem, so both can be read.
      const left = x + nudge - half + EDGE;
      const right = x + nudge + half - EDGE;
      let lift = 0;
      for (const label of labels) {
        const bottom = y - STEM - lift;
        if (
          left < label.right &&
          right > label.left &&
          bottom > label.top - LABEL_GAP
        ) {
          lift += bottom - label.top + LABEL_GAP;
        }
      }
      if (visible) {
        labels.push({ left, right, top: y - STEM - lift - LABEL });
      }
      element.style.setProperty("--lift", `${lift.toFixed(1)}px`);
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    if (!ready) {
      ready = true;
      onReady();
    }
  };

  const timer = new THREE.Timer();
  timer.connect(document);

  // Without a graphics card, every picture holds up the page. Then there are no
  // shadows, and one picture when the page comes to rest instead of many.
  let settle = 0;
  const simplify = () => {
    still = true;
    settle = 150;
    renderer.shadowMap.enabled = false;
    key.castShadow = false;
    renderer.setPixelRatio(1);
  };
  if (isSlow(renderer.getContext())) simplify();

  const frame = () => {
    timer.update();
    const delta = timer.getDelta();
    slowFrames = delta > 0.12 ? slowFrames + 1 : 0;
    if (slowFrames > 2) simplify();

    const arrived = !still && advance(Math.min(delta, 0.05));
    if (still || arrived) {
      running = false;
      renderer.setAnimationLoop(null);
    }
    if (still) wake();
    else draw();
  };

  let pending = 0;
  const wake = () => {
    if (!visible) return;
    if (still) {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        advance(0);
        draw();
      }, settle);
    } else if (!running) {
      running = true;
      timer.reset();
      renderer.setAnimationLoop(frame);
    }
  };

  // ---------------------------------------------------------------------------
  // Surroundings
  // ---------------------------------------------------------------------------

  const resize = () => {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    // Resizing clears the canvas, so don't wait for the next frame.
    if (ready) {
      lookAround();
      draw();
    }
    wake();
  };

  readColors();
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  const theme = new MutationObserver(() => {
    readColors();
    wake();
  });
  theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });

  return {
    setShape: (next) => {
      shape = next;
      wake();
    },
    setFocus: (next) => {
      focusTo = next;
      wake();
    },
    setPins: (next) => {
      pins = next;
      wake();
    },
    setPointer: (next) => {
      if (still || (!next && !pointer)) return;
      pointer = next;
      wake();
    },
    strike: ({ x, y }) => {
      if (still) return;
      ray.setFromCamera(new THREE.Vector2(x, y), camera);
      if (!ray.ray.intersectPlane(ground, point)) return;
      waves = [...waves.slice(-2), { x: point.x, z: point.z, age: 0 }];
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
      window.clearTimeout(pending);
      renderer.setAnimationLoop(null);
      size.disconnect();
      theme.disconnect();
      timer.dispose();
      posts.dispose();
      geometry.dispose();
      material.dispose();
      floorShape.dispose();
      floorColor.dispose();
      key.dispose();
      sky.dispose();
      renderer.dispose();
      // Browsers allow only a few contexts, so a page that is gone gives its
      // back. In development React reuses the canvas, which is still there.
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}

/** How far to look past a point for it to move down by a share of the picture. */
export const lookPast = (share: number, distance: number, elevation: number) =>
  (share * 2 * distance * Math.tan(degToRad(VIEW_ANGLE / 2))) /
  Math.sin(elevation);

/** How far away to be for this much ground to fit across the picture. */
export const distanceFor = (width: number, aspect: number) =>
  width / 2 / (Math.tan(degToRad(VIEW_ANGLE / 2)) * aspect);
