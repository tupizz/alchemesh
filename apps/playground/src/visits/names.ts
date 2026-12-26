/** What the site counts, and all that a page can say. Each one goes at most once until the page is loaded again. */
export const NAMES = [
  "visit",
  /** Someone moved, turned or stretched a part with the pointer or the keys. */
  "moved",
  "asked",
  "downloaded",
  /** A link to the scene, or a shared scene. */
  "shared",
] as const;

export type Name = (typeof NAMES)[number];
