/** A face of a part in the 3D view: what a click finds, and how to find it again in the next scene. */
import { Box3, BufferAttribute, BufferGeometry, Matrix4, Mesh, Vector3 } from "three";
import { Faces } from "../engine/faces.ts";
import type { Geometry, Spot, Vec3 } from "../engine/types.ts";
import { OUTLINED } from "./outline.ts";

export interface Piece {
  part: string;
  face: number;
  /** A place on it, in the scene. */
  spot: Spot;
  look: Look;
}

/** What stays nearly the same on a face when a number of the part changes. Lengths are in sizes of the part. */
interface Look {
  /** From the middle of the part. */
  middle: Vec3;
  /** Short when the face looks to many sides, as the wall of a hole does. */
  normal: Vec3;
  size: number;
}

/** The words of the language for each axis: what looks that way, and what is the farthest there. */
const SIDES = [
  [["left", "min_x"], ["right", "max_x"]],
  [["front", "min_y"], ["back", "max_y"]],
  [["bottom", "min_z"], ["top", "max_z"]],
] as const;
/** How much of its normal a face has along an axis when the engine says that it looks that way. */
const STEEP = 0.7;
const HERE = new Matrix4();

/** The faces of one geometry, in the place where the scene has it. */
export class Pieces {
  #source: Geometry;
  #faces: Faces;

  constructor(source: Geometry) {
    this.#source = source;
    this.#faces = new Faces(source);
  }

  /** The face with this triangle. */
  at(part: string, place: Matrix4, triangle: number): Piece {
    return this.#piece(part, place, this.#faces.of(triangle), triangle);
  }

  /** The face that comes after this one, or before it. `null` starts at an end. */
  next(part: string, place: Matrix4, face: number | null, by: 1 | -1): Piece {
    const { count } = this.#faces;
    return this.#piece(part, place, face === null ? (by === 1 ? 0 : count - 1) : (face + by + count) % count);
  }

  /** The face that looks most like one of the scene before. */
  like(part: string, place: Matrix4, look: Look): Piece {
    const measured = this.#measure(place);
    const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let best = 0;
    let least = Infinity;
    measured.looks.forEach(({ middle, normal, size }, face) => {
      const far = apart(middle, look.middle) + 0.5 * apart(normal, look.normal) + 0.1 * Math.abs(Math.log(size / look.size));
      if (far < least) [best, least] = [face, far];
    });
    return this.#piece(part, place, best, measured.largest[best], measured.looks[best]);
  }

  /** The word of the language that chooses this face and no other. `null` when there is none. */
  sideOf(face: number): string | null {
    const { positions, indices } = this.#source;
    const own = new Set(this.#faces.triangles(face));
    const all = Array.from({ length: indices.length / 3 }, (_, triangle) => {
      const { middle, across } = this.#triangle(HERE, triangle);
      return { triangle, middle, normal: across.normalize() };
    });
    const isOnly = (found: typeof all) => found.length === own.size && found.every(({ triangle }) => own.has(triangle));
    const box = new Box3().setFromArray(positions);
    const near = box.getSize(new Vector3()).length() * 1e-4;
    for (const [axis, [low, high]] of SIDES.entries()) {
      for (const [sign, [side, extreme]] of [[-1, low], [1, high]] as const) {
        if (isOnly(all.filter(({ normal }) => sign * normal.getComponent(axis) > STEEP))) return side;
        const end = (sign < 0 ? box.min : box.max).getComponent(axis);
        if (isOnly(all.filter(({ middle }) => Math.abs(middle.getComponent(axis) - end) < near))) return extreme;
      }
    }
    return null;
  }

  /** The face alone, for the outline. */
  mesh(face: number): Mesh {
    const { positions, indices } = this.#source;
    const triangles = this.#faces.triangles(face);
    const corners = new Float32Array(triangles.length * 9);
    triangles.forEach((triangle, i) => {
      for (let k = 0; k < 3; k++) corners.set(positions.subarray(3 * indices[3 * triangle + k], 3 * indices[3 * triangle + k] + 3), 9 * i + 3 * k);
    });
    const mesh = new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(corners, 3)));
    mesh.matrixAutoUpdate = false;
    mesh.layers.set(OUTLINED);
    return mesh;
  }

  #piece(part: string, place: Matrix4, face: number, triangle?: number, look?: Look): Piece {
    const measured = triangle === undefined || !look ? this.#measure(place) : null;
    const { middle, across } = this.#triangle(place, triangle ?? measured!.largest[face]);
    return { part, face, spot: { at: middle.toArray(), normal: across.normalize().toArray() }, look: look ?? measured!.looks[face] };
  }

  /** The middle of a triangle, and its normal with the length of twice its area. */
  #triangle(place: Matrix4, triangle: number): { middle: Vector3; across: Vector3 } {
    const { positions, indices } = this.#source;
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(positions, 3 * indices[3 * triangle + k]).applyMatrix4(place));
    const middle = a.clone().add(b).add(c).divideScalar(3);
    return { middle, across: b.sub(a).cross(c.sub(a)) };
  }

  #measure(place: Matrix4): { looks: Look[]; largest: number[] } {
    const { count } = this.#faces;
    const sums = Array.from({ length: count }, () => ({ middle: new Vector3(), normal: new Vector3(), area: 0, most: 0 }));
    const largest = new Array<number>(count).fill(0);
    const box = new Box3();
    for (let triangle = 0; triangle < this.#source.indices.length / 3; triangle++) {
      const { middle, across } = this.#triangle(place, triangle);
      const face = this.#faces.of(triangle);
      const sum = sums[face];
      const area = across.length();
      sum.middle.addScaledVector(middle, area);
      sum.normal.add(across);
      sum.area += area;
      if (area > sum.most) [sum.most, largest[face]] = [area, triangle];
      box.expandByPoint(middle);
    }
    const center = box.getCenter(new Vector3());
    const length = box.getSize(new Vector3()).length() || 1;
    const looks = sums.map(({ middle, normal, area }): Look => {
      const whole = area || 1;
      return { middle: middle.divideScalar(whole).sub(center).divideScalar(length).toArray(), normal: normal.divideScalar(whole).toArray(), size: Math.sqrt(whole) / length };
    });
    return { looks, largest };
  }
}
