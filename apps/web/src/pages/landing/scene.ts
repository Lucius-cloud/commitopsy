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
import { seeded } from "../../stage/random";
import { createSpace, STARS } from "../../stage/space";

/*
 * The product's own drawing, at full size. Time runs into the distance.
 * Every tick on the ground is a health check, and the trail is evidence. It is
 * dashed where only a commit matches, and it stops before the failure.
 *
 * It opens on an excuse. The trail arrives as a comet and wipes it out letter
 * by letter, and what the evidence says pops up in its place.
 */

const SPACING = 60;
const DISTANCE = 22;
const VIEW_ANGLE = 35;
const EYE = 6.4;
/** Lower than the words, which lifts them above the caption. */
const GAZE = 1.7;
const DEPTH = 0.24;
const LEADING = 0.98;

/** Seconds into an exchange when the comet reaches the excuse. */
const HIT = 2.2;
/** Time for one letter to go, and from the first going to the last. */
const ERASE = 0.24;
const ERASE_SPREAD = 0.5;
/** Time for one letter to appear, and from the first appearing to the last. */
const POP = 0.5;
const POP_SPREAD = 0.75;
/** Seconds the dust of a letter hangs around, and specks per letter. */
const DUST = 1.3;
const SPECKS = 18;
/** A lone exchange stops drawing once everything has settled. */
const SETTLED = 5;

const { clamp, damp, smoothstep } = THREE.MathUtils;
const easeOut = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 4;
/** Grows past its size, then settles. */
const pop = (t: number) => {
  const left = 1 - clamp(t, 0, 1);
  return 1 - left ** 3 * (1 + 3.6 * (left - 1));
};
/** Swells for a moment, then is gone. */
const vanish = (t: number) =>
  t < 0.3 ? 1 + (t / 0.3) * 0.14 : 1.14 * (1 - ((t - 0.3) / 0.7) ** 2);
const stationZ = (index: number) => -index * SPACING;

interface Letter {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  width: number;
  /** -1 to 1 from the middle of the words, for erasing and parting. */
  side: number;
  /** 0 to 1 in reading order. */
  order: number;
}

