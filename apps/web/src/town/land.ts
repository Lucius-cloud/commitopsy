import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

import { glue, solid } from "./card";
import { fractal, hash, noise } from "./hash";
import { along } from "./road";
import { SUN_SIDE } from "./sky";

/*
 * The country around the town: fields along the road, woods, and mountains in
 * the haze. The model stands in it like a film set does.
 */

const { lerp, smoothstep } = THREE.MathUtils;

/** The middle of the road at a distance, to keep the country off it. */
const middles = Array.from({ length: 61 }, (_, index) => along(index).position);
const aside = (x: number, z: number) => {
  const index = THREE.MathUtils.clamp(Math.round(-z * 1.06), 0, 60);
  return Math.abs(x - middles[index]!.x);
};

/** Where the castle stands. */
export const ROCK = { x: -12.6, z: -68, top: 9.2 };

/** How much of the rock there is at a place, from none to all of it. */
const rockAt = (x: number, z: number) => {
  const away = Math.hypot((x - ROCK.x) * 0.82, z - ROCK.z);
  return 1 - smoothstep(away + (noise(x * 0.5, z * 0.5) - 0.5) * 2.4, 4.6, 8);
};

export function heightAt(x: number, z: number) {
  const away = aside(x, z);
  const field = smoothstep(away, 10, 34);
  let height = field * (fractal(x * 0.045 + 4, z * 0.045, 4) * 7.4 - 1.9);
  height += smoothstep(-z, 50, 66) * 1.6;
  const far = smoothstep(-z, 62, 96);
  if (far > 0) {
    // The sun goes down in the gap.
    const side = Math.atan2(x, -z) - SUN_SIDE;
    const gap = 1 - 0.72 * Math.exp(-((side / 0.2) ** 2));
    height +=
      far * gap * (3 + 27 * fractal(x * 0.021 + 7.7, z * 0.021 + 2.1, 7, true));
    height += far * 2.2 * (fractal(x * 0.19, z * 0.19 + 5, 3, true) - 0.3);
  }
  const rock = rockAt(x, z);
  if (rock > 0) {
    const rough = fractal(x * 0.33, z * 0.33, 4, true) * 2.2 * (1 - rock);
    // Only its foot. The cliffs belong to the castle.
    height = lerp(height, 1.5, rock) + rough * 0.5;
  }
  return height;
}

/** Haze lies over everything far away, and the sun shines into it. */
export const haze = {
  hazeCool: { value: new THREE.Color() },
  hazeWarm: { value: new THREE.Color() },
  /** Less than 1 where the air is clearer. */
  hazeThin: { value: 1 },
  hazeSun: {
    value: new THREE.Vector3(Math.sin(SUN_SIDE), 0, -Math.cos(SUN_SIDE))
  }
};
const HAZE = {
  head: /* glsl */ `
    uniform vec3 hazeCool, hazeWarm, hazeSun;
    uniform float hazeThin;`,
  body: /* glsl */ `
    float away = length(vViewPosition);
    vec3 ray = normalize((vec4(-vViewPosition, 0.0) * viewMatrix).xyz);
    float hazy = 1.0 - exp(-pow(away * 0.0072 * hazeThin, 1.9));
    vec3 hazeColor = mix(hazeCool, hazeWarm, pow(max(dot(ray, hazeSun), 0.0), 26.0));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor, hazy);`
};

/** Puts the haze into a material that three.js lights. */
export function inHaze(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, haze);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>${HAZE.head}`)
    .replace(
      "#include <opaque_fragment>",
      `#include <opaque_fragment>${HAZE.body}`
    );
}

/** Grass and earth from close by, which repeats without a seam. */
function turf() {
  const SIZE = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#9a9a9a";
  context.fillRect(0, 0, SIZE, SIZE);
  for (let index = 0; index < 26000; index += 1) {
    const x = hash(index, 1) * SIZE;
    const y = hash(index, 2) * SIZE;
    const long = 3 + hash(index, 3) * 9;
    const lean = (hash(index, 4) - 0.5) * 7;
    const light = 70 + hash(index, 5) * 185;
    context.strokeStyle = `rgb(${light} ${light} ${light} / 0.5)`;
    context.lineWidth = 0.8 + hash(index, 6);
    for (const [left, top] of [
      [0, 0],
      [x > SIZE - 12 ? -SIZE : 0, y > SIZE - 12 ? -SIZE : 0]
    ] as const) {
      context.beginPath();
      context.moveTo(x + left, y + top + long);
      context.lineTo(x + left + lean, y + top);
      context.stroke();
      if (!left && !top && x <= SIZE - 12 && y <= SIZE - 12) break;
    }
  }
  return canvas;
}

