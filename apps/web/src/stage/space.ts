import * as THREE from "three";

import { seeded } from "./random";

/*
 * What is behind everything: stars, and a planet the light only grazes.
 * Kept dim, so the words and the records stay the brightest things.
 */

const starMaterial = (ink: THREE.Color, light: THREE.Color, drift: boolean) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uInk: { value: ink },
      uLight: { value: light },
      uTime: { value: 0 },
      uScale: { value: 1 },
      uQuiet: { value: 0 }
    },
    vertexShader: /* glsl */ `
attribute vec2 aSeed;
uniform float uTime;
uniform float uScale;
uniform float uQuiet;
varying float vShine;
varying float vHue;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  float twinkle = 0.78 + 0.22 * sin(uTime * (0.4 + aSeed.x) + aSeed.y * 40.0);
  // Few are bright, as in a real sky.
  float bright = pow(aSeed.x, 5.0);
  vHue = aSeed.y;
  ${
    drift
      ? `float away = -view.z;
  vShine = (0.08 + bright * 0.4) * twinkle * smoothstep(1.0, 8.0, away) * (1.0 - smoothstep(30.0, 70.0, away));
  gl_PointSize = uScale * (0.6 + bright) * 40.0 / max(away, 1.0);`
      : `vShine = (0.16 + bright * 0.84) * twinkle;
  gl_PointSize = uScale * (1.5 + bright * 3.2);`
  }
  gl_Position = projectionMatrix * view;
  // Next to small text, a star looks like a full stop.
  float aside = smoothstep(0.0, 0.3, gl_Position.x / gl_Position.w);
  vShine *= mix(1.0, 0.14 + 0.86 * aside, uQuiet);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uInk;
uniform vec3 uLight;
varying float vShine;
varying float vHue;
void main() {
  float shape = pow(max(1.0 - length(gl_PointCoord - 0.5) * 2.0, 0.0), 1.6);
  gl_FragColor = vec4(mix(uInk, uLight, step(0.7, vHue) * 0.7) * shape * vShine, 1.0);
  #include <colorspace_fragment>
}`
  });

/** How much wider than the planet its drawing is, to leave room for its air. */
const AIR = 1.3;

/** A dark disc that hides the stars, lit along one edge from far behind. */
const planetMaterial = (surface: THREE.Color, light: THREE.Color) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    uniforms: { uSurface: { value: surface }, uLight: { value: light } },
    vertexShader: /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = (uv * 2.0 - 1.0) * ${AIR.toFixed(2)};
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSurface;
uniform vec3 uLight;
varying vec2 vAt;
void main() {
  float r = length(vAt);
  float sun = smoothstep(-0.25, 1.0, dot(vAt / max(r, 0.001), normalize(vec2(-0.45, 0.9))));
  float soft = fwidth(r);
  float body = 1.0 - smoothstep(1.0 - soft, 1.0, r);

  float rim = pow(min(r, 1.0), 46.0) * 0.9 + pow(min(r, 1.0), 9.0) * 0.07;
  vec3 ground = uSurface * 0.55 + mix(uLight, vec3(1.0), rim * 0.35) * rim * sun;
  float edge = 1.0 - smoothstep(${(AIR - 0.14).toFixed(2)}, ${AIR.toFixed(2)}, r);
  vec3 air = uLight * exp(-max(r - 1.0, 0.0) * 26.0) * 0.32 * sun * sun * edge;

  gl_FragColor = vec4(mix(air, ground, body), 1.0);
  #include <colorspace_fragment>
  gl_FragColor.a = body;
}`
  });

function scatter(
  count: number,
  seed: number,
  place: (random: () => number) => [number, number, number]
) {
  const random = seeded(seed);
  const places = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 2);

  for (let index = 0; index < count; index++) {
    places.set(place(random), index * 3);
    seeds.set([random(), random()], index * 2);
  }
  return new THREE.BufferGeometry()
    .setAttribute("position", new THREE.BufferAttribute(places, 3))
    .setAttribute("aSeed", new THREE.BufferAttribute(seeds, 2));
}

/** The layer a camera has to turn on to see stars. Mirrors don’t. */
export const STARS = 1;

export interface Space {
  /** Keep it level with the horizon, `distance` in front of the camera. */
  group: THREE.Group;
  planet: THREE.Group;
  setTime(seconds: number): void;
  /** Dims the stars on the left, where a page has its text. */
  setQuiet(quiet: boolean): void;
  dispose(): void;
}

/** `light` is read on every draw, so changing it changes the planet too. */
export function createSpace({
  distance,
  radius,
  surface,
  ink,
  light,
  scale,
  dust
}: {
  distance: number;
  /** Of the planet. */
  radius: number;
  surface: THREE.Color;
  ink: THREE.Color;
  light: THREE.Color;
  /** Device pixels per CSS pixel. */
  scale: number;
  /** How far specks float towards the end of a journey, if there is one. */
  dust?: { from: number; to: number; parent: THREE.Object3D };
}): Space {
  const group = new THREE.Group();
  const planet = new THREE.Group();
  const far = starMaterial(ink, light, false);
  const near = starMaterial(ink, light, true);
  far.uniforms.uScale!.value = scale;
  near.uniforms.uScale!.value = scale;

  const stars = new THREE.Points(
    scatter(1100, 7, (random) => {
      const x = (random() * 2 - 1) * 0.95;
      // Half of them gather in a band, like the Milky Way seen from inside.
      const loose = random() < 0.5;
      const y = loose
        ? random() * 0.5
        : 0.13 + x * 0.16 + (random() + random() + random() - 1.5) * 0.1;
      return [x * distance, y * distance, 0];
    }),
    far
  );
  stars.frustumCulled = false;
  // Not on the floor, where blurred stars look like rain.
  stars.layers.set(STARS);
  group.add(stars, planet);

  const disc = new THREE.PlaneGeometry(radius * 2 * AIR, radius * 2 * AIR);
  const ground = planetMaterial(surface, light);
  const face = new THREE.Mesh(disc, ground);
  // Nothing here writes depth, so the order decides what covers what.
  stars.renderOrder = -3;
  face.renderOrder = -2;
  planet.add(face);

  let specks: THREE.Points | undefined;
  if (dust) {
    const { from, to } = dust;
    specks = new THREE.Points(
      scatter(Math.round((from - to) * 1.3), 11, (random) => [
        (random() * 2 - 1) * 26,
        0.6 + random() * 13,
        from + (to - from) * random()
      ]),
      near
    );
    specks.frustumCulled = false;
    specks.layers.set(STARS);
    dust.parent.add(specks);
  }

  return {
    group,
    planet,
    setTime: (seconds) => {
      far.uniforms.uTime!.value = seconds;
      near.uniforms.uTime!.value = seconds;
    },
    setQuiet: (quiet) => {
      far.uniforms.uQuiet!.value = quiet ? 1 : 0;
    },
    dispose: () => {
      [stars.geometry, specks?.geometry, disc].forEach((geometry) =>
        geometry?.dispose()
      );
      [far, near, ground].forEach((material) => material.dispose());
    }
  };
}
