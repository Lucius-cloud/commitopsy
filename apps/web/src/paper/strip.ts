import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import type { ReceiptLine } from "./lines";
import { printReceipt, printStamp, TEETH, type Printed } from "./print";

/*
 * A receipt that hangs from a printer. The paper is a strip bent along its
 * length: it leaves the slot, hangs, sways and rolls up at its end, as paper
 * from a roll does. It rests as soon as nothing moves it.
 */

export interface StripView {
  /** Pixels across the paper. */
  paper: number;
  /** Pixels from the top of the canvas to the slot. */
  slot: number;
  /** Pixels from the slot to the line being looked at. */
  look: number;
  /** Whether there is room for a whole receipt. If not, its end hangs out of view. */
  whole: boolean;
}

/** Where the paper is at a point in the story. */
export interface StripStop {
  /** The first and last line to mark, if any. */
  mark?: readonly [number, number];
  /** The line that is held in view. Without one, all of it shows. */
  line?: number;
}

export interface StripOptions {
  /** The receipt with this number. */
  lines: (number: number) => ReceiptLine[];
  stops: StripStop[];
  stamp: string;
  /** The line that gets stamped at the last stop. */
  stampLine: number;
  view: (size: { width: number; height: number }) => StripView;
}

export interface StripScene {
  /** A point in the story, between its stops. */
  setProgress(progress: number): void;
  /** From -1 to 1 across the canvas, or null when the pointer is elsewhere. */
  setPointer(point: { x: number; y: number } | null): void;
  /** Tears the paper off and prints the next receipt. */
  tear(): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/** The paper is this wide, and everything else is measured by it. */
const WIDTH = 3;
const VIEW_ANGLE = 26;
const ROWS = 150;
const COLUMNS = 14;
const MARKER = "#ffd53d";
const STAMP = "#d3231d";

const { clamp, damp, degToRad, lerp } = THREE.MathUtils;

const isSlow = (context: WebGLRenderingContext | WebGL2RenderingContext) => {
  const details = context.getExtension("WEBGL_debug_renderer_info");
  const name = String(
    context.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER)
  );
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(name);
};

/** Something on a spring, which overshoots a little and settles. */
class Spring {
  value = 0;
  speed = 0;
  to = 0;
  constructor(
    private readonly stiffness: number,
    private readonly damping: number
  ) {}
  step(delta: number) {
    this.speed +=
      ((this.to - this.value) * this.stiffness - this.speed * this.damping) *
      delta;
    this.value += this.speed * delta;
    if (
      Math.abs(this.speed) < 0.002 &&
      Math.abs(this.to - this.value) < 0.0005
    ) {
      this.value = this.to;
      this.speed = 0;
      return true;
    }
    return false;
  }
}

