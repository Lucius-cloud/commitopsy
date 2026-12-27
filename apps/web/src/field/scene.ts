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
  /** Radians above the ground, and around it. */
  elevation: number;
  turn?: number;
}

export interface FieldOptions {
  columns: number;
  rows: number;
  /** Between rows. Columns are always SPACING apart. */
  rowSpacing?: number;
  /** Posts come out of the page instead of filling the picture. */
  onPage?: boolean;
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
  setVisible(visible: boolean): void;
  dispose(): void;
}

export const SPACING = 0.5;
const WIDTH = 0.485;
const BEVEL = 0.035;
const LENGTH = 6;
const VIEW_ANGLE = 28;
/** Seconds for the field to come up, from one side to the other. */
const ARRIVAL = 0.9;

const { damp, degToRad, lerp } = THREE.MathUtils;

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
  const { columns, rows, onPage = false } = options;
  const rowSpacing = options.rowSpacing ?? SPACING;
  const count = columns * rows;
  const place = {
    x: (column: number) => (column - (columns - 1) / 2) * SPACING,
    z: (row: number) => (row - (rows - 1) / 2) * rowSpacing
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
  const deep = (rows * rowSpacing) / 2 + 1;
  const key = new THREE.DirectionalLight(0xffffff, 1);
  // Across the field the light is low and shows the relief. On a page it comes
  // from the front, so the shadows stay short.
  if (onPage) key.position.set(-9, 22, 12);
  else key.position.set(-20, 18, -10);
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
  // The front is drawn first, so what it hides costs next to nothing.
  const slot = (index: number) => count - 1 - index;
  for (let index = 0; index < count; index += 1) {
    posts.setMatrixAt(
      slot(index),
      matrix.makeTranslation(
        place.x(index % columns),
        0,
        place.z(Math.floor(index / columns))
      )
    );
    posts.setColorAt(index, new THREE.Color(0xffffff));
  }
  const spots = posts.instanceMatrix.array as Float32Array;
  const paint = posts.instanceColor!.array as Float32Array;
  scene.add(posts);

  // On a page, the ground has the colour of the page and hides what is below.
  const groundShape = new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2);
  const groundColor = new THREE.MeshBasicMaterial({ toneMapped: false });
  const groundShade = new THREE.ShadowMaterial();
  if (onPage) {
    const ground = new THREE.Mesh(groundShape, groundColor);
    const shade = new THREE.Mesh(groundShape, groundShade);
    shade.position.y = 0.002;
    shade.receiveShadow = true;
    scene.add(ground, shade);
  } else {
    // Closes the gaps between the posts, which would let the page through.
    const floor = new THREE.Mesh(groundShape, groundColor);
    floor.scale.set((wide * 2 - 3) / 80, 1, (deep * 2 - 3) / 80);
    floor.position.y = -3.7;
    scene.add(floor);
    scene.fog = new THREE.Fog(0xffffff, 1, 2);
  }

  // ---------------------------------------------------------------------------
  // Colours
  // ---------------------------------------------------------------------------

  const colors = {
    post: new THREE.Color(),
    trail: new THREE.Color(),
    fail: new THREE.Color()
  };

  let repaint = true;
  const readColors = () => {
    const style = getComputedStyle(canvas);
    const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
    const night = style.colorScheme.includes("dark");

    colors.post.set(night ? (onPage ? "#4a535d" : "#33383e") : "#e6eaee");
    // On a dark page the text colours would look washed out on a solid shape.
    colors.trail.set(night ? "#2b6bf0" : token("trail"));
    colors.fail.set(night ? "#e03a20" : token("fail"));
    if (onPage) groundColor.color.set(token("surface"));
    else groundColor.color.copy(colors.post).multiplyScalar(0.25);
    if (scene.fog) scene.fog.color.set(token("surface"));
    sky.groundColor.set(night ? "#4a525c" : "#bcc5ce");
    sky.intensity = night ? 2.3 : 2.05;
    key.intensity = night ? 3.2 : 2.2;
    repaint = true;
    groundShade.opacity = night ? 0.45 : 0.14;
  };

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  let shape: FieldShape = {
    heights: new Float32Array(count),
    tones: new Float32Array(count)
  };
  const height = new Float32Array(count).fill(still ? 0 : -1.6);
  const tone = new Float32Array(count);
  let focus: number | null = null;
  let focusTo = 0;
  let age = 0;
  let pins: Pin[] = [];
  let pointer: { x: number; y: number } | null = null;
  const lift = { x: 0, z: 0, amount: 0 };

  let visible = true;
  let running = false;
  let ready = false;
  let slowFrames = 0;

  const ray = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const point = new THREE.Vector3();
  const color = new THREE.Color();

  const lookAround = () => {
    const { x, z, distance, elevation, turn = 0 } = options.view(
      { width: canvas.clientWidth, height: canvas.clientHeight },
      focus ?? focusTo
    );
    camera.position.set(
      x + Math.sin(turn) * Math.cos(elevation) * distance,
      Math.sin(elevation) * distance,
      z + Math.cos(turn) * Math.cos(elevation) * distance
    );
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld();
    if (scene.fog instanceof THREE.Fog) {
      scene.fog.near = distance * 0.92;
      scene.fog.far = distance * 1.2;
    }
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

    const step = 1 - Math.exp(-7.5 * delta);
    for (let index = 0; index < count; index += 1) {
      const column = index % columns;
      if (!still && age < (column / columns) * ARRIVAL) {
        left = 1;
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

      const from = height[index]!;
      if (from !== to) {
        const rest = still || Math.abs(to - from) < 0.002;
        const next = rest ? to : lerp(from, to, step);
        height[index] = next;
        spots[slot(index) * 16 + 13] = next;
        left = Math.max(left, Math.abs(to - next));
      }

      const toneFrom = tone[index]!;
      const toneTo = shape.tones[index]!;
      if (toneFrom !== toneTo || repaint) {
        const rest = still || Math.abs(toneTo - toneFrom) < 0.01;
        const shown = rest ? toneTo : lerp(toneFrom, toneTo, step);
        tone[index] = shown;
        left = Math.max(left, Math.abs(toneTo - shown) / 4);
        color.lerpColors(
          colors.post,
          shown < 0 ? colors.fail : colors.trail,
          Math.abs(shown)
        );
        color.toArray(paint, slot(index) * 3);
      }
    }
    // Posts that haven't come up yet still need their colour.
    if (left < 1) repaint = false;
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

    for (const { element, column, row, height: above } of pins) {
      point.set(place.x(column), above, place.z(row)).project(camera);
      const x = ((point.x + 1) / 2) * canvas.clientWidth;
      const y = ((1 - point.y) / 2) * canvas.clientHeight;
      // Half a label at the edge only looks broken.
      element.style.visibility =
        x < 40 || x > canvas.clientWidth - 40 ? "hidden" : "visible";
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
      groundShape.dispose();
      groundColor.dispose();
      groundShade.dispose();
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
