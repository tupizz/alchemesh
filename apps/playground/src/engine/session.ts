/** Runs scripts on the WebAssembly engine. The worker and the unit tests use it. */
import type { AlchemeshEngine, AlchemeshSession } from "../../../../lib/index";
import { multiply, readGlb } from "./glb.ts";
import type { Format, Part, RunResult, Vec3, View } from "./types.ts";

const METRES: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001, um: 1e-6, in: 0.0254, ft: 0.3048 };
/** `leg2` comes before `leg10`. */
const ORDER = new Intl.Collator("en", { numeric: true });
const TOPICS = ["deform", "curves", "uv", "remesh", "scene", "stdlib", "limits"];

export class Session {
  #engine: AlchemeshEngine;
  #scene: AlchemeshSession | null = null;
  /** The geometries that the interface already has. */
  #known = new Set<string>();

  constructor(engine: AlchemeshEngine) {
    this.#engine = engine;
  }

  run(script: string): RunResult {
    const start = performance.now();
    const scene = this.#engine.createSession();
    try {
      const observation = scene.eval(script, { strict: false });
      const unit = /\bunit=(\w+)/.exec(observation.text)?.[1] ?? "m";
      const measured = new Map(Object.entries(observation.parts));
      const toScene = fromGltf(METRES[unit] ?? 1);
      const parts = new Map<string, Part>();
      const geometries = new Map<string, ReturnType<typeof readGlb>[number]["geometry"]>();
      const empty = measured.size === 0;
      for (const { name, geometry, matrix } of empty ? [] : readGlb(scene.exportSceneBytes("glb"))) {
        geometries.set(geometry.id, geometry);
        const found = measured.get(name);
        const key = found ? name : name.replace(/_\d+$/, "") + " copies";
        const part = parts.get(key);
        if (part) part.matrices.push(multiply(toScene, matrix));
        else {
          parts.set(key, {
            name: key,
            geometry: geometry.id,
            matrices: [multiply(toScene, matrix)],
            measures: found
              ? {
                  size: found.size as Vec3,
                  volume: found.volume,
                  area: found.surface_area,
                  triangles: found.tris,
                  watertight: found.watertight,
                }
              : null,
          });
        }
      }
      this.#scene?.free();
      this.#scene = scene;
      const fresh = [...geometries.values()].filter((geometry) => !this.#known.has(geometry.id));
      this.#known = new Set(geometries.keys());
      return {
        ok: true,
        unit,
        parts: [...parts.values()].sort((a, b) => ORDER.compare(a.name, b.name)),
        geometries: fresh,
        warnings: observation.warnings,
        report: observation.text,
        ms: performance.now() - start,
      };
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      scene.free();
      const message = error instanceof Error ? error.message : String(error);
      const [, line, rest] = /^line (\d+): ([\s\S]*)$/.exec(message) ?? [null, null, message];
      return { ok: false, line: line ? Number(line) : null, message: rest ?? message };
    }
  }

  /** The language reference, whole, for the system prompt. */
  reference(): string {
    return [this.#engine.spec(), ...TOPICS.map((topic) => this.#engine.specTopic(topic))].join("\n\n");
  }

  look(view: View, part: string, size: number): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#current().exportViewPngBytes({ ...(part ? { part } : { scene: true }), view, size }));
  }

  check(part: string): string {
    const scene = this.#current();
    return part ? scene.inspectPart(part) : scene.lint().text;
  }

  export(format: Format): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#current().exportSceneBytes(format));
  }

  #current(): AlchemeshSession {
    if (!this.#scene) throw new Error("There is no scene yet.");
    return this.#scene;
  }
}

/** glTF is Y-up and in metres. The scene is Z-up and in the unit of the script. */
function fromGltf(metres: number): number[] {
  const s = 1 / metres;
  return [s, 0, 0, 0, 0, 0, s, 0, 0, -s, 0, 0, 0, 0, 0, 1];
}