/** Rejects when the browser can't provide WebGL. */
export async function createStrip(
  canvas: HTMLCanvasElement,
  options: StripOptions,
  { still, onReady }: { still: boolean; onReady: () => void }
): Promise<StripScene> {
  let number = 0;
  const [first, stampPrint] = await Promise.all([
    printReceipt(options.lines(number)),
    printStamp(options.stamp)
  ]);
  let paper = first;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 1, 200);

  // The yellow wall lights the paper from behind and below.
  const sky = new THREE.HemisphereLight("#ffffff", "#fff0c9", 1.9);
  const key = new THREE.DirectionalLight("#ffffff", 1.7);
  key.position.set(-7, 9, 12);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.05;
  scene.add(sky, key, key.target);

  // ---------------------------------------------------------------------------
  // The paper
  // ---------------------------------------------------------------------------

  const textureOf = (source: HTMLCanvasElement) => {
    const texture = new THREE.CanvasTexture(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return texture;
  };
  let print = textureOf(paper.canvas);
  const stampTexture = textureOf(stampPrint);
  const lengthOf = () => (paper.canvas.height / paper.canvas.width) * WIDTH;
  let length = lengthOf();

  const ink = {
    markFrom: { value: 0 },
    markTo: { value: 0 },
    marked: { value: 0 },
    marker: { value: new THREE.Color(MARKER) },
    stamp: { value: stampTexture },
    stampColor: { value: new THREE.Color(STAMP) },
    stamped: { value: 0 },
    stampAt: { value: 0 },
    ratio: { value: length / WIDTH }
  };
  const paperMaterial = new THREE.MeshStandardMaterial({
    map: print,
    side: THREE.DoubleSide,
    roughness: 0.86,
    alphaTest: 0.5
  });
  paperMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, ink);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        uniform float markFrom, markTo, marked, stamped, stampAt, ratio;
        uniform vec3 marker, stampColor;
        uniform sampler2D stamp;`
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `
        #include <map_fragment>
        float down = 1.0 - vMapUv.y;
        if (gl_FrontFacing) {
          // A highlighter, pulled across and not quite straight.
          float edge = 0.0016 * sin(vMapUv.x * 21.0) + 0.001 * sin(vMapUv.x * 57.0);
          float inside = step(markFrom, down + edge) * step(down + edge, markTo)
            * step(0.045, vMapUv.x) * step(vMapUv.x, 0.045 + 0.91 * marked);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * marker, inside);

          // The stamp comes down from above, so it starts too large.
          if (stamped > 0.0) {
            vec2 at = vec2(vMapUv.x - 0.5, (down - stampAt) * ratio);
            float angle = 0.24;
            at = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * at;
            at /= vec2(0.84, -0.28) * mix(1.5, 1.0, stamped);
            at += 0.5;
            if (all(greaterThan(at, vec2(0.0))) && all(lessThan(at, vec2(1.0)))) {
              float inked = texture2D(stamp, at).a * min(stamped * 1.4, 1.0) * 0.9;
              diffuseColor.rgb = mix(diffuseColor.rgb, stampColor, inked);
            }
          }
        } else {
          // Print shows through thin paper.
          diffuseColor.rgb = mix(vec3(0.93, 0.93, 0.9), diffuseColor.rgb, 0.12);
        }`
      );
  };

  const across = COLUMNS + 1;
  const buildStrip = () => {
    const built = new THREE.BufferGeometry();
    const uv = new Float32Array((ROWS + 1) * across * 2);
    const index: number[] = [];
    for (let row = 0; row <= ROWS; row += 1) {
      for (let column = 0; column < across; column += 1) {
        const at = row * across + column;
        uv[at * 2] = column / COLUMNS;
        uv[at * 2 + 1] = row / ROWS;
        if (row < ROWS && column < COLUMNS) {
          index.push(
            at,
            at + 1,
            at + across,
            at + 1,
            at + across + 1,
            at + across
          );
        }
      }
    }
    built.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(uv.length * 1.5), 3).setUsage(
        THREE.DynamicDrawUsage
      )
    );
    built.setAttribute(
      "normal",
      new THREE.BufferAttribute(new Float32Array(uv.length * 1.5), 3).setUsage(
        THREE.DynamicDrawUsage
      )
    );
    built.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    built.setIndex(index);
    return built;
  };
  const strip = new THREE.Mesh(buildStrip(), paperMaterial);
  strip.castShadow = true;
  strip.receiveShadow = true;
  strip.frustumCulled = false;

  const sway = new Spring(46, 5.5);
  const ripple = new Spring(120, 8);
  const twist = new Spring(38, 6.5);
  const lean = new Spring(42, 6);

  /** Bends the paper for this much of it being out of the slot. */
  const bend = (out: number) => {
    const position = strip.geometry.attributes
      .position as THREE.BufferAttribute;
    const normal = strip.geometry.attributes.normal as THREE.BufferAttribute;
    const spots = position.array as Float32Array;
    const faces = normal.array as Float32Array;
    const step = length / ROWS;

    let y = 0;
    let z = 0;
    // From the slot down, so the rows are filled from the last that is out.
    for (let row = ROWS; row >= 0; row -= 1) {
      const fromEnd = (row / ROWS) * length;
      const hung = out - fromEnd;
      let angle = 0;
      let side = 0;
      let turned = 0;

      if (hung <= 0) {
        // Still in the printer.
        y = Math.min(-hung, 0.6);
        z = 0;
      } else {
        const share = hung / Math.max(out, 0.001);
        angle =
          0.13 * Math.exp(-hung / 1.4) -
          0.05 * Math.sin(share * 5) +
          sway.value * share * (1.4 - share) +
          ripple.value * Math.sin(share * Math.PI * 2.2) +
          2.75 * Math.exp(-fromEnd / 0.62);
        const travelled = Math.min(step, hung);
        y = (hung <= step ? 0 : y) - Math.cos(angle) * travelled;
        z = (hung <= step ? 0 : z) + Math.sin(angle) * travelled;
        side = lean.value * hung * (0.35 + 0.65 * share);
        turned = twist.value * share;
      }

      const cos = Math.cos(turned);
      const sin = Math.sin(turned);
      for (let column = 0; column < across; column += 1) {
        const at = (row * across + column) * 3;
        const x = (column / COLUMNS - 0.5) * WIDTH;
        // Paper from a roll is never quite flat across.
        const cup = hung > 0 ? 0.035 * (1 - (x / (WIDTH / 2)) ** 2) : 0;
        spots[at] = x * cos + side;
        spots[at + 1] = y - lean.value * x;
        spots[at + 2] = z + x * sin + cup;
        faces[at] = -sin * Math.cos(angle) + x * 0.03;
        faces[at + 1] = Math.sin(angle);
        faces[at + 2] = Math.cos(angle) * cos;
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  };

  // ---------------------------------------------------------------------------
  // The printer
  // ---------------------------------------------------------------------------

  const printer = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const part = (
    geometry: THREE.BufferGeometry,
    color: string,
    settings: THREE.MeshStandardMaterialParameters = {}
  ) => {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.42,
      ...settings
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    disposables.push(geometry, material);
    printer.add(mesh);
    return mesh;
  };
  part(new RoundedBoxGeometry(4.3, 0.98, 2.1, 6, 0.2), "#0e0a45").position.set(
    0,
    0.57,
    -0.3
  );
  // A lid that sits a little proud, and the lip the paper leaves by.
  part(new RoundedBoxGeometry(4.0, 0.5, 0.3, 5, 0.1), "#171160").position.set(
    0,
    0.74,
    0.72
  );
  part(new THREE.BoxGeometry(3.5, 0.16, 0.7), "#07051f").position.set(
    0,
    0.08,
    0.15
  );

  const teeth = new THREE.Shape();
  teeth.moveTo(-1.7, 0.16);
  for (let tooth = 0; tooth < TEETH; tooth += 1) {
    teeth.lineTo(-1.7 + (tooth / TEETH) * 3.4, 0);
    teeth.lineTo(-1.7 + ((tooth + 0.5) / TEETH) * 3.4, -0.07);
  }
  teeth.lineTo(1.7, 0);
  teeth.lineTo(1.7, 0.16);
  part(
    new THREE.ExtrudeGeometry(teeth, { depth: 0.03, bevelEnabled: false }),
    "#c9ccd6",
    { roughness: 0.3, metalness: 0.35 }
  ).position.set(0, 0.02, 0.5);

  const lampOn = new THREE.Color("#58e08a");
  const lampBusy = new THREE.Color("#ffd53d");
  const lamp = part(new THREE.SphereGeometry(0.055, 16, 12), "#0f3d22", {
    emissive: lampOn,
    emissiveIntensity: 1.5
  });
  lamp.position.set(1.72, 0.74, 0.88);
  const lampMaterial = lamp.material as THREE.MeshStandardMaterial;

  const wallShape = new THREE.PlaneGeometry(80, 80);
  const wallMaterial = new THREE.ShadowMaterial({
    color: "#7a4b00",
    opacity: 0.34
  });
  const wall = new THREE.Mesh(wallShape, wallMaterial);
  wall.position.z = -1.5;
  wall.receiveShadow = true;

  const all = new THREE.Group();
  all.add(printer, strip);
  scene.add(all, wall);

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  const stops = options.stops;
  const LAST = stops.length - 1;
  let progressTo = 0;
  let progress = 0;
  /** From 0, before printing, to 1. */
  let printed = still ? 1 : 0;
  let falling: number | null = null;
  let reprinting = false;
  let out = 0;
  let view: StripView = { paper: 300, slot: 0, look: 0, whole: true };
  let markStop = -1;
  let pointer: { x: number; y: number } | null = null;
  let visible = true;
  let running = false;
  let ready = false;
  let gone = false;
  let slowFrames = 0;

  const ease = (share: number) => {
    const x = clamp(share, 0, 1);
    return x * x * (3 - 2 * x);
  };

  /** The paper that is out, and pixels per unit, at one stop. */
  const placeAt = (stop: StripStop) => {
    const scale = view.paper / WIDTH;
    const room = canvas.clientHeight - view.slot;
    if (stop.line === undefined) {
      if (!view.whole) return { out: length, scale };
      // All of it, from its first line to where it rolls up.
      return {
        out: length,
        scale: Math.min(scale, (room / (length - 0.35)) * 0.97)
      };
    }
    const { from, to } = paper.printed[stop.line] as Printed;
    const below = (1 - (from + to) / 2) * length;
    return { out: Math.min(below + view.look / scale, length), scale };
  };

  const aimStamp = () => {
    const { from, to } = paper.printed[options.stampLine]!;
    ink.stampAt.value = (from + to) / 2;
  };
  aimStamp();

  const lookAt = (scale: number) => {
    const height = canvas.clientHeight / scale;
    const top = view.slot / scale;
    const distance = height / 2 / Math.tan(degToRad(VIEW_ANGLE / 2));
    camera.position.set(0, top - height / 2, distance);
    camera.far = distance + 40;
    camera.near = Math.max(1, distance - 20);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const reach = Math.max(height * 0.62, 4);
    const middle = top - height / 2;
    key.target.position.set(0, middle, 0);
    key.position.set(-7, middle + 11, 15);
    Object.assign(key.shadow.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: 1,
      far: 60
    });
    key.shadow.camera.updateProjectionMatrix();
  };

  /** Moves everything along. Returns whether it has arrived. */
  const advance = (delta: number) => {
    let rests = true;

    progress = still ? progressTo : damp(progress, progressTo, 9, delta);
    if (Math.abs(progressTo - progress) < 0.0005) progress = progressTo;
    else rests = false;

    if (printed < 1 && falling === null) {
      printed = Math.min(printed + delta / 1.5, 1);
      rests = false;
    }

    const part = Math.min(Math.floor(progress), LAST - 1);
    const share = ease(progress - part);
    const from = placeAt(stops[part]!);
    const to = placeAt(stops[part + 1]!);
    const scale = lerp(from.scale, to.scale, share);
    lookAt(scale);

    // A printer feeds line by line, so the first print comes in small steps.
    const lines = 26;
    const fed = 1 - (1 - printed) ** 1.6;
    const jerky = printed < 1 ? Math.floor(fed * lines) / lines : 1;
    const next = lerp(from.out, to.out, share) * lerp(jerky, fed, 0.45);
    if (!still && delta > 0 && falling === null) {
      const speed = clamp((next - out) / delta, -30, 30);
      ripple.speed += speed * delta * 0.22;
      sway.speed += speed * delta * 0.12;
    }
    if (falling === null) out = next;

    // The highlighter goes over the lines of the nearest stop.
    const nearest = Math.round(progress);
    if (nearest !== markStop) {
      markStop = nearest;
      const mark = stops[nearest]!.mark;
      ink.marked.value = 0;
      if (mark) {
        ink.markFrom.value = paper.printed[mark[0]]!.from;
        ink.markTo.value = paper.printed[mark[1]]!.to;
      }
    }
    const marks = stops[nearest]!.mark && printed === 1 ? 1 : 0;
    if (ink.marked.value !== marks) {
      ink.marked.value = still
        ? marks
        : clamp(ink.marked.value + (marks ? delta / 0.38 : -1), 0, 1);
      rests = false;
    }
    const stamps = progress > LAST - 0.12 && printed === 1 ? 1 : 0;
    if (ink.stamped.value !== stamps) {
      const was = ink.stamped.value;
      ink.stamped.value = still
        ? stamps
        : clamp(was + (stamps ? delta / 0.14 : -delta / 0.1), 0, 1);
      // The blow makes the paper jump.
      if (stamps && ink.stamped.value === 1 && !still) sway.speed -= 1.6;
      rests = false;
    }

    if (!still) {
      twist.to = pointer ? pointer.x * 0.3 : 0;
      lean.to = pointer ? pointer.x * -0.022 : 0;
      sway.to = pointer ? pointer.y * -0.07 : 0;
      // In small steps, so a slow frame can't make the springs explode.
      const steps = Math.max(1, Math.ceil(delta / 0.012));
      for (let step = 0; step < steps; step += 1) {
        for (const spring of [sway, ripple, twist, lean]) {
          if (!spring.step(delta / steps)) rests = false;
        }
      }
      for (const spring of [sway, ripple]) {
        spring.value = clamp(spring.value, -0.55, 0.55);
      }
    }

    bend(out);

    if (falling !== null) {
      falling += delta;
      strip.position.set(falling * 0.9, -14 * falling * falling, falling * 1.4);
      strip.rotation.set(falling * 0.35, falling * 0.3, -falling * 0.32);
      rests = false;
      if (falling > 1.15 && !reprinting) void reprint();
    }

    lampMaterial.emissive.copy(rests || printed === 1 ? lampOn : lampBusy);
    all.rotation.set(0, -0.17, 0);
    return rests;
  };

  /** Puts in the next receipt, once the old one is out of sight. */
  const reprint = async () => {
    reprinting = true;
    number += 1;
    const fresh = await printReceipt(options.lines(number));
    if (gone) return;
    paper = fresh;
    length = lengthOf();
    ink.ratio.value = length / WIDTH;
    aimStamp();
    print.dispose();
    print = textureOf(paper.canvas);
    paperMaterial.map = print;
    strip.position.set(0, 0, 0);
    strip.rotation.set(0, 0, 0);
    ink.stamped.value = 0;
    markStop = -1;
    out = 0;
    printed = 0;
    falling = null;
    reprinting = false;
    wake();
  };

  const draw = () => {
    if (canvas.width === 0 || canvas.height === 0) return;
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      onReady();
    }
  };

  const timer = new THREE.Timer();
  timer.connect(document);

  // Without a graphics card, every picture holds up the page. Then there are
  // no shadows, and one picture when the page comes to rest instead of many.
  let settle = 0;
  const simplify = () => {
    still = true;
    printed = 1;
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
  function wake() {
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
  }

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    view = options.view({ width, height });
    // Resizing clears the canvas, so don't wait for the next frame.
    if (ready) {
      advance(0);
      draw();
    }
    wake();
  };
  const size = new ResizeObserver(resize);
  size.observe(canvas);

  return {
    setProgress: (next) => {
      progressTo = next;
      wake();
    },
    setPointer: (next) => {
      if (still || (!next && !pointer)) return;
      pointer = next;
      wake();
    },
    tear: () => {
      if (falling !== null || reprinting) return;
      if (still) void reprint().then(() => (printed = 1));
      else {
        falling = 0;
        sway.speed += 2.5;
        wake();
      }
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
      gone = true;
      window.clearTimeout(pending);
      renderer.setAnimationLoop(null);
      size.disconnect();
      timer.dispose();
      strip.geometry.dispose();
      paperMaterial.dispose();
      print.dispose();
      stampTexture.dispose();
      wallShape.dispose();
      wallMaterial.dispose();
      for (const item of disposables) item.dispose();
      key.dispose();
      sky.dispose();
      renderer.dispose();
      // Browsers allow only a few contexts, so a page that is gone gives its
      // back. In development React reuses the canvas, which is still there.
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
