import type { Material } from "../engine/types.ts";

/** The materials of a part as a person counts them: in the colour that they gave it, and the ends of its wood with the rest. */
export function toShow(materials: readonly Material[]): Material[] {
  const shown = new Map<string, Material>();
  for (const { tone, ...material } of materials) {
    const color = tone ?? material.color;
    const key = `${material.name} ${color}`;
    if (!shown.has(key)) shown.set(key, { ...material, color });
  }
  return [...shown.values()];
}
