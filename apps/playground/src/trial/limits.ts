import type { Size } from "../agent/size.ts";

/**
 * The longest conversation that the free trial takes. With the instructions, it stays under the
 * 100,000 tokens where the price is five times as high. Each byte here counts as a token, the most
 * that it can be, and the instructions count at the rate measured in `trial.ts`.
 */
export const LIMITS: Size = { text: 55_000, images: 5, bytes: 180_000 };

/**
 * What the pictures of the person may weigh together, before base64 makes a third more of it. With
 * the longest text and the heaviest picture of the scene (`HEAVY` in `engine/picture.ts`) they still
 * fit: 55,000 + 60,000 + 60,000 bytes. Two of the five images are left for looking at the scene.
 */
export const SHARED = { bytes: 45_000, pictures: 3 };

/** The header of a request that goes on with a message, which counted with its first answer. */
export const GOES_ON = "x-goes-on";