interface Station {
  group: THREE.Group;
  letters: Letter[];
  width: number;
  height: number;
  /** The size of the letters when last drawn. */
  shown: number;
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

  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 0.1, 140);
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
  const space = createSpace({
    distance: 96,
    radius: 21,
    surface,
    ink,
    light: horizonColor,
    scale: renderer.getPixelRatio(),
    ...(alone ? {} : { dust: { from: 12, to: failure - 60, parent: scene } })
  });
  // Only its edge clears the horizon, behind the right half of the words.
  space.planet.position.set(17, -7, 0);
  camera.layers.enable(STARS);
  scene.add(horizon, space.group);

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
  // The mirror copies the camera, which sees the stars.
  floor.getReflectionCamera(camera).layers.disable(STARS);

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
        placed.push({
          mesh,
          x,
          y,
          width: glyph.ha / letters.resolution,
          side: 0,
          order: 0
        });
        x +=
          (glyph.ha + (kerning[character + (line[position + 1] ?? "")] ?? 0)) /
          letters.resolution;
      });

      width = Math.max(width, x);
      placed.slice(start).forEach((letter) => {
        letter.x -= x / 2;
      });
    });

    placed.forEach((letter, position) => {
      letter.side = clamp((letter.x + 0.25) / (width / 2), -1, 1);
      letter.order = position / Math.max(placed.length - 1, 1);
    });

    group.position.z = stationZ(index);
    scene.add(group);
    // Capitals and ascenders rise about 0.7 above the top baseline.
    return {
      group,
      letters: placed,
      width,
      height: (lines.length - 1) * LEADING + lift + 0.7,
      shown: 0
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

  const comet = new THREE.Group();
  nodes.forEach(({ geometry, material }, halo) => {
    const part = new THREE.Mesh(geometry, material);
    part.scale.setScalar(halo ? 1.15 : 0.62);
    comet.add(part);
  });
  scene.add(comet);

  /** What is left of each letter as it goes, carried along by the comet. */
  const dustMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uInk: { value: ink },
      uLight: { value: trailLight },
      uSince: { value: 0 },
      uScale: { value: renderer.getPixelRatio() }
    },
    vertexShader: /* glsl */ `
attribute vec3 aSpeed;
attribute vec2 aStart;
uniform float uSince;
uniform float uScale;
varying float vShine;
varying float vHue;
void main() {
  float t = (uSince - aStart.x) / ${DUST.toFixed(1)};
  float alive = step(0.0, t) * step(t, 1.0);
  // Quick at first, then drifting.
  vec3 place = position + aSpeed * (1.0 - pow(1.0 - clamp(t, 0.0, 1.0), 2.5));
  vec4 view = modelViewMatrix * vec4(place, 1.0);
  vShine = alive * pow(1.0 - clamp(t, 0.0, 1.0), 1.6);
  vHue = aStart.y;
  gl_PointSize = alive * uScale * (2.0 + aStart.y * 5.0);
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uInk;
uniform vec3 uLight;
varying float vShine;
varying float vHue;
void main() {
  float shape = pow(max(1.0 - length(gl_PointCoord - 0.5) * 2.0, 0.0), 1.4);
  gl_FragColor = vec4(mix(uLight, uInk, vHue) * shape * vShine, 1.0);
  #include <colorspace_fragment>
}`
  });

  /** When the comet passes a letter, counted from the first it passes. */
  const passes = ({ side }: Letter) => ((1 - side) / 2) * ERASE_SPREAD;

  const addDust = ({ group, letters: parts }: Station) => {
    const random = seeded(parts.length);
    const around = (size: number) => (random() - 0.5) * size;
    const values = parts.flatMap((letter) =>
      Array.from({ length: SPECKS }, () => ({
        place: [
          letter.x + random() * letter.width,
          letter.y + random() * 0.6,
          random() * DEPTH
        ],
        speed: [-0.25 - random() * 0.9, around(0.8) + 0.12, around(0.9)],
        start: [passes(letter) + random() * ERASE, random()]
      }))
    );
    const geometry = new THREE.BufferGeometry()
      .setAttribute(
        "position",
        new THREE.Float32BufferAttribute(values.flatMap(({ place }) => place), 3)
      )
      .setAttribute(
        "aSpeed",
        new THREE.Float32BufferAttribute(values.flatMap(({ speed }) => speed), 3)
      )
      .setAttribute(
        "aStart",
        new THREE.Float32BufferAttribute(values.flatMap(({ start }) => start), 2)
      );
    const dust = new THREE.Points(geometry, dustMaterial);
    dust.frustumCulled = false;
    group.add(dust);
  };

  const remove = (station: Station | undefined) => {
    if (!station) return;
    scene.remove(station.group);
    // Letters share their geometry. The dust is its own.
    station.group.traverse((part) => {
      if (part instanceof THREE.Points) part.geometry.dispose();
    });
  };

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
      [...stations, opening, leaving?.station].forEach(remove);
      leaving = undefined;
      stations = words.map((entry, index) => buildStation(entry, index));
      opening = buildStation(excuse, 0, excuseFront);
      addDust(opening);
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

  /** `size` is of one letter, and `open` how far they have parted. */
  const show = (
    station: Station,
    size: (letter: Letter) => number,
    open = 0
  ) => {
    const spread = 11 / station.group.scale.x;
    station.shown = 0;

    for (const letter of station.letters) {
      const { mesh, x, y, width, side } = letter;
      const grown = Math.max(size(letter), 0);
      const direction = side < 0 ? -1 : 1;

      station.shown = Math.max(station.shown, Math.min(grown, 1));
      mesh.visible = grown > 0.01;
      // From its middle, not the corner it is drawn from.
      mesh.scale.setScalar(Math.max(grown, 0.01));
      mesh.rotation.y = -direction * open * 0.9;
      mesh.position.set(
        x + ((1 - grown) * width) / 2 + (side * 0.7 + direction) * open * spread,
        y + (1 - grown) * 0.3,
        0
      );
    }
  };

  const pose = (since: number) => {
    const z = stationZ(progress ?? 0) + DISTANCE;
    const struck = since - HIT;

    camera.position.set(eased.x * 1.6, EYE - eased.y * 0.7, z);
    camera.lookAt(eased.x * 0.3, GAZE, z - DISTANCE);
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
    space.group.position.set(eased.x * 1.6, 1, z - 96);

    stations.forEach((station, index) => {
      const { group } = station;
      const away = z - group.position.z;
      group.visible = away > 0.5 && away < 84;
      if (!group.visible) return;

      show(
        station,
        index === 0
          ? ({ order }) => pop((struck - 0.45 - order * POP_SPREAD) / POP)
          : ({ order }) => pop((62 - away - order * 16) / 14),
        // Part to let the viewer through.
        smoothstep(DISTANCE - 1 - away, 0, 17) ** 1.4
      );
    });

    // The comet comes from the right, like a finger on the backspace key.
    const erased = (start: number) => (letter: Letter) =>
      vanish(clamp((since - start - passes(letter)) / ERASE, 0, 1));

    dustMaterial.uniforms.uSince!.value = struck;
    if (opening) {
      const delay = leaving ? 0.6 : 0.15;
      const gone = erased(HIT);
      opening.group.visible = struck < ERASE_SPREAD + ERASE + DUST;
      show(opening, (letter) =>
        struck > 0
          ? gone(letter)
          : pop((since - delay - letter.order * POP_SPREAD) / POP)
      );
    }
    if (leaving) {
      const { station, from } = leaving;
      const gone = erased(0);
      show(station, (letter) => from * gone(letter));
      if (since > 1) {
        remove(station);
        leaving = undefined;
      }
    }

    const tip = clamp(trailUniforms.uDrawn.value, 0, 1);
    comet.visible = tip > 0.004;
    curve.getPointAt(tip, comet.position);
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

    space.setTime(alone ? 0 : seconds);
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

      [leaving?.station, down].forEach(remove);
      leaving = up && { station: up, from: up.shown };
      words = [next.reply, ...words.slice(1)];
      excuse = next.excuse;
      stations[0] = buildStation(next.reply, 0);
      opening = buildStation(next.excuse, 0, excuseFront);
      addDust(opening);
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
      [opening, leaving?.station].forEach(remove);
      dustMaterial.dispose();
      space.dispose();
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