function patch(
  [left, right, across]: readonly [number, number, number],
  [near, far, deep]: readonly [number, number, number]
) {
  const geometry = new THREE.PlaneGeometry(1, 1, across, deep);
  const spots = geometry.attributes.position as THREE.BufferAttribute;
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  for (let index = 0; index < spots.count; index += 1) {
    const x = lerp(left, right, spots.getX(index) + 0.5);
    const z = lerp(near, far, spots.getY(index) + 0.5);
    spots.setXYZ(index, x, heightAt(x, z), z);
    uv.setXY(index, x / 4.5, z / 4.5);
  }
  geometry.computeVertexNormals();

  const normals = geometry.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(spots.count * 3);
  const color = new THREE.Color();
  const moss = new THREE.Color("#296b46");
  const dry = new THREE.Color("#4f7d48");
  const wood = new THREE.Color("#1c3f2f");
  const rock = new THREE.Color("#5d6a62");
  const snow = new THREE.Color("#d9e2dd");
  const crops = ["#a8924a", "#5f8a46", "#7d6a3a", "#3f7a48", "#8f9a4c"].map(
    (crop) => new THREE.Color(crop)
  );
  for (let index = 0; index < spots.count; index += 1) {
    const x = spots.getX(index);
    const y = spots.getY(index);
    const z = spots.getZ(index);
    const steep = 1 - normals.getY(index);
    const peaks = Math.max(smoothstep(-z, 66, 84), rockAt(x, z));
    color
      .lerpColors(
        moss,
        dry,
        smoothstep(fractal(x * 0.09, z * 0.09, 4), 0.32, 0.72)
      )
      // Fields behind the homes, each with its own crop.
      .lerp(
        crops[
          Math.floor(
            hash(
              Math.floor((x + z * 0.3 + 90) / 9),
              Math.floor((z - x * 0.2 + 200) / 7)
            ) * crops.length
          )
        ]!,
        0.75 *
          smoothstep(aside(x, z), 12, 15) *
          (1 - smoothstep(aside(x, z), 30, 40)) *
          (1 - smoothstep(-z, 48, 60))
      )
      .lerp(wood, smoothstep(y, 2, 7) * 0.9)
      // Bare rock and snow are for the mountains, not for the fields.
      .lerp(rock, peaks * smoothstep(steep * 9 + y * 0.35, 5, 8.5))
      .lerp(snow, peaks * smoothstep(y - steep * 14 + noise(x, z) * 4, 13, 17));
    color.toArray(colors, index * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Darker below than at the top, where the light reaches. */
function shaded(geometry: THREE.BufferGeometry, from: number, tall: number) {
  const spots = geometry.attributes.position!;
  const colors = geometry.attributes.color!;
  for (let index = 0; index < spots.count; index += 1) {
    const light = lerp(0.45, 1.35, (spots.getY(index) - from) / tall);
    colors.setXYZ(index, light, light, light);
  }
  return geometry;
}

/** Tufts of grass along the road, where the camera comes close. */
function meadow(keep: <Item extends { dispose(): void }>(item: Item) => Item) {
  const spots: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  for (let blade = 0; blade < 7; blade += 1) {
    const turn = hash(blade, 21) * Math.PI * 2;
    const x = (hash(blade, 22) - 0.5) * 0.22;
    const z = (hash(blade, 23) - 0.5) * 0.22;
    const tall = 0.1 + hash(blade, 24) * 0.13;
    const lean = (hash(blade, 25) - 0.5) * 0.16;
    const wide = 0.011;
    const [cos, sin] = [Math.cos(turn) * wide, Math.sin(turn) * wide];
    spots.push(x - cos, 0, z - sin, x + cos, 0, z + sin);
    spots.push(x + lean, tall, z + lean * 0.6);
    colors.push(0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 1.5, 1.5, 1.4);
    // As if they were the ground, so that they are lit like it.
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }
  const tuft = keep(new THREE.BufferGeometry());
  tuft.setAttribute("position", new THREE.Float32BufferAttribute(spots, 3));
  tuft.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  tuft.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  const material = keep(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide
    })
  );
  material.onBeforeCompile = (shader) => {
    inHaze(shader);
    // Seen from behind, a blade is still lit from above.
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_begin>",
      "#include <normal_fragment_begin>\nnormal = normalize(vNormal);"
    );
  };
  const COUNT = 13000;
  const grass = new THREE.InstancedMesh(tuft, material, COUNT);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const dark = new THREE.Color("#2f7a4c");
  const light = new THREE.Color("#6f9a55");
  let placed = 0;
  for (let index = 0; placed < COUNT && index < COUNT * 2; index += 1) {
    const side = hash(index, 31) < 0.5 ? -1 : 1;
    const z = 9 - hash(index, 32) ** 1.3 * 56;
    const away = 1.75 + hash(index, 33) ** 1.2 * 12;
    const x = middles[THREE.MathUtils.clamp(Math.round(-z * 1.06), 0, 60)]!.x;
    // Nothing grows in the shop.
    if (side > 0 && away > 1.9 && z < -11.5 && z > -18) continue;
    const at = x + side * away;
    const thick = fractal(at * 0.35, z * 0.35, 3);
    if (thick < 0.3) continue;
    dummy.position.set(at, heightAt(at, z) - 0.01, z);
    dummy.rotation.y = hash(index, 34) * 6;
    dummy.scale.setScalar(0.6 + thick * 1.1);
    dummy.updateMatrix();
    grass.setMatrixAt(placed, dummy.matrix);
    grass.setColorAt(placed, color.lerpColors(dark, light, hash(index, 35)));
    placed += 1;
  }
  grass.count = placed;
  grass.frustumCulled = false;
  grass.receiveShadow = true;
  keep({ dispose: () => grass.dispose() });
  return grass;
}

