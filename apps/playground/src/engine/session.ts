/** Runs scripts on the WebAssembly engine. The worker and the unit tests use it. */
import type { AlchemeshEngine, AlchemeshObservation, AlchemeshRun, AlchemeshSession } from "../../../../lib/index";
import type { AlchemeshPeople } from "../../../../lib/person";
import { lettersIn } from "../../../../lib/letters.mjs";
import { personIn } from "../../../../lib/person.mjs";
import { kindOf, missingFrom } from "../files/files.ts";
import { IN_A_METRE } from "../files/lines.ts";
import { another, type Field, roundAfter, steps } from "../language/change.ts";
import { TRIAL, trials, tried } from "../language/coat.ts";
import { COPIES } from "../language/copies.ts";
import { isAlone, only, readersOf, withOneHole } from "../language/shape.ts";
import { camerasIn, hasCamera, looking, type ScriptCamera } from "./cameras.ts";
import { compare, factsOf, markHeld, shorten } from "./check.ts";
import { effectsOf, type Shot, shotOf } from "./effects.ts";
import { leftoversOf } from "./leftovers.ts";
import { isSame, partOf, wordsOf } from "./coat.ts";
import { Faces } from "./faces.ts";
import { find, originOf, placed, type Solid, spotBefore, spotThrough, unmoved } from "./origin.ts";
import { canPull, pulled, pulledTo } from "./pull.ts";
import { refusalOf } from "./refusal.ts";
import { Bending } from "./bending.ts";
import { boxOf, extentOf, hasCornerIn, resized, resizedTo, sizeAfter } from "./extent.ts";
import { roundingOf } from "./rounding.ts";
import type { Aimed, Bent, Box, Coated, EdgePlace, Effects, Extent, Format, Geometry, Instant, Limb, Material, Measured, Measures, Origin, Part, Place, ToldFile, Pulled, Rounding, RunResult, Side, Sized, Spot, Standing, Tint, Vec3, View, WidthAnswer } from "./types.ts";

/** `leg2` comes before `leg10`. */
const ORDER = new Intl.Collator("en", { numeric: true });
/** One grey point. It takes the place of an image that the page does not have, so that the scene still opens. */
const GREY = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNYAQAAqgCpFxm74wAAAABJRU5ErkJggg=="), (letter) => letter.charCodeAt(0));
const TOPICS = ["deform", "curves", "uv", "remesh", "scene", "stdlib", "person", "limits"];

/** What there is to know about a file. It is ready by then, and a problem here does not take it away. */
function told(ask: () => string | null): string | null {
  try {
    return ask();
  } catch {
    return null;
  }
}

/** Each check can fail independently after the file is ready. */
function printNote(scene: AlchemeshSession, without: readonly string[] = []): string | null {
  const bed = told(() => scene.largerThanBed({ without }));
  const finish = told(() => scene.materialNote(["scene.3mf"], { scene: true, without }));
  return [bed, finish].filter(Boolean).join(". ") || null;
}

/** Ends a turn, and is no error. */
const LATER = Symbol("later");

export class Session {
  /** Who makes the people of a script. Without them, a script with one fails in a way that `personIn` knows. */
  people: AlchemeshPeople | null = null;
  /** The fonts that came, by the name that the engine asks for. Without one, `lettersIn` knows the error. */
  letters = new Map<string, Uint8Array>();
  #engine: AlchemeshEngine;
  #scene: AlchemeshSession | null = null;
  /** Builds a part one step at a time. It keeps what it built, and the scene of the page stays as it is. */
  #bench: AlchemeshSession | null = null;
  /** What scripts can load. */
  #files = new Map<string, Uint8Array>();
  /** The images that a script names and the page does not have. */
  #grey = new Set<string>();
  /** What the scene comes from: the last script that worked, and its parts and copies. */
  #source: { script: string; unit: string; nodes: AlchemeshRun["nodes"]; moving: readonly string[]; knowsCuts: boolean } = { script: "", unit: "m", nodes: [], moving: [], knowsCuts: false };
  /** What the page calls each of those parts and copies. */
  #places: ReadonlyMap<string, Place> = new Map();
  /** Their matrices. A scene that nobody drags a key in needs none. */
  #matrices: { of: AlchemeshRun["nodes"]; all: Map<string, number[]> } | null = null;
  /** The scene that the last question about a change was about. */
  #earlier: { script: string; shot: Shot | null } | null = null;
  /** The geometries that the interface already has, and the triangles of each. */
  #known = new Map<string, number>();
  /** The images of each of them. */
  #images = new Map<string, string[]>();

  constructor(engine: AlchemeshEngine) {
    this.#engine = engine;
  }

  /** Lets scripts use a file. */
  give(name: string, bytes: Uint8Array): void {
    this.#live.insertAsset(name, bytes);
    this.#bench?.insertAsset(name, bytes);
    this.#files.set(name, bytes);
  }

