import type { Environment } from "./environment.ts";

/** How much of its light a room keeps: the lamps are the brightest there, and one still reads the shape of what is far from them. */
// Keep in sync with ROOM_WITH_LAMPS in crates/alchemesh-raster/src/look.rs.
export const LEFT = 0.38;
/** The last light of the sky. Without a sun nothing else reaches what faces up, and from above a thing would look like the floor. */
export const SKY = 0.5;
/** How much is left of the sheets at the back. In something dark that shines, a sheet behind the scene would look like a lamp that nobody put there. */
const BEHIND = 0.1;

const dusks = new WeakMap<Environment, Environment>();

/** The same place when the sun is down. A place without a room around it has no light to lose. */
export function duskOf(day: Environment): Environment {
  if (!day.around) return day;
  const known = dusks.get(day);
  if (known) return known;
  const { around } = day;
  const dusk = { ...day, background: ["#2f343c", "#4a4f57"], sun: null, around: () => around(BEHIND) } satisfies Environment;
  dusks.set(day, dusk);
  return dusk;
}
