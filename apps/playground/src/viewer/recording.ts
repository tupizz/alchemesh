/** Draws the frames of a video beside what the person sees. It has the scene of the moment when it was asked for. */
import type { WebGLRenderer } from "three";
import { Film } from "./film.ts";
import { Shot, type Source } from "./shot.ts";
import type { Stage } from "./stage.ts";

export class Recording {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly #renderer: WebGLRenderer;
  readonly #stage: Stage;
  readonly #source: Source;
  readonly #film: Film;
  readonly #shot = new Shot();
  readonly #dispose: () => void;

  constructor(renderer: WebGLRenderer, stage: Stage, source: Source, [width, height]: readonly [number, number], frames: number, dispose: () => void) {
    [this.width, this.height, this.frames] = [width, height, frames];
    this.#renderer = renderer;
    this.#stage = stage;
    this.#source = source;
    this.#film = new Film(renderer, width, height);
    this.#dispose = dispose;
  }

  /** Red, green, blue and alpha of the scene at a second, with the lowest row first. Fails when the graphics card does not answer. */
  async draw(second: number): Promise<Uint8Array> {
    const card = this.#renderer.getContext();
    if (card.isContextLost()) throw new Error("The graphics card stopped.");
    this.#stage.goTo(second);
    const camera = this.#shot.aim(this.#source, second, this.width / this.height, this.#stage.box);
    this.#renderer.setRenderTarget(this.#film.target);
    try {
      this.#stage.draw(camera);
    } finally {
      this.#renderer.setRenderTarget(null);
    }
    const pixels = await this.#film.read();
    if (card.isContextLost()) throw new Error("The graphics card stopped.");
    return pixels;
  }

  dispose(): void {
    this.#film.dispose();
    this.#stage.dispose();
    this.#dispose();
  }
}
