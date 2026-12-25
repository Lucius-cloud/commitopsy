import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import { Font, type FontData } from "three/addons/loaders/FontLoader.js";

import type { Exchange, Words } from "./excuses";
import letters from "./letters.json";
import {
  coreMaterial,
  floorShader,
  frontMaterial,
  glowMaterial,
  horizonMaterial,
  nodeMaterial,
  type TrailUniforms
} from "../../stage/materials";

/*
 * The product's own drawing, at full size. Time runs into the distance.
 * Every tick on the ground is a health check, and the trail is evidence. It is
 * dashed where only a commit matches, and it stops before the failure.
 *
 * It opens on an excuse. The trail arrives, knocks it over, and what the
 * evidence says stands up in its place.
 */

const SPACING = 60;
const DISTANCE = 22;
const VIEW_ANGLE = 35;
const EYE = 6.4;
/** Lower than the words, which lifts them above the caption. */
const GAZE = 1.7;
const DEPTH = 0.24;
const LEADING = 0.98;

/** Seconds into an exchange when the trail reaches the excuse. */
const HIT = 2.1;
const FALL = 0.62;
/** From the first letter falling to the last. */
const FALL_SPREAD = 0.42;
/** A lone exchange stops drawing once everything has settled. */
const SETTLED = 5;

const { clamp, damp, smoothstep, lerp } = THREE.MathUtils;
const easeOut = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 4;
/** Falls with gravity, then rocks once. */
const topple = (t: number) =>
  t < 0.72
    ? (t / 0.72) ** 2
    : 1 - Math.sin(clamp((t - 0.72) / 0.28, 0, 1) * Math.PI) * 0.07;
const stationZ = (index: number) => -index * SPACING;

interface Letter {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  /** -1 to 1 from the middle of the words, for order and parting. */
  side: number;
  order: number;
}

interface Station {
  group: THREE.Group;
  letters: Letter[];
  width: number;
  height: number;
  /** How far up the words were when last drawn, from 0 to 1. */
  risen: number;
}

function createFont() {
  return new Font({
    ...letters,
    familyName: "letters",
    ascender: 0,
    descender: 0,
    underlinePosition: 0,
    underlineThickness: 0,
    boundingBox: { xMin: 0, xMax: 0, yMin: 0, yMax: 0 },
    original_font_information: {}
  } as unknown as FontData);
}

