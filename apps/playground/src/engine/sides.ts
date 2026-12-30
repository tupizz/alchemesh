import type { Part } from "./types.ts";

/**
 * To find the sides of a larger part takes seconds, and whatever a person does with one makes the part again
 * several times, which takes longer than a script may.
 */
export const MOST_WITH_SIDES = 400_000;

/** Whether somebody can choose a side of the part, or give it another length by its number. */
export const hasSides = ({ triangles, matrices }: Pick<Part, "triangles" | "matrices">): boolean => triangles / matrices.length <= MOST_WITH_SIDES;
