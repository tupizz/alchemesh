import { CanvasTexture, Color, DoubleSide, FrontSide, type Material as ThreeMaterial, MeshMatcapMaterial, MeshPhysicalMaterial, NoColorSpace, SRGBColorSpace } from "three";
import type { Image, Material, Vec3 } from "../engine/types.ts";
import { isGlass } from "./glass.ts";
import { Images } from "./images.ts";
import { occlude } from "./lighting/occlusion.ts";
import { bend } from "./lighting/refraction.ts";

export type Shading = "wire" | "solid" | "material";
/** How the outside of a part looks. */
export type Surface = Exclude<Shading, "wire"> | "clay";

const CLAY: Omit<Material, "doubleSided"> = { name: "clay", color: [0.45, 0.44, 0.42], opacity: 1, blends: false, cutoff: null, metallic: 0, roughness: 0.9, emissive: [0, 0, 0], transmission: 0, ior: 1.5, image: null, glow: null };

const CLAYS = new Set([false, true].map((doubleSided) => JSON.stringify({ ...CLAY, doubleSided })));

/** What shows where an image belongs: while it is on its way, and in the shading without images. Linear, as every colour here. */
const GREY = 0.6;

/** One three.js material for each distinct engine material and shading. */
export class Materials {
  #made = new Map<string, { material: ThreeMaterial; of: string }>();
  /** What the parts of the last scene are made of. */
  #used: ReadonlySet<string> = new Set();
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

  /** The images that are new in a scene, and the materials of all its parts. Those of the scene before stay, because an undo brings them back. */
  take(images: readonly Image[], sources: readonly Material[]): void {
    const seen = new Set(sources.flatMap(({ image, glow, finish }) => [image, glow, finish]).flatMap((one) => one?.id ?? []));
    this.#images.keep(seen);
    this.#images.take(images);
    const used = new Set(sources.map((source) => JSON.stringify(source)));
    for (const [key, { material, of }] of this.#made) {
      const { image, glow, finish } = JSON.parse(of) as Material;
      const isGone = [image, glow, finish].some((one) => one && !seen.has(one.id));
      if (!isGone && (used.has(of) || this.#used.has(of) || CLAYS.has(of))) continue;
      material.dispose();
      this.#waiting.delete(material as MeshPhysicalMaterial);
      this.#made.delete(key);
    }
    this.#used = used;
  }

  get(source: Material, shading: Surface, vertexColors: boolean): ThreeMaterial {
    if (shading === "clay") return this.get({ ...CLAY, doubleSided: source.doubleSided }, "material", false);
    const of = JSON.stringify(source);
    const key = JSON.stringify([shading, vertexColors, of]);
    let made = this.#made.get(key);
    if (!made) this.#made.set(key, (made = { material: this.#make(source, shading, vertexColors), of }));
    return made.material;
  }

  /** One of its own, for a colour that is still in the hand. Who asks gives it back with `drop`. */
  loose(source: Material, shading: Exclude<Surface, "clay">): ThreeMaterial {
    return this.#make(source, shading, false);
  }

  /** Gives a loose one another colour. The source keeps the rest. */
  recolor(material: ThreeMaterial, source: Material, color: Vec3): void {
    if (material instanceof MeshPhysicalMaterial) this.#dress(material, { ...source, color });
    else (material as MeshMatcapMaterial).color.setRGB(...color).multiplyScalar(source.image ? GREY : 1);
  }

  drop(material: ThreeMaterial): void {
    material.dispose();
    this.#waiting.delete(material as MeshPhysicalMaterial);
  }

  #make(source: Material, shading: Exclude<Surface, "clay">, vertexColors: boolean): ThreeMaterial {
    return shading === "solid" ? this.#solid(source, vertexColors) : this.#physical(source, vertexColors);
  }

  #physical(source: Material, vertexColors: boolean): ThreeMaterial {
    const material = physical(source, vertexColors);
    if (source.image || source.glow) this.#dress(material, source);
    return material;
  }

  /** Puts the images on that are here. */
  #dress(material: MeshPhysicalMaterial, source: Material): void {
    const { image, glow, finish, color, emissive } = source;
    const map = image && this.#images.get(image);
    const emissiveMap = glow && this.#images.get(glow);
    const mask = finish ? this.#images.get(finish, NoColorSpace) : null;
    // A label and its finish appear together, even if the colour arrived first.
    if (finish && (!mask || !map)) {
      this.#waiting.set(material, source);
      return;
    }
    if (mask) {
      material.roughness = 1;
      material.roughnessMap = mask;
      if (source.metallic) material.metalnessMap = mask;
      if (source.transmission) material.transmissionMap = mask;
    }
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
    for (const { material } of this.#made.values()) material.dispose();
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
  const { opacity, blends, cutoff, transmission } = source;
  const material = new MeshPhysicalMaterial({
    color: new Color(...source.color),
    metalness: source.metallic,
    roughness: source.roughness,
    emissive: new Color(...source.emissive),
    transmission,
    // glTF alpha hides a surface. With transmission the light goes through instead.
    opacity: transmission > 0 ? 1 : opacity,
    transparent: blends && transmission === 0,
    alphaTest: cutoff ?? 0,
    depthWrite: !blends && transmission === 0,
    // It also says how much a surface shines, and nothing but glass changes there.
    ior: transmission > 0 ? source.ior : 1.45,
    side: source.doubleSided ? DoubleSide : FrontSide,
    vertexColors,
  });
  if (!isGlass(material)) occlude(material);
  else if (material.transmission) bend(material);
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
