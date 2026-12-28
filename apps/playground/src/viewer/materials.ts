import { CanvasTexture, Color, DoubleSide, FrontSide, type Material as ThreeMaterial, MeshMatcapMaterial, MeshPhysicalMaterial, SRGBColorSpace } from "three";
import type { Image, Material } from "../engine/types.ts";
import { isGlass } from "./glass.ts";
import { Images } from "./images.ts";
import { occlude } from "./lighting/occlusion.ts";

export type Shading = "wire" | "solid" | "material";
/** How the outside of a part looks. */
export type Surface = Exclude<Shading, "wire"> | "clay";

const CLAY: Omit<Material, "doubleSided"> = { name: "clay", color: [0.45, 0.44, 0.42], opacity: 1, metallic: 0, roughness: 0.9, emissive: [0, 0, 0], transmission: 0, image: null, glow: null };

/** What shows where an image belongs: while it is on its way, and in the shading without images. Linear, as every colour here. */
const GREY = 0.6;

/** One three.js material for each distinct engine material and shading. */
export class Materials {
  #made = new Map<string, ThreeMaterial>();
  #studio: CanvasTexture | null = null;
  /** Those that still wait for an image, with what they are made from. */
  #waiting = new Map<MeshPhysicalMaterial, Material>();
  #images: Images;

  /** `changes` hears that a material looks different now. */
  constructor(changes: () => void) {
    this.#images = new Images(() => {
      for (const [material, source] of this.#waiting) this.#dress(material, source);
      changes();
    });
  }

  /** The images that are new in a scene, and all that it uses. */
  take(images: readonly Image[], used: ReadonlySet<string>): void {
    this.#images.keep(used);
    this.#images.take(images);
    const isGone = ({ image, glow }: Material) => [image, glow].some((one) => one && !used.has(one.id));
    for (const [key, material] of this.#made) {
      const [, , source] = JSON.parse(key) as [string, boolean, Material];
      if (!isGone(source)) continue;
      material.dispose();
      this.#waiting.delete(material as MeshPhysicalMaterial);
      this.#made.delete(key);
    }
  }

  get(source: Material, shading: Surface, vertexColors: boolean): ThreeMaterial {
    if (shading === "clay") return this.get({ ...CLAY, doubleSided: source.doubleSided }, "material", false);
    const key = JSON.stringify([shading, vertexColors, source]);
    let material = this.#made.get(key);
    if (!material) this.#made.set(key, (material = shading === "solid" ? this.#solid(source, vertexColors) : this.#physical(source, vertexColors)));
    return material;
  }

  #physical(source: Material, vertexColors: boolean): ThreeMaterial {
    const material = physical(source, vertexColors);
    if (source.image || source.glow) this.#dress(material, source);
    return material;
  }

  /** Puts the images on that are here. */
  #dress(material: MeshPhysicalMaterial, source: Material): void {
    const { image, glow, color, emissive } = source;
    const map = image && this.#images.get(image);
    const emissiveMap = glow && this.#images.get(glow);
    material.color.setRGB(...color);
    if (image && !map) material.color.multiplyScalar(GREY);
    // A lamp without its image would shine all over.
    material.emissive.setRGB(...emissive).multiplyScalar(glow && !emissiveMap ? 0 : 1);
    if (material.map !== map || material.emissiveMap !== emissiveMap) material.needsUpdate = true;
    Object.assign(material, { map, emissiveMap });
    if ((image && !map) || (glow && !emissiveMap)) this.#waiting.set(material, source);
    else this.#waiting.delete(material);
  }

  #solid(source: Material, vertexColors: boolean): ThreeMaterial {
    this.#studio ??= studioMatcap();
    return new MeshMatcapMaterial({
      color: new Color(...source.color).multiplyScalar(source.image ? GREY : 1),
      matcap: this.#studio,
      side: source.doubleSided ? DoubleSide : FrontSide,
      vertexColors,
    });
  }

  /** What is asked for after this is made again. The images stay, because nobody brings them twice. */
  forget(): void {
    for (const material of this.#made.values()) material.dispose();
    this.#made.clear();
    this.#waiting.clear();
    this.#studio?.dispose();
    this.#studio = null;
  }

  dispose(): void {
    this.forget();
    this.#images.dispose();
  }
}

function physical(source: Material, vertexColors: boolean): MeshPhysicalMaterial {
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
