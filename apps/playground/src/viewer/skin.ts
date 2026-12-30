/** The skin of someone who moves. The view, a photo and a video each draw it at a second of their own, so each asks for that before it draws. */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DetachedBindMode,
  DynamicDrawUsage,
  EdgesGeometry,
  type Intersection,
  type Material,
  Matrix4,
  Mesh,
  type Raycaster,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
} from "three";
import type { AlchemeshPersonData } from "../../../../lib/index";
import type { AlchemeshPerson } from "../../../../lib/motion";
import { openPerson } from "../../../../lib/motion.mjs";
import type { Geometry } from "../engine/types.ts";

const POINT = new Vector3();
const AROUND = new Box3();
/** The box can be this much too small, as a part of its diagonal. */
const BESIDE = 0.01;

/** One vertex in so many is enough to see where someone goes. */
const SAMPLE = 24;

/** Someone at a moment, without the place that the scene gives them. */
interface Sample {
  points: Float32Array;
  box: Box3;
}

/** The bones that a point follows at most. In `follows` their numbers come first, and then how much, in parts of a whole. */
const MOST = 4;
type Follows = NonNullable<Geometry["follows"]>;
const wholeOf = (follows: Follows) => (follows instanceof Uint8Array ? 255 : 65535);

/** From the middle of a cube to its faces, edges and corners */
const DIRECTIONS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z] as const))).filter((all) => all.some(Boolean));

/** A bone with less of a point than this, as a part of the whole, does not say where it ends up. */
const LEAST = 0.25;

/** The points of the body that are the furthest out, in each direction and for each bone. In any pose they fill what all of them do, but for some millimetres. */
function outermost(positions: Float32Array, follows: Follows, bones: number): Uint32Array {
  const size = DIRECTIONS.length;
  const least = LEAST * wholeOf(follows);
  const [far, best] = [new Float64Array(bones * size).fill(-Infinity), new Int32Array(bones * size).fill(-1)];
  const reach = new Float64Array(size);
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    const [x, y, z] = [positions[3 * vertex], positions[3 * vertex + 1], positions[3 * vertex + 2]];
    DIRECTIONS.forEach((to, i) => (reach[i] = to[0] * x + to[1] * y + to[2] * z));
    for (let i = 2 * MOST * vertex; i < 2 * MOST * vertex + MOST; i++) {
      if (follows[i + MOST] < least) continue;
      for (let k = 0, at = size * follows[i]; k < size; k++, at++) if (reach[k] > far[at]) [far[at], best[at]] = [reach[k], vertex];
    }
  }
  return Uint32Array.from(new Set(best.filter((vertex) => vertex >= 0)));
}

/** The matrices of the bones for the graphics card, as the person has them. three.js would ask an object of the scene for each. */
class Bones extends Skeleton {
  readonly #from: Float32Array;
  #isOld = true;

  constructor(from: Float32Array) {
    super(new Array(from.length / 16));
    this.#from = from;
  }

  moved(): void {
    this.#isOld = true;
  }

