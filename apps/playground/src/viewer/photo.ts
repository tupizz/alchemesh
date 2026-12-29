/** Pictures of a scene for a model, drawn by the renderer of the page beside what the person sees. */
import {
  Box3,
  DoubleSide,
  FrontSide,
  Group,
  InstancedMesh,
  type Material,
  type Mesh,
  MeshBasicMaterial,
  type OrthographicCamera,
  type PerspectiveCamera,
  Scene,
  Vector3,
  type WebGLRenderer,
} from "three";
import type { View } from "../engine/types.ts";
import { TurntableCamera } from "./camera.ts";
import { Film, toCanvas } from "./film.ts";
import { isGlass } from "./glass.ts";
import type { Backdrops } from "./lighting/backdrops.ts";
import type { Lamp } from "./lighting/lamps.ts";
import { Lighting } from "./lighting/lighting.ts";
import { studio } from "./lighting/studio.ts";
import type { Solid } from "./reach.ts";

export interface Thing {
  name: string;
  mesh: Mesh;
  solid: Solid;
}

export interface Photo {
  canvas: OffscreenCanvas;
  /** Not the one that was asked for, when the thing cannot be seen from there. */
  view: View;
  /** `null` for the whole scene, also when no view shows the thing. */
  name: string | null;
  /** The other things hide the one that was asked for, so they are not in the picture. */
  isAlone: boolean;
  /** Where the thing that was asked for cannot be seen from, even with nothing in front of it. */
  unseenFrom: Side[];
}

type Side = Exclude<View, "quad">;

/** A square in the picture. The place is of its upper left corner. */
interface Frame {
  from: Side;
  x: number;
  y: number;
  side: number;
  /** Less than the side for a picture that lies down. */
  height?: number;
}

/** The points of a frame that a thing covers, and the ones where nothing is in front of it. */
interface Sight {
  frame: Frame;
  seen: number;
  whole: number;
  /** The points that it covers from edge to edge. */
  full: number;
}

const SIDE = 640;
const QUAD = ["front", "right", "top", "iso"] as const;
const SIDES = [...QUAD, "back", "left"] as const;
/** With fewer points than this, nobody finds a thing in the picture. */
const PATCH = 12;
/** Of 255. Between two colours that are nearer than this nobody sees a line. */
const STEP = 6;
/** With less than this part of a thing in sight, the picture would be about something else. */
const ENOUGH = 0.4;

/**
 * It keeps its scene, its shadows and its cameras, because a model often looks many times at the
 * same things, and three.js keeps what glass needs for each camera that it meets.
 */
export class Photographer {
  #renderer: WebGLRenderer;
  #lighting: Lighting;
  #scene = new Scene();
  #model = new Group();
  #things: Thing[] = [];
  #box = new Box3();
  /** The one thing that the light is set for, or `null` for all of them. */
  #lit: string | null | undefined;
  #turntable = new TurntableCamera();
  #film: Film;

  constructor(renderer: WebGLRenderer, backdrops: Backdrops) {
    this.#renderer = renderer;
    this.#film = new Film(renderer, SIDE, SIDE);
    this.#scene.add(this.#model);
    this.#lighting = new Lighting(renderer, this.#scene, backdrops, studio);
  }

