import * as THREE from "three";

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

/** Light along the horizon, where the trail is heading. */
export const horizonMaterial = (color: THREE.Color) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: color } },
    vertexShader,
    fragmentShader: `
varying vec2 vAt;
uniform vec3 uColor;
void main() {
  float up = (vAt.y - 0.5) * 2.0;
  float height = exp(-abs(up) * (up > 0.0 ? 9.0 : 17.0));
  float across = (vAt.x - 0.5) * 2.0;
  gl_FragColor = vec4(uColor * height * exp(-across * across * 9.0) * 0.4, 1.0);
${finish}`
  });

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
