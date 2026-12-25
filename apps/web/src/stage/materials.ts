import * as THREE from "three";

import { seeded } from "./random";

/** Shared by everything that belongs to the trail. */
export interface TrailUniforms {
  [name: string]: THREE.IUniform;
  uDrawn: THREE.IUniform<number>;
  uDashed: THREE.IUniform<THREE.Vector2>;
  uDashes: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  /** Strength of the light running along the trail. 0 when nothing moves. */
  uPulse: THREE.IUniform<number>;
}

const vertexShader = /* glsl */ `
varying vec2 vAt;
varying float vFacing;
varying float vDepth;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vAt = uv;
  vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-view.xyz)));
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`;

const trailPart = /* glsl */ `
varying vec2 vAt;
varying float vFacing;
varying float vDepth;
uniform vec3 uColor;
uniform vec3 uGround;
uniform float uDrawn;
uniform vec2 uDashed;
uniform float uDashes;
uniform float uTime;
uniform float uPulse;

float gap() {
  bool dashed = vAt.x > uDashed.x && vAt.x < uDashed.y;
  return dashed && fract(vAt.x * uDashes) > 0.56 ? 1.0 : 0.0;
}
// Light running along the trail, in the direction time runs.
float pulse() {
  float at = fract(vAt.x * 7.0 - uTime * 0.16);
  return uPulse * smoothstep(0.86, 0.985, at) * (1.0 - smoothstep(0.985, 1.0, at));
}
float clear() { return 1.0 - smoothstep(26.0, 84.0, vDepth); }
`;

const finish = /* glsl */ `
  #include <colorspace_fragment>
}`;

/** The trail itself: a tube of light, brightest where it faces the viewer. */
export const coreMaterial = (
  uniforms: TrailUniforms,
  color: THREE.Color,
  ground: THREE.Color
) =>
  new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...uniforms, uColor: { value: color }, uGround: { value: ground } },
    vertexShader,
    fragmentShader: `${trailPart}
void main() {
  if (vAt.x > uDrawn || gap() > 0.5) discard;
  float heat = pow(vFacing, 3.0) * 0.26 + pulse() * 0.6;
  vec3 lit = mix(uColor, vec3(1.0), clamp(heat, 0.0, 0.95));
  gl_FragColor = vec4(mix(uGround, lit, clear()), 1.0);
${finish}`
  });

/** Light spilling from the trail. `flat` lies on the ground, else it's a halo. */
export const glowMaterial = (
  uniforms: TrailUniforms,
  color: THREE.Color,
  flat: boolean,
  /** Fades out before the trail ends, where that end is close to the viewer. */
  taper = false
) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { ...uniforms, uColor: { value: color }, uGround: { value: color } },
    vertexShader,
    fragmentShader: `${trailPart}
void main() {
  float shape = ${
    flat
      ? "pow(1.0 - abs(vAt.y * 2.0 - 1.0), 2.6) * 0.34"
      : "pow(vFacing, 3.0) * 0.26"
  };
  float end = 1.0 - smoothstep(uDrawn - 0.006, uDrawn, vAt.x);
  ${taper ? "end *= 1.0 - smoothstep(0.82, 1.0, vAt.x);" : ""}
  float light = shape * end * (1.0 - gap() * 0.75) * (1.0 + pulse() * 1.6);
  gl_FragColor = vec4(uColor * light * clear(), 1.0);
${finish}`
  });

/** The lit round light at a node. */
export const nodeMaterial = (color: THREE.Color, halo: boolean) =>
  new THREE.ShaderMaterial({
    transparent: halo,
    depthWrite: !halo,
    blending: halo ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uColor: { value: color } },
    vertexShader,
    fragmentShader: `
varying vec2 vAt;
varying float vFacing;
varying float vDepth;
uniform vec3 uColor;
void main() {
  float clear = 1.0 - smoothstep(26.0, 84.0, vDepth);
  ${
    halo
      ? "gl_FragColor = vec4(uColor * pow(vFacing, 4.0) * 0.34 * clear, 1.0);"
      : "gl_FragColor = vec4(mix(uColor * 0.55, vec3(1.0), pow(vFacing, 4.0) * 0.38) * clear, 1.0);"
  }
${finish}`
  });

const CLOUD_WIDTH = 512;
const CLOUD_HEIGHT = 192;