  /** What the shape in a file fills, or the word "Text" in letters of 1. Fails when the engine cannot read it. */
  measure(name: string, bytes: Uint8Array, unit = "m"): Measured {
    const { box, warnings } = this.#boxOf(name, bytes, unit);
    // The engine knows the programs, and turns nothing that the script does not turn. This is the file with `yup=true`.
    if (warnings.some((warning) => warning.includes("yup=true"))) {
      const [{ min, max }, back] = [box, (y: number) => 0 - y];
      return { min: [min[0], back(max[2]), min[1]], max: [max[0], back(min[2]), max[1]], isYUp: true };
    }
    // It names the first clip too, and a clip can start in another pose.
    const [, clip] = warnings.map((warning) => /clip="([^"]*)" in load\(\)/.exec(warning)).find(Boolean) ?? [];
    if (clip !== undefined) {
      try {
        return { ...this.#boxOf(name, bytes, unit, `, clip="${clip}"`).box, clip };
      } catch (error) {
        // A clip can be longer than a scene. The file still has its shape, and the script says what else it has.
        if (error instanceof WebAssembly.RuntimeError) throw error;
      }
    }
    if (kindOf(name) !== "drawing") return box;
    // It also knows when a drawing shows more in its colors. A stroke then reaches farther than the outline.
    const hasColors = warnings.some((warning) => warning.includes("colors=true"));
    // A drawing that opens only in its colors was measured in them.
    const inOne = warnings.some((warning) => warning.includes("read in one color"));
    // Only a size on paper is another number in another unit.
    const page = pageOf(name, bytes);
    const [one, other] = ["m", "mm"].map((unit) => this.#boxOf(name, page, unit).box);
    const isSized = one.max[0] - one.min[0] !== other.max[0] - other.min[0];
    return { ...(inOne ? this.#boxOf(name, bytes, unit, ", colors=true").box : box), isSized, hasColors };
  }

  #boxOf(name: string, bytes: Uint8Array, unit: string, options = ""): { box: Box; warnings: string[] } {
    const alone = this.#engine.createSession();
    try {
      alone.insertAsset(name, bytes);
      const shape = kindOf(name) === "font" ? `text3d("Text", 1, 0.2, "${name}")` : `load("${name}"${options})`;
      // Nobody sees this one, and the engine does not look for faces that cross in a copy, which takes most of the time.
      const { nodes, warnings } = alone.run(`units("${unit}")\n_shape = ${shape}\nshape = inst(_shape, at=[(0, 0, 0)])`, { strict: false });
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
    return this.#runWith(script, performance.now(), new Set());
  }

  /** `asked` has the images that already got their grey one in this run. */
  #runWith(script: string, start: number, asked: Set<string>): RunResult {
    const scene = this.#main;
    try {
      const { unit, nodes, parts: measured, warnings, text, rig, motion, lights = [] } = scene.run(script, { strict: false });
      const parts = new Map<string, Part>();
      const places = new Map<string, Place>();
      for (const { name, copy_of, mesh, matrix } of nodes) {
        const key = copy_of === null ? name : copy_of + COPIES;
        const part = parts.get(key);
        const index = part?.matrices.length ?? 0;
        if (part) part.matrices.push(matrix);
        else parts.set(key, { name: key, geometry: mesh, matrices: [matrix], triangles: 0, measures: copy_of === null ? measures(measured[name]) : null });
        places.set(name, { part: key, copy: index });
        if (copy_of === null || name === copy_of) continue;
        const set = parts.get(key)!;
        const number = Number(name.slice(copy_of.length + 1));
        if (number !== index) set.numbers ??= Array.from({ length: index }, (_, i) => i);
        set.numbers?.push(number);
      }
      const used = new Set(nodes.map(({ mesh }) => mesh));
      const geometries = [...used].filter((id) => !this.#known.has(id)).map((id) => ({ id, ...scene.mesh(id) }));
      const had = new Set([...this.#images.values()].flat());
      const imagesOf = ({ materials }: Geometry) => materials.flatMap(({ image, glow, finish }) => [image, glow, finish]).flatMap((one) => one?.id ?? []);
      const images = new Map([...this.#images].filter(([id]) => used.has(id)));
      for (const geometry of geometries) images.set(geometry.id, imagesOf(geometry));
      const next = new Set([...images.values()].flat());
      for (const { id, indices } of geometries) this.#known.set(id, indices.length / 3);
      this.#known = new Map([...this.#known].filter(([id]) => used.has(id)));
      for (const part of parts.values()) part.triangles = this.#known.get(part.geometry)! * part.matrices.length;
      this.#source = { script, unit, nodes, moving: motion?.nodes ?? [], knowsCuts: motion?.cuts !== undefined };
      this.#places = places;
      this.#hasTrial = false;
      this.#images = images;
      const byName = new Map(nodes.map((node) => [node.name, node]));
      return {
        ok: true,
        unit,
        parts: [...parts.values()].sort((a, b) => ORDER.compare(a.name, b.name)),
        geometries,
        images: [...next].filter((id) => !had.has(id)).map((id) => ({ id, ...scene.image(id) })),
        absent: missingFrom(script, this.#files).filter((name) => kindOf(name) === "image"),
        rig: rig && [...rig.aims, ...rig.limbs].some(({ locked }) => !locked) ? { data: rig, places: rig.nodes.map(({ name }) => places.get(name)!) } : null,
        moving: motion ? { data: motion, nodes: motion.nodes.map((name) => byName.get(name)!), places: motion.nodes.map((name) => places.get(name)!) } : null,
        lights,
        warnings,
        // The engine compares with an empty scene, so each part would be new.
        report: text.replace(/\ndiff: .*/, ""),
        ms: performance.now() - start,
      };
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError || (!this.people && personIn(error)) || lettersIn(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const [, line, rest] = /^line (\d+): ([\s\S]*)$/.exec(message) ?? [null, null, message];
      const missing = /sandboxed mode; upload '(.+)' in request assets/.exec(message)?.[1];
      const at = { ok: false, line: line ? Number(line) : null } as const;
      if (!missing) return { ...at, message: rest ?? message };
      if (kindOf(missing) === "image" && !asked.has(missing)) {
        asked.add(missing);
        this.#grey.add(missing);
        for (const session of [scene, this.#bench]) session?.insertAsset(missing, GREY);
        return this.#runWith(script, start, asked);
      }
      if (!kindOf(missing)) return { ...at, message: `This page cannot use ${missing}.` };
      return { ...at, message: `This page does not have ${missing}. Drop it, or choose it here.`, file: missing };
    }
  }

  /**
   * What a colour changes in the last scene that worked, when the script with a trial of it makes the same
   * parts in the same places. The next question that needs the scene brings it back.
   */
  tint(tried: string): Tint | "scene" {
    const scene = this.#main;
    try {
      this.#hasTrial = true;
      const { nodes } = scene.run(tried, { strict: false });
      const before = new Map(this.#source.nodes.map((node) => [node.name, node]));
      const isSame = ({ name, copy_of, matrix }: (typeof nodes)[number]) => {
        const old = before.get(name);
        return old?.copy_of === copy_of && old.matrix.every((value, i) => value === matrix[i]);
      };
      if (nodes.length !== before.size || !nodes.every(isSame)) return "scene";
      const other = nodes.filter(({ name, mesh }) => before.get(name)!.mesh !== mesh);
      const geometries = [...new Set(other.map(({ mesh }) => mesh))].map((id) => ({ id, ...scene.mesh(id) }));
      const known = new Set([...this.#images.values()].flat());
      const isKnown = ({ image, glow, finish }: Material) => [image, glow, finish].every((one) => !one || known.has(one.id));
      // The colour of a corner can be mixed from the one of the material.
      if (geometries.some(({ colors, materials }) => colors || !materials.every(isKnown))) return "scene";
      return { parts: [...new Map(other.map(({ name, copy_of, mesh }) => [copy_of === null ? name : copy_of + COPIES, mesh]))].map(([name, geometry]) => ({ name, geometry })), geometries };
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return "scene";
    }
  }

  /** The language reference, whole, for the system prompt. */
  reference(): string {
    return [this.#engine.spec(), ...TOPICS.map((topic) => this.#engine.specTopic(topic))].join("\n\n");
  }

  look(view: View, part: string, size: number): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#current().exportViewPngBytes({ ...(part ? { part } : { scene: true }), view, size }));
  }

  /**
   * Measures the last scene that worked. What is `expected` has a limit of time, and the first one always gets its answer.
   * With the scripts that can be the scene `before` a change, it says what was already true there.
   */
  check(part: string | undefined, expected: readonly string[] = [], earlier: readonly string[] = [], limitMs = 1000): string {
    const start = performance.now();
    const scene = this.#current();
    const { script, nodes } = this.#source;
    const subject = { bench: this.#workbench, script };
    let answers = compare(subject, expected, limitMs);
    const left = limitMs - (performance.now() - start);
    const before = this.#firstThatRuns(earlier);
    if (before && before !== script && left > 0) answers = markHeld(answers, { ...subject, script: before }, expected, left);
    if (part) {
      // Whether a picture or a file is up to date means nothing here.
      answers.push(scene.inspectPart(part).replace(/\nsync: .*/, ""));
      const node = nodes.find(({ name, copy_of }) => name === part && copy_of === null);
      if (node) {
        const { positions, indices } = scene.mesh(node.mesh);
        answers.push(...factsOf(subject, part, { positions: placed(positions, node.matrix), indices }));
      }
    } else if (part === "" || !expected.length) answers.push(...[scene.lint().text, scene.adrift({ all: true })].flatMap((text) => text ?? []));
    return shorten(answers.join("\n"));
  }

  /** A person can write something, and send a message about it, before anybody knows whether it runs. The last script always does. */
  #firstThatRuns(scripts: readonly string[]): string {
    const isGood = (script: string) => {
      if (script === this.#source.script) return true;
      try {
        this.#workbench.run(script, { strict: false });
        return true;
      } catch (error) {
        if (error instanceof WebAssembly.RuntimeError) throw error;
        return false;
      }
    };
    return scripts.slice(0, -1).find(isGood) ?? scripts.at(-1) ?? "";
  }

  /**
   * What the last scene that worked has other than the one `before`, with what that did to the parts around it,
   * what nothing holds, and the pieces that stayed beside what they made. What was so before is no news.
   */
  effects(earlier: readonly string[]): Effects {
    const scene = this.#current();
    const { script, nodes } = this.#source;
    const before = this.#firstThatRuns(earlier);
    if (before === script) return ["", "", ""];
    let known: AlchemeshSession | undefined;
    if (this.#earlier?.script !== before) {
      let shot: Shot | null = null;
      const bench = this.#workbench;
      try {
        if (before.trim()) {
          const { nodes } = bench.run(before, { strict: false });
          shot = shotOf(bench, nodes, () => bench.run(before, { strict: false }));
          known = bench;
        }
      } catch (error) {
        if (error instanceof WebAssembly.RuntimeError) throw error;
      }
      this.#earlier = { script: before, shot };
    }
    const { shot } = this.#earlier;
    return [shot ? effectsOf(shot, shotOf(scene, nodes)) : "", scene.adrift({ before: known }) ?? "", leftoversOf(scene, this.#source, shot?.nodes ?? [])];
  }

  /** Only the words of the target change, and nothing on the screen does. */
  aim(script: string, joint: string, target: Vec3): Aimed {
    return this.#live.edit(script, joint, { target });
  }

  /** `null` for a part that is not a person, and for one who moves. */
  points(script: string, part: string): Standing | null {
    try {
      return this.#live.points(script, part);
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return null;
    }
  }

  /** The script with a part of a person at a point of the scene, or as near to it as they reach. */
  put(script: string, part: string, limb: Limb, at: Vec3): Aimed {
    return this.#live.edit(script, part, { point: limb, at });
  }

  /** The last person that was asked for. `body` is `null` for one whom only a new scene can show. */
  #bending: { script: string; part: string; mesh: string; body: Bending | null } | null = null;

  /** Whether `bend` can show this person. It looks for each corner of their mesh in the body, which takes a moment. */
  ready(script: string, part: string): boolean {
    const node = script === this.#source.script ? this.#source.nodes.find(({ name }) => name === part) : undefined;
    if (!node) return false;
    const { mesh } = node;
    if (this.#bending?.script !== script || this.#bending.part !== part || this.#bending.mesh !== mesh) this.#bending = { script, part, mesh, body: this.#bendingOf(script, node) };
    return this.#bending.body !== null;
  }

  /** The same person with a part at another point, and no other script. `null` when only a new scene can show that. */
  bend(script: string, part: string, limb: Limb, at: Vec3): Bent | null {
    return this.ready(script, part) ? this.#bending!.body!.at(limb, at) : null;
  }

  #bendingOf(script: string, node: AlchemeshRun["nodes"][number]): Bending | null {
    const { name: part, mesh } = node;
    // The page has one mesh for two people with the same body.
    if (!this.people || this.#source.nodes.some((other) => other !== node && other.mesh === mesh)) return null;
    const person = this.points(script, part);
    if (!person) return null;
    // What the script measures from them needs a new scene.
    const [x, y, z] = person.points.head;
    const lower = 0.05 * Math.hypot(...person.matrix.slice(0, 3));
    if (this.put(script, part, "head", [x, y, z - lower]).also.length) return null;
    return Bending.of(node, this.#live.mesh(mesh), person, this.people);
  }

  /** The step of the part that made the face with this spot. */
  origin(script: string, part: string, spot: Spot): Origin | null {
    const all = steps(script, part);
    if (!all?.length) return null;
    const build = kept((step) => this.#alone(script.slice(0, all[step].to), part));
    try {
      const made = spotThrough(this.#unmoved(script, part, build(all.length - 1)), spot);
      return originOf(all.length, build, made, (step) => /\bat\s*=\s*[[A-Za-z_]/.test(script.slice(all[step].from, all[step].to)));
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return null;
    }
  }

  /** From the scene to where the statement of the part made it. */
  #unmoved(script: string, part: string, made: Solid | null): (point: Vec3) => Vec3 {
    // The page asks about the scene that it shows, which is there already.
    const now = script === this.#source.script ? solidOf(this.#current(), this.#source.nodes, part) : this.#try(script, part);
    return unmoved(now, made);
  }

  /**
   * What the script can call the side with this spot, to paint it and nothing else. It makes the part
   * several times, and says "later" as `extent` does.
   */
  coat(script: string, part: string, spot: Spot, turnMs = Infinity): Coated | "later" | null {
    const all = steps(script, part);
    if (!all?.length) return null;
    const count = all.length;
    const { once } = this.#asked(script, part, [], turnMs);
    const build = (step: number) => once(`after ${step}`, () => this.#alone(script.slice(0, all[step].to), part));
    const facesAfter = (step: number) => once(`faces after ${step}`, () => new Faces(build(step)!));
    const place = JSON.stringify(spot);
    try {
      const now = build(count - 1);
      const made = once(`made ${place}`, () => spotThrough(this.#unmoved(script, part, now), spot));
      const hold = now && find(now, made);
      if (!hold) return null;
      const sideOf = () => once(`side ${place}`, () => partOf(now, facesAfter(count - 1).triangles(facesAfter(count - 1).of(hold.triangle))));
      const isIt = (text: string) => {
        const side = sideOf();
        return once(`paints ${place} ${text}`, () => {
          const painted = this.#painted(text.slice(0, steps(text, part)!.at(-1)!.to), part);
          return painted !== null && isSame(painted, side);
        });
      };
      const wordsAt = (step: number) =>
        once(`words ${step} ${place}`, () => {
          const solid = build(step);
          const hold = solid && find(solid, spotBefore(count, build, made, step));
          return hold ? wordsOf(solid, hold.triangle, () => facesAfter(step)) : null;
        });
      return this.#coated(script, part, () => originOf(count, build, made, () => false)?.step ?? count, wordsAt, isIt);
    } catch (error) {
      if (error === LATER) return "later";
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return null;
    }
  }

  /** `wordsAt` gives the words for the side after a step, and `isIt` says whether the trial in a script paints the side and no other. */
  #coated(script: string, part: string, firstOf: () => number, wordsAt: (step: number) => ReturnType<typeof wordsOf> | null, isIt: (text: string) => boolean): Coated | null {
    const { own, places } = trials(script, part);
    for (const one of own) if (isIt(one.text)) return { faces: one.faces, step: one.step };
    let first: number | undefined;
    for (const at of places) {
      // A side has no colour before the step that made it.
      if (at < places[0] && at <= (first ??= firstOf())) break;
      const words = wordsAt(at - 1);
      if (!words) continue;
      for (const word of [...words.ends.map((end) => `"${end}"`), ...words.sides]) if (isIt(tried(script, part, word, at))) return { faces: word, at };
    }
    return null;
  }

  /** The sides of the part that the material of a trial is on. */
  #painted(script: string, part: string): Solid | null {
    const bench = this.#workbench;
    const { nodes } = bench.run(`${only(script, part)}\n`, { strict: false });
    const solid = solidOf(bench, nodes, part);
    const node = nodes.find(({ name, copy_of }) => name === part && copy_of === null);
    if (!solid || !node) return null;
    const { groups, materials } = bench.mesh(node.mesh);
    const triangles = groups.filter(({ material }) => materials[material].name === TRIAL).flatMap(({ start, count }) => Array.from({ length: count / 3 }, (_, i) => start / 3 + i));
    return partOf(solid, triangles);
  }

  /** How the script can round this edge and leave the others as they are. */
  rounding(script: string, part: string, edge: EdgePlace): Rounding | null {
    const all = steps(script, part);
    if (!all?.length) return null;
    const build = kept((step) => this.#alone(script.slice(0, all[step].to), part));
    // What comes after the statement of the part has no say in its shape.
    const round = (step: number, name: string, width: number) => {
      const text = roundAfter(script, part, step, name, width, true)!;
      return this.#alone(text.slice(0, steps(text, part)!.at(-1)!.to), part);
    };
    try {
      const back = this.#unmoved(script, part, build(all.length - 1));
      const made: EdgePlace = {
        sides: [spotThrough(back, edge.sides[0]), spotThrough(back, edge.sides[1])],
        round: edge.round && spotThrough(back, edge.round),
        lines: edge.lines.map(([a, b]) => [back(a), back(b)]),
      };
      return roundingOf(all.length, build, round, made);
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return null;
    }
  }

  /**
   * How wide, deep and high the part is, and which of these a person can change. `fields` are its numbers.
   * It makes the part many times. After `turnMs` it says "later" and keeps what it knows, so whoever asks
   * again goes on from there.
   */
  extent(script: string, part: string, fields: readonly Field[], turnMs = Infinity): Extent | "later" | null {
    try {
      const asked = this.#asked(script, part, fields, turnMs);
      const found = extentOf(asked);
      if (!found) return null;
      const { uses, ...extent } = found;
      // A number that only this part has can still shape the ones that stand on it, and people expect that.
      const also = uses.map((field, side) => (field?.variable ? asked.once(`also ${side}`, () => this.shares(script, part, field.from, another(script, field))) : []));
      return { ...extent, also: also as Extent["also"] };
    } catch (error) {
      if (error === LATER) return "later";
      throw error;
    }
  }

  /** The script where this side of the part is that long. `null` when no change does only that. `isOnWay` takes the last length before one that it cannot have. */
  resize(script: string, part: string, fields: readonly Field[], side: Side, length: number, isOnWay: boolean): Sized | null {
    const asked = this.#asked(script, part, fields);
    const text = isOnWay ? null : resized(asked, side, length);
    const found = isOnWay ? resizedTo(asked, side, length) : text === null ? null : { script: text, length };
    return found && { ...found, size: sizeAfter(asked, found, side) };
  }

  /** Whether a person can pull the side with this spot. It says "later" as `extent` does. */
  canPull(script: string, part: string, fields: readonly Field[], spot: Spot, turnMs = Infinity): boolean | "later" {
    try {
      const asked = this.#asked(script, part, fields, turnMs);
      return canPull(asked, this.#madeSpot(script, part, asked.build(script), spot));
    } catch (error) {
      if (error === LATER) return "later";
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return false;
    }
  }

  /** The script where the side with this spot is `by` further out, and all the rest stays. `null` when no number does only that. `isOnWay` takes the last place before one that it cannot have. */
  pull(script: string, part: string, fields: readonly Field[], spot: Spot, by: number, isOnWay: boolean): Pulled | null {
    const asked = this.#asked(script, part, fields);
    const made = this.#madeSpot(script, part, asked.build(script), spot);
    if (isOnWay) return pulledTo(asked, made, by);
    const text = pulled(asked, made, by);
    return text === null ? null : { script: text, by };
  }

  #madeSpot(script: string, part: string, made: Solid | null, spot: Spot): Spot {
    return spotThrough(this.#unmoved(script, part, made), spot);
  }

  /** The answers about one part. A change of its length comes after the question about it, and needs the same ones. */
  #answers: { script: string; part: string; known: Map<string, unknown> } | null = null;

  #asked(script: string, part: string, fields: readonly Field[], turnMs = Infinity) {
    if (this.#answers?.script !== script || this.#answers.part !== part) this.#answers = { script, part, known: new Map() };
    const { known } = this.#answers;
    const start = performance.now();
    // An answer can need others. Each turn keeps at least one, or the question would never end.
    let isFurther = false;
    const once = <T>(question: string, work: () => T): T => {
      if (known.has(question)) return known.get(question) as T;
      if (isFurther && performance.now() - start >= turnMs) throw LATER;
      const answer = work();
      known.set(question, answer);
      isFurther = true;
      return answer;
    };
    // Every question looks at the part as it is now, so it is made and read once.
    const build = (text: string) => {
      if (text !== script) return this.#alone(text, part);
      if (!known.has("now")) known.set("now", this.#shown(script, part) ?? this.#alone(script, part));
      return known.get("now") as Solid | null;
    };
    const [, unit = "m"] = /\bunits?\(\s*["'](\w+)["']/.exec(script) ?? [];
    return { script, part, fields, build, light: (text: string) => this.#withOneHole(text, part), once, metre: IN_A_METRE[unit] ?? 1 };
  }

  /** What the engine says about the width that one step gives to an edge. Other steps and other parts can have the same width, and their own words about it. */
  width(script: string, part: string, step: number, width: number): WidthAnswer {
    const all = steps(script, part);
    const after = (k: number): { words: string[]; isBroken: boolean } => {
      if (!all?.[k]) return { words: [], isBroken: k >= 0 };
      try {
        return { words: this.#workbench.run(`${script.slice(0, all[k].to)}\n`, { strict: false }).warnings, isBroken: false };
      } catch (error) {
        if (error instanceof WebAssembly.RuntimeError) throw error;
        return { words: [(error as Error).message], isBroken: true };
      }
    };
    const known = after(step - 1).words;
    const { words, isBroken } = after(step);
    const refusal = refusalOf(words.filter((one) => !known.includes(one) || !known.splice(known.indexOf(one), 1)), width);
    return { refusal, isTaken: !isBroken && !refusal };
  }

  /** The part from the scene of the page, when it is there as its own statements make it. */
  #shown(script: string, part: string): Solid | null {
    const { script: shown, nodes, moving } = this.#source;
    return script === shown && !moving.includes(part) && isAlone(script) ? solidOf(this.#current(), nodes, part) : null;
  }

  /** The same without the rest of the scene, which can take seconds. */
  #alone(script: string, part: string): Solid | null {
    return this.#try(only(script, part), part);
  }

  /**
   * The part with one hole for many. As long as no tool reaches a corner of what it cuts, every corner stays, and
   * the part goes as far as before. `null` when one does, or when the part has no such holes.
   */
  #withOneHole(script: string, part: string): Solid | null {
    const less = withOneHole(only(script, part), part);
    if (!less) return null;
    const bench = this.#workbench;
    const { nodes } = bench.run(`${less.script}\n`, { strict: false });
    const shapes = new Map<string, Float32Array>();
    const reach = ({ mesh, matrix }: AlchemeshRun["nodes"][number]) => {
      if (!shapes.has(mesh)) shapes.set(mesh, bench.mesh(mesh).positions);
      return boxOf(placed(shapes.get(mesh)!, matrix));
    };
    for (const { body, tools } of less.drilled) {
      const solid = solidOf(bench, nodes, body);
      if (!solid) return null;
      const reached = nodes.filter(({ copy_of }) => copy_of !== null && tools.includes(copy_of)).map(reach);
      if (reached.some((box) => !box || hasCornerIn(solid, box))) return null;
    }
    return solidOf(bench, nodes, part);
  }

  /** The part that a script makes, in the scene. Fails with the words of the engine. */
  #try(script: string, part: string): Solid | null {
    const bench = this.#workbench;
    const { nodes } = bench.run(`${script}\n`, { strict: false });
    return solidOf(bench, nodes, part);
  }

  /** The other parts that change with the value that is written there. `other` is the script with another one. */
  shares(script: string, part: string, from: number, other: string): string[] {
    const { script: shown, nodes } = this.#source;
    // The lines of the other parts say it, unless one of them can come from another file.
    if (script === shown && isAlone(script) && !/\binclude\b/.test(script) && readersOf(script, from, new Set(nodes.map(({ name, copy_of }) => copy_of ?? name))).every((name) => name === part)) return [];
    const numbers = this.#live.numbers(script, part);
    const number = numbers.findIndex((one) => one.from === from);
    if (number < 0) return this.#differences(script, other).filter((name) => name !== part);
    const { value, whole } = numbers[number];
    try {
      return this.#live.edit(script, part, { number, value: whole ? value + 1 : value * 1.01 || 0.01 }).also;
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return [];
    }
  }

  /** The parts that are not the same in both scripts. */
  #differences(script: string, other: string): string[] {
    const bench = this.#workbench;
    const seen = (text: string) => new Map(bench.run(text, { strict: false }).nodes.map(({ name, copy_of, mesh, matrix }) => [name, { part: copy_of ?? name, is: `${mesh} ${matrix}` }]));
    try {
      const [now, then] = [seen(script), seen(other)];
      return [...new Set([...now].flatMap(([name, { part, is }]) => (then.get(name)?.is === is ? [] : [part])))];
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) throw error;
      return [];
    }
  }

  /** `hidden` has names of the list of parts, where all the copies of a part are one line. */
  export(format: Format, hidden: readonly string[] = []): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#current().exportSceneBytes(format, { without: this.#nodesOf(hidden) }));
  }

  /** The 3MF and any notes about bed size and lost materials. */
  print(hidden: readonly string[], isFlat: boolean): ToldFile {
    const without = this.#nodesOf(hidden);
    if (!isFlat) return { bytes: this.export("3mf", hidden), warning: printNote(this.#current(), without) };
    const laid = this.#current().laidFlat({ without });
    try {
      return { bytes: new Uint8Array(laid.exportSceneBytes("3mf")), warning: printNote(laid) };
    } finally {
      laid.free();
    }
  }

  /** The .step, and a sentence about the parts whose round faces are flat facets in it. */
  step(hidden: readonly string[]): ToldFile {
    return { bytes: this.export("step", hidden), warning: told(() => this.#current().facetedInStep({ scene: true, without: this.#nodesOf(hidden) })) };
  }

  #nodesOf(parts: readonly string[]): string[] {
    return [...this.#places].filter(([, { part }]) => parts.includes(part)).map(([name]) => name);
  }

  /** The cameras of the last scene that worked, as the script has them. */
  cameras(): ScriptCamera[] {
    // The file has every mesh, so a script without cameras does not write one.
    if (!hasCamera(this.#source.script)) return [];
    return camerasIn(this.export("glb"), 1 / IN_A_METRE[this.#source.unit], this.#source.knowsCuts);
  }

  /** Where a script that is in the hand has everything at one second, for a page that shows the scene of `shown`. */
  instant(script: string, second: number, shown: string): Instant {
    if (shown !== this.#source.script) throw new Error("The page shows another scene.");
    const { nodes: names, matrices: goes, cameras } = this.#current().at(script, second);
    const { nodes, moving } = this.#source;
    if (this.#matrices?.of !== nodes) this.#matrices = { of: nodes, all: new Map(nodes.map(({ name, matrix }) => [name, matrix])) };
    const { all } = this.#matrices;
    const matrices = new Float32Array(16 * names.length);
    names.forEach((name, i) => multiply(goes, 16 * i, all.get(name)!, matrices));
    const isAlike = names.length === moving.length && names.every((name, i) => name === moving[i]);
    const known = new Set(isAlike ? names : moving);
    return {
      second,
      places: isAlike ? null : names.map((name) => this.#places.get(name)!),
      matrices,
      still: isAlike ? [] : names.filter((name) => !known.has(name)).map((name) => ({ ...this.#places.get(name)!, matrix: all.get(name)! })),
      cameras: cameras.map(({ name, eye, target, up, fov }) => ({ name, fov, eye, turn: looking(eye, target, up) })),
    };
  }

  /** One scene for all runs: the engine calculates only what changed since the last one. */
  get #main(): AlchemeshSession {
    return (this.#scene ??= this.#open());
  }

  /** The trial of a colour is in the place of the last scene that worked. */
  #hasTrial = false;

  /** With the last scene that worked. */
  get #live(): AlchemeshSession {
    if (this.#hasTrial) this.#main.run(this.#source.script, { strict: false });
    this.#hasTrial = false;
    return this.#main;
  }

  get #workbench(): AlchemeshSession {
    if (!this.#bench) {
      this.#bench = this.#open();
      for (const name of this.#grey) this.#bench.insertAsset(name, GREY);
      for (const [name, bytes] of this.#files) this.#bench.insertAsset(name, bytes);
    }
    return this.#bench;
  }

  /** A session of the engine where each script gets its people and its letters. */
  #open(): AlchemeshSession {
    const session = this.#engine.createSession();
    const { run, at, edit, points } = session;
    const written = <T>(work: () => T): T => {
      try {
        return work();
      } catch (error) {
        const name = lettersIn(error);
        const file = name && this.letters.get(name);
        if (!file) throw error;
        session.insertAsset(name, file);
        return written(work);
      }
    };
    const during = <T>(work: () => T): T => (this.people ? this.people.during(session, () => written(work)) : written(work));
    session.run = (...given) => during(() => run.apply(session, given));
    session.at = (...given) => during(() => at.apply(session, given));
    session.edit = (...given) => during(() => edit.apply(session, given));
    session.points = (...given) => during(() => points.apply(session, given));
    return session;
  }

  #current(): AlchemeshSession {
    if (!this.#scene) throw new Error("There is no scene yet.");
    return this.#live;
  }
}

/** A small drawing that says about its size what this one does. */
function pageOf(name: string, bytes: Uint8Array): Uint8Array {
  const text = new TextDecoder().decode(bytes);
  if (/\.dxf$/i.test(name)) {
    const unit = /^\s*9\s+\$INSUNITS\s+70\s+(\d+)/m.exec(text)?.[1] ?? "0";
    return new TextEncoder().encode(`0 SECTION 2 HEADER 9 $INSUNITS 70 ${unit} 0 ENDSEC 0 SECTION 2 ENTITIES 0 CIRCLE 10 0 20 0 40 1 0 ENDSEC 0 EOF`.replaceAll(" ", "\n"));
  }
  const page = /<(?:\w+:)?svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/.exec(text.replace(/<!--[\s\S]*?-->/g, ""))?.[0].replace(/\/>$/, ">");
  return page ? new TextEncoder().encode(`${page}<rect width="1000000" height="1000000" style="display:inline;fill:red"/></${/^<([\w:]+)/.exec(page)![1]}>`) : bytes;
}

/** The same answers, and each of them is made only once. */
function kept<T>(make: (step: number) => T): (step: number) => T {
  const known = new Map<number, T>();
  return (step) => {
    if (!known.has(step)) known.set(step, make(step));
    return known.get(step)!;
  };
}

/** Writes `a` after `b` at the same place of another list. */
function multiply(a: Float64Array, at: number, b: readonly number[], into: Float32Array): void {
  for (let column = 0; column < 16; column += 4)
    for (let row = 0; row < 4; row++) into[at + column + row] = a[at + row] * b[column] + a[at + 4 + row] * b[column + 1] + a[at + 8 + row] * b[column + 2] + a[at + 12 + row] * b[column + 3];
}

/** The part where a scene has it. */
function solidOf(scene: AlchemeshSession, nodes: AlchemeshRun["nodes"], part: string): Solid | null {
  const node = nodes.find(({ name, copy_of }) => name === part && copy_of === null);
  if (!node) return null;
  const { positions, indices } = scene.mesh(node.mesh);
  return { positions: placed(positions, node.matrix), indices };
}

function measures(part: AlchemeshObservation["parts"][string]): Measures {
  return {
    size: part.size as Vec3,
    volume: part.volume,
    area: part.surface_area,
    watertight: part.watertight,
  };
}
