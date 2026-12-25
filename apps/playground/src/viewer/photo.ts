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
  SRGBColorSpace,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import type { View } from "../engine/types.ts";
import { TurntableCamera, type ViewName } from "./camera.ts";
import type { Backdrops } from "./lighting/backdrops.ts";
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
  /** The other things hide the one that was asked for, so they are not in the picture. */
  isAlone: boolean;
}

/** A square in the picture. The place is of its upper left corner. */
interface Frame {
  from: ViewName;
  x: number;
  y: number;
  side: number;
}

const SIDE = 640;
const QUAD = ["front", "right", "top", "iso"] as const;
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
  #film = new WebGLRenderTarget(SIDE, SIDE, { samples: 4, colorSpace: SRGBColorSpace, internalFormat: "RGBA8" });

  constructor(renderer: WebGLRenderer, backdrops: Backdrops) {
    this.#renderer = renderer;
    // Only for a target of this kind does three.js use the tones and the colours of the screen.
    Object.assign(this.#film, { isXRRenderTarget: true, scissorTest: true });
    this.#scene.add(this.#model);
    this.#lighting = new Lighting(renderer, this.#scene, backdrops, studio);
  }

  /** The things that the next pictures show. */
  place(things: Thing[]): void {
    this.#model.clear();
    for (const { mesh } of this.#things) if (mesh instanceof InstancedMesh) mesh.dispose();
    this.#things = things;
    this.#box = boxOf(things);
    this.#lit = undefined;
    for (const { mesh } of things) this.#model.add(mesh);
  }

  /** Of one thing in its place, or of all of them. */
  take(view: View, name: string | null): Photo {
    const views = view === "quad" ? QUAD : [view];
    const columns = Math.sqrt(views.length);
    const side = SIDE / columns;
    const frames = views.map((from, i): Frame => ({ from, x: (i % columns) * side, y: Math.floor(i / columns) * side, side }));
    const subject = this.#things.filter((thing) => name === null || thing.name === name).map(({ solid }) => solid);
    const isAlone = name !== null && frames.some((frame) => this.#inSight(name, subject, frame) < ENOUGH);
    this.#light(isAlone ? name : null);
    for (const frame of frames) {
      const camera = this.#aim(subject, frame);
      this.#lighting.draw(camera, this.#turntable.distance);
    }
    const canvas = this.#develop();
    if (frames.length > 1) for (const frame of frames) label(canvas.getContext("2d")!, frame);
    return { canvas, isAlone };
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
  #aim(subject: Solid[], { from, x, y, side }: Frame): PerspectiveCamera | OrthographicCamera {
    this.#turntable.isOrthographic = from !== "iso";
    this.#turntable.look(from, false);
    this.#turntable.frame(subject, false);
    this.#turntable.update(0);
    const camera = this.#turntable.active;
    seeAll(camera, this.#box, this.#turntable.distance);
    this.#film.viewport.set(x, SIDE - side - y, side, side);
    this.#film.scissor.copy(this.#film.viewport);
    this.#renderer.setRenderTarget(this.#film);
    return camera;
  }

  /** How much of a thing nothing else hides, from 0 to 1. What the picture is too small to show counts as hidden. */
  #inSight(name: string, subject: Solid[], frame: Frame): number {
    const camera = this.#aim(subject, frame);
    const { x, y, side } = frame;
    const paint = (color: number, side: typeof FrontSide | typeof DoubleSide) => new MeshBasicMaterial({ color, side, toneMapped: false });
    const paints = [paint(0xffffff, FrontSide), paint(0xffffff, DoubleSide), paint(0, FrontSide), paint(0, DoubleSide)];
    const before = this.#things.map(({ mesh }) => ({ mesh, material: mesh.material, visible: mesh.visible }));
    for (const { name: other, mesh } of this.#things) {
      const materials = mesh.material as Material[];
      mesh.visible = other === name || !materials.every(isClear);
      mesh.material = materials.map((material) => paints[Number(material.side === DoubleSide) + (other === name ? 0 : 2)]);
    }
    const count = () => {
      const pixels = new Uint8Array(side * side * 4);
      this.#renderer.render(this.#model, camera);
      this.#renderer.readRenderTargetPixels(this.#film, x, SIDE - side - y, side, side, pixels);
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4) sum += pixels[i];
      return sum;
    };
    const seen = count();
    for (const { name: other, mesh } of this.#things) mesh.visible = other === name;
    const whole = count();
    for (const { mesh, ...rest } of before) Object.assign(mesh, rest);
    for (const paint of paints) paint.dispose();
    return whole ? seen / whole : 0;
  }

  #develop(): OffscreenCanvas {
    const row = SIDE * 4;
    const film = new Uint8Array(row * SIDE);
    this.#renderer.readRenderTargetPixels(this.#film, 0, 0, SIDE, SIDE, film);
    this.#renderer.setRenderTarget(null);
    const image = new ImageData(SIDE, SIDE);
    // The first row of the film is the lowest one.
    for (let y = 0; y < SIDE; y++) image.data.set(film.subarray(y * row, (y + 1) * row), (SIDE - 1 - y) * row);
    const canvas = new OffscreenCanvas(SIDE, SIDE);
    canvas.getContext("2d")!.putImageData(image, 0, 0);
    return canvas;
  }
}

const boxOf = (things: Thing[]) => things.reduce((all, { solid }) => all.union(solid.box), new Box3());

/** People see through it. */
const isClear = (material: Material & { transmission?: number }) => material.transparent || Boolean(material.transmission);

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
