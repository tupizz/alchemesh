import { BackSide, Color, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, type Raycaster, SphereGeometry, Vector3 } from "three";
import type { Target } from "../engine/joints.ts";
import type { Vec3 } from "../engine/types.ts";
import { type Eye, sizeAt } from "./gizmo.ts";

const COLOR = new Color("#ff4fd0");
const LIT = new Color("#ffc4f0");
const SHAPE = new OctahedronGeometry(0.075);
const EDGE = new OctahedronGeometry(0.1);
/** Wider than what is seen, so that a finger can hit it. */
const AREA = new SphereGeometry(0.15, 12, 8);

/** A handle on each point that a joint follows. They keep their size on the screen. */
export class Targets extends Group {
  #colors = new Map<string, MeshBasicMaterial>();
  #edge = new MeshBasicMaterial({ color: "#1d1d1d", side: BackSide, toneMapped: false });
  #area = new MeshBasicMaterial({ visible: false });

  show(targets: readonly Target[]): void {
    this.#clear();
    for (const { joint, at } of targets) {
      const color = new MeshBasicMaterial({ color: COLOR, toneMapped: false });
      this.#colors.set(joint, color);
      const handle = new Group().add(new Mesh(EDGE, this.#edge), new Mesh(SHAPE, color), new Mesh(AREA, this.#area));
      handle.name = joint;
      handle.position.set(...at);
      this.add(handle);
    }
  }

  at(joint: string): Vec3 | null {
    return (this.getObjectByName(joint)?.position.toArray() as Vec3 | undefined) ?? null;
  }

  move(joint: string, at: Vec3): void {
    this.getObjectByName(joint)?.position.set(...at);
  }

  /** Returns true when the look changed. */
  hover(joint: string | null): boolean {
    let changed = false;
    for (const [name, { color }] of this.#colors) {
      const wanted = name === joint ? LIT : COLOR;
      changed ||= !color.equals(wanted);
      color.copy(wanted);
    }
    return changed;
  }

  follow(camera: Eye): void {
    for (const handle of this.children) handle.scale.setScalar(sizeAt(handle.position, camera));
    this.updateMatrixWorld();
  }

  /** The hand can be faster than the next frame, so they get their places here too. */
  pick(ray: Raycaster, camera: Eye): string | null {
    this.follow(camera);
    return ray.intersectObjects(this.children)[0]?.object.parent?.name ?? null;
  }

  dispose(): void {
    this.#clear();
    this.#edge.dispose();
    this.#area.dispose();
  }

  #clear(): void {
    this.clear();
    for (const color of this.#colors.values()) color.dispose();
    this.#colors.clear();
  }
}
