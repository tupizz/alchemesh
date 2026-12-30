/** Finds what a ray meets on a part with many triangles, without a look at each of them. */
import { Box3, InstancedMesh, type Intersection, Matrix4, type Mesh, Ray, type Raycaster, Vector3 } from "three";
import type { Geometry } from "../engine/types.ts";

/** With fewer triangles than this, three.js looks at all of them in a few milliseconds. */
export const MANY = 200_000;
/** So many triangles share a box. The ones that follow each other are neighbours, because the engine makes them so. */
const IN_BLOCK = 512;

/** The boxes around the triangles of one geometry, in its order. */
export class Blocks {
  readonly #boxes: Box3[];

  constructor({ positions, indices }: Pick<Geometry, "positions" | "indices">) {
    this.#boxes = Array.from({ length: Math.ceil(indices.length / 3 / IN_BLOCK) }, (_, block) => {
      const [min, max] = [
        [Infinity, Infinity, Infinity],
        [-Infinity, -Infinity, -Infinity],
      ];
      const end = Math.min(indices.length, 3 * IN_BLOCK * (block + 1));
      for (let i = 3 * IN_BLOCK * block; i < end; i++) {
        for (let k = 0; k < 3; k++) {
          const value = positions[3 * indices[i] + k];
          if (value < min[k]) min[k] = value;
          if (value > max[k]) max[k] = value;
        }
      }
      const box = new Box3(new Vector3(...min), new Vector3(...max));
      // A flat side has a box without a thickness, and a ray must not miss it by the last digit.
      return box.expandByScalar(1e-6 * box.getSize(new Vector3()).length());
    });
  }

  /** The same answer as `ray.intersectObject(solid, false)`. `solid` has the geometry of these blocks. */
  hits(ray: Raycaster, solid: Mesh): Intersection[] {
    const { geometry } = solid;
    const { start, count } = geometry.drawRange;
    const found: Intersection[] = [];
    // A box counts for every copy that the ray meets it in, and three.js then looks at its triangles in all of them.
    const rays = placesOf(solid).map((place) => new Ray().copy(ray.ray).applyMatrix4(place.invert()));
    this.#boxes.forEach((box, block) => {
      if (!rays.some((ray) => ray.intersectsBox(box))) return;
      geometry.setDrawRange(3 * IN_BLOCK * block, 3 * IN_BLOCK);
      solid.raycast(ray, found);
    });
    geometry.setDrawRange(start, count);
    return found.sort((a, b) => a.distance - b.distance);
  }
}

function placesOf(solid: Mesh): Matrix4[] {
  if (!(solid instanceof InstancedMesh)) return [solid.matrixWorld.clone()];
  return Array.from({ length: solid.count }, (_, copy) => {
    const place = new Matrix4();
    solid.getMatrixAt(copy, place);
    return place.premultiply(solid.matrixWorld);
  });
}
