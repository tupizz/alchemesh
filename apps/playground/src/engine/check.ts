/** What a model reads when it measures. */
import type { AlchemeshSession } from "../../../../lib/index";
import type { Solid } from "./origin.ts";
import type { Vec3 } from "./types.ts";
import { type Wall, wallsOf } from "./walls.ts";

/** The answer stays in the conversation, and every later request carries it. */
const MOST_TEXT = 4_000;
/** A smooth plate with 100 holes has 170,000, and `features()` takes 0.8 s for it, also when the plate is turned. */
const MOST_TRIANGLES = 200_000;
/**
 * Faces that look in different directions. On a surface that bends both ways nearly each of them starts a search
 * for a hole: a smooth ring with 4,000 takes 2 s, and one with 9,000 takes 4. The plate has 450.
 */
const MOST_DIRECTIONS = 5_000;

export interface Subject {
  /** Where to run the script again. The scene of the page is another one. */
  bench: AlchemeshSession;
  script: string;
}

const messageOf = (error: unknown): string => {
  // After a trap the memory of the engine cannot be trusted.
  if (error instanceof WebAssembly.RuntimeError) throw error;
  return error instanceof Error ? error.message : String(error);
};

export const shorten = (text: string): string => (text.length <= MOST_TEXT ? text : `${text.slice(0, text.lastIndexOf("\n", MOST_TEXT))}\n(The rest is left out: it is too long.)`);

/** Compares the scene with what should be true: one line for each, in the same order. */
export function compare({ bench, script }: Subject, expected: readonly string[], limitMs: number): string[] {
  const start = performance.now();
  const first = script.split("\n").length + 1;
  const answers = new Map<number, string>();
  const claims = expected.map((claim) => claim.replace(/\s+/g, " ").trim());
  let open = [...claims.keys()];
  let isOneByOne = false;
  while (open.length) {
    if (answers.size && performance.now() - start > limitMs) {
      for (const i of open) answers.set(i, "not measured, because the scene takes too long. Ask for it again with fewer others");
      break;
    }
    const now = isOneByOne ? open.slice(0, 1) : open;
    try {
      bench.run(`${script}\n${now.map((i) => `assert ${claims[i]}`).join("\n")}`, { strict: false });
      for (const i of now) answers.set(i, "yes");
      open = open.slice(now.length);
    } catch (error) {
      const [, line, said] = /^line (\d+): ([\s\S]*)$/.exec(messageOf(error)) ?? [null, null, messageOf(error)];
      const at = Number(line ?? NaN) - first;
      const found = /^invariant violation on 'assert': ([\s\S]*?)(?: \(auto-rolled back\))?$/.exec(said)?.[1];
      if (found === undefined || !(at >= 0 && at < now.length)) {
        // The line can be the wrong one: a bracket that stays open ends in the comparison after it.
        if (now.length > 1) isOneByOne = true;
        else {
          answers.set(now[0], `cannot tell, ${said}`);
          open = open.slice(1);
        }
      } else {
        for (const i of open.slice(0, at)) answers.set(i, "yes");
        const [, left, right] = /^(?:.*\()?expected (\S+) \S+ (\S+)/.exec(found) ?? [];
        answers.set(open[at], left ? `NO, the left side is ${left} and the right side is ${right}` : `NO, ${found}`);
        open = open.slice(at + 1);
      }
    }
  }
  return claims.map((claim, i) => `${claim}: ${answers.get(i)}`);
}

const HELD = "yes, as before the change";

/** Says which of the answers were already true in the scene `before`: they show what stayed, and prove no change. */
export function markHeld(answers: string[], before: Subject, expected: readonly string[], limitMs: number): string[] {
  const at = answers.flatMap((answer, i) => (answer.endsWith(": yes") ? [i] : []));
  if (!at.length) return answers;
  const old = compare(before, at.map((i) => expected[i]), limitMs);
  const held = new Set(at.filter((_, k) => old[k].endsWith(": yes")));
  const marked = answers.map((answer, i) => (held.has(i) ? answer.replace(/yes$/, HELD) : answer));
  return held.size < answers.length ? marked : [...marked, "All of this was true before the change too. It shows what stayed, and not that the request came true."];
}

/** The walls of a part, its holes and its flat faces. */
export function factsOf({ bench, script }: Subject, part: string, solid: Solid): string[] {
  const walls = wallLines(solid);
  if (solid.indices.length > 3 * MOST_TRIANGLES || directions(solid) > MOST_DIRECTIONS) return [...walls, "holes and flat faces: not measured, because the part has too many faces"];
  try {
    return [...walls, ...featureLines(bench.run(`${script}\nfeatures(${part})`, { strict: false }).text, part)];
  } catch (error) {
    return [...walls, `holes and flat faces: not measured, ${messageOf(error)}`];
  }
}

/** In how many directions the triangles look. */
function directions({ positions, indices }: Solid): number {
  const seen = new Set<string>();
  const corner = (at: number, k: number) => positions[3 * indices[at] + k];
  for (let i = 0; i < indices.length && seen.size <= MOST_DIRECTIONS; i += 3) {
    const [ux, uy, uz, vx, vy, vz] = [1, 2].flatMap((to) => [0, 1, 2].map((k) => corner(i + to, k) - corner(i, k)));
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...normal);
    if (length) seen.add(normal.map((value) => Math.round((1000 * value) / length)).join());
  }
  return seen.size;
}

function wallLines(solid: Solid): string[] {
  const walls = wallsOf(solid);
  if (!walls) return [];
  const { thinnest, wedge, typical } = walls;
  const words = ({ thickness, at, across }: Wall) => `${number(thickness)} across ${across} at ${place(at)}`;
  const number = (value: number) => String(Number(value.toPrecision(4)));
  const place = (at: Vec3) => `[${at.map((value) => String(Number(value.toFixed(Math.abs(value) < 1 ? 4 : 2)))).join(",")}]`;
  const lines = [`walls: ${thinnest.length ? `thinnest ${thinnest.map(words).join(", ")}; ` : ""}typical ${number(typical)}`];
  if (wedge) lines.push(`  thinner towards a sharp edge, which is no fault by itself: ${words(wedge)}`);
  return lines;
}

/** What `features()` says. It lists the holes before other round faces, and the wide ones first. */
function featureLines(text: string, part: string): string[] {
  const all = text.split("\n");
  const start = all.findLastIndex((line) => line.startsWith(`query: features(${part}):`));
  if (start < 0) return ["holes and flat faces: not measured"];
  const lines: string[] = [];
  const alike = new Map<string, string[]>();
  for (const line of all.slice(start + 1)) {
    if (!line.startsWith("  ")) break;
    const [, kind, center, arc] = /^ {4}((?:bore|boss) .*) center=(\[.*\]) (arc=.*)$/.exec(line) ?? [];
    if (!kind) lines.push(line.replace(/\(top (\d+) of (\d+)\)/, (_, shown, whole) => `(${shown} of ${whole}, the others are not listed)`));
    else alike.set(`${kind} ${arc}`, [...(alike.get(`${kind} ${arc}`) ?? []), center]);
  }
  for (const [kind, centers] of alike) lines.push(`    ${centers.length > 1 ? `${centers.length} times ` : ""}${kind} center=${centers.join(" ")}`);
  return lines;
}
