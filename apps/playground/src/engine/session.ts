/** Runs scripts on the WebAssembly engine. The worker and the unit tests use it. */
import type { AlchemeshEngine, AlchemeshObservation, AlchemeshSession } from "../../../../lib/index";
import type { Format, Measures, Part, RunResult, Vec3, View } from "./types.ts";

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
    // One scene for all runs: the engine calculates only what changed since the last one.
    const scene = (this.#scene ??= this.#engine.createSession());
    try {
      const { unit, nodes, parts: measured, warnings, text } = scene.run(script, { strict: false });
      const parts = new Map<string, Part>();
      for (const { name, copy_of, mesh, matrix } of nodes) {
        const key = copy_of === null ? name : `${copy_of} copies`;
        const part = parts.get(key);
        if (part) part.matrices.push(matrix);
        else parts.set(key, { name: key, geometry: mesh, matrices: [matrix], measures: copy_of === null ? measures(measured[name]) : null });
      }
      const used = new Set(nodes.map(({ mesh }) => mesh));
      const geometries = [...used].filter((id) => !this.#known.has(id)).map((id) => ({ id, ...scene.mesh(id) }));
      this.#known = used;
      return {
        ok: true,
        unit,
        parts: [...parts.values()].sort((a, b) => ORDER.compare(a.name, b.name)),
        geometries,
        warnings,
        report: text,
        ms: performance.now() - start,
      };
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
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

function measures(part: AlchemeshObservation["parts"][string]): Measures {
  return {
    size: part.size as Vec3,
    volume: part.volume,
    area: part.surface_area,
    triangles: part.tris,
    watertight: part.watertight,
  };
}
