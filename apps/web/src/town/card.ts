import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/*
 * The town is a model made of card. Every sheet has a colour on its faces and
 * shows its pale core where it was cut, which is what makes it look like card.
 */

export type Spot = readonly [number, number, number];

export const CORE = "#fbf8ef";
/** How thick a sheet of card is. */
export const SHEET = 0.07;

interface Place {
  at?: Spot;
  turn?: Spot;
  /** The colour of the cut edges. */
  edge?: string;
}

const tint = new THREE.Color();

/** A flat shape, cut out of card. It stands on its own plane, facing +z. */
export function cutOut(
  shape: THREE.Shape,
  color: string,
  { at = [0, 0, 0], turn = [0, 0, 0], edge = CORE }: Place = {},
  thick = SHEET
) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thick,
    bevelEnabled: false,
    curveSegments: 20
  });
  const colors = new Float32Array(geometry.attributes.position!.count * 3);
  for (const { start, count, materialIndex } of geometry.groups) {
    tint.set(materialIndex === 0 ? color : edge);
    for (let index = start; index < start + count; index += 1) {
      tint.toArray(colors, index * 3);
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.deleteAttribute("uv");
  geometry.clearGroups();
  return place(geometry, at, turn);
}

/** Any other shape, in one colour. */
export function solid(
  geometry: THREE.BufferGeometry,
  color: string,
  { at = [0, 0, 0], turn = [0, 0, 0] }: Place = {}
) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  const colors = new Float32Array(flat.attributes.position!.count * 3);
  tint.set(color);
  for (let index = 0; index < colors.length; index += 3) {
    tint.toArray(colors, index);
  }
  flat.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  flat.deleteAttribute("uv");
  flat.clearGroups();
  return place(flat, at, turn);
}

function place(geometry: THREE.BufferGeometry, at: Spot, turn: Spot) {
  return geometry.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(...at),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)),
      new THREE.Vector3(1, 1, 1)
    )
  );
}

/** Glues the pieces together, so that they are drawn in one go. */
export function glue(pieces: THREE.BufferGeometry[]) {
  const glued = mergeGeometries(pieces)!;
  for (const piece of pieces) piece.dispose();
  return glued;
}

/** A rectangle, standing on its bottom edge, with holes of [x, y, w, h]. */
export function sheet(
  width: number,
  height: number,
  holes: Array<readonly [number, number, number, number]> = []
) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(width / 2, height);
  shape.lineTo(-width / 2, height);
  shape.closePath();
  for (const [x, y, w, h] of holes) {
    const hole = new THREE.Path();
    hole.moveTo(x, y);
    hole.lineTo(x, y + h);
    hole.lineTo(x + w, y + h);
    hole.lineTo(x + w, y);
    hole.closePath();
    shape.holes.push(hole);
  }
  return shape;
}

/** Card for everything, with a faint grain so that it isn't plastic. */
export function cardMaterial(
  finish: (shader: THREE.WebGLProgramParametersWithUniforms) => void,

  settings: THREE.MeshLambertMaterialParameters = {}
) {
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    ...settings
  });
  material.onBeforeCompile = (shader) => {
    finish(shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGrain;")
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
        vGrain = position;
        #ifdef USE_INSTANCING
          vGrain += instanceMatrix[3].xyz;
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        varying vec3 vGrain;
        float speck(vec3 at) {
          return fract(sin(dot(floor(at), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        }`
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        // Fibres, seen from close by only, or they would flicker far away.
        float near = 1.0 - smoothstep(6.0, 22.0, vViewPosition.z);
        float fibre = speck(vGrain * vec3(38.0, 90.0, 38.0)) * 0.6
          + speck(vGrain * vec3(110.0, 24.0, 110.0)) * 0.4;
        diffuseColor.rgb *= 1.0 + (fibre - 0.5) * 0.1 * near;`
      );
  };
  return material;
}
