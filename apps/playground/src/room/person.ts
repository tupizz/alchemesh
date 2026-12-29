/** What everyone in a room knows about each other. It comes from other pages, so nothing in it is trusted. */
import type { Pose } from "../viewer/camera.ts";

export interface Presence {
  name: string;
  /** A place in `COLORS`. */
  color: number;
  selected: string | null;
  /** The cursor in the script, as positions of Yjs. */
  cursor: { anchor: unknown; head: unknown } | null;
  /** What they point at, in the units of the scene. */
  pointer: [number, number, number] | null;
  pose: Pose | null;
  /** A model is building for them. */
  builds: boolean;
  /** `null` with an empty hand. What they wrote in the script from this letter of theirs on is in their hand. */
  holds: number | null;
}

/** Bright enough for the dark panels and the grey view, and none like the orange of the selection. */
export const COLORS = [
  { name: "Coral", value: "#ff7f70" },
  { name: "Azure", value: "#4fc0f5" },
  { name: "Lime", value: "#b4e04e" },
  { name: "Orchid", value: "#d78cff" },
  { name: "Jade", value: "#46d587" },
  { name: "Rose", value: "#ff7db4" },
  { name: "Cobalt", value: "#7ba2ff" },
  { name: "Citron", value: "#f0e04a" },
  { name: "Teal", value: "#3fd0c4" },
  { name: "Violet", value: "#a993ff" },
  { name: "Silver", value: "#cdd5de" },
  { name: "Mint", value: "#a4f0c8" },
] as const;

const ANIMALS = ["Badger", "Falcon", "Fox", "Gecko", "Hare", "Heron", "Lynx", "Moth", "Otter", "Owl", "Raven", "Seal"];

export const LONGEST_NAME = 24;

const oneOf = (count: number) => Math.floor(Math.random() * count);

export const anyAnimal = (): string => ANIMALS[oneOf(ANIMALS.length)];

/** A color that nobody has yet, if there is one. */
export function freeColor(taken: Iterable<number>): number {
  const used = new Set(taken);
  const free = COLORS.map((_, i) => i).filter((i) => !used.has(i));
  return free.length ? free[oneOf(free.length)] : oneOf(COLORS.length);
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isPoint = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every(isNumber);

function toPose(value: unknown): Pose | null {
  const { yaw, pitch, distance, target, isOrthographic } = (value ?? {}) as Partial<Record<keyof Pose, unknown>>;
  if (!isNumber(yaw) || !isNumber(pitch) || !isNumber(distance) || distance <= 0 || !isPoint(target)) return null;
  return { yaw, pitch, distance, target, isOrthographic: isOrthographic === true };
}

/** `null` when it is not about a person. */
export function toPresence(value: unknown): Presence | null {
  if (typeof value !== "object" || !value) return null;
  const { name, color, selected, cursor, pointer, pose, builds, holds } = value as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim() || !COLORS[color as number]) return null;
  return {
    name: name.trim().slice(0, LONGEST_NAME),
    color: color as number,
    selected: typeof selected === "string" ? selected : null,
    cursor: typeof cursor === "object" && cursor ? (cursor as Presence["cursor"]) : null,
    pointer: isPoint(pointer) ? pointer : null,
    pose: toPose(pose),
    builds: builds === true,
    holds: isNumber(holds) ? holds : null,
  };
}
