import * as THREE from "three";

import type { Spot } from "./card";

/*
 * What isn't solid: smoke above the chimneys and light around the lanterns.
 * Smoke rises as far as the visitor has scrolled, so it rests when they do.
 */

/** Something at a place along the road, which is there once it is reached. */
export interface Source {
  spot: THREE.Vector3;
  at: number;
}

const PUFFS = 13;
const ASH = new THREE.Color("#c9c1ad");

const vertex = /* glsl */ `
  attribute float at;
  attribute float phase;
  uniform float front, drift, tall;
  varying float vFade;
  void main() {
    vec3 spot = position;
    float there = smoothstep(at - 1.0, at + 2.5, front);
    #ifdef SMOKE
      float life = fract(phase + drift);
      float bend = phase * 40.0;
      spot.y += life * 2.9;
      spot.x += life * life * 1.5 + sin(life * 5.0 + bend) * 0.16 * life;
      spot.z += sin(life * 4.0 + bend * 2.0) * 0.14 * life;
      float size = 0.34 + life * 1.25;
      vFade = smoothstep(0.0, 0.1, life) * pow(1.0 - life, 1.4) * 0.34 * there;
    #else
      float size = phase;
      vFade = there;
    #endif
    vec4 seen = modelViewMatrix * vec4(spot, 1.0);
    gl_Position = projectionMatrix * seen;
    gl_PointSize = min(size * projectionMatrix[1][1] * tall * 0.5 / -seen.z, 300.0);
  }`;

const fragment = /* glsl */ `
  uniform vec3 color;
  uniform float strength;
  varying float vFade;
  void main() {
    float away = length(gl_PointCoord - 0.5) * 2.0;
    #ifdef SMOKE
      float light = smoothstep(1.0, 0.0, away);
    #else
      float light = pow(max(1.0 - away, 0.0), 2.4);
    #endif
    gl_FragColor = vec4(color, light * vFade * strength);
    #include <colorspace_fragment>
  }`;

export function createGlow(
  chimneys: Source[],
  lights: Array<Source & { size: number }>,
  keep: <Item extends { dispose(): void }>(item: Item) => Item
) {
  const shared = {
    front: { value: 0 },
    drift: { value: 0 },
    tall: { value: 1 }
  };
  const cloud = (
    spots: THREE.Vector3[],
    at: number[],
    phase: number[],
    smoke: boolean
  ) => {
    const geometry = keep(new THREE.BufferGeometry().setFromPoints(spots));
    geometry.setAttribute("at", new THREE.Float32BufferAttribute(at, 1));
    geometry.setAttribute("phase", new THREE.Float32BufferAttribute(phase, 1));
    const material = keep(
      new THREE.ShaderMaterial({
        defines: smoke ? { SMOKE: "" } : {},
        uniforms: {
          ...shared,
          color: { value: new THREE.Color("#ffb95e") },
          strength: { value: 1 }
        },
        vertexShader: vertex,
        fragmentShader: fragment,
        transparent: true,
        depthWrite: false,
        blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending
      })
    );
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    return points;
  };
  const puffs = chimneys.flatMap((source) =>
    Array.from({ length: PUFFS }, (_, index) => ({ ...source, index }))
  );
  const smoke = cloud(
    puffs.map(({ spot }) => spot),
    puffs.map(({ at }) => at),
    puffs.map(({ index, at }) => (index / PUFFS + at * 0.37) % 1),
    true
  );
  const halos = cloud(
    lights.map(({ spot }) => spot),
    lights.map(({ at }) => at),
    lights.map(({ size }) => size),
    false
  );
  return {
    group: new THREE.Group().add(smoke, halos),
    set(
      front: number,
      drift: number,
      tall: number,
      air: THREE.Color,
      lamps: number
    ) {
      shared.front.value = front;
      shared.drift.value = drift;
      shared.tall.value = tall;
      smoke.material.uniforms.color!.value.copy(air).lerp(ASH, 0.55);
      halos.material.uniforms.strength!.value = Math.max(lamps - 0.2, 0) * 0.62;
      halos.visible = lamps > 0.21;
    }
  };
}

/** Turns a spot of a model into one of the world. */
export function out(object: THREE.Object3D, spot: Spot) {
  return new THREE.Vector3(...spot)
    .applyEuler(object.rotation)
    .add(object.position);
}
