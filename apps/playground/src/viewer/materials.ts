import { CanvasTexture, Color, DoubleSide, FrontSide, type Material as ThreeMaterial, MeshMatcapMaterial, MeshPhysicalMaterial, SRGBColorSpace } from "three";
import type { Material } from "../engine/types.ts";
import { isGlass } from "./glass.ts";
import { occlude } from "./lighting/occlusion.ts";

export type Shading = "wire" | "solid" | "material";
/** How the outside of a part looks. */
export type Surface = Exclude<Shading, "wire"> | "clay";

const CLAY: Omit<Material, "doubleSided"> = { name: "clay", color: [0.45, 0.44, 0.42], opacity: 1, metallic: 0, roughness: 0.9, emissive: [0, 0, 0], transmission: 0 };

/** One three.js material for each distinct engine material and shading. */
export class Materials {
  #made = new Map<string, ThreeMaterial>();
  #studio: CanvasTexture | null = null;

  get(source: Material, shading: Surface, vertexColors: boolean): ThreeMaterial {
    if (shading === "clay") return this.get({ ...CLAY, doubleSided: source.doubleSided }, "material", false);
    const key = JSON.stringify([shading, vertexColors, source]);
    let material = this.#made.get(key);
    if (!material) this.#made.set(key, (material = shading === "solid" ? this.#solid(source, vertexColors) : physical(source, vertexColors)));
    return material;
  }

  #solid(source: Material, vertexColors: boolean): ThreeMaterial {
    this.#studio ??= studioMatcap();
    return new MeshMatcapMaterial({
      color: new Color(...source.color),
      matcap: this.#studio,
      side: source.doubleSided ? DoubleSide : FrontSide,
      vertexColors,
    });
  }

  dispose(): void {
    for (const material of this.#made.values()) material.dispose();
    this.#studio?.dispose();
  }
}

function physical(source: Material, vertexColors: boolean): ThreeMaterial {
  const clear = source.opacity < 1 || source.transmission > 0;
  const material = new MeshPhysicalMaterial({
    color: new Color(...source.color),
    metalness: source.metallic,
    roughness: source.roughness,
    emissive: new Color(...source.emissive),
    transmission: source.transmission,
    // glTF alpha hides a surface. With transmission the light goes through instead.
    opacity: source.transmission > 0 ? 1 : source.opacity,
    transparent: source.opacity < 1 && source.transmission === 0,
    depthWrite: !clear,
    ior: 1.45,
    side: source.doubleSided ? DoubleSide : FrontSide,
    vertexColors,
  });
  if (!isGlass(material)) occlude(material);
  return material;
}

/** A soft light from the upper left, painted on a sphere. */
function studioMatcap(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const light = context.createRadialGradient(size * 0.36, size * 0.3, 0, size * 0.5, size * 0.5, size * 0.56);
  light.addColorStop(0, "#ffffff");
  light.addColorStop(0.45, "#c9c9c9");
  light.addColorStop(0.8, "#7d7d7d");
  light.addColorStop(1, "#4d4d4d");
  context.fillStyle = light;
  context.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
