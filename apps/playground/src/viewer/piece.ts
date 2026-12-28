/** A face of a part in the 3D view: what a click finds, and how to find it again in the next scene. */
import { Box3, BufferAttribute, BufferGeometry, LineSegments, Matrix4, Mesh, Vector3 } from "three";
import { partOf, wayOf, wordsOf } from "../engine/coat.ts";
import { type Edge, Faces } from "../engine/faces.ts";
import type { EdgePlace, Geometry, Material, Spot, Vec3 } from "../engine/types.ts";
import { OUTLINED } from "./outline.ts";

export interface Piece {
  part: string;
  face: number;
  /** A place on it, in the scene. */
  spot: Spot;
  look: Look;
  /** The sharp edge of the face that is chosen instead of all of it. */
  edge: Edge | null;
  /** The edge, or the one that the face rounds. */
  rounds: EdgePlace | null;
}

/** What stays nearly the same on a face when a number of the part changes. Lengths are in sizes of the part. */
interface Look {
  /** From the middle of the part. */
  middle: Vec3;
  /** Short when the face looks to many sides, as the wall of a hole does. */
  normal: Vec3;
  size: number;
}

const HERE = new Matrix4();

/** Whether a part looks another way in the scene than in the script. */
const isTurned = ({ elements: m }: Matrix4): boolean => [m[1], m[2], m[4], m[6], m[8], m[9]].some((value) => Math.abs(value) > 1e-4 * Math.abs(m[0])) || Math.min(m[0], m[5], m[10]) <= 0;
/** Whether what looks up in the script looks up in the scene. */
export const isUpright = (m: ArrayLike<number>): boolean => [m[2], m[6], m[8], m[9]].every((value) => Math.abs(value) < 1e-4 * m[10]);

interface Measured {
  looks: Look[];
  /** The largest triangle of each face. */
  largest: number[];
  /** The part, from corner to corner. */
  length: number;
  center: Vector3;
}

/** How different two of them look. */
function distance(a: Look, b: Look): number {
  const apart = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  return apart(a.middle, b.middle) + 0.5 * apart(a.normal, b.normal) + 0.1 * Math.abs(Math.log(a.size / b.size));
}

/** The faces of one geometry, in the place where the scene has it. */
export class Pieces {
  #source: Geometry;
  #faces: Faces;

  constructor(source: Geometry) {
    this.#source = source;
    this.#faces = new Faces(source);
  }

  /** The edge, or the face with this triangle. */
  at(part: string, place: Matrix4, triangle: number, edge: Edge | null): Piece {
    const face = this.#faces.of(triangle);
    return edge ? this.#edge(part, place, face, edge) : this.#piece(part, place, face, triangle);
  }

  /** The face that comes after this one, or before it. `null` starts at an end. */
  next(part: string, place: Matrix4, face: number | null, by: 1 | -1): Piece {
    const { count } = this.#faces;
    return this.#piece(part, place, face === null ? (by === 1 ? 0 : count - 1) : (face + by + count) % count);
  }

