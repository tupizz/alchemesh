/** The engine has linear light, and the script and the screen have sRGB. */
import type { Vec3 } from "../engine/types.ts";

/** From 0 to 255 */
export function toSrgb(value: number): number {
  const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(255 * Math.min(1, Math.max(0, encoded)));
}

/** As a script writes it. Three decimals are enough to come back to the same colour. */
export const toWritten = (color: Vec3): Vec3 => color.map((value) => Number((toSrgb(value) / 255).toFixed(3))) as Vec3;

export const toLinear = (color: Vec3): Vec3 => color.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)) as Vec3;