export interface Scene {
  /** 0 is the first words, 1 the second, and so on. */
  setProgress(progress: number): void;
  /** Knocks down what stands at the start, and plays another exchange. */
  play(exchange: Exchange): void;
  setPointer(x: number, y: number): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * `excuse` stands where the first words will. With a single set of words there
 * is nowhere to travel, so the failure is right behind them.
 *
 * Throws when the browser can't provide WebGL.
 */
export function createScene(
  canvas: HTMLCanvasElement,
  words: Words[],
  excuse: Words,
  onReady: () => void
): Scene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));

  const scene = new THREE.Scene();
  const style = getComputedStyle(canvas);
  const token = (name: string) =>
    new THREE.Color(style.getPropertyValue(`--${name}`).trim());
  const surface = token("surface");
  const ink = token("ink");
  const trailColor = token("trail");
  const failColor = token("fail");
  // More saturated than the tokens, which have to work as text.
  const trailLight = trailColor.clone().offsetHSL(0, 0.1, -0.1);
  const failLight = failColor.clone().offsetHSL(0, 0.1, -0.1);

  scene.fog = new THREE.Fog(surface, 26, 84);
  scene.background = surface;

  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 0.1, 120);
  const last = words.length - 1;
  const failure = stationZ(last);
  const alone = last === 0;

  // ---------------------------------------------------------------------------
  // Light for the sides of the letters: cool from above, the trail from below
  // ---------------------------------------------------------------------------

  const sky = new THREE.DirectionalLight(0xdcebe7, 2.4);
  const glow = new THREE.DirectionalLight(trailLight, 3);
  scene.add(
    sky,
    sky.target,
    glow,
    glow.target,
    new THREE.AmbientLight(0xffffff, 0.5)
  );

  const horizonColor = trailLight.clone();
  const horizon = new THREE.Mesh(
    new THREE.PlaneGeometry(190, 60),
    horizonMaterial(horizonColor)
  );
  scene.add(horizon);

  // ---------------------------------------------------------------------------
  // Ground
  // ---------------------------------------------------------------------------

  const floor = new Reflector(
    new THREE.PlaneGeometry(300, SPACING * last + 260),
    { shader: floorShader, color: surface, multisample: 0 }
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.02, failure / 2);
  scene.add(floor);

  // ---------------------------------------------------------------------------
  // Words
  // ---------------------------------------------------------------------------

  const font = createFont();
  const geometries = new Map<string, THREE.ExtrudeGeometry>();
  const front = frontMaterial(ink, trailLight);
  // Nothing backs an excuse, so no light reaches it.
  const excuseFront = new THREE.MeshBasicMaterial({
    color: ink.clone().lerp(surface, 0.16)
  });
  const failedFront = frontMaterial(ink, failLight);
  const sides = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x2a3350),
    metalness: 0.2,
    roughness: 0.42
  });
  const kerning = letters.kern as Record<string, number | undefined>;
  const glyphs = letters.glyphs as Record<string, { ha: number } | undefined>;

  const geometryOf = (character: string) => {
    let geometry = geometries.get(character);

    if (!geometry) {
      geometry = new THREE.ExtrudeGeometry(font.generateShapes(character, 1), {
        depth: DEPTH,
        curveSegments: 7,
        bevelThickness: 0.014,
        bevelSize: 0.008,
        bevelSegments: 2
      });
      geometries.set(character, geometry);
    }
    return geometry;
  };

  const buildStation = (
    { wide, tall: narrow }: Words,
    index: number,
    material: THREE.Material = index === last && !alone ? failedFront : front
  ): Station => {
    const lines = tall ? narrow : wide;
    const group = new THREE.Group();
    const placed: Letter[] = [];
    let width = 0;

    // Descenders would sink into the ground and turn a y into a v.
    const lift = /[gjpqy]/.test(lines.at(-1) ?? "") ? 0.2 : 0;

    lines.forEach((line, row) => {
      const y = (lines.length - 1 - row) * LEADING + lift;
      const start = placed.length;
      let x = 0;

      [...line].forEach((character, position) => {
        const glyph = glyphs[character];

        if (!glyph) {
          x += (letters.space / letters.resolution) * 0.8;
          return;
        }

        const mesh = new THREE.Mesh(geometryOf(character), [material, sides]);
        group.add(mesh);
        placed.push({ mesh, x, y, side: 0, order: 0 });
        x +=
          (glyph.ha + (kerning[character + (line[position + 1] ?? "")] ?? 0)) /
          letters.resolution;
      });

      width = Math.max(width, x);
      placed.slice(start).forEach((letter) => {
        letter.x -= x / 2;
      });
    });

    for (const letter of placed) {
      letter.side = clamp((letter.x + 0.25) / (width / 2), -1, 1);
      letter.order =
        (letter.side + 1) / 2 +
        ((lines.length - 1) * LEADING - letter.y) * 0.35;
    }

    group.position.z = stationZ(index);
    scene.add(group);
    // Capitals and ascenders rise about 0.7 above the top baseline.
    return {
      group,
      letters: placed,
      width,
      height: (lines.length - 1) * LEADING + lift + 0.7,
      risen: 0
    };
  };

  let tall: boolean | undefined;
  let stations: Station[] = [];
  let opening: Station | undefined;
  /** Words from the exchange before, on their way down. */
  let leaving: { station: Station; from: number } | undefined;

  // ---------------------------------------------------------------------------
  // Trail
  // ---------------------------------------------------------------------------

  const curve = new THREE.CatmullRomCurve3(
    (alone
      ? [
          [26, 0.5, 9],
          [14, 0.5, 6.4],
          [5, 0.5, 4.2],
          [-3, 0.5, 3.7],
          [-7, 0.5, 4.6]
        ]
      : [
      [15, 0.5, 17],
      [8, 0.5, 9],
      [-3, 0.5, 5.5],
      [-12, 0.5, 1],
      [-9, 0.5, -8],
      [5, 0.5, -20],
      [9, 0.5, -36],
      ...words.slice(1, last).flatMap((_, index) => {
        const z = stationZ(index + 1);
        const side = index % 2 ? -1 : 1;
        return [
          [7 * side, 0.5, z + 13],
          [0, 0.5, z + 6.5],
          [-10 * side, 0.5, z + 2],
          [-8 * side, 0.5, z - 10],
          [6 * side, 0.5, z - 28]
        ];
      }),
      [-9, 0.5, failure + 20],
      [-7, 0.5, failure + 9],
      [-2.5, 0.5, failure + 5.5]
    ]).map(([x, y, z]) => new THREE.Vector3(x, y, z))
  );

  const POINTS = 900;
  const path = curve.getSpacedPoints(POINTS);
  /** How far along the trail, from 0 to 1, a node sits. */
  const nodeAt = (index: number) => {
    const target = new THREE.Vector3(0, 0.5, stationZ(index) + 6.5);
    let best = 0;
    path.forEach((point, at) => {
      if (point.distanceToSquared(target) < path[best]!.distanceToSquared(target))
        best = at;
    });
    return best / POINTS;
  };

  const length = curve.getLength();
  const time = { value: 0 };
  const trailUniforms: TrailUniforms = {
    uDrawn: { value: 0 },
    // Only the commit is shared between these two, so the trail is dashed.
    uDashed: {
      value: alone
        ? new THREE.Vector2(2, 2)
        : new THREE.Vector2(nodeAt(1), nodeAt(2))
    },
    uDashes: { value: length / 2.4 },
    uTime: time,
    // Needs a long trail to read as movement.
    uPulse: { value: alone ? 0 : 1 }
  };

  /** A strip on the ground below the trail, for its light to fall on. */
  const createSpill = () => {
    const half = 3.4;
    const spill = new THREE.PlaneGeometry(1, 1, POINTS, 1);
    const places = spill.getAttribute("position");

    path.forEach((point, at) => {
      const before = path[Math.max(at - 1, 0)]!;
      const after = path[Math.min(at + 1, POINTS)]!;
      const x = after.x - before.x;
      const z = after.z - before.z;
      const size = Math.hypot(x, z) || 1;

      [1, -1].forEach((edge, row) => {
        places.setXYZ(
          row * (POINTS + 1) + at,
          point.x + (z / size) * half * edge,
          0.01,
          point.z - (x / size) * half * edge
        );
      });
    });
    return spill;
  };

  const trail = [
    new THREE.Mesh(
      new THREE.TubeGeometry(curve, POINTS, 0.2, 10),
      coreMaterial(trailUniforms, trailColor, surface)
    ),
    new THREE.Mesh(
      new THREE.TubeGeometry(curve, POINTS, 0.62, 12),
      glowMaterial(trailUniforms, trailLight, false)
    ),
    new THREE.Mesh(createSpill(), glowMaterial(trailUniforms, trailLight, true, alone))
  ];
  trail[2]!.material.side = THREE.DoubleSide;
  // Each spans every station, so there is nothing to gain from culling.
  trail.forEach((part) => {
    part.frustumCulled = false;
    scene.add(part);
  });

  const nodes = [false, true].map((halo) => ({
    geometry: new THREE.SphereGeometry(halo ? 1.25 : 0.55, 40, 24),
    material: nodeMaterial(halo ? trailLight : trailColor, halo)
  }));
  words.slice(1, last).forEach((_, index) => {
    for (const { geometry, material } of nodes) {
      const node = new THREE.Mesh(geometry, material);
      node.position.copy(curve.getPointAt(nodeAt(index + 1))).setY(0.6);
      scene.add(node);
    }
  });

  // ---------------------------------------------------------------------------
  // Health checks: ticks, then crosses once they fail
  // ---------------------------------------------------------------------------

  const tickPlaces: THREE.Vector3[] = [];
  const crossPlaces: THREE.Vector3[] = [];
  const nearTrail = path.filter((_, index) => index % 3 === 0);

  // Sparser right behind the words, where they have to stay easy to read.
  const step = alone ? 4.4 : 3;
  for (let z = 15; z > failure - 70; z -= step) {
    // Offset, so no row lines up into a pole in the middle of the view.
    for (let x = -15.5 * step; x <= 15.5 * step; x += step) {
      const place = new THREE.Vector3(x, 0, z);
      const failed = z < failure - 2;
      const station = Math.round(-z / SPACING);
      const offset = z - stationZ(clamp(station, 0, last));

      // Clear ground for the words and the trail, and nothing in front of them.
      if (offset > -2.5 && offset < DISTANCE && Math.abs(x) < 16) continue;
      if (nearTrail.some((point) => Math.hypot(point.x - x, point.z - z) < 1.6))
        continue;
      (failed ? crossPlaces : tickPlaces).push(place);
    }
  }

  const tickMaterial = new THREE.MeshBasicMaterial({
    color: token("line-strong").multiplyScalar(0.6)
  });
  tickMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "uniform float uTime;\nvoid main() {")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
