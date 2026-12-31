/** Shows chosen copies of a set as parts of their own, so everything that a hand does with a part works for them. The script and the engine know nothing of it. */
import { copyIn, indexOf, numberAt } from "../language/copies.ts";
import type { Instant, Moving, Part, Place, Rig } from "./types.ts";

interface Shown {
  parts: Part[];
  rig: Rig | null;
  moving: Moving | null;
}

/** The set of a copy and its place in the list, when the scene has it. A set of one is chosen whole. */
export function copyAt(parts: readonly Part[], name: string): { set: Part; index: number } | null {
  const copy = parts.some((part) => part.name === name && !part.copyOf) ? null : copyIn(name);
  const set = copy && parts.find((part) => part.name === copy.set);
  const index = set ? indexOf(set, copy.number) : -1;
  return set && index >= 0 && set.matrices.length > 1 ? { set, index } : null;
}

/** The parts of the scene, without the chosen copies, which their set counts. */
export const wholeOf = (parts: readonly Part[]): Part[] => parts.filter(({ copyOf }) => !copyOf);

/** The set stands for its copies when all of them are there. */
export function gather(parts: readonly Part[], names: readonly string[]): string[] {
  const chosen = Map.groupBy(names, (name) => copyAt(parts, name)?.set);
  return names.flatMap((name) => {
    const set = copyAt(parts, name)?.set;
    if (!set || chosen.get(set)!.length < set.matrices.length) return [name];
    return chosen.get(set)![0] === name ? [set.name] : [];
  });
}

/** Where each copy is once the chosen ones are parts of their own. */
export function placesApart(parts: readonly Part[], names: readonly string[]): (place: Place) => Place {
  const taken = new Map<string, { name: string; index: number }[]>();
  for (const name of names) {
    const at = copyAt(parts, name);
    if (at) taken.set(at.set.name, [...(taken.get(at.set.name) ?? []), { name, index: at.index }]);
  }
  return (place) => {
    const out = taken.get(place.part);
    if (!out) return place;
    const own = out.find(({ index }) => index === place.copy);
    return own ? { part: own.name, copy: 0 } : { ...place, copy: place.copy - out.filter(({ index }) => index < place.copy).length };
  };
}

export function apart<S extends Shown>(scene: S, names: readonly string[]): S {
  const chosen = names.filter((name) => copyAt(scene.parts, name));
  if (!chosen.length) return scene;
  const parts = scene.parts.flatMap((set): Part[] => {
    const own = chosen.flatMap((name) => {
      const at = copyAt(scene.parts, name)!;
      return at.set === set ? [{ name, index: at.index }] : [];
    });
    if (!own.length) return [set];
    const each = set.triangles / set.matrices.length;
    const taken = new Set(own.map(({ index }) => index));
    const rest = set.matrices.flatMap((matrix, i) => (taken.has(i) ? [] : [{ matrix, number: numberAt(set, i) }]));
    const left: Part = { ...set, matrices: rest.map(({ matrix }) => matrix), numbers: rest.map(({ number }) => number), triangles: each * rest.length, apart: own.length };
    const copies = own.toSorted((a, b) => a.index - b.index).map(({ name, index }): Part => ({ name, geometry: set.geometry, matrices: [set.matrices[index]], triangles: each, measures: null, copyOf: set.name }));
    return rest.length ? [left, ...copies] : copies;
  });
  const place = placesApart(scene.parts, chosen);
  return { ...scene, parts, rig: scene.rig && { ...scene.rig, places: scene.rig.places.map(place) }, moving: scene.moving && { ...scene.moving, places: scene.moving.places.map(place) } };
}

/** What a hand makes of one second, with the same copies apart. */
export const instantApart = (instant: Instant, moving: Moving, place: (place: Place) => Place): Instant => ({
  ...instant,
  places: (instant.places ?? moving.places).map(place),
  still: instant.still.map((one) => ({ ...one, ...place(one) })),
});
