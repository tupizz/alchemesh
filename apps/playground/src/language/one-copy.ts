/**
 * One copy of a set, which a hand moves, turns, sizes or takes out. The script says it in one step after the
 * `inst(...)`: `| change(17, move=(1, 0, 0), was=(3, 2, 0))` or `| without(18, was=(4, 2, 0))`.
 *
 * `was` is where the copy stood before the step. The engine finds the copy by it when the list of places changes,
 * and so does the next hand: the step of another copy stays as it is.
 */
import type { Vec3 } from "../engine/types.ts";
import { apply, insert, list, type Placing, remove, splice, write } from "./change.ts";
import { NUMBER, type Step, tuple } from "./reading.ts";

interface Given {
  number: number;
  move: Vec3;
  /** Degrees around X, then Y, then Z */
  rot: Vec3;
  scale: Vec3;
  was: Vec3 | null;
}

const NONE: Vec3 = [0, 0, 0];
const SAME: Vec3 = [1, 1, 1];
const sum = (a: Vec3, b: Vec3) => a.map((value, i) => value + b[i]) as Vec3;
const less = (a: Vec3, b: Vec3) => a.map((value, i) => value - b[i]) as Vec3;
/** The script has six digits of each number. */
const isThere = (a: Vec3, b: Vec3) => a.every((value, i) => Math.abs(value - b[i]) <= 2e-5 * Math.max(1, ...b.map(Math.abs)));

/** The script with one copy somewhere else. `place` is where the scene has it now. */
export function changeCopy(script: string, steps: Step[], number: number, change: Placing, place: Vec3): string {
  const at = stepOf(script, steps, number, place);
  const old = at < 0 ? { number, move: NONE, rot: NONE, scale: SAME, was: place } : read(script, steps[at])!;
  const { move, rot, scale } = moved(old, change, place);
  const said = [
    ...(isNear(move, NONE) ? [] : [`move=(${list(move)})`]),
    ...(isNear(rot, NONE) ? [] : [`rot=(${list(rot)})`]),
    ...(isNear(scale, SAME) ? [] : [`scale=${scale.every((side) => side === scale[0]) ? write(scale[0]) : `(${list(scale)})`}`]),
  ];
  if (!said.length) return at < 0 ? script : remove(script, steps, at);
  return put(script, steps, at, `change(${[number, ...said, ...wasOf(old.was)].join(", ")})`);
}

/** The script without one copy. */
export function takeOut(script: string, steps: Step[], number: number, place?: Vec3): string {
  if (!steps.length) return script;
  const at = place ? stepOf(script, steps, number, place) : -1;
  const was = at < 0 ? (place ?? null) : read(script, steps[at])!.was;
  return put(script, steps, at, `without(${[number, ...wasOf(was)].join(", ")})`);
}

/** The step that already changes the copy at this place, or -1. After a move of the whole set, the copy needs another step. */
export function stepOf(script: string, steps: Step[], number: number, place: Vec3): number {
  const isIts = (step: Step, byNumber: boolean) => {
    const given = step.name === "change" ? read(script, step) : null;
    return given !== null && (!byNumber || given.number === number) && (given.was ? isThere(sum(given.was, given.move), place) : given.number === number);
  };
  const first = steps.findLastIndex(({ name }) => name !== "change" && name !== "without") + 1;
  // Two copies can stand on one spot, and then the number tells.
  for (const byNumber of [true, false]) for (let at = steps.length - 1; at >= first; at--) if (isIts(steps[at], byNumber)) return at;
  return -1;
}

/** Where the script says that a copy is, after the last hand on it. */
export function placeIn(script: string, steps: Step[], number: number): Vec3 | undefined {
  const given = steps.findLast((step) => step.name === "change" && read(script, step)?.number === number);
  const { was, move } = (given && read(script, given)) ?? {};
  return was && move ? sum(was, move) : undefined;
}

const wasOf = (was: Vec3 | null) => (was ? [`was=(${list(was)})`] : []);
const isNear = (a: Vec3, b: Vec3) => a.every((value, i) => write(value - b[i]) === "0" || Math.abs(value - b[i]) < 1e-6);
const put = (script: string, steps: Step[], at: number, text: string) => (at < 0 ? insert(script, steps, steps.length, text) : splice(script, steps[at], text));

