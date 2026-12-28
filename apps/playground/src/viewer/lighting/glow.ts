import {
  Color,
  CustomBlending,
  HalfFloatType,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type MeshPhysicalMaterial,
  type Object3D,
  OneFactor,
  OneMinusDstColorFactor,
  type OrthographicCamera,
  type PerspectiveCamera,
  type Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  type WebGLRenderer,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { isGlass } from "../glass.ts";
import { isLit } from "./lamps.ts";

const STRENGTH = 0.22;
const RADIUS = 0.35;

/** What gives light has a soft edge of it in the dark, as in the eye and in a camera. */
export class Glow {
  /** Half of the points are enough for something soft. */
  readonly #drawn = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  readonly #bloom = new UnrealBloomPass(new Vector2(1, 1), STRENGTH, RADIUS, 0);
  readonly #dark = new MeshBasicMaterial({ color: 0 });
  readonly #lit = new Map<Material, MeshBasicMaterial>();
  readonly #over = new FullScreenQuad(
    new ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      // It never makes white of what is bright already, and a picture without a background stays one.
      blending: CustomBlending,
      blendSrc: OneMinusDstColorFactor,
      blendDst: OneFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      uniforms: { uGlow: { value: null } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
      fragmentShader: "uniform sampler2D uGlow; varying vec2 vUv; void main() { vec3 glow = texture2D( uGlow, vUv ).rgb; gl_FragColor = vec4( glow / ( 1.0 + max( glow.r, max( glow.g, glow.b ) ) ), 1.0 ); }",
    }),
  );

  /** Goes over what the renderer has just drawn of this scene, on the same target. */
  draw(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera): void {
    const things: { mesh: Mesh; material: Material | Material[] }[] = [];
    const rest: Object3D[] = [];
    let isAnyLit = false;
    scene.traverseVisible((object) => {
      if (!("material" in object)) return;
      const materials = [object.material].flat() as Material[];
      // The floor, the lines and glass hide nothing that glows.
      if (!(object instanceof Mesh) || !object.castShadow || materials.every(isGlass)) return void rest.push(object);
      things.push({ mesh: object, material: object.material });
      isAnyLit ||= materials.some(isLit);
    });
    if (!isAnyLit) return;
    const target = renderer.getRenderTarget();
    const size = renderer.getCurrentViewport(new Vector4());
    const [width, height] = [Math.max(1, size.z >> 1), Math.max(1, size.w >> 1)];
    if (this.#drawn.width !== width || this.#drawn.height !== height) {
      this.#drawn.setSize(width, height);
      this.#bloom.setSize(width, height);
    }
    const { background } = scene;
    const { autoClear, toneMapping } = renderer;
    const { autoUpdate } = renderer.shadowMap;
    try {
      for (const { mesh, material } of things) mesh.material = Array.isArray(material) ? material.map((one) => this.#paint(one)) : this.#paint(material);
      for (const object of rest) object.visible = false;
      this.#forget(things.flatMap(({ material }) => material));
      scene.background = BLACK;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.#drawn);
      renderer.render(scene, camera);
      this.#bloom.render(renderer, this.#drawn, this.#drawn, 0, false);
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      (this.#over.material as ShaderMaterial).uniforms.uGlow.value = this.#bloom.renderTargetsHorizontal[0].texture;
      this.#over.render(renderer);
    } finally {
      for (const { mesh, material } of things) mesh.material = material;
      for (const object of rest) object.visible = true;
      scene.background = background;
      Object.assign(renderer, { autoClear, toneMapping });
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.setRenderTarget(target);
    }
  }

  dispose(): void {
    this.#drawn.dispose();
    this.#bloom.dispose();
    this.#dark.dispose();
    this.#over.material.dispose();
    this.#over.dispose();
    this.#forget([]);
  }

  /** All but these. */
  #forget(used: Material[]): void {
    const kept = new Set(used);
    for (const [material, paint] of this.#lit) {
      if (kept.has(material)) continue;
      paint.dispose();
      this.#lit.delete(material);
    }
  }

  #paint(material: Material): MeshBasicMaterial {
    if (!isLit(material)) return this.#dark;
    const { emissive, emissiveMap, side } = material as MeshPhysicalMaterial;
    const paint = this.#lit.get(material) ?? new MeshBasicMaterial();
    this.#lit.set(material, paint);
    if (paint.map !== emissiveMap) paint.needsUpdate = true;
    paint.color.copy(emissive);
    return Object.assign(paint, { map: emissiveMap, side });
  }
}

const BLACK = new Color(0);
