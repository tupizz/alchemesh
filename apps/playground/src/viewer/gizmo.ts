import { BoxGeometry, type BufferGeometry, Color, ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, type OrthographicCamera, type PerspectiveCamera, type Raycaster, SphereGeometry, TorusGeometry, Vector3 } from "three";

export type Tool = "move" | "rotate" | "scale";
export type Axis = 0 | 1 | 2;
export type Eye = PerspectiveCamera | OrthographicCamera;
/** An axis, or all of them at once. */
export type Handle = Axis | "all";

const COLORS = ["#ff3352", "#8bdc00", "#2890ff"];
const EDGE = "#4a4a4a";
const LIT = new Color("#ffffff");
/** Length of an arrow as a fraction of the height of the view. */
const SIZE = 0.13;
/** How far the ring and the end of an arrow are from the middle, in arrows. */
export const RING = 1.35;
export const ARROW = 1.06;
/** Of the dark line of the ring, and of the white one on it. */
const WIDTHS = [0.024, 0.013];

/** The length in the scene that has the size of a handle on the screen. */
export function sizeAt(place: Vector3, camera: Eye): number {
  const height = "isOrthographicCamera" in camera ? camera.top * 2 : 2 * camera.position.distanceTo(place) * Math.tan((camera.fov * Math.PI) / 360);
  return Math.max(height * SIZE, 1e-9);
}

/** The handles of the selection. They keep their size on the screen. */
export class Gizmo extends Group {
  #tools: Record<Tool, Group> = { move: new Group(), rotate: new Group(), scale: new Group() };
  #tool: Tool = "move";
  #hovered: Handle | "ring" | null = null;
  /** Turns the part around the vertical while the arrows are there, so that nobody has to change the tool. */
  #ring = new Group();
  /** Whether what is selected can turn like that. */
  turns = false;

  constructor() {
    super();
    for (const axis of [0, 1, 2] as const) {
      this.#add("move", axis, [new CylinderGeometry(0.012, 0.012, 0.72, 8).translate(0, 0.52, 0), new ConeGeometry(0.055, 0.2, 20).translate(0, 0.96, 0)], new CylinderGeometry(0.11, 0.11, 0.95, 8).translate(0, 0.65, 0));
      this.#add("scale", axis, [new CylinderGeometry(0.012, 0.012, 0.76, 8).translate(0, 0.54, 0), new BoxGeometry(0.1, 0.1, 0.1).translate(0, 0.95, 0)], new CylinderGeometry(0.11, 0.11, 0.95, 8).translate(0, 0.65, 0));
      this.#add("rotate", axis, [new TorusGeometry(0.9, 0.012, 8, 96).rotateX(Math.PI / 2)], new TorusGeometry(0.9, 0.09, 6, 48).rotateX(Math.PI / 2));
    }
    for (const tool of ["move", "scale"] as const) this.#add(tool, "all", [new SphereGeometry(0.06, 20, 12)], new SphereGeometry(0.15, 12, 8));
    // Under the arrows, also from the side, where all of them are on one line. The dark one is the edge of the white one.
    for (const [i, color] of [EDGE, "#ffffff"].entries()) {
      const line = new Mesh(new TorusGeometry(RING, WIDTHS[i], 8, 128), new MeshBasicMaterial({ color, depthWrite: false, toneMapped: false }));
      line.renderOrder = -1;
      this.#ring.add(line);
    }
    const target = new Mesh(new TorusGeometry(RING, 0.09, 6, 64), new MeshBasicMaterial({ visible: false }));
    target.userData = { target: true };
    this.#ring.add(target);
    this.add(this.#ring, ...Object.values(this.#tools));
    this.tool = "move";
    this.visible = false;
  }

  set tool(tool: Tool) {
    this.#tool = tool;
    for (const [name, group] of Object.entries(this.#tools)) group.visible = name === tool;
  }
  get tool(): Tool {
    return this.#tool;
  }

  /** Returns true when the look changed. */
  hover(handle: Handle | "ring" | null): boolean {
    if (handle === this.#hovered) return false;
    this.#hovered = handle;
    for (const tool of Object.values(this.#tools)) {
      for (const child of tool.children) {
        const { handle: own, color } = child.userData;
        if (color) ((child as Mesh).material as MeshBasicMaterial).color.copy(color).lerp(LIT, own === handle ? 0.65 : 0);
      }
    }
    ((this.#ring.children[0] as Mesh).material as MeshBasicMaterial).color.set(handle === "ring" ? "#ffffff" : EDGE);
    return true;
  }

  /** While the hand turns, only the ring is there, and it is as wide as the hand made it. */
  follow(center: Vector3, camera: Eye, held: { factor: number } | null = null): void {
    this.#ring.visible = held !== null || (this.turns && this.#tool === "move");
    this.#widen(RING * (held?.factor ?? 1));
    this.#tools[this.#tool].visible = held === null;
    this.position.copy(center);
    this.scale.setScalar(sizeAt(center, camera));
    this.updateMatrixWorld();
  }

  /** Only the ring gets wider, and its line stays as thin as it is. */
  #widen(reach: number): void {
    for (const [i, width] of WIDTHS.entries()) {
      const line = this.#ring.children[i] as Mesh<TorusGeometry>;
      if (line.geometry.parameters.radius === reach) continue;
      line.geometry.dispose();
      line.geometry = new TorusGeometry(reach, width, 8, 128);
    }
  }

  pick(ray: Raycaster): Handle | "ring" | null {
    if (!this.visible) return null;
    const targets = this.#tools[this.#tool].children.filter((child) => child.userData.target);
    const [arrow] = ray.intersectObjects(targets, false);
    if (arrow) return arrow.object.userData.handle;
    return this.#ring.visible && ray.intersectObject(this.#ring.children.at(-1)!, false).length ? "ring" : null;
  }

  dispose(): void {
    this.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      child.geometry.dispose();
      child.material.dispose();
    });
  }

  /** Shapes that are seen, and a wider one that is only there to be hit. */
  #add(tool: Tool, handle: Handle, shapes: BufferGeometry[], target: BufferGeometry): void {
    const color = new Color(handle === "all" ? "#e6e6e6" : COLORS[handle]);
    for (const shape of [...shapes, target]) {
      const mesh = new Mesh(shape, new MeshBasicMaterial({ color, toneMapped: false }));
      mesh.userData = shape === target ? { handle, target: true } : { handle, color };
      if (shape === target) (mesh.material as MeshBasicMaterial).visible = false;
      if (handle === 0) mesh.rotation.z = -Math.PI / 2;
      if (handle === 2) mesh.rotation.x = Math.PI / 2;
      this.#tools[tool].add(mesh);
    }
  }
}
