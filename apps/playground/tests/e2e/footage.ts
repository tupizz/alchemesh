/** Reads a video file with ffmpeg, which knows nothing about what wrote it. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
type Point = [red: number, green: number, blue: number];

export class Footage {
  readonly #path: string;
  readonly facts: Record<string, string>;

  private constructor(path: string, facts: Record<string, string>) {
    this.#path = path;
    this.facts = facts;
  }

  static async open(path: string): Promise<Footage> {
    const wanted = "format=format_name:stream=codec_type,codec_name,width,height,pix_fmt,color_range,color_space,color_primaries,color_transfer,avg_frame_rate,nb_read_frames,duration";
    const { stdout } = await run("ffprobe", ["-v", "error", "-count_frames", "-show_entries", wanted, "-of", "default=noprint_wrappers=1", path]);
    return new Footage(path, Object.fromEntries(stdout.trim().split("\n").map((line) => line.split("="))));
  }

  /** The seconds at which the frames are shown. */
  async seconds(): Promise<number[]> {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "frame=pts_time", "-of", "csv=p=0", this.#path]);
    return stdout.trim().split("\n").map(Number.parseFloat);
  }

  /** All frames, or some of them. */
  async frames(only?: readonly number[]): Promise<Frame[]> {
    const [width, height] = [Number(this.facts.width), Number(this.facts.height)];
    const pick = only ? ["-vf", `select='${only.map((frame) => `eq(n,${frame})`).join("+")}'`, "-fps_mode", "passthrough"] : [];
    const { stdout } = await run("ffmpeg", ["-v", "error", "-i", this.#path, ...pick, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer", maxBuffer: 2 ** 30 });
    const size = width * height * 3;
    return Array.from({ length: stdout.length / size }, (_, i) => new Frame(width, height, stdout.subarray(i * size, (i + 1) * size)));
  }
}

export class Frame {
  readonly width: number;
  readonly height: number;
  readonly #data: Buffer;

  constructor(width: number, height: number, data: Buffer) {
    [this.width, this.height, this.#data] = [width, height, data];
  }

  /** The mean of a small square. The place is a part of the width and of the height. */
  colour(x: number, y: number, side = 7): Point {
    const sum: Point = [0, 0, 0];
    const [left, top] = [Math.round(x * this.width - side / 2), Math.round(y * this.height - side / 2)];
    for (let row = top; row < top + side; row++) for (let column = left; column < left + side; column++) for (let k = 0; k < 3; k++) sum[k] += this.#data[(row * this.width + column) * 3 + k];
    return sum.map((value) => value / side ** 2) as Point;
  }

  find(is: (red: number, green: number, blue: number) => boolean): [column: number, row: number][] {
    const found: [number, number][] = [];
    for (let at = 0; at < this.#data.length; at += 3) if (is(this.#data[at], this.#data[at + 1], this.#data[at + 2])) found.push([(at / 3) % this.width, Math.floor(at / 3 / this.width)]);
    return found;
  }
}
