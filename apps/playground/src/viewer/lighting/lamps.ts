/** The lights that a script puts into its scene. */
import { type Box3, Color, Group, type Material, Mesh, MeshDepthMaterial, MeshDistanceMaterial, type Object3D, PointLight, SpotLight, SRGBColorSpace, Vector3 } from "three";
import type { AlchemeshLight } from "../../../../../lib/index";

export type Lamp = AlchemeshLight & { kind: "point" | "spot" };

/** Each one costs time in every point of the picture. */
const MOST = 8;
/** Each one more draws the scene six times when it changes, and takes one of the 16 images that a material can have. */
const WITH_SHADOW = 3;
/** How bright one candela is beside the studio, set against Blender with the same scenes. */
// Keep in sync with lamps() in crates/alchemesh-core/src/render/materials.rs.
const CANDELA = 0.07;

/**
 * The brightest lamps, with their strength for a scene with this many units in a metre. A script with
 * a sun is about the day, so it has none.
 */
export function lampsOf(lights: readonly AlchemeshLight[], metre: number): Lamp[] {
  if (lights.some(({ kind }) => kind === "directional")) return [];
  return (lights as readonly Lamp[])
    .filter(({ intensity }) => intensity > 0)
    .sort((one, other) => other.intensity - one.intensity)
    .slice(0, MOST)
    .map((lamp) => ({ ...lamp, intensity: lamp.intensity * CANDELA * metre * metre }));
}

/** Light gets out of what glows, as out of a bulb or a paper shade. The sun, which has no perspective, still finds it in its way. */
function open<T extends Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n\tif ( isPerspectiveMatrix( projectionMatrix ) ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );");
  };
  return material;
}

export class Lamps extends Group {
  #lights: (PointLight | SpotLight)[] = [];
  #shown = "";
  #open = { depth: open(new MeshDepthMaterial()), distance: open(new MeshDistanceMaterial()) };

  get isLit(): boolean {
    return this.#lights.length > 0;
  }

  show(lamps: readonly Lamp[]): void {
    const shown = JSON.stringify(lamps);
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.#clear();
    this.#lights = lamps.map(({ kind, color, intensity, at, target, cone: [inner, outer] = [15, 30] }, i) => {
      const tint = new Color().setRGB(...color, SRGBColorSpace);
      const light = kind === "spot" ? new SpotLight(tint, intensity, 0, (outer * Math.PI) / 180, 1 - inner / outer) : new PointLight(tint, intensity);
      light.position.set(...at);
      light.castShadow = i < WITH_SHADOW;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.radius = 4;
      // It draws every part again, so it waits for `fit`.
      light.shadow.autoUpdate = false;
      this.add(light);
      if (light instanceof SpotLight) {
        light.target.position.set(...target);
        this.add(light.target);
      }
      return light;
    });
  }

  /** The scene changed, and this is the box that it fills. */
  fit(scene: Object3D, box: Box3): void {
    if (!this.isLit || box.isEmpty()) return;
    scene.traverse((one) => {
      if (!(one instanceof Mesh) || !one.castShadow) return;
      const glows = [one.material].flat().some(isLit);
      one.customDepthMaterial = glows ? this.#open.depth : undefined;
      one.customDistanceMaterial = glows ? this.#open.distance : undefined;
    });
    const size = box.getSize(new Vector3()).length();
    for (const { shadow } of this.#lights) {
      Object.assign(shadow.camera, { near: size * 0.0005, far: size * 4 });
      shadow.camera.updateProjectionMatrix();
      shadow.normalBias = size * 0.0008;
      shadow.bias = -0.002;
      shadow.needsUpdate = true;
    }
  }

  dispose(): void {
    this.#clear();
    this.#open.depth.dispose();
    this.#open.distance.dispose();
  }

  #clear(): void {
    for (const light of this.#lights) light.dispose();
    this.clear();
  }
}

/** Whether it gives light of its own. */
export const isLit = (material: Material & { emissive?: Color }): boolean => material.emissive !== undefined && material.emissive.r + material.emissive.g + material.emissive.b > 0;
