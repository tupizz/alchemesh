import { BackSide, Box3, Color, Group, Matrix4, Mesh, MeshBasicMaterial, OctahedronGeometry, Vector3 } from "three";
import type { Vec3 } from "../engine/types.ts";
import { type Eye, sizeAt } from "./gizmo.ts";
import type { Solid } from "./reach.ts";

const COLOR = new Color("#ff4fd0");
const LIT = new Color("#ffc4f0");
const SHAPE = new OctahedronGeometry(0.075);
const EDGE = new OctahedronGeometry(0.1);
/** They are as large in a low view as in one of this many pixels. */
const LEAST_HEIGHT = 850;
/** How many pixels from its middle a handle can be hit. */
const REACH = { mouse: 16, touch: 22 };
/** What a camera leaves free over and under them, as a part of the height they have together. */
const ROOM = 0.03;

export interface Target {
  name: string;
  at: Vec3;
}

/** A point of the view in pixels, from its top left corner. */
interface Spot {
  x: number;
  y: number;
}

/** A handle on each point that a hand can take. They keep their size on the screen. */
export class Targets extends Group {
  #colors = new Map<string, MeshBasicMaterial>();
  #edge = new MeshBasicMaterial({ color: "#1d1d1d", side: BackSide, toneMapped: false });

  show(targets: readonly Target[]): void {
    this.#clear();
    for (const { name, at } of targets) {
      const color = new MeshBasicMaterial({ color: COLOR, toneMapped: false });
      this.#colors.set(name, color);
      const handle = new Group().add(new Mesh(EDGE, this.#edge), new Mesh(SHAPE, color));
      handle.name = name;
      handle.position.set(...at);
      this.add(handle);
    }
  }

  /** Their middles, and some room over and under them, for a camera that has to see them all. */
  get solid(): Solid {
    const middles = this.children.map(({ position }) => position);
    const room = ROOM * new Box3().setFromPoints(middles).getSize(new Vector3()).z;
    const points = [-room, 0, room].flatMap((by) => middles.map(({ x, y, z }) => new Vector3(x, y, z + by)));
    return { positions: new Float32Array(points.flatMap((point) => point.toArray())), matrices: [new Matrix4().toArray()], box: new Box3().setFromPoints(points) };
  }

  at(name: string): Vec3 | null {
    return (this.getObjectByName(name)?.position.toArray() as Vec3 | undefined) ?? null;
  }

  move(name: string, at: Vec3): void {
    this.getObjectByName(name)?.position.set(...at);
  }

  /** Returns true when the look changed. */
  hover(hovered: string | null): boolean {
    let changed = false;
    for (const [name, { color }] of this.#colors) {
      const wanted = name === hovered ? LIT : COLOR;
      changed ||= !color.equals(wanted);
      color.copy(wanted);
    }
    return changed;
  }

  follow(camera: Eye, height: number): void {
    const larger = Math.max(1, LEAST_HEIGHT / height);
    for (const handle of this.children) handle.scale.setScalar(sizeAt(handle.position, camera) * larger);
    this.updateMatrixWorld();
  }

  /** Where a handle is in the view. `null` behind the camera. */
  spot(name: string, camera: Eye, width: number, height: number): Spot | null {
    const at = this.at(name);
    if (!at) return null;
    const { x, y, z } = new Vector3(...at).project(camera);
    return Math.abs(z) > 1 ? null : { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
  }

  /** The handle that is nearest to the pointer. */
  pick({ x, y }: Spot, by: keyof typeof REACH, camera: Eye, width: number, height: number): string | null {
    let [nearest, least]: [string | null, number] = [null, REACH[by]];
    for (const { name } of this.children) {
      const spot = this.spot(name, camera, width, height);
      const far = spot ? Math.hypot(spot.x - x, spot.y - y) : Infinity;
      if (far < least) [nearest, least] = [name, far];
    }
    return nearest;
  }

  dispose(): void {
    this.#clear();
    this.#edge.dispose();
  }

  #clear(): void {
    this.clear();
    for (const color of this.#colors.values()) color.dispose();
    this.#colors.clear();
  }
}
