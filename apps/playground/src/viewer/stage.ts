/** The scene as a video shows it. What a person sees before is drawn by the same code as the file. */
import { type Box3, type BufferGeometry, Color, InstancedMesh, type InterleavedBufferAttribute, type OrthographicCamera, type PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { Movement } from "../engine/movement.ts";
import { type Body, put } from "./bodies.ts";
import type { Backdrops } from "./lighting/backdrops.ts";
import type { Environment } from "./lighting/environment.ts";
import type { Lamp } from "./lighting/lamps.ts";
import { Lighting } from "./lighting/lighting.ts";
import type { Size } from "./shot.ts";
import { endsOf } from "./skin.ts";

export interface Actor extends Body {
  name: string;
}

export class Stage {
  readonly #scene = new Scene();
  readonly #lighting: Lighting;
  readonly #actors: Map<string, Actor>;
  readonly #movement: Movement | null;
  readonly box: Box3;
  /** Puts the skin of the people where it is at a second. The view has the same ones. */
  readonly #bend: (second: number) => void;
  readonly #hasSkin: boolean;
  #second = NaN;

  /** `box` has all the places of the parts, so the light stays still while they move. */
  constructor(renderer: WebGLRenderer, backdrops: Backdrops, environment: Environment, lamps: readonly Lamp[], actors: Actor[], movement: Movement | null, box: Box3, bend: (second: number) => void, hasSkin: boolean) {
    this.#lighting = new Lighting(renderer, this.#scene, backdrops, environment, lamps);
    this.#actors = new Map(actors.map((actor) => [actor.name, actor]));
    this.#movement = movement;
    this.box = box;
    this.#bend = bend;
    this.#hasSkin = hasSkin;
    for (const { group } of actors) this.#scene.add(group);
  }

  /** Puts everything where it is at a second. It `isOther` when that second is not what it was. */
  goTo(second: number, isOther = false): void {
    if (second === this.#second && !isOther) return;
    const isFirst = Number.isNaN(this.#second);
    this.#second = second;
    const moved = new Set<Actor>();
    for (const placed of this.#movement?.at(second) ?? []) {
      const actor = this.#actors.get(placed.part);
      if (actor && put(actor, placed)) moved.add(actor);
    }
    for (const { group } of moved) for (const child of group.children) if (child instanceof InstancedMesh) child.computeBoundingSphere();
    // The shadows are the ones of before when only the camera moved. A skin moves in another way than a part.
    if (isFirst || moved.size || this.#hasSkin) this.#lighting.fit(this.box);
  }

  /** `picture` is the place of the video when the drawing is larger, as in the 3D view. */
  draw(camera: PerspectiveCamera | OrthographicCamera, picture: (Size & { left: number; top: number; whole: Size }) | null = null, isInHurry = false): void {
    this.#bend(this.#second);
    const distance = camera.position.distanceTo(this.box.getCenter(new Vector3()));
    const { background } = this.#scene;
    if (!picture || !background || background instanceof Color || !("repeat" in background)) return this.#lighting.draw(camera, distance, isInHurry);
    // The picture has the whole background, and what is around it goes on with the colours of its edge.
    const { left, top, width, height, whole } = picture;
    camera.setViewOffset(width, height, -left, -top, whole.width, whole.height);
    background.repeat.set(whole.width / width, whole.height / height);
    background.offset.set(-left / width, -(whole.height - top - height) / height);
    try {
      this.#lighting.draw(camera, distance, isInHurry);
    } finally {
      background.repeat.set(1, 1);
      background.offset.set(0, 0);
      background.updateMatrix();
    }
  }

  dispose(): void {
    for (const { group } of this.#actors.values()) for (const child of group.children) if (child instanceof InstancedMesh) child.dispose();
    this.#lighting.dispose();
  }
}

/** The edges of parts as lines that are as wide in the file as in the view, where WebGL would make each one a point wide. */
export class Edges {
  readonly #material: LineMaterial;
  readonly #size: Size;
  readonly #shapes = new Map<BufferGeometry, LineSegmentsGeometry>();

  /** `size` is of the whole drawing, in points of the page. */
  constructor(color: Color, width: number, size: Size) {
    this.#material = new LineMaterial({ color, toneMapped: false, linewidth: width });
    this.#size = size;
  }

  of(edges: BufferGeometry): LineSegments2 {
    const shape = this.#shapes.get(edges) ?? new LineSegmentsGeometry().setPositions(endsOf(edges));
    this.#shapes.set(edges, shape);
    const lines = new LineSegments2(shape, this.#material);
    // three.js takes the size of the screen here, also for a drawing that has another one.
    lines.onBeforeRender = () => {
      this.#material.resolution.set(this.#size.width, this.#size.height);
      this.#material.uniformsNeedUpdate = true;
    };
    return lines;
  }

  /** Takes the lines of the people along with their skin. */
  follow(): void {
    for (const [edges, shape] of this.#shapes) {
      if (!edges.getIndex()) continue;
      const { data } = shape.getAttribute("instanceStart") as InterleavedBufferAttribute;
      data.array.set(endsOf(edges));
      data.needsUpdate = true;
    }
  }

  dispose(): void {
    this.#material.dispose();
    for (const shape of this.#shapes.values()) shape.dispose();
  }
}