/** What a step says, or `null` when it has more than plain numbers, which a person wrote and keeps. */
function read(script: string, { args }: Step): Given | null {
  const given: Given = { number: NaN, move: NONE, rot: NONE, scale: SAME, was: null };
  for (const argument of args) {
    const texts = tuple(script, argument)?.map(({ from, to }) => script.slice(from, to)) ?? [argument.text];
    if (!texts.every((text) => NUMBER.test(text))) return null;
    const values = texts.map(Number);
    const { name } = argument;
    if (name === null || name === "copy") given.number = values[0];
    else if (name === "scale" && values.length === 1) given.scale = [values[0], values[0], values[0]];
    else if (values.length === 3 && (name === "move" || name === "rot" || name === "scale" || name === "was")) given[name] = values as Vec3;
    else return null;
  }
  return given;
}

/** `change` in what the step says. The engine sizes the copy first, then turns it, both where it stands, and moves it at the end. */
function moved({ move, rot, scale }: Given, change: Placing, place: Vec3): Pick<Given, "move" | "rot" | "scale"> {
  if (change.kind === "move") return { move: sum(move, change.by), rot, scale };
  if (change.kind === "turn") {
    const { degrees, factor, around, step } = change;
    const grown = moved({ move, rot, scale } as Given, { kind: "scale", by: [factor, factor, factor], around }, place);
    const there = sum(place, less(grown.move, move));
    const turned = moved(grown as Given, { kind: "rotate", axis: 2, degrees, around }, there);
    // The height is exact, because a rounded one leaves a gap.
    const fine = (value: number, i: number) => (step && i < 2 ? Math.round(value / step) * step : value);
    return { ...turned, move: turned.move.map(fine) as Vec3 };
  }
  const there = sum(change.around, apply(change, less(place, change.around)));
  const goes = sum(move, less(there, place));
  if (change.kind === "scale") {
    // The hand sizes along the sides of the scene, and the step along the ones that the copy had before its turn.
    const turn = matrixOf(rot);
    const by = [0, 1, 2].map((side) => change.by[[0, 1, 2].reduce((most, axis) => (Math.abs(turn[axis][side]) > Math.abs(turn[most][side]) ? axis : most), 0)]);
    return { move: goes, rot, scale: scale.map((value, i) => value * by[i]) as Vec3 };
  }
  const { axis, degrees } = change;
  if (rot.every((value, i) => i === axis || value === 0)) return { move: goes, rot: rot.map((value, i) => (i === axis ? value + degrees : value)) as Vec3, scale };
  const by = matrixOf([0, 1, 2].map((i) => (i === axis ? degrees : 0)) as Vec3);
  return { move: goes, rot: degreesOf(times(by, matrixOf(rot))), scale };
}

type Matrix = number[][];
const times = (a: Matrix, b: Matrix): Matrix => a.map((row) => [0, 1, 2].map((k) => row.reduce((sum, value, i) => sum + value * b[i][k], 0)));

/** The rows of a turn around X, then Y, then Z. */
function matrixOf(degrees: Vec3): Matrix {
  const [x, y, z] = degrees.map((value) => (value * Math.PI) / 180).map((angle) => [Math.cos(angle), Math.sin(angle)]);
  return times([[z[0], -z[1], 0], [z[1], z[0], 0], [0, 0, 1]], times([[y[0], 0, y[1]], [0, 1, 0], [-y[1], 0, y[0]]], [[1, 0, 0], [0, x[0], -x[1]], [0, x[1], x[0]]]));
}

function degreesOf(turn: Matrix): Vec3 {
  const flat = Math.hypot(turn[0][0], turn[1][0]);
  // Straight up or down, X and Z turn around the same line, and X does all of it.
  const angles = flat > 1e-9 ? [Math.atan2(turn[2][1], turn[2][2]), Math.atan2(-turn[2][0], flat), Math.atan2(turn[1][0], turn[0][0])] : [Math.atan2(-turn[1][2], turn[1][1]), Math.atan2(-turn[2][0], flat), 0];
  return angles.map((angle) => (angle * 180) / Math.PI) as Vec3;
}