/** A cloud of dust, worked out once because it never changes. */
function cloudTexture() {
  const random = seeded(5);
  const grid = Float32Array.from({ length: 4096 }, random);
  const at = (x: number, y: number) => grid[((y & 63) << 6) | (x & 63)]!;
  const noise = (x: number, y: number) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const ease = (t: number) => t * t * (3 - 2 * t);
    const [across, down] = [ease(x - left), ease(y - top)];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    return mix(
      mix(at(left, top), at(left + 1, top), across),
      mix(at(left, top + 1), at(left + 1, top + 1), across),
      down
    );
  };
  const { smoothstep } = THREE.MathUtils;
  const values = new Uint8Array(CLOUD_WIDTH * CLOUD_HEIGHT);

  for (let row = 0; row < CLOUD_HEIGHT; row++) {
    for (let column = 0; column < CLOUD_WIDTH; column++) {
      const across = (column / (CLOUD_WIDTH - 1)) * 2 - 1;
      const up = row / (CLOUD_HEIGHT - 1);
      let x = across * 4.2 + 32;
      let y = up * 4.2;
      // Bent by itself, or the grid behind the noise shows.
      const bend = noise(x * 1.7 + 5, y * 1.7 + 5) - 0.5;
      y += (noise(x * 1.7 + 17, y * 1.7 + 17) - 0.5) * 0.7;
      x += bend * 0.7;
      const cloud =
        noise(x * 1.4, y * 1.4) * 0.46 +
        noise(x * 3.1 + 9, y * 3.1 + 9) * 0.27 +
        noise(x * 6.7, y * 6.7) * 0.17 +
        noise(x * 14, y * 14) * 0.1;
      const band = Math.exp(-(((up - 0.26 - across * 0.32) * 3.4) ** 2));
      values[row * CLOUD_WIDTH + column] =
        255 * band * smoothstep(cloud, 0.38, 0.9);
    }
  }
  const texture = new THREE.DataTexture(
    values,
    CLOUD_WIDTH,
    CLOUD_HEIGHT,
    THREE.RedFormat
  );
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** A thin glow where the ground ends, and a faint cloud of dust above it. */
export function horizonMaterial(color: THREE.Color) {
  const cloud = cloudTexture();
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: color }, uCloud: { value: cloud } },
    vertexShader,
    fragmentShader: /* glsl */ `
varying vec2 vAt;
uniform vec3 uColor;
uniform sampler2D uCloud;
void main() {
  float up = (vAt.y - 0.5) * 2.0;
  float across = (vAt.x - 0.5) * 2.0;
  float glow = exp(-abs(up) * (up > 0.0 ? 15.0 : 24.0)) * exp(-across * across * 7.0);
  float dust = up > 0.0 ? texture2D(uCloud, vec2(vAt.x, up)).r : 0.0;

  // Grain instead of visible steps in the dark.
  float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 1200.0;
  gl_FragColor = vec4(max(uColor * (glow * 0.17 + dust * 0.075) + grain, 0.0), 1.0);
${finish}`
  });
  material.addEventListener("dispose", () => cloud.dispose());
  return material;
}

/** Polished ground. Reflections stretch towards the viewer and fade. */
export const floorShader = {
  name: "Floor",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null }
  },
  vertexShader: /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vUv;
void main() {
  vUv = textureMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
  fragmentShader: /* glsl */ `
uniform vec3 color;
uniform sampler2D tDiffuse;
varying vec4 vUv;
void main() {
  vec2 at = vUv.xy / vUv.w;
  vec3 seen = vec3(0.0);
  // Noise instead of visible steps between the samples.
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < 6; i++) {
    float step = float(i) - 3.0 + grain;
    seen += texture2D(tDiffuse, at + vec2(step * 0.0009, step * 0.0055)).rgb;
  }
  gl_FragColor = vec4(mix(color, seen / 6.0, 0.36), 1.0);
  #include <colorspace_fragment>
}`
};

/** Letter fronts: ink, lit from below by whatever is on the ground. */
export function frontMaterial(ink: THREE.Color, light: THREE.Color) {
  const material = new THREE.MeshBasicMaterial({ color: ink });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLight = { value: light };
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "varying float vHeight;\nvoid main() {")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvHeight = (modelMatrix * vec4(transformed, 1.0)).y;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        "varying float vHeight;\nuniform vec3 uLight;\nvoid main() {"
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float below = 1.0 - smoothstep(0.0, 2.6, vHeight);
diffuseColor.rgb = mix(diffuseColor.rgb, uLight, below * 0.62);`
      );
  };
  return material;
}
