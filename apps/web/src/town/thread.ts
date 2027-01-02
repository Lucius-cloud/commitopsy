import * as THREE from "three";

import { solid, glue } from "./card";
import { inHaze } from "./land";

/*
 * The blue thread: what GitHub itself says belongs together. It is tied to the
 * desk, the mill and the cart. It doesn't reach the shop, and never will.
 */

type Keep = <Item extends { dispose(): void }>(item: Item) => Item;

const AROUND = 7;
const LONG = 260;

export function createThread(
  /** From the first place it is tied to, to the last. */
  knots: THREE.Vector3[],
  /** Where the loose end lies. */
  loose: THREE.Vector3[],
  material: THREE.Material,
  keep: Keep
) {
  // It hangs a little between two knots.
  const spots = knots.flatMap((knot, index) => {
    const next = knots[index + 1];
    if (!next) return [knot];
    const sag = Math.min(knot.distanceTo(next) * 0.05, 0.5);
    return [
      knot,
      ...[0.25, 0.5, 0.75].map((share) => {
        const spot = knot.clone().lerp(next, share);
        spot.y -= Math.sin(share * Math.PI) * sag;
        return spot;
      })
    ];
  });
  const curve = new THREE.CatmullRomCurve3(
    [...spots, ...loose],
    false,
    "centripetal"
  );
  const geometry = keep(
    new THREE.TubeGeometry(curve, LONG, 0.075, AROUND, false)
  );
  const silk = keep(
    new THREE.MeshLambertMaterial({
      color: "#1a4fc4",
      emissive: "#1a4fc4",
      emissiveIntensity: 0.55
    })
  );
  silk.onBeforeCompile = inHaze;
  const line = new THREE.Mesh(geometry, silk);
  line.castShadow = true;
  line.frustumCulled = false;

  // Brass pins that hold it up.
  const pins = new THREE.Mesh(
    keep(
      glue(
        knots.flatMap(({ x, y, z }) => [
          solid(new THREE.CylinderGeometry(0.05, 0.03, y, 8), "#c98b25", {
            at: [x, y / 2, z]
          }),
          solid(new THREE.SphereGeometry(0.17, 16, 12), "#e9a63a", {
            at: [x, y + 0.04, z]
          })
        ])
      )
    ),
    material
  );
  pins.castShadow = true;
  const group = new THREE.Group().add(line, pins);

  /** From nothing to all of it. */
  const pull = (share: number) => {
    group.visible = share > 0.001;
    geometry.setDrawRange(0, Math.round(share * LONG) * AROUND * 6);
    pins.scale.y = Math.max(THREE.MathUtils.smoothstep(share, 0, 0.12), 0.001);
  };
  pull(0);
  return { group, pull };
}
