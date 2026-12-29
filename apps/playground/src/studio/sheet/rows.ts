/** The rows of the sheet: all keys, the parts, and what moves each of them. */
import { type Channel, tick } from "../../language/keys.ts";
import type { Chosen } from "../key-hand.ts";

export interface Row {
  id: string;
  kind: "all" | "group" | "channel";
  name: string;
  /** What does not fit in the name. */
  about?: string;
  channels: readonly Channel[];
  isOpen: boolean;
}

export const ALL = "all";
const MOST_NAMES = 2;

/** A value that moves several parts stands under all their names, once. */
const groupOf = ({ group, parts }: Channel) => group ?? parts.join(", ");
const nameOf = (group: string, { parts }: Channel) =>
  !group ? "Moves no part" : parts.length > MOST_NAMES + 1 && group !== parts[0] ? `${parts.slice(0, MOST_NAMES).join(", ")} and ${parts.length - MOST_NAMES} more` : group;

/** `closed` has the ids of the rows that hide what is under them. */
export function rowsOf(channels: readonly Channel[], closed: ReadonlySet<string>): Row[] {
  if (!channels.length) return [];
  const all: Row = { id: ALL, kind: "all", name: "Summary", channels, isOpen: !closed.has(ALL) };
  if (!all.isOpen) return [all];
  const groups = new Map<string, Channel[]>();
  for (const channel of channels) {
    const group = groupOf(channel);
    const own = groups.get(group);
    if (own) own.push(channel);
    else groups.set(group, [channel]);
  }
  return [
    all,
    ...[...groups].flatMap(([group, own]) => {
      const id = `group ${group}`;
      const name = nameOf(group, own[0]);
      const row: Row = { id, kind: "group", name, about: name === group ? undefined : group || undefined, channels: own, isOpen: !closed.has(id) };
      return row.isOpen ? [row, ...own.map((channel): Row => ({ id: `channel ${channel.id}`, kind: "channel", name: channel.name, channels: [channel], isOpen: true }))] : [row];
    }),
  ];
}

/** The frames where a row has keys, in order and each of them once. */
export interface Marks {
  loose: Float64Array;
  chosen: Float64Array;
  /** Keys whose time is calculated by the script. The hand does not take them along. */
  held: ReadonlySet<number>;
}

export function marksOf({ channels }: Row, chosen: Chosen): Marks {
  const [loose, own] = [[] as number[], [] as number[]];
  const held = new Set<number>();
  for (const { id, keys } of channels) {
    const ticks = chosen.get(id);
    for (const { second, frame, held: words } of keys ?? []) {
      (ticks?.has(tick(second)) ? own : loose).push(frame);
      if (words !== null) held.add(frame);
    }
  }
  return { loose: once(loose), chosen: once(own), held };
}

function once(frames: number[]): Float64Array {
  const all = Float64Array.from(frames).sort();
  let count = 0;
  for (const frame of all) if (!count || frame !== all[count - 1]) all[count++] = frame;
  return all.subarray(0, count);
}

/** The place of the first one that is not before `frame`. */
export function from(frames: Float64Array, frame: number): number {
  let [low, high] = [0, frames.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (frames[middle] < frame) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The keys of these rows between two frames, together with what was chosen before. */
export function choice(rows: readonly Row[], first: number, last: number, before: Chosen = new Map()): Chosen {
  const chosen = new Map(before);
  const seen = new Set<Channel>();
  for (const { channels } of rows)
    for (const channel of channels) {
      if (seen.has(channel) || !channel.keys) continue;
      seen.add(channel);
      const ticks = channel.keys.flatMap(({ frame, second }) => (frame >= first && frame <= last ? [tick(second)] : []));
      if (ticks.length) chosen.set(channel.id, new Set([...(before.get(channel.id) ?? []), ...ticks]));
    }
  return chosen;
}

export function without(chosen: Chosen, less: Chosen): Chosen {
  return new Map([...chosen].flatMap(([id, ticks]): [string, ReadonlySet<number>][] => {
    const left = new Set([...ticks].filter((one) => !less.get(id)?.has(one)));
    return left.size ? [[id, left]] : [];
  }));
}

export const hasAll = (chosen: Chosen, some: Chosen): boolean => [...some].every(([id, ticks]) => [...ticks].every((one) => chosen.get(id)?.has(one)));
