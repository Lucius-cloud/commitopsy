import * as THREE from "three";

import clouds from "./clouds.avif";

/*
 * The sky over the town. The clouds were computed once, by following light
 * through them, and are kept as a picture of three greys: how much they cover,
 * how much sun they scatter and how much sky. So they can be lit again for any
 * time of day, at the price of one picture.
 */

/** The picture of the clouds covers this much of the sky. */
const SPAN = { around: 130, up: 32.5, from: 0.4 };
const FAR = 210;

export interface Hour {
  /** Degrees above the horizon. */
  sun: number;
  top: THREE.Color;
  middle: THREE.Color;
  low: THREE.Color;
  glow: THREE.Color;
  /** What the clouds scatter, from the sun and from the sky. */
  lit: THREE.Color;
  shade: THREE.Color;
  /** From none to all. */
  stars: number;
}

/** Where the sun is: to the left, ahead. */
export const SUN_SIDE = THREE.MathUtils.degToRad(-17);

const shared = /* glsl */ `
  varying vec3 vRay;
  void main() {
    vRay = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const dome = /* glsl */ `
  varying vec3 vRay;
  uniform vec3 top, middle, low, glow, toSun;
  uniform float disc;

  float speck(vec2 at) {
    return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    vec3 ray = normalize(vRay);
    float up = max(ray.y, 0.0);
    float near = max(dot(ray, toSun), 0.0);
    // Away from the sun the horizon is cooler.
    float side = 0.5 + 0.5 * dot(normalize(ray.xz), normalize(toSun.xz));
    vec3 color = mix(middle, top, smoothstep(0.02, 0.27, up));
    color = mix(color, low, exp(-up * mix(40.0, 21.0, side)) * mix(0.25, 1.0, pow(side, 4.0)));
    color += glow * (0.3 * pow(near, 22.0) + 0.6 * pow(near, 120.0)) * exp(-up * 13.0);
    color += glow * 1.6 * pow(near, 1400.0) * disc;
    color = mix(color, vec3(1.0, 0.93, 0.78), smoothstep(0.99982, 0.99988, near) * disc);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
    // Or a screen would show the gradient in steps.
    gl_FragColor.rgb += (speck(gl_FragCoord.xy) - 0.5) / 200.0;
  }`;

const veil = /* glsl */ `
  varying vec3 vRay;
  uniform sampler2D clouds;
  uniform vec3 lit, shade, low;
  uniform float drift;

  void main() {
    vec3 ray = normalize(vRay);
    float around = degrees(atan(ray.x, -ray.z)) / ${SPAN.around.toFixed(1)} + 0.5;
    float up = (degrees(asin(ray.y)) - ${SPAN.from.toFixed(1)}) / ${SPAN.up.toFixed(1)};
    // Low clouds are farther away, so the wind seems to move them less.
    vec3 cloud = texture2D(clouds, vec2(around + drift * (0.35 + up), up)).rgb;
    float ends = smoothstep(0.0, 0.05, up) * smoothstep(1.0, 0.8, up)
      * smoothstep(0.0, 0.08, around) * smoothstep(1.0, 0.92, around);
    float cover = cloud.r * ends;
    if (cover < 0.004) discard;
    // More between light and dark than the picture has, as the eye sees it.
    float sunlit = cloud.g / max(cloud.r, 0.02);
    vec3 color = lit * sunlit * smoothstep(0.1, 0.75, sunlit) * 1.25
      + shade * cloud.b / max(cloud.r, 0.02);
    color = mix(low, color, smoothstep(0.0, 0.2, up) * 0.5 + 0.5);
    gl_FragColor = vec4(color, cover);
    #include <colorspace_fragment>
  }`;

const star = {
  vertex: /* glsl */ `
    attribute float size;
    attribute vec3 tint;
    varying vec3 vTint;
    varying float vFade;
    uniform float density;
    void main() {
      vTint = tint;
      vec3 ray = normalize(position);
      // The air near the horizon swallows them.
      vFade = smoothstep(0.03, 0.16, ray.y) * min(size * size * 1.5, 1.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = max(size * 2.9, 2.0) * density;
    }`,
  fragment: /* glsl */ `
    varying vec3 vTint;
    varying float vFade;
    uniform float stars;
    void main() {
      float away = length(gl_PointCoord - 0.5) * 2.0;
      float light = exp(-away * away * 4.5) - 0.011;
      if (light <= 0.0) discard;
      gl_FragColor = vec4(vTint, light * vFade * stars);
      #include <colorspace_fragment>
    }`
};

export async function createSky(
  density: number,
  keep: <Item extends { dispose(): void }>(item: Item) => Item
) {
  const map = keep(await new THREE.TextureLoader().loadAsync(clouds));
  map.anisotropy = 4;

  const uniforms = {
    top: { value: new THREE.Color() },
    middle: { value: new THREE.Color() },
    low: { value: new THREE.Color() },
    glow: { value: new THREE.Color() },
    lit: { value: new THREE.Color() },
    shade: { value: new THREE.Color() },
    toSun: { value: new THREE.Vector3() },
    disc: { value: 1 },
    drift: { value: 0 },
    stars: { value: 1 },
    density: { value: density },
    clouds: { value: map }
  };
  const settings = {
    uniforms,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide
  };
  const ball = keep(new THREE.SphereGeometry(FAR, 48, 32));
  const back = new THREE.Mesh(
    ball,
    keep(
      new THREE.ShaderMaterial({
        ...settings,
        vertexShader: shared,
        fragmentShader: dome
      })
    )
  );
  const front = new THREE.Mesh(
    ball,
    keep(
      new THREE.ShaderMaterial({
        ...settings,
        vertexShader: shared,
        fragmentShader: veil,
        transparent: true
      })
    )
  );

  // Few bright ones and many faint ones, as it is.
  const COUNT = 4200;
  const spots = new Float32Array(COUNT * 3);
  const tints = new Float32Array(COUNT * 3);
  const sizes = new Float32Array(COUNT);
  const tint = new THREE.Color();
  for (let index = 0; index < COUNT; index += 1) {
    // The same sky every time.
    const spread = (seed: number) => {
      const value = Math.sin((index + 1) * seed) * 43758.5453;
      return value - Math.floor(value);
    };
    const up = spread(12.9898) * 0.95;
    const around = (spread(78.233) - 0.5) * Math.PI * 1.5;
    const flat = Math.sqrt(1 - up * up);
    spots.set(
      [Math.sin(around) * flat, up, -Math.cos(around) * flat].map(
        (part) => part * (FAR - 5)
      ),
      index * 3
    );
    sizes[index] = Math.min(0.42 * (spread(37.719) + 0.002) ** -0.28, 2.1);
    tint.set(["#cfe0ff", "#ffffff", "#fff2dc", "#ffd9b0"][index % 4]!);
    tint.toArray(tints, index * 3);
  }
  const field = keep(new THREE.BufferGeometry());
  field.setAttribute("position", new THREE.BufferAttribute(spots, 3));
  field.setAttribute("tint", new THREE.BufferAttribute(tints, 3));
  field.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
  const points = new THREE.Points(
    field,
    keep(
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: star.vertex,
        fragmentShader: star.fragment,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending
      })
    )
  );

  const group = new THREE.Group();
  [back, points, front].forEach((layer, index) => {
    // After everything else, so that only the sky one can see is drawn.
    layer.renderOrder = layer === back ? 10 : index - 10;
    layer.frustumCulled = false;
    group.add(layer);
  });

  /** Sets the time, somewhere between two hours. */
  const set = (from: Hour, to: Hour, share: number, drift: number) => {
    for (const name of [
      "top",
      "middle",
      "low",
      "glow",
      "lit",
      "shade"
    ] as const) {
      uniforms[name].value.lerpColors(from[name], to[name], share);
    }
    const height = THREE.MathUtils.degToRad(
      THREE.MathUtils.lerp(from.sun, to.sun, share)
    );
    uniforms.toSun.value.set(
      Math.sin(SUN_SIDE) * Math.cos(height),
      Math.sin(height),
      -Math.cos(SUN_SIDE) * Math.cos(height)
    );
    uniforms.stars.value = THREE.MathUtils.lerp(from.stars, to.stars, share);
    uniforms.drift.value = drift;
    points.visible = uniforms.stars.value > 0.01;
  };
  return { group, set };
}