  /** The face, or the edge, that looks most like one of the scene before. */
  like(part: string, place: Matrix4, look: Look, isEdge: boolean): Piece {
    const measured = this.#measure(place);
    if (isEdge) {
      const edges = Array.from({ length: this.#faces.count }, (_, face) => this.#faces.around(face).map((edge) => ({ face, edge, far: distance(this.#lookOf(place, edge, measured).look, look) }))).flat();
      if (edges.length) {
        const { face, edge } = edges.reduce((best, one) => (one.far < best.far ? one : best));
        return this.#edge(part, place, face, edge, measured);
      }
    }
    let best = 0;
    let least = Infinity;
    measured.looks.forEach((one, face) => {
      const far = distance(one, look);
      if (far < least) [best, least] = [face, far];
    });
    return this.#piece(part, place, best, undefined, measured);
  }

  /** The face with a triangle, and its edge that is at most so far from a place on the screen. `project` gives pixels, or `null` behind the camera. */
  under(place: Matrix4, triangle: number, project: (point: Vector3) => [number, number] | null, [x, y]: [number, number], most: number): { face: number; edge: Edge | null } {
    const face = this.#faces.of(triangle);
    let nearest: Edge | null = null;
    for (const edge of this.#faces.around(face)) {
      for (const line of edge.lines) {
        const [a, b] = line.map((corner) => project(this.#corner(place, corner)));
        if (!a || !b) continue;
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const far = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
        if (far <= most) [nearest, most] = [edge, far];
      }
    }
    return { face, edge: nearest };
  }

  /** The edge that comes after this one, or before it. From a face, the nearest one in the order of the faces. */
  nextEdge(part: string, place: Matrix4, last: Piece | null, by: 1 | -1): Piece | null {
    const measured = this.#measure(place);
    const all = Array.from({ length: this.#faces.count }, (_, face) => {
      const sharp: (Edge | null)[] = this.#faces.around(face).filter(({ faces }) => faces[0] === face);
      return [...sharp, ...(this.#roundAt(face, measured) ? [null] : [])].map((edge) => ({ face, edge }));
    }).flat();
    if (!all.length) return null;
    const isSame = (a: Edge | null, b: Edge | null) => a?.lines[0].join() === b?.lines[0].join();
    const own = last ? all.findIndex(({ face, edge }) => (edge ?? last.edge ? isSame(edge, last.edge) : face === last.face)) : -1;
    const later = all.findIndex(({ face }) => face >= (last?.face ?? 0));
    const start = later < 0 ? 0 : later;
    const at = own >= 0 ? own + by : by === 1 ? start : start - 1;
    const { face, edge } = all[(at + all.length) % all.length];
    return edge ? this.#edge(part, place, face, edge, measured) : this.#piece(part, place, face, undefined, measured);
  }

  /** The edge that this face rounds: it is bent, and both its sides are flat. */
  #roundAt(face: number, { looks }: Measured): Edge | null {
    const isFlat = (one: number) => Math.hypot(...looks[one].normal) > 0.9999;
    const edge = isFlat(face) ? null : this.#faces.roundedBy(face);
    return edge?.faces.every(isFlat) ? edge : null;
  }

  #edge(part: string, place: Matrix4, face: number, edge: Edge, measured = this.#measure(place)): Piece {
    const { look, middle } = this.#lookOf(place, edge, measured);
    return { part, face, spot: { at: middle, normal: look.normal }, look, edge, rounds: this.#rounds(place, edge) };
  }

  /** The word of the language that chooses this face and no other. `null` when there is none. */
  sideOf(face: number): string | null {
    const { sides, ends } = wordsOf(this.#source, this.#faces.triangles(face)[0], () => this.#faces);
    return sides.find((side) => side !== "sides") ?? ends[0] ?? null;
  }

  /** Which of the six ways all of the face looks. `null` when it is none, or when the script made the part another way up. */
  wayOf(place: Matrix4, face: number): string | null {
    return isTurned(place) ? null : wayOf(partOf(this.#source, this.#faces.triangles(face)));
  }

  /** The middle of the face, and the way it looks, in the scene. */
  middleOf(place: Matrix4, face: number): { at: Vector3; out: Vector3 } {
    const { looks, length, center } = this.#measure(place);
    const { middle, normal } = looks[face];
    return { at: new Vector3(...middle).multiplyScalar(length).add(center), out: new Vector3(...normal).normalize() };
  }

  materialOf(face: number): Material | null {
    const at = 3 * this.#largest(HERE, face);
    const { groups, materials } = this.#source;
    return materials[groups.find(({ start, count }) => start <= at && at < start + count)?.material ?? 0] ?? null;
  }

  #lookOf(place: Matrix4, edge: Edge, { looks, length, center }: Measured): { look: Look; middle: Vec3 } {
    const middle = new Vector3();
    let long = 0;
    for (const line of edge.lines) {
      const [from, to] = line.map((corner) => this.#corner(place, corner));
      const far = from.distanceTo(to);
      middle.addScaledVector(from.add(to), far / 2);
      long += far;
    }
    middle.divideScalar(long || 1);
    const normal = [0, 1, 2].map((k) => (looks[edge.faces[0]].normal[k] + looks[edge.faces[1]].normal[k]) / 2) as Vec3;
    // A round on it is a narrow face in the same place.
    return { look: { middle: middle.clone().sub(center).divideScalar(length).toArray(), normal, size: Math.sqrt(long * length * 0.01) / length }, middle: middle.toArray() };
  }

  #rounds(place: Matrix4, { faces, round, lines }: Edge): EdgePlace {
    const spot = (face: number) => this.#spot(place, this.#largest(place, face));
    return {
      sides: [spot(faces[0]), spot(faces[1])],
      round: round === null ? null : spot(round),
      lines: lines.map(([a, b]) => [this.#corner(place, a).toArray(), this.#corner(place, b).toArray()]),
    };
  }

  #largest(place: Matrix4, face: number): number {
    const area = (triangle: number) => this.#triangle(place, triangle).across.length();
    return this.#faces.triangles(face).reduce((best, triangle) => (area(triangle) > area(best) ? triangle : best));
  }

  #spot(place: Matrix4, triangle: number): Spot {
    const { middle, across } = this.#triangle(place, triangle);
    return { at: middle.toArray(), normal: across.normalize().toArray() };
  }

  #corner(place: Matrix4, corner: number): Vector3 {
    return new Vector3().fromArray(this.#source.positions, 3 * corner).applyMatrix4(place);
  }

  /** The face or the edge alone, for the outline. */
  mesh(face: number, edge: Edge | null): Mesh | LineSegments {
    const { positions, indices } = this.#source;
    if (edge) {
      const ends = new Float32Array(edge.lines.length * 6);
      edge.lines.flat().forEach((corner, i) => ends.set(positions.subarray(3 * corner, 3 * corner + 3), 3 * i));
      return marked(new LineSegments(new BufferGeometry().setAttribute("position", new BufferAttribute(ends, 3))));
    }
    const triangles = this.#faces.triangles(face);
    const corners = new Float32Array(triangles.length * 9);
    triangles.forEach((triangle, i) => {
      for (let k = 0; k < 3; k++) corners.set(positions.subarray(3 * indices[3 * triangle + k], 3 * indices[3 * triangle + k] + 3), 9 * i + 3 * k);
    });
    return marked(new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(corners, 3))));
  }

  #piece(part: string, place: Matrix4, face: number, triangle?: number, measured = this.#measure(place)): Piece {
    const spot = this.#spot(place, triangle ?? measured.largest[face]);
    const round = this.#roundAt(face, measured);
    return { part, face, spot, look: measured.looks[face], edge: null, rounds: round && this.#rounds(place, round) };
  }

  /** The middle of a triangle, and its normal with the length of twice its area. */
  #triangle(place: Matrix4, triangle: number): { middle: Vector3; across: Vector3 } {
    const { positions, indices } = this.#source;
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(positions, 3 * indices[3 * triangle + k]).applyMatrix4(place));
    const middle = a.clone().add(b).add(c).divideScalar(3);
    return { middle, across: b.sub(a).cross(c.sub(a)) };
  }

  #measure(place: Matrix4): Measured {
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
    return { looks, largest, length, center };
  }
}

/** Only the outline draws it. */
function marked<Shape extends Mesh | LineSegments>(shape: Shape): Shape {
  shape.matrixAutoUpdate = false;
  shape.layers.set(OUTLINED);
  return shape;
}
