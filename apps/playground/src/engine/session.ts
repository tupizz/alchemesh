/** Runs scripts on the WebAssembly engine. The worker and the unit tests use it. */
import type { AlchemeshEngine, AlchemeshObservation, AlchemeshSession } from "../../../../lib/index";
import { kindOf } from "../files/files.ts";
import type { Box, Format, Measured, Measures, Part, Place, RunResult, Vec3, View } from "./types.ts";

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

  /** Lets scripts use a file. */
  give(name: string, bytes: Uint8Array): void {
    this.#live.insertAsset(name, bytes);
  }

  /** What the shape in a file fills, or the word "Text" in letters of 1. Fails when the engine cannot read it. */
  measure(name: string, bytes: Uint8Array, unit = "m"): Measured {
    const { box, warnings } = this.#boxOf(name, bytes, unit);
    // The engine knows the programs, and turns nothing that the script does not turn.
    if (warnings.some((warning) => warning.includes("yup=true"))) return { ...this.#boxOf(name, bytes, unit, ", yup=true").box, isYUp: true };
    if (kindOf(name) !== "drawing") return box;
    // Only a size on paper is another number in another unit.
    const { box: other } = this.#boxOf(name, bytes, unit === "m" ? "mm" : "m");
    return { ...box, isSized: box.max[0] - box.min[0] !== other.max[0] - other.min[0] };
  }

  #boxOf(name: string, bytes: Uint8Array, unit: string, options = ""): { box: Box; warnings: string[] } {
    const alone = this.#engine.createSession();
    try {
      alone.insertAsset(name, bytes);
      const shape = kindOf(name) === "font" ? `text3d("Text", 1, 0.2, "${name}")` : `load("${name}"${options})`;
      const { nodes, warnings } = alone.run(`units("${unit}")\nshape = ${shape}`, { strict: false });
      const { positions } = alone.mesh(nodes[0].mesh);
      const box: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
      positions.forEach((value, i) => {
        box.min[i % 3] = Math.min(box.min[i % 3], value);
        box.max[i % 3] = Math.max(box.max[i % 3], value);
      });
      return { box, warnings };
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError || !(error instanceof Error)) throw error;
      // Where it happened and how to write the call help nobody who only dropped a file.
      throw new Error(error.message.replace(/^line \d+: (?:\w+\(\): )?(?:font: )?/, "").replace(/ \(usage: [\s\S]*$/, ""));
    } finally {
      alone.free();
    }
  }

  run(script: string): RunResult {
    const start = performance.now();
    const scene = this.#live;
    try {
      const { unit, nodes, parts: measured, warnings, text, rig } = scene.run(script, { strict: false });
      const parts = new Map<string, Part>();
      const places = new Map<string, Place>();
      for (const { name, copy_of, mesh, matrix } of nodes) {
        const key = copy_of === null ? name : `${copy_of} copies`;
        const part = parts.get(key);
        if (part) part.matrices.push(matrix);
        else parts.set(key, { name: key, geometry: mesh, matrices: [matrix], measures: copy_of === null ? measures(measured[name]) : null });
        places.set(name, { part: key, copy: part ? part.matrices.length - 1 : 0 });
      }
      const used = new Set(nodes.map(({ mesh }) => mesh));
      const geometries = [...used].filter((id) => !this.#known.has(id)).map((id) => ({ id, ...scene.mesh(id) }));
      this.#known = used;
      return {
        ok: true,
        unit,
        parts: [...parts.values()].sort((a, b) => ORDER.compare(a.name, b.name)),
        geometries,
        rig: rig && [...rig.aims, ...rig.limbs].some(({ locked }) => !locked) ? { data: rig, places: rig.nodes.map(({ name }) => places.get(name)!) } : null,
        warnings,
        report: text,
        ms: performance.now() - start,
      };
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const [, line, rest] = /^line (\d+): ([\s\S]*)$/.exec(message) ?? [null, null, message];
      const missing = /sandboxed mode; upload '([^']+)'/.exec(message)?.[1];
      const at = { ok: false, line: line ? Number(line) : null } as const;
      if (!missing) return { ...at, message: rest ?? message };
      if (!kindOf(missing)) return { ...at, message: `This page cannot use ${missing}.` };
      return { ...at, message: `This page does not have ${missing}. Drop it, or choose it here.`, file: missing };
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

  /** Only the words of the target change, and nothing on the screen does. */
  aim(script: string, joint: string, target: Vec3): string {
    return this.#live.edit(script, joint, { target }).script;
  }

  export(format: Format): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#current().exportSceneBytes(format));
  }

  /** One scene for all runs: the engine calculates only what changed since the last one. */
  get #live(): AlchemeshSession {
    return (this.#scene ??= this.#engine.createSession());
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
