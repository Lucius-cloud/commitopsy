import * as THREE from "three";

import { printReceipt } from "../paper/print";
import type { ReceiptLine } from "../paper/lines";
import { drawsSlowly } from "../ui/slow-graphics";
import { cardMaterial, CORE } from "./card";
import { castle } from "./castle";
import { createGlow, out, type Source } from "./glow";
import { breathe, createLand, haze, heightAt, inHaze, ROCK } from "./land";
import type { Phase } from "./outage";
import { createSky, SUN_SIDE } from "./sky";
import { cart as buildCart, crossing, mill, study } from "./stations";
import { HOURS, STOP, VIEWS } from "./stops";
import { createThread } from "./thread";
import { printer as buildPrinter, shop } from "./models";
import { along, HANGING, lay, ROAD, roadPart, type Part } from "./road";
import {
  burrow,
  cottage,
  lantern,
  LIGHT,
  oak,
  OLD,
  type Built
} from "./village";

const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;

export interface TownScene {
  /** A point in the story, between its stops. */
  setProgress(progress: number): void;
  /** How the service is, once the visitor is in charge of it. */
  setPhase(phase: Phase): void;
  /** From -1 to 1 across the canvas, or null when the pointer is elsewhere. */
  setPointer(point: { x: number; y: number } | null): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

const LENGTH = 50;
/** How much lies on the ground before anything moves. */
const START = 2.05;
const SHOP = 15.5;
/** Where the cart unloads, and where it was loaded. */
const UNLOADS = 19.6;
const LOADS = 27.8;

/** Homes in the hills, which can be seen from the start. */
const HILLS = [
  [-9.6, -55, 0.15],
  [-17, -53, 0.25],
  [17, -26, -0.5],
  [20, -38, -0.4]
] as const;

const WARM = new THREE.Color("#ffcf7d");

/** A time of day, printed as large as the road is wide. */
function printStop(time: string, text: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 704;
  const context = canvas.getContext("2d")!;
  context.fillStyle = CORE;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#1b241f";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = '330px "Departure Mono", monospace';
  context.fillText(time, 512, 300, 880);
  context.font = '66px "Departure Mono", monospace';
  context.fillText(text, 512, 560, 880);
  return canvas;
}

/** The line between two entries of a receipt, which is also that of a road. */
function printDash() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  context.fillStyle = CORE;
  context.fillRect(0, 0, 512, 256);
  context.fillStyle = "#1b241f";
  context.fillRect(250, 64, 12, 128);
  return canvas;
}

/** Rejects when the browser can't provide WebGL. */
/**
 * three.js only prepares what throws shadows when it draws them for the first
 * time, and the page would stand still for that long.
 */
async function prepareShadows(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera
) {
  const kinds = new Map<string, THREE.Object3D>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.castShadow) return;
    const { map, side, shadowSide, alphaTest } =
      object.material as THREE.MeshLambertMaterial;
    const many = object instanceof THREE.InstancedMesh;
    const cut = alphaTest > 0 && map;
    const turned = side === THREE.FrontSide ? THREE.BackSide : side;
    const kind = [many, Boolean(cut), shadowSide ?? turned].join();
    if (kinds.has(kind)) return;
    const material = new THREE.MeshDepthMaterial({
      side: shadowSide ?? turned,
      ...(cut ? { map, alphaTest } : {})
    });
    kinds.set(
      kind,
      many
        ? new THREE.InstancedMesh(object.geometry, material, 1)
        : new THREE.Mesh(object.geometry, material)
    );
  });
  const casts = new THREE.Scene();
  casts.add(...kinds.values());
  // They are drawn into a picture, which makes them different programs.
  const picture = new THREE.WebGLRenderTarget(1, 1);
  renderer.setRenderTarget(picture);
  const prepared = renderer.compileAsync(casts, camera, scene);
  renderer.setRenderTarget(null);
  await prepared;
  picture.dispose();
}

/** Hands the graphics card one picture at a time. */
async function hangPictures(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const pictures = new Set<THREE.Texture>();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const { map } = object.material as THREE.MeshLambertMaterial;
    if (map) pictures.add(map);
  });
  for (const picture of pictures) {
    renderer.initTexture(picture);
    await breathe();
  }
}

