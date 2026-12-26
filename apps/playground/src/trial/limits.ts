import type { Size } from "../agent/size.ts";

/**
 * The longest conversation that the free trial takes. With the instructions, it stays under the
 * 100,000 tokens where the price is five times as high: a byte is never less than its tokens.
 */
export const LIMITS: Size = { text: 55_000, images: 5, bytes: 180_000 };

/** The header of a request that goes on with a message, which counted with its first answer. */
export const GOES_ON = "x-goes-on";
