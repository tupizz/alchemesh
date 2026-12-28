import type { Environment } from "./environment.ts";

/** How much of its light a room keeps: the lamps are the brightest there, and one still reads the shape of what is far from them. */
export const LEFT = 0.28;
/** How much the sun keeps. With as much as the room it would still draw the hard shadows of noon. */
const SUN_LEFT = 0.1;

const dusks = new WeakMap<Environment, Environment>();

/** The same place when the day ends. A place without a room around it has no light to lose. */
export function duskOf(day: Environment): Environment {
  if (!day.around) return day;
  const known = dusks.get(day);
  if (known) return known;
  const dusk = { ...day, background: ["#2f343c", "#4a4f57"], sun: day.sun && { ...day.sun, strength: day.sun.strength * SUN_LEFT } } satisfies Environment;
  dusks.set(day, dusk);
  return dusk;
}