  /** three.js calls this before each drawing, and a frame has several. */
  override update(): void {
    if (!this.#isOld) return;
    this.#isOld = false;
    this.boneMatrices!.set(this.#from);
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

export class Skin {
  /** What they fill now, up to some millimetres. */
  readonly box: Box3;
  readonly bones: Bones;
  /** How much there is now of each shape. */
  readonly amounts: number[];
  /** three.js leaves out what is outside of the picture, and this holds for every moment. */
  readonly sphere = new Sphere(new Vector3(), Infinity);
  /** Whether the graphics card bends the skin. If not, it gets the points of each second. */
  isOnCard = true;
  readonly #person: AlchemeshPerson;
  /** The points where they are now, for whoever needs them here */
  readonly #mesh: BufferGeometry;
  /** The points before any pose, and the bones that each one follows */
  readonly #still = new BufferGeometry();
  readonly #start: Geometry;
  readonly #outermost: Uint32Array;
  readonly #atStart: Box3;
  #second = 0;
  /** The second of the points, which can be behind. */
  #bent = 0;
  #samples: { seconds: number; all: Sample[] } | null = null;

  /** `mesh` is of the geometry `start`, and has the skin from here on. */
  constructor(data: AlchemeshPersonData, start: Geometry, mesh: BufferGeometry) {
    this.#person = openPerson(data, start);
    this.#start = start;
    this.#mesh = mesh;
    const { rest, bones, positions, normals, amounts } = this.#person;
    this.amounts = Array.from(amounts);
    this.bones = new Bones(bones);
    this.#outermost = outermost(rest.positions, start.follows!, data.bones);
    this.#atStart = new Box3().setFromArray(start.positions);
    this.box = this.#atStart.clone();
    for (const [name, array] of [["position", positions], ["normal", normals]] as const) mesh.setAttribute(name, new BufferAttribute(array, 3).setUsage(DynamicDrawUsage));
    for (const [name, attribute] of Object.entries(mesh.attributes)) this.#still.setAttribute(name, attribute);
    this.#still.setAttribute("position", new BufferAttribute(rest.positions, 3)).setAttribute("normal", new BufferAttribute(rest.normals, 3));
    const list = () => new (start.follows!.constructor as Uint16ArrayConstructor)((positions.length / 3) * MOST);
    const [numbers, parts] = [list(), list()];
    for (let i = 0; i < numbers.length; i++) {
      const at = 2 * MOST * Math.floor(i / MOST) + (i % MOST);
      [numbers[i], parts[i]] = [start.follows![at], start.follows![at + MOST]];
    }
    this.#still.setAttribute("skinIndex", new BufferAttribute(numbers, MOST)).setAttribute("skinWeight", new BufferAttribute(parts, MOST, true));
    if (amounts.length) {
      this.#still.morphAttributes.position = this.amounts.map((_, shape) => new BufferAttribute(start.shapes!.subarray(shape * positions.length, (shape + 1) * positions.length), 3));
      this.#still.morphTargetsRelative = true;
    }
    this.#still.setIndex(mesh.getIndex());
    for (const { start, count, materialIndex } of mesh.groups) this.#still.addGroup(start, count, materialIndex);
    mesh.boundingSphere = this.#still.boundingSphere = this.sphere;
  }

  /** What the graphics card draws of them. */
  get drawn(): BufferGeometry {
    return this.isOnCard ? this.#still : this.#mesh;
  }

  /** The points of now, which take the time of a slow frame. */
  get points(): BufferGeometry {
    if (this.#bent !== this.#second) {
      this.#bent = this.#second;
      this.#person.at(this.#second);
      this.#mesh.getAttribute("position").needsUpdate = this.#mesh.getAttribute("normal").needsUpdate = true;
    }
    return this.#mesh;
  }

  /** `hasLines` is for a drawing with the edges, which follow the points. */
  bend(second: number, hasLines = false): void {
    if (second !== this.#second) {
      this.#second = second;
      this.#person.pose(second);
      this.#person.amounts.forEach((amount, shape) => (this.amounts[shape] = amount));
      this.bones.moved();
      this.#fill(this.box);
    }
    if (hasLines || !this.isOnCard) void this.points;
  }

  /** What they fill now, from the points that are the furthest out. */
  #fill(box: Box3): void {
    if (this.#second === 0) return void box.copy(this.#atStart);
    const { rest, bones } = this.#person;
    const follows = this.#start.follows!;
    const whole = wholeOf(follows);
    box.makeEmpty();
    for (const vertex of this.#outermost) {
      let [x, y, z] = [rest.positions[3 * vertex], rest.positions[3 * vertex + 1], rest.positions[3 * vertex + 2]];
      this.amounts.forEach((amount, shape) => {
        const at = shape * rest.positions.length + 3 * vertex;
        [x, y, z] = [x + amount * this.#start.shapes![at], y + amount * this.#start.shapes![at + 1], z + amount * this.#start.shapes![at + 2]];
      });
      POINT.set(0, 0, 0);
      for (let i = 2 * MOST * vertex; i < 2 * MOST * vertex + MOST; i++) {
        const [part, at] = [follows[i + MOST] / whole, 16 * follows[i]];
        POINT.x += part * (bones[at] * x + bones[at + 4] * y + bones[at + 8] * z + bones[at + 12]);
        POINT.y += part * (bones[at + 1] * x + bones[at + 5] * y + bones[at + 9] * z + bones[at + 13]);
        POINT.z += part * (bones[at + 2] * x + bones[at + 6] * y + bones[at + 10] * z + bones[at + 14]);
      }
      box.expandByPoint(POINT);
    }
  }

  /** Where they are at some moments of a scene that takes `seconds`, the first and the last one among them. */
  samples(seconds: number, steps: number): Sample[] {
    if (this.#samples?.seconds === seconds && this.#samples.all.length === steps + 1) return this.#samples.all;
    const now = this.#second;
    const all = Array.from({ length: steps + 1 }, (_, step): Sample => {
      this.bend((seconds * step) / steps, true);
      const { positions } = this.#person;
      const points = new Float32Array(3 * Math.ceil(positions.length / 3 / SAMPLE));
      for (let i = 0; i < points.length; i++) points[i] = positions[3 * SAMPLE * Math.floor(i / 3) + (i % 3)];
      return { points, box: new Box3().setFromArray(positions) };
    });
    this.bend(now);
    all.reduce((box, sample) => box.union(sample.box), new Box3()).getBoundingSphere(this.sphere);
    this.#samples = { seconds, all };
    return all;
  }

  /** The sharp edges as pairs of vertices of the skin, so that they bend with it. */
  edges(): BufferGeometry {
    const { positions } = this.#start;
    const key = (from: ArrayLike<number>, vertex: number) => `${from[3 * vertex]} ${from[3 * vertex + 1]} ${from[3 * vertex + 2]}`;
    const vertices = new Map(Array.from({ length: positions.length / 3 }, (_, vertex) => [key(positions, vertex), vertex]));
    const still = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(this.#start.indices, 1));
    const ends = new EdgesGeometry(still, 1).getAttribute("position").array;
    const pairs = Uint32Array.from({ length: ends.length / 3 }, (_, end) => vertices.get(key(ends, end))!);
    return new BufferGeometry().setAttribute("position", this.#mesh.getAttribute("position")).setIndex(new BufferAttribute(pairs, 1));
  }

  /** Gives back what the graphics card has of them. */
  dispose(): void {
    this.#still.dispose();
    this.bones.dispose();
  }
}

/** Their skin in a scene. When the graphics card cannot bend it, this is a mesh like any other. */
export class SkinMesh extends SkinnedMesh {
  readonly #skin: Skin;

  constructor(skin: Skin, material: Material | Material[]) {
    super(skin.drawn, material);
    this.#skin = skin;
    this.bindMode = DetachedBindMode;
    this.bind(skin.bones, new Matrix4());
    if (skin.amounts.length) this.morphTargetInfluences = skin.amounts;
    this.boundingSphere = skin.sphere;
    this.#follow();
  }

  #follow(): void {
    const { isOnCard } = this.#skin;
    if (this.isSkinnedMesh === isOnCard) return;
    Object.assign(this, { isSkinnedMesh: isOnCard, geometry: this.#skin.drawn });
  }

  /** three.js calls this before it draws a scene. */
  override updateMatrixWorld(force?: boolean): void {
    this.#follow();
    super.updateMatrixWorld(force);
  }

  /** The card does not say where it put the points, so the ones that are near the ray are found here. */
  override raycast(ray: Raycaster, hits: Intersection[]): void {
    const box = AROUND.copy(this.#skin.box);
    box.expandByScalar(box.getSize(POINT).length() * BESIDE).applyMatrix4(this.matrixWorld);
    if (!ray.ray.intersectsBox(box)) return;
    const mesh = new Mesh(this.#skin.points, this.material);
    mesh.matrixWorld = this.matrixWorld;
    mesh.raycast(ray, hits);
  }
}

/** The ends of lines one after the other, also of the ones that name their vertices. */
export function endsOf(lines: BufferGeometry): Float32Array {
  const positions = lines.getAttribute("position").array as Float32Array;
  const index = lines.getIndex()?.array;
  if (!index) return positions;
  const ends = new Float32Array(3 * index.length);
  for (let i = 0; i < ends.length; i++) ends[i] = positions[3 * index[Math.floor(i / 3)] + (i % 3)];
  return ends;
}

/** The same points where a matrix puts them, in one list. */
export function placed(points: Float32Array, places: readonly Matrix4[]): Float32Array {
  const all = new Float32Array(points.length * places.length);
  places.forEach((place, i) => {
    const copy = all.subarray(i * points.length, (i + 1) * points.length);
    copy.set(points);
    new BufferAttribute(copy, 3).applyMatrix4(place);
  });
  return all;
}
