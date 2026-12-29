/** A colour that a hand still drags: the card shows its tones on the parts that are there, without a new scene. */
import type { BufferGeometry, Material as ThreeMaterial, Mesh } from "three";
import type { Geometry, Material, Vec3 } from "../engine/types.ts";
import { hasShadow } from "./bodies.ts";
import type { Materials } from "./materials.ts";

/** The part as the trial of the colour made it. */
interface Trial {
  source: Geometry;
  /** Which of its materials have the colour. */
  isPainted: (material: Material) => boolean;
}

const isSame = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Whether the trial has the colour where it paints, and nothing else that the part did not have before. The brows get a tone of their own from the hair. */
export function isOnlyPainted({ source, isPainted }: Trial, before: Geometry): boolean {
  const known = new Set(before.materials.map((material) => JSON.stringify(material)));
  return source.materials.every((material) => isPainted(material) || known.has(JSON.stringify(material)));
}

/** The first colour of a side cuts the triangles of the part into other groups. */
export const hasSameShape = (a: Geometry, b: Geometry): boolean => isSame(a.positions, b.positions) && isSame(a.indices, b.indices) && JSON.stringify(a.groups) === JSON.stringify(b.groups);

export class Dye {
  readonly #trial: Trial;
  /** `null` when the part has this shape already. */
  readonly #shape: BufferGeometry | null;
  readonly #materials: Materials;
  #solid: Mesh | null = null;
  #loose: { material: ThreeMaterial; source: Material }[] = [];

  constructor(trial: Trial, shape: BufferGeometry | null, materials: Materials) {
    this.#trial = trial;
    this.#shape = shape;
    this.#materials = materials;
  }

  /** The trial has other triangles than the scene, or another order of them. */
  get hasOwnShape(): boolean {
    return this.#shape !== null;
  }

  /** Puts a tone on the mesh of the part. Returns true when the mesh had none before. */
  put(solid: Mesh, color: Vec3, look: "solid" | "material"): boolean {
    const isNew = solid !== this.#solid;
    if (isNew) {
      this.#dropLoose();
      this.#solid = solid;
      const { source, isPainted } = this.#trial;
      solid.material = source.materials.map((one) => {
        if (!isPainted(one)) return this.#materials.get(one, look, false);
        const material = this.#materials.loose(one, look);
        this.#loose.push({ material, source: one });
        return material;
      });
      if (this.#shape) solid.geometry = this.#shape;
      // The colour of a pane of glass takes its glass away.
      solid.castShadow = solid.receiveShadow = hasShadow(source);
    }
    for (const { material, source } of this.#loose) this.#materials.recolor(material, source, color);
    return isNew;
  }

  #dropLoose(): void {
    for (const { material } of this.#loose) this.#materials.drop(material);
    this.#loose = [];
  }

  dispose(): void {
    this.#dropLoose();
    this.#shape?.dispose();
  }
}
