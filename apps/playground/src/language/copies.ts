/** The sets that `inst(...)` places. A set and a part can have the same name, so the page calls a set by its name and this word. */
import type { Part, Vec3 } from "../engine/types.ts";
import type { Argument } from "./reading.ts";

export const COPIES = " copies";
export const isSet = (part: string): boolean => part.endsWith(COPIES);
export const baseOf = (set: string): string => set.slice(0, -COPIES.length);

/** The set and the number of a copy, by its name: `forest_17`. A part can have such a name too, and then it is no copy. */
export function copyIn(name: string): { set: string; number: number } | null {
  const [, base, number] = /^(.+)_(0|[1-9]\d*)$/.exec(name) ?? [];
  return base === undefined ? null : { set: base + COPIES, number: Number(number) };
}

/** Also the ones that somebody has chosen, which are parts of their own for as long. */
export const countOf = ({ matrices, apart }: Pick<Part, "matrices" | "apart">): number => matrices.length + (apart ?? 0);

/** The numbers of the copies stay when one goes, so they say more than the places in the list. */
export const numberAt = ({ numbers }: Pick<Part, "numbers">, index: number): number => numbers?.[index] ?? index;
export const indexOf = ({ numbers, matrices }: Pick<Part, "numbers" | "matrices">, number: number): number => (numbers ? numbers.indexOf(number) : number < matrices.length ? number : -1);

const CALLS = new Set(["inst", "instance"]);
/** By which names the call gets the part that it copies. */
const COPIED = new Set([null, "part", "proto", "mesh"]);

export const placesCopies = (call: { name: string | null } | undefined): boolean => CALLS.has(call?.name ?? "");

/** What an `inst(...)` copies, as the script writes it. */
export const copiedIn = (args: Argument[]): Argument | undefined => args.find(({ name }) => COPIED.has(name));

/** The name that the engine gives the set. `null` when only a run can tell. */
export function setNameIn(args: Argument[]): string | null {
  const given = args.find(({ name }) => name === "name");
  if (given) return /^(["'])([^"']*)\1$/.exec(given.text)?.[2] ?? null;
  return /^_*(\w+)$/.exec(copiedIn(args)?.text ?? "")?.[1] ?? "inst";
}

/** The size that the script can give these copies. No copy leans or is a mirror, so a set with one that would lean grows the same on every side. */
export function sizeFor(matrices: readonly number[][], by: Vec3): Vec3 {
  const size = by.map(Math.abs) as Vec3;
  const leans = (m: number[]) =>
    [[0, 4], [0, 8], [4, 8]].some(([a, b]) => {
      const [dot, long, other] = [[a, b], [a, a], [b, b]].map(([p, q]) => size.reduce((sum, one, k) => sum + m[p + k] * m[q + k] * one * one, 0));
      return Math.abs(dot) > 1e-9 * Math.sqrt(long * other);
    });
  // The hand changes one side, or all of them alike.
  const all = size.find((one) => one !== 1) ?? 1;
  return size.some((one) => one !== all) && matrices.some(leans) ? [all, all, all] : size;
}