  /** The things that the next pictures show. */
  place(things: Thing[], lamps: readonly Lamp[] = []): void {
    this.#lighting.use(studio, lamps);
    this.#model.clear();
    for (const { mesh } of this.#things) if (mesh instanceof InstancedMesh) mesh.dispose();
    this.#things = things;
    this.#box = boxOf(things);
    this.#lit = undefined;
    for (const { mesh } of things) this.#model.add(mesh);
  }

  /** Of one thing in its place, or of all of them. */
  take(view: View, name: string | null): Photo {
    if (name === null) return this.#print(view, null, false, []);
    const sights = framesOf(view).map((frame) => this.#sight(name, frame));
    const isAlone = sights.some(isHidden);
    const unseenFrom = sights.filter((sight) => !this.#isClear(name, sight, isAlone)).map(({ frame }) => frame.from);
    if (unseenFrom.length < sights.length) return this.#print(view, name, isAlone, unseenFrom);
    const best = SIDES.flatMap(framesOf)
      .map((frame) => this.#sight(name, frame))
      .reduce((a, b) => (b.whole > a.whole ? b : a));
    return this.#isClear(name, best, isHidden(best)) ? this.#print(best.frame.from, name, isHidden(best), unseenFrom) : this.#print(view, null, false, unseenFrom);
  }

  #solids(name: string | null): Solid[] {
    return this.#things.filter((thing) => name === null || thing.name === name).map(({ solid }) => solid);
  }

  #print(view: View, name: string | null, isAlone: boolean, unseenFrom: Side[]): Photo {
    const subject = this.#solids(name);
    const frames = framesOf(view);
    this.#light(isAlone ? name : null);
    for (const frame of frames) {
      const camera = this.#aim(subject, frame);
      this.#lighting.draw(camera, this.#turntable.distance);
    }
    const canvas = toCanvas(this.#film.develop());
    if (frames.length > 1) for (const frame of frames) label(canvas.getContext("2d")!, frame);
    return { canvas, view, name, isAlone, unseenFrom };
  }

  /** All of the things from the corner, lying down: three to two, for a person. */
  takeWide(): OffscreenCanvas {
    this.#light(null);
    const height = Math.round((SIDE * 2) / 3);
    const camera = this.#aim(this.#things.map(({ solid }) => solid), { from: "iso", x: 0, y: 0, side: SIDE, height });
    this.#lighting.draw(camera, this.#turntable.distance);
    const canvas = new OffscreenCanvas(SIDE, height);
    canvas.getContext("2d")!.putImageData(this.#film.develop(), 0, 0);
    return canvas;
  }

  dispose(): void {
    this.place([]);
    this.#film.dispose();
    this.#lighting.dispose();
  }

  #light(only: string | null): void {
    if (this.#lit === only) return;
    this.#lit = only;
    for (const { name, mesh } of this.#things) mesh.visible = only === null || name === only;
    this.#lighting.fit(boxOf(this.#things.filter(({ mesh }) => mesh.visible)));
  }

  /** What is drawn next falls on this square of the film. */
  #aim(subject: Solid[], { from, x, y, side, height = side }: Frame): PerspectiveCamera | OrthographicCamera {
    this.#turntable.resize(side / height);
    this.#turntable.isOrthographic = from !== "iso";
    this.#turntable.look(from, false);
    this.#turntable.frame(subject, false);
    this.#turntable.update(0);
    const camera = this.#turntable.active;
    seeAll(camera, this.#box, this.#turntable.distance);
    const { target } = this.#film;
    target.viewport.set(x, SIDE - height - y, side, height);
    target.scissor.copy(target.viewport);
    this.#renderer.setRenderTarget(target);
    return camera;
  }

  #sight(name: string, frame: Frame): Sight {
    const camera = this.#aim(this.#solids(name), frame);
    const paint = (color: number, side: typeof FrontSide | typeof DoubleSide) => new MeshBasicMaterial({ color, side, toneMapped: false });
    const paints = [paint(0xffffff, FrontSide), paint(0xffffff, DoubleSide), paint(0, FrontSide), paint(0, DoubleSide)];
    const before = this.#things.map(({ mesh }) => ({ mesh, material: mesh.material, visible: mesh.visible }));
    for (const { name: other, mesh } of this.#things) {
      const materials = mesh.material as Material[];
      mesh.visible = other === name || !materials.every(isGlass);
      mesh.material = materials.map((material) => paints[Number(material.side === DoubleSide) + (other === name ? 0 : 2)]);
    }
    const count = () => {
      this.#renderer.render(this.#model, camera);
      const pixels = this.#read(frame);
      let [sum, full] = [0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        sum += pixels[i] / 255;
        full += Number(pixels[i] === 255);
      }
      return { sum, full };
    };
    const { sum: seen } = count();
    for (const { name: other, mesh } of this.#things) mesh.visible = other === name;
    const { sum: whole, full } = count();
    for (const { mesh, ...rest } of before) Object.assign(mesh, rest);
    for (const paint of paints) paint.dispose();
    return { frame, seen, whole, full };
  }

  /** A thing that is thinner than a point can still be a line in the picture, but not if it is clear glass or has the colour of what is behind it. */
  #isClear(name: string, { frame, whole, full }: Sight, isAlone: boolean): boolean {
    return full >= PATCH || (whole >= PATCH && this.#trace(name, frame, isAlone) >= PATCH);
  }

  /** How many points look different without the thing. Its shadow stays. */
  #trace(name: string, frame: Frame, isAlone: boolean): number {
    this.#light(isAlone ? name : null);
    const camera = this.#aim(this.#solids(name), frame);
    const meshes = this.#things.filter((thing) => thing.name === name).map(({ mesh }) => mesh);
    const [there, gone] = [true, false].map((isThere) => {
      for (const mesh of meshes) mesh.visible = isThere;
      this.#lighting.draw(camera, this.#turntable.distance);
      return this.#read(frame);
    });
    for (const mesh of meshes) mesh.visible = true;
    let sum = 0;
    for (let i = 0; i < there.length; i += 4) sum += Number([i, i + 1, i + 2].some((k) => Math.abs(there[k] - gone[k]) > STEP));
    return sum;
  }

  #read({ x, y, side }: Frame): Uint8Array {
    const pixels = new Uint8Array(side * side * 4);
    this.#renderer.readRenderTargetPixels(this.#film.target, x, SIDE - side - y, side, side, pixels);
    return pixels;
  }
}

const isHidden = ({ seen, whole }: Sight) => whole >= PATCH && seen < whole * ENOUGH;

function framesOf(view: View): Frame[] {
  const views = view === "quad" ? QUAD : [view];
  const columns = Math.sqrt(views.length);
  const side = SIDE / columns;
  return views.map((from, i) => ({ from, x: (i % columns) * side, y: Math.floor(i / columns) * side, side }));
}

const boxOf = (things: Thing[]) => things.reduce((all, { solid }) => all.union(solid.box), new Box3());

/** A camera that is set for a small thing would leave out the wall in front of it, and the one behind. */
function seeAll(camera: PerspectiveCamera | OrthographicCamera, box: Box3, distance: number): void {
  const ahead = camera.getWorldDirection(new Vector3());
  const center = box.getCenter(new Vector3()).sub(camera.position).dot(ahead);
  const half = box.getSize(new Vector3()).length() / 2;
  camera.near = Math.max("isOrthographicCamera" in camera ? -Infinity : distance * 0.01, Math.min(camera.near, center - half));
  camera.far = Math.max(camera.far, center + half);
  camera.updateProjectionMatrix();
}

function label(paper: OffscreenCanvasRenderingContext2D, { from, x, y }: Frame): void {
  paper.font = "600 13px sans-serif";
  paper.fillStyle = "#1d1d1d";
  paper.fillText(from, x + 10, y + 20);
}