/** Lets the page answer in between, so that building something large never blocks it. */
export const breathe = () => new Promise<void>((done) => setTimeout(done));

export async function createLand(
  anisotropy: number,
  keep: <Item extends { dispose(): void }>(item: Item) => Item
) {
  const group = new THREE.Group();
  const grass = keep(new THREE.CanvasTexture(turf()));
  grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
  grass.anisotropy = anisotropy;
  const material = keep(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      map: grass
    })
  );
  material.onBeforeCompile = inHaze;
  for (const [x, z] of [
    [
      [-120, 120, 170],
      [22, -64, 72]
    ],
    [
      [-120, 120, 230],
      [-62, -128, 70]
    ]
  ] as const) {
    const mesh = new THREE.Mesh(keep(patch(x, z)), material);
    // No shadow falls on the mountains that anyone could see.
    mesh.receiveShadow = z[0] > 0;
    group.add(mesh);
    await breathe();
  }

  // Firs, far enough away to be only a few cones each.
  const fir = keep(
    mergeVertices(
      glue(
        (
          [
            [0.62, 1.1, 0.75],
            [0.48, 1, 1.35],
            [0.3, 0.95, 1.95]
          ] as const
        ).map(([round, tall, up]) =>
          shaded(
            solid(new THREE.ConeGeometry(round, tall, 9, 1, true), "#ffffff", {
              at: [0, up, 0]
            }),
            up - tall / 2,
            tall
          )
        )
      )
    )
  );
  const bark = keep(new THREE.MeshLambertMaterial({ vertexColors: true }));
  bark.onBeforeCompile = inHaze;
  const places: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (let index = 0; places.length < 2600 && index < 16000; index += 1) {
    if (index % 4000 === 3999) await breathe();
    const x = (hash(index, 11) - 0.5) * 150;
    const z = 2 - hash(index, 12) * 92;
    if (aside(x, z) < 14 || rockAt(x, z) > 0.25) continue;
    // Trees keep each other company.
    if (fractal(x * 0.06 + 9, z * 0.06, 3) < 0.35 + hash(index, 13) * 0.12) {
      continue;
    }
    const size = 0.55 + hash(index, 14) * 0.65;
    dummy.position.set(x, heightAt(x, z) - 0.15, z);
    dummy.rotation.set(0, hash(index, 15) * 6, 0);
    dummy.scale.set(size, size * (0.95 + hash(index, 16) * 0.5), size);
    dummy.updateMatrix();
    places.push(dummy.matrix.clone());
  }
  const firs = new THREE.InstancedMesh(fir, bark, places.length);
  const green = new THREE.Color();
  places.forEach((matrix, index) => {
    firs.setMatrixAt(index, matrix);
    firs.setColorAt(
      index,
      green.set(["#1f4a35", "#28573c", "#193d2f"][index % 3]!)
    );
  });
  firs.frustumCulled = false;
  keep({ dispose: () => firs.dispose() });
  await breathe();
  group.add(firs, meadow(keep));
  return group;
}
