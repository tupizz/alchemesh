import type { Material } from "three";

/** People see through it. */
export const isGlass = (material: Material & { transmission?: number }) => material.transparent || Boolean(material.transmission);