float wave = sin(instanceMatrix[3].z * 0.11 + instanceMatrix[3].x * 0.02 + uTime * 0.9);
transformed.y *= 1.0 + 1.3 * pow(max(wave, 0.0), 10.0);`
      );
  };
  const tickGeometry = new THREE.BoxGeometry(0.09, 0.6, 0.09);
  tickGeometry.translate(0, 0.3, 0);
  const ticks = new THREE.InstancedMesh(
    tickGeometry,
    tickMaterial,
    tickPlaces.length
  );
  const matrix = new THREE.Matrix4();
  tickPlaces.forEach((place, index) =>
    ticks.setMatrixAt(index, matrix.makeTranslation(place))
  );

  const crossMaterial = new THREE.MeshBasicMaterial({ color: failColor });
  const crossGeometry = new THREE.BoxGeometry(0.13, 1.5, 0.13);
  const crosses = new THREE.InstancedMesh(
    crossGeometry,
    crossMaterial,
    crossPlaces.length * 2
  );
  const turn = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const forward = new THREE.Vector3(0, 0, 1);
  crossPlaces.forEach((place, index) => {
    [-1, 1].forEach((lean, arm) => {
      turn.setFromAxisAngle(forward, (lean * Math.PI) / 4);
      crosses.setMatrixAt(
        index * 2 + arm,
        matrix.compose(place.clone().setY(0.6), turn, scale)
      );
    });
  });
  scene.add(ticks, crosses);

  // ---------------------------------------------------------------------------
  // Size
  // ---------------------------------------------------------------------------

  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;

    renderer.setSize(width, height, false);
    // The reflection is blurred, so half the detail is plenty.
    floor
      .getRenderTarget()
      .setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    const isTall = camera.aspect < 0.9;
    if (isTall !== tall) {
      tall = isTall;
      [...stations, opening, leaving?.station].forEach(
        (station) => station && scene.remove(station.group)
      );
      leaving = undefined;
      stations = words.map((entry, index) => buildStation(entry, index));
      opening = buildStation(excuse, 0, excuseFront);
    }
    [...stations, opening, leaving?.station].forEach(fit);
  };

  function fit(station: Station | undefined) {
    if (!station) return;
    const viewHeight =
      2 * DISTANCE * Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2));

    station.group.scale.setScalar(
      Math.min(
        (viewHeight * camera.aspect * 0.9) / station.width,
        (viewHeight * 0.52) / station.height
      )
    );
  }

  // ---------------------------------------------------------------------------
  // Motion
  // ---------------------------------------------------------------------------

  let target = 0;
  let progress: number | undefined;
  /** When the current exchange began. */
  let began = 0;
  let drawn = 0;
  /** The trail of the exchange before, which draws back first. */
  let held = 0;
  /** 1 while the failure goes unexplained, for a scene with nothing else. */
  let unease = 1;
  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0 };

  /** Rests at each set of words, then travels. */
  const travel = (value: number) => {
    const whole = Math.floor(value);
    return whole + smoothstep(value - whole, 0.1, 0.94);
  };

  /** `rise` and `fall` go from 0 to 1 for a letter's place in the order. */
  const stand = (
    station: Station,
    rise: (letter: Letter) => number,
    fall: (letter: Letter) => number,
    open = 0
  ) => {
    const spread = 11 / station.group.scale.x;
    let highest = 0;

    for (const letter of station.letters) {
      const { mesh, x, y, side, order } = letter;
      const fallen = topple(clamp(fall(letter), 0, 1));
      const risen = rise(letter) * (1 - fallen);
      const direction = side < 0 ? -1 : 1;
      // Down flat, then through the floor.
      const sunk = smoothstep(fall(letter), 1.15, 1.9);
      const twist = Math.sin(x * 12.9 + order * 78.2) * fallen;

      highest = Math.max(highest, risen);
      mesh.rotation.set(
        (risen - 1) * (Math.PI / 2),
        -direction * open * 0.9,
        twist * 0.35
      );
      mesh.position.set(
        x + (side * 0.7 + direction) * open * spread + twist * 0.12,
        lerp(0, y, risen) - sunk * 0.5,
        -fallen * (0.25 + y * 0.5)
      );
      mesh.visible = sunk < 1 && (risen > 0.002 || fallen > 0);
    }
    station.risen = highest;
  };

  const pose = (since: number) => {
    const z = stationZ(progress ?? 0) + DISTANCE;
    // Felt as the trail lands.
    const struck = since - HIT;
    const jolt =
      struck > 0 && struck < 0.6
        ? Math.sin(struck * 42) * Math.exp(-struck * 9) * 0.12
        : 0;

    camera.position.set(eased.x * 1.6, EYE - eased.y * 0.7 + jolt, z);
    camera.lookAt(eased.x * 0.3, GAZE + jolt * 0.6, z - DISTANCE);
    sky.target.position.set(0, 0, z - DISTANCE);
    sky.position.set(-7, 14, z - DISTANCE + 3);
    glow.target.position.set(0, 1, z - DISTANCE);
    glow.position.set(9, -5, z - DISTANCE + 5);

    // The horizon turns red as the failure comes closer.
    const danger = alone
      ? unease
      : smoothstep(progress ?? 0, last - 1.15, last - 0.1);
    horizonColor.lerpColors(trailLight, failLight, danger);
    // Still on record once explained, but no longer the loudest thing.
    if (alone)
      crossMaterial.color.lerpColors(surface, failColor, 0.3 + unease * 0.4);
    glow.color.copy(horizonColor);
    horizon.position.set(eased.x * 1.6, 1.6, z - 62);

    stations.forEach((station, index) => {
      const { group } = station;
      const away = z - group.position.z;
      group.visible = away > 0.5 && away < 84;
      if (!group.visible) return;

      stand(
        station,
        index === 0
          ? ({ order }) => easeOut((struck - 0.5 - order * 0.4) / 1.05)
          : ({ order }) => easeOut((66 - away - order * 14) / 24),
        () => 0,
        // Part to let the viewer through.
        smoothstep(DISTANCE - 1 - away, 0, 17) ** 1.4
      );
    });

    // The trail comes from the right, so that side goes down first.
    const goesDown = (start: number) => (letter: Letter) =>
      (since - start - ((1 - letter.side) / 2) * FALL_SPREAD) / FALL;

    if (opening) {
      const delay = leaving ? 0.5 : 0.1;
      opening.group.visible = struck < 2;
      stand(
        opening,
        ({ order }) => easeOut((since - delay - order * 0.3) / 0.85),
        goesDown(HIT)
      );
    }
    if (leaving) {
      const { station, from } = leaving;
      stand(station, () => from, goesDown(0));
      if (since > 2) {
        scene.remove(station.group);
        leaving = undefined;
      }
    }
  };

  const timer = new THREE.Timer();
  timer.connect(document);
  let ready = false;

  const frame = () => {
    timer.update();
    const delta = Math.min(timer.getDelta(), 0.1);
    const seconds = time.value + delta;
    time.value = seconds;

    // Start where the page is, for example after a reload further down.
    progress =
      progress === undefined
        ? travel(target)
        : damp(progress, travel(target), 7, delta);
    eased.x = damp(eased.x, pointer.x, 3, delta);
    eased.y = damp(eased.y, pointer.y, 3, delta);

    // Nobody who has scrolled on should wait for the opening.
    if (progress > 0.25 && seconds - began < HIT) began = seconds - 100;
    const since = seconds - began;

    // The trail draws itself in, then stays just ahead of the viewer.
    const arrived = alone ? 1 : clamp((progress + 0.5) / last, 0, 1);
    drawn = Math.max(
      arrived * 1.12 * easeOut((since - HIT + 0.12) / (alone ? 1.5 : 2.2)),
      drawn
    );
    trailUniforms.uDrawn.value =
      since < HIT - 0.12 ? held * (1 - easeOut(since / 0.7)) : drawn;
    unease = damp(unease, since < HIT ? 1 : 0.12, since < HIT ? 5 : 2.4, delta);

    pose(since);
    renderer.render(scene, camera);

    if (!ready) {
      ready = true;
      onReady();
    }
    if (
      alone &&
      since > SETTLED &&
      Math.hypot(eased.x - pointer.x, eased.y - pointer.y) < 0.002
    )
      renderer.setAnimationLoop(null);
  };

  let shown = true;
  const wake = () => renderer.setAnimationLoop(shown ? frame : null);

  resize();
  const observer = new ResizeObserver(() => {
    resize();
    wake();
  });
  observer.observe(canvas);
  wake();

  return {
    setProgress: (value) => {
      target = clamp(value, 0, last);
    },
    play: (next) => {
      const replied = time.value - began > HIT + 0.5;
      const [reply] = stations;
      const [up, down] = replied ? [reply, opening] : [opening, reply];

      [leaving?.station, down].forEach(
        (station) => station && scene.remove(station.group)
      );
      leaving = up && { station: up, from: up.risen };
      words = [next.reply, ...words.slice(1)];
      excuse = next.excuse;
      stations[0] = buildStation(next.reply, 0);
      opening = buildStation(next.excuse, 0, excuseFront);
      fit(stations[0]);
      fit(opening);
      held = trailUniforms.uDrawn.value;
      drawn = 0;
      began = time.value;
      wake();
    },
    setPointer: (x, y) => {
      pointer.x = x;
      pointer.y = y;
      wake();
    },
    setVisible: (visible) => {
      shown = visible;
      wake();
    },
    dispose: () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      timer.dispose();
      ticks.dispose();
      crosses.dispose();
      floor.dispose();
      geometries.forEach((geometry) => geometry.dispose());
      [front, excuseFront, failedFront, sides].forEach((material) => material.dispose());
      [floor, horizon, ...trail, ...nodes].forEach(({ geometry }) =>
        geometry.dispose()
      );
      [horizon, ...trail, ...nodes].forEach(({ material }) =>
        material.dispose()
      );
      [ticks, crosses].forEach(({ geometry, material }) => {
        geometry.dispose();
        material.dispose();
      });
      renderer.dispose();
      // As on the stage: React reuses a canvas that is still there.
      if (!canvas.isConnected) renderer.forceContextLoss();
    }
  };
}
