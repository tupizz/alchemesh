/** What is behind and around the scenes, painted and baked once. To bake a room is the slowest thing that the viewer does. */
import { CanvasTexture, Mesh, type Object3D, PMREMGenerator, Scene, SRGBColorSpace, type Texture, type WebGLRenderer, type WebGLRenderTarget } from "three";
import type { Environment } from "./environment.ts";

export interface Backdrop {
  background: Texture;
  around: Texture | null;
}

export class Backdrops {
  #renderer: WebGLRenderer;
  #made = new Map<Environment, Backdrop>();
  /** Two environments can stand in the same room. */
  #rooms = new Map<() => Object3D, WebGLRenderTarget>();

  constructor(renderer: WebGLRenderer) {
    this.#renderer = renderer;
  }

  of(environment: Environment): Backdrop {
    const known = this.#made.get(environment);
    if (known) return known;
    const made = { background: gradient(environment.background), around: environment.around && this.#room(environment.around) };
    this.#made.set(environment, made);
    return made;
  }

  /** What is asked for after this is painted and baked again. */
  dispose(): void {
    for (const { background } of this.#made.values()) background.dispose();
    for (const room of this.#rooms.values()) room.dispose();
    this.#made.clear();
    this.#rooms.clear();
  }

  #room(around: () => Object3D): Texture {
    const room = this.#rooms.get(around) ?? this.#bake(around());
    this.#rooms.set(around, room);
    return room.texture;
  }

  #bake(around: Object3D) {
    const generator = new PMREMGenerator(this.#renderer);
    const scene = new Scene();
    scene.add(around);
    const target = generator.fromScene(scene);
    generator.dispose();
    around.traverse((piece) => {
      if (!(piece instanceof Mesh)) return;
      piece.geometry.dispose();
      piece.material.dispose();
    });
    return target;
  }
}

function gradient([top, bottom]: Environment["background"]): CanvasTexture {
  const [width, height] = [256, 1024];
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, height);
  const [from, to] = [top, bottom].map((color) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)));
  for (let i = 0; i < width * height; i++) {
    const down = Math.floor(i / width) / (height - 1);
    // Two neighbouring grays, mixed by chance: without it the eye finds a line at each step.
    const chance = Math.random();
    for (let k = 0; k < 3; k++) image.data[i * 4 + k] = Math.floor(from[k] + (to[k] - from[k]) * down + chance);
    image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