export async function createTown(
  canvas: HTMLCanvasElement,
  lines: ReceiptLine[],
  { still, onReady }: { still: boolean; onReady: () => void }
): Promise<TownScene> {
  const [bill] = await Promise.all([
    printReceipt(lines),
    document.fonts.load('800 80px "Mona Sans Variable"'),
    document.fonts.load('40px "Reenie Beanie"')
  ]);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance"
  });
  if (drawsSlowly(renderer.getContext())) {
    // The page has pictures of every stop, and they come sooner.
    renderer.dispose();
    throw new Error("There is no graphics card");
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  // To look for mistakes in them, it would wait for every one of its programs.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  // Only when something that throws one has moved.
  renderer.shadowMap.autoUpdate = false;
  const disposables: Array<{ dispose(): void }> = [];
  const keep = <Item extends { dispose(): void }>(item: Item) => {
    disposables.push(item);
    return item;
  };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 260);

  const air = new THREE.HemisphereLight("#fff3dc", "#4f7d66", 1.35);
  const sun = new THREE.DirectionalLight("#ffd9a0", 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 4;
  sun.shadow.normalBias = 0.09;
  sun.shadow.bias = -0.001;
  scene.add(air, sun, sun.target);

  // Only touches the edges of things, as the last light does.
  const rim = new THREE.DirectionalLight("#ffffff", 1);
  rim.position.set(Math.sin(SUN_SIDE) * 10, 2.4, -Math.cos(SUN_SIDE) * 10);
  scene.add(rim);

  const card = keep(cardMaterial(inHaze));
  // Blades and leaves are seen from both sides.
  const leafy = keep(cardMaterial(inHaze, { side: THREE.DoubleSide }));
  const lamp = keep(
    new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
  );
  const sky = await createSky(renderer.getPixelRatio(), keep);
  const land = await createLand(
    Math.min(renderer.capabilities.getMaxAnisotropy(), 8),
    keep
  );
  scene.add(sky.group, land);

  // ---------------------------------------------------------------------------
  // The receipt
  // ---------------------------------------------------------------------------

  const textureOf = (source: HTMLCanvasElement) => {
    const texture = keep(new THREE.CanvasTexture(source));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return texture;
  };
  const paperOf = (map: THREE.Texture) => {
    const paper = keep(
      new THREE.MeshLambertMaterial({
        map,
        side: THREE.DoubleSide,
        // Or the outside of the roll would lie in its own shadow.
        shadowSide: THREE.FrontSide,
        alphaTest: 0.5
      })
    );
    paper.onBeforeCompile = inHaze;
    return paper;
  };
  const parts: Part[] = [];
  const unit = ROAD / 1024;
  const dash = textureOf(printDash());
  dash.wrapT = THREE.RepeatWrapping;
  const dashed = paperOf(dash);
  let end = bill.canvas.height * unit;
  parts.push(roadPart(0, end, paperOf(textureOf(bill.canvas))));
  for (const [at, time, text] of [
    [11.2, "16:52", "First failed check"],
    [20, "16:49", "Deployment finished"],
    [29, "16:43", "Deploy run started"],
    [39, "16:39", "Commit 4f2c9d1"]
  ] as const) {
    const print = printStop(time, text);
    const from = at - (print.height * unit) / 2;
    parts.push(
      roadPart(end, from, dashed, Math.round((from - end) / (ROAD / 2)))
    );
    end = from + print.height * unit;
    parts.push(roadPart(from, end, paperOf(textureOf(print))));
  }
  parts.push(
    roadPart(end, LENGTH, dashed, Math.round((LENGTH - end) / (ROAD / 2)))
  );
  for (const { mesh } of parts) scene.add(mesh);

  const machine = buildPrinter(card, keep);
  scene.add(machine.group);

  // ---------------------------------------------------------------------------
  // The town, which folds up as the printer passes
  // ---------------------------------------------------------------------------

  const pops: Array<{
    at: number;
    where: THREE.Vector3;
    fold: (share: number) => void;
  }> = [];
  const chimneys: Source[] = [];
  const lights: Array<Source & { size: number }> = [];
  const settle = (
    object: THREE.Object3D,
    at: number,
    aside: number,
    turn: number
  ) => {
    const { position, right } = along(at);
    object.position.copy(position).addScaledVector(right, aside);
    object.rotation.y = turn;
    scene.add(object);
    pops.push({
      at,
      where: object.position,
      fold: (share) => {
        object.visible = share > 0.001;
        object.scale.set(1, Math.max(share, 0.001), 1);
      }
    });
  };

  const store = shop(card, keep);
  settle(store.group, SHOP, 5.1, -0.62);

  chimneys.push({ spot: out(store.group, store.smoke), at: SHOP });

  const raise = ({ walls, lamps }: Pick<Built, "walls" | "lamps">) => {
    const built = new THREE.Mesh(keep(walls), leafy);
    built.castShadow = built.receiveShadow = true;
    built.add(new THREE.Mesh(keep(lamps), lamp));
    return built;
  };
  for (const [at, aside, turn, build] of [
    [22.5, 10.5, -0.75, () => burrow("#2c6a4e", 3)],
    [42, 8.6, -0.5, () => burrow("#cf9430", 8)],
    [49, 5.5, -0.3, () => cottage(2.8, 3.5, OLD.slate, -0.16, 5)],
    [16.2, -7.8, 0.85, () => burrow("#d9a03a", 5)],
    [24.5, -8.8, 0.7, () => cottage(2.9, 3.4, OLD.clay, -0.18, 9)],
    [32.5, -7.4, 0.5, () => burrow("#55707a", 11)]
  ] as const) {
    const built = build();
    const object = raise(built);
    settle(object, at, aside, turn);
    chimneys.push({ spot: out(object, built.smoke), at });
    await breathe();
  }

  const works = mill(card, keep);
  const grinder = raise(works.built);
  grinder.add(works.spin, works.sign);
  settle(grinder, 30, 6.6, -0.62);
  chimneys.push({ spot: out(grinder, works.built.smoke), at: 30 });

  await breathe();

  const home = study(keep);
  const den = raise(home.built);
  den.add(home.inside);
  settle(den, 41, -6.6, 0.5);
  chimneys.push({ spot: out(den, home.built.smoke), at: 41 });
  lights.push({ spot: out(den, home.LAMP), at: 41, size: 1.5 });

  await breathe();

  const closed = crossing(card, keep);
  settle(closed.group, 22.5, 5, -0.5);

  const wagon = buildCart(card, keep);
  scene.add(wagon.group);

  await breathe();

  const thread = createThread(
    [
      out(den, [1.9, 1.1, 2.2]),
      out(grinder, [-0.9, 1.3, 3.7]),
      along(UNLOADS)
        .position.addScaledVector(along(UNLOADS).right, -1.25)
        .setY(1.3)
    ],
    [
      new THREE.Vector3(-1.6, 0.3, -17),
      new THREE.Vector3(-0.2, 0.1, -15.6),
      new THREE.Vector3(0.5, 0.1, -16.3)
    ],
    card,
    keep
  );
  scene.add(thread.group);

  // Lanterns on both sides, for whoever walks back along the road at night.
  const post = lantern();
  keep(post.walls);
  keep(post.lamps);
  for (const [at, side] of [
    [8, -2],
    [19.2, 1],
    [26.4, 1],
    [28.6, -1],
    [34, 1],
    [38.5, 1],
    [45, -1]
  ] as const) {
    const object = new THREE.Mesh(post.walls, leafy);
    object.castShadow = true;
    object.add(new THREE.Mesh(post.lamps, lamp));
    const { ahead } = along(at);
    const across = -Math.atan2(ahead.x, -ahead.z);
    settle(object, at, side * 2.25, across + (side > 0 ? Math.PI : 0));
    lights.push({ spot: out(object, LIGHT), at, size: 2.1 });
  }

  // The castle and the homes on the hills were there before the receipt.
  await breathe();
  const keepUp = raise(castle());
  keepUp.castShadow = keepUp.receiveShadow = false;
  keepUp.position.set(ROCK.x, ROCK.top, ROCK.z);
  scene.add(keepUp);
  await breathe();
  const far = burrow("#2c6a4e", 21);
  keep(far.walls);
  keep(far.lamps);
  for (const [x, z, turn] of HILLS) {
    const object = new THREE.Mesh(far.walls, leafy);
    object.add(new THREE.Mesh(far.lamps, lamp));
    object.position.set(x, heightAt(x, z) - 0.15, z);
    object.rotation.y = turn;
    scene.add(object);
    chimneys.push({ spot: out(object, far.smoke), at: -9 });
    for (const side of [-1.95, 1.95]) {
      lights.push({ spot: out(object, [side, 1.08, 0.3]), at: -9, size: 2.4 });
    }
  }
  const glow = createGlow(chimneys, lights, keep);
  scene.add(glow.group);

  await breathe();
  const woods: Array<[at: number, aside: number, size: number]> = [];
  for (let index = 0; index < 44; index += 1) {
    // The same wood every time.
    const spread = (seed: number) => {
      const value = Math.sin((index + 1) * seed) * 43758.5453;
      return value - Math.floor(value);
    };
    const side = index % 2 ? 1 : -1;
    const at = 10 + spread(12.9898) * 50;
    const aside = side * (7.4 + spread(78.233) * 5);
    // Not in somebody's living room.
    const { position, right } = along(at);
    const spot = position.addScaledVector(right, aside);
    if (pops.some(({ where }) => where.distanceTo(spot) < 5.4)) continue;
    // Nor right in front of a visitor.
    if (
      VIEWS.some(({ eye }) => Math.hypot(eye[0] - spot.x, eye[2] - spot.z) < 4)
    ) {
      continue;
    }
    woods.push([at, aside, 0.95 + spread(37.719) * 0.7]);
  }
  woods.push([18.6, 8.4, 1.5]);
  const shades: Array<{ wood: THREE.InstancedMesh; own: typeof woods }> = [];
  for (const [shade, color] of ["#6a9a48", "#86a04a", "#4f8a4c"].entries()) {
    const own = woods.filter((_, index) => index % 3 === shade);
    const wood = new THREE.InstancedMesh(
      keep(oak(color, shade * 7)),
      leafy,
      own.length
    );
    wood.castShadow = wood.receiveShadow = true;
    wood.frustumCulled = false;
    scene.add(wood);
    shades.push({ wood, own });
    await breathe();
  }
  const dummy = new THREE.Object3D();
  const plant = (front: number) => {
    for (const { wood, own } of shades) {
      own.forEach(([at, aside, size], index) => {
        const { position, right } = along(at);
        dummy.position.copy(position).addScaledVector(right, aside);
        dummy.rotation.y = at * 3;
        const tall = size * unfold(front, at);
        // Folded away, it isn't there at all.
        dummy.scale.set(tall > 0.01 ? size : 0, tall, size);
        dummy.updateMatrix();
        wood.setMatrixAt(index, dummy.matrix);
      });
      wood.instanceMatrix.needsUpdate = true;
    }
  };

  /** Up it goes, a little too far, and back. */
  const unfold = (front: number, at: number) => {
    const share = clamp((front + 2.5 - at) / 4.5, 0, 1);
    return 1 + 2.3 * (share - 1) ** 3 + 1.3 * (share - 1) ** 2;
  };

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  const LAST = VIEWS.length - 1;
  let progressTo = 0;
  let progress = 0;
  let laid = -1;
  let carted = -1;
  let cracked = 0;
  let flipped = 0;
  /** How far the cart is from the shop, back to the mill. */
  let hauled = 0;
  let pulled = -1;
  let phase: Phase = "open";
  let pointer = { x: 0, y: 0 };
  const glance = { x: 0, y: 0 };
  let visible = true;
  let running = false;
  let ready = false;
  let gone = false;

  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();
  const other = new THREE.Vector3();
  const ease = (share: number) => smoothstep(share, 0, 1);

  const aim = () => {
    const part = Math.min(Math.floor(progress), LAST - 1);
    const share = ease(progress - part);
    const from = VIEWS[part]!;
    const to = VIEWS[part + 1]!;
    const { clientWidth: width, clientHeight: height } = canvas;
    const small = width < 1024;
    const seen = ({ eye, look, narrow }: (typeof VIEWS)[number]) =>
      small
        ? { eye: narrow.eye ?? eye, look: narrow.look ?? look }
        : { eye, look };
    eye.set(...seen(from).eye).lerp(other.set(...seen(to).eye), share);
    look.set(...seen(from).look).lerp(other.set(...seen(to).look), share);
    // The model is looked around, as far as a head would move.
    eye.x += glance.x * 0.45;
    eye.y += glance.y * 0.2;

    const angle = small
      ? lerp(from.narrow.angle, to.narrow.angle, share)
      : lerp(from.angle, to.angle, share);
    camera.fov = angle;
    camera.aspect = width / height;
    camera.position.copy(eye);
    camera.lookAt(look);
    sky.group.position.copy(eye);
    const wide = small ? 0 : lerp(from.wide, to.wide, share);
    // On a short phone, the printer makes room for the headline.
    const text = (width < 360 ? 550 : 475) / height;
    const pushed = part === 0 ? 2 * Math.max(text - 0.57, 0) * (1 - share) : 0;
    const low = small
      ? lerp(from.narrow.low, to.narrow.low, share) + pushed
      : 0;
    camera.setViewOffset(
      width,
      height,
      (-wide * width) / 2,
      (-low * height) / 2,
      width,
      height
    );

    // The light follows in strides, so that the shadows needn't be redrawn for
    // every step of the camera.
    const reach = 17;
    const x = Math.round(look.x / 4) * 4;
    const z = Math.round(look.z / 4) * 4;
    if (sun.target.position.x === x && sun.target.position.z === z) return;
    renderer.shadowMap.needsUpdate = true;
    sun.target.position.set(x, 0, z);
    sun.position.set(x - 15, 8.5, z + 13);
    Object.assign(sun.shadow.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: 1,
      far: 52
    });
    sun.shadow.camera.updateProjectionMatrix();
  };

  const setHour = () => {
    const stop = Math.min(Math.floor(progress), LAST - 1);
    const time = lerp(
      VIEWS[stop]!.time,
      VIEWS[stop + 1]!.time,
      progress - stop
    );
    const part = Math.min(Math.floor(time), HOURS.length - 2);
    const share = time - part;
    const from = HOURS[part]!;
    const to = HOURS[part + 1]!;
    // The wind turns back with the clock.
    sky.set(from, to, share, 0.075 + progress * 0.008);
    sun.color.lerpColors(from.key, to.key, share);
    sun.intensity = lerp(from.strength.key, to.strength.key, share);
    rim.color.lerpColors(from.low, to.low, share);
    air.color.lerpColors(from.air, to.air, share);
    air.groundColor.lerpColors(from.earth, to.earth, share);
    air.intensity = lerp(from.strength.air, to.strength.air, share);
    // From up there one looks through less of it.
    haze.hazeThin.value = lerp(
      1,
      0.5,
      smoothstep(1 - Math.abs(progress - STOP.above), 0.2, 1)
    );
    haze.hazeCool.value.lerpColors(from.middle, to.middle, share);
    haze.hazeWarm.value.lerpColors(from.mist, to.mist, share);
    const lamps = lerp(from.lamps, to.lamps, share);
    lamp.color.set("#2b4a44").lerp(WARM, lamps);
    glow.set(laid, progress * 1.2, canvas.height, haze.hazeCool.value, lamps);
  };

  /** Moves everything along. Returns whether it has arrived. */
  const advance = (delta: number) => {
    let rests = true;
    progress = still ? progressTo : damp(progress, progressTo, 7, delta);
    if (Math.abs(progressTo - progress) < 0.0005) progress = progressTo;
    else rests = false;

    for (const axis of ["x", "y"] as const) {
      const to = still ? 0 : pointer[axis];
      glance[axis] = damp(glance[axis], to, 4, delta);
      if (Math.abs(glance[axis] - to) < 0.002) glance[axis] = to;
      else rests = false;
    }

    // The printer drives off, and the town stands up behind it.
    const front = lerp(
      START,
      LENGTH - HANGING + 0.3,
      smoothstep(progress, 0.06, 1.02)
    );
    if (front !== laid) {
      laid = front;
      renderer.shadowMap.needsUpdate = true;
      for (const part of parts) lay(part, front);
      const { position, ahead } = along(front);
      const spot = machine.group.position;
      spot.copy(position).addScaledVector(ahead, 1.5);
      machine.group.rotation.y = -Math.atan2(ahead.x, -ahead.z);
      machine.roll(front - START);
      for (const { at, fold } of pops) fold(unfold(front, at));
      plant(front);
    }

    const yours = progress > STOP.yours - 0.5;
    /** Goes there by itself, and takes its time. */
    const toward = (from: number, to: number, seconds: number) => {
      if (still) return to;
      const step = delta / seconds;
      return from < to ? Math.min(from + step, to) : Math.max(from - step, to);
    };

    // Scrolling back in time takes the cart back to the mill. In the end, the
    // visitor sends it.
    const sent = yours
      ? Number(!["deployed", "failing", "open"].includes(phase))
      : smoothstep(progress, STOP.cart + 0.12, STOP.mill - 0.06) *
        (1 - smoothstep(progress, STOP.desk + 0.1, STOP.above - 0.1));
    const next = yours ? toward(hauled, sent, 2.3) : sent;
    if (next !== hauled || front !== carted) {
      hauled = next;
      carted = front;
      const at = lerp(UNLOADS, LOADS, yours ? ease(hauled) : hauled);
      const { position, ahead } = along(at);
      wagon.group.position.copy(position);
      wagon.group.rotation.y = -Math.atan2(ahead.x, -ahead.z);
      const tall = unfold(front, at);
      wagon.group.visible = tall > 0.001;
      wagon.group.scale.set(1, Math.max(tall, 0.001), 1);
      // It steps while it moves, and stands on four legs when it doesn't.
      wagon.roll(-at, Math.min(Math.min(hauled, 1 - hauled) * 12, 1));
      renderer.shadowMap.needsUpdate = true;
      if (hauled !== sent) rests = false;
    }

    // The window gives up once the visitor is there to see it.
    const breaks = yours
      ? ["failing", "open", "rolled-back"].includes(phase)
      : progress > STOP.shop - 0.28 || (progress > 1.3 && cracked > 0);
    if (cracked !== Number(breaks)) {
      cracked = toward(cracked, Number(breaks), breaks ? 1 : 0.7);
      store.crack(cracked);
      renderer.shadowMap.needsUpdate = true;
      rests = false;
    }
    const sign = Number(
      yours
        ? ["open", "rolled-back", "recovering"].includes(phase)
        : breaks && (still || cracked > 0.35)
    );
    if (flipped !== sign) {
      flipped = toward(flipped, sign, 0.45);
      store.flip(ease(flipped));
      renderer.shadowMap.needsUpdate = true;
      rests = false;
    }

    const length =
      smoothstep(progress, STOP.desk + 0.35, STOP.above - 0.03) *
      (1 - smoothstep(progress, STOP.above + 0.2, STOP.above + 0.5));
    if (length !== pulled) {
      pulled = length;
      thread.pull(length);
      renderer.shadowMap.needsUpdate = true;
    }
    // The mill turns with the scrollbar, and when something is delivered.
    works.spin.rotation.z = -progress * 2.1 - hauled * 2.4;
    closed.head.rotation.y = glance.x * 0.9 + 0.25;
    closed.head.rotation.x = -glance.y * 0.25;

    setHour();
    aim();
    return rests;
  };

  const draw = () => {
    if (!canvas.width || !canvas.height) return;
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
    if (advance(Math.min(timer.getDelta(), 0.1))) {
      running = false;
      renderer.setAnimationLoop(null);
    }
    draw();
  };
  function wake() {
    if (!visible || gone) return;
    if (still) {
      advance(0);
      draw();
    } else if (!running) {
      running = true;
      timer.reset();
      renderer.setAnimationLoop(frame);
    }
  }

  // Everything is drawn once before it is needed, or the first scroll would
  // have to wait for it.
  renderer.setSize(canvas.clientWidth || 1, canvas.clientHeight || 1, false);
  for (const { at, fold } of pops) fold(unfold(LENGTH + at, at));
  plant(LENGTH * 2);
  store.crack(0.5);
  aim();
  await hangPictures(renderer, scene);
  await Promise.all([
    renderer.compileAsync(scene, camera),
    prepareShadows(renderer, scene, camera)
  ]);
  if (!still) renderer.render(scene, camera);
  store.crack(0);

  const size = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    if (ready) {
      advance(0);
      draw();
    }
    wake();
  });
  size.observe(canvas);

  return {
    setPhase: (next) => {
      phase = next;
      wake();
    },
    setProgress: (next) => {
      progressTo = clamp(next, 0, LAST);
      wake();
    },
    setPointer: (next) => {
      pointer = next ?? { x: 0, y: 0 };
      if (!still) wake();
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
      renderer.setAnimationLoop(null);
      size.disconnect();
      timer.dispose();
      for (const { mesh } of parts) mesh.geometry.dispose();
      for (const { wood } of shades) wood.dispose();
      for (const item of disposables) item.dispose();
      sun.dispose();
      air.dispose();
      renderer.dispose();
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
