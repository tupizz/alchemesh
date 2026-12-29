import {
  type Box3,
  Group,
  HalfFloatType,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  type Scene,
  ShaderMaterial,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { keepHoles, materialOf } from "./holes.ts";

/** It is soft everywhere, so it needs few points. */
const SIZE = 256;

/**
 * The dark patch under a scene. It looks up from the floor, keeps the nearest surfaces, and blurs
 * them. It is drawn again only when the scene changes.
 */
export class ContactShadow extends Group {
  #target = new WebGLRenderTarget(SIZE, SIZE, { type: HalfFloatType });
  #blurred = new WebGLRenderTarget(SIZE, SIZE, { type: HalfFloatType });
  #camera = new OrthographicCamera();
  #depth: MeshDepthMaterial;
  #plane: Mesh<PlaneGeometry, MeshBasicMaterial>;
  #blur = new FullScreenQuad(
    new ShaderMaterial({
      depthTest: false,
      blending: NoBlending,
      uniforms: { uMap: { value: null }, uStep: { value: [0, 0] } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec2 uStep;
        varying vec2 vUv;
        void main() {
          float sum = 0.0, total = 0.0;
          for (int i = -4; i <= 4; i++) {
            float w = exp(-float(i * i) / 8.0);
            sum += texture2D(uMap, vUv + uStep * float(i)).a * w;
            total += w;
          }
          gl_FragColor = vec4(0.0, 0.0, 0.0, sum / total);
        }`,
    }),
  );

  constructor() {
    super();
    this.#depth = new MeshDepthMaterial({ depthTest: true, depthWrite: true, blending: NoBlending });
    this.#depth.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        /gl_FragColor = vec4\( vec3\( 1\.0 - fragCoordZ \), opacity \);/,
        "gl_FragColor = vec4( vec3( 0.0 ), pow( 1.0 - fragCoordZ, 1.6 ) );",
      );
    };
    this.#depth.onBeforeRender = (renderer, _scene, _camera, _geometry, object, group) => keepHoles(this.#depth, renderer, materialOf(object, group));
    this.#plane = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({ map: this.#target.texture, transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.#plane.renderOrder = -2;
    this.add(this.#plane);
  }

  /** From 0 to 1. */
  set strength(value: number) {
    this.#plane.material.opacity = value;
  }

  draw(renderer: WebGLRenderer, scene: Scene, box: Box3, hide: { visible: boolean }[]): void {
    this.visible = !box.isEmpty();
    if (!this.visible) return;
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    const half = Math.max(size.x, size.y) * 0.5 + Math.max(size.x, size.y, size.z) * 0.28;
    this.#plane.scale.set(half * 2, half * 2, 1);
    this.#plane.position.set(center.x, center.y, box.min.z - size.z * 0.001);

    // Looking up mirrors X, so the camera's right side is flipped back.
    Object.assign(this.#camera, { left: half, right: -half, top: half, bottom: -half, near: 0, far: Math.max(size.z, half * 0.2) * 0.45 });
    this.#camera.position.set(center.x, center.y, box.min.z - size.z * 0.002);
    this.#camera.up.set(0, 1, 0);
    this.#camera.lookAt(center.x, center.y, box.max.z + 1);
    this.#camera.updateProjectionMatrix();

    const shown = hide.map((object) => object.visible);
    for (const object of hide) object.visible = false;
    this.#plane.visible = false;
    const background = scene.background;
    scene.background = null;
    scene.overrideMaterial = this.#depth;
    const alpha = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(this.#target);
    renderer.clear();
    renderer.render(scene, this.#camera);
    scene.overrideMaterial = null;
    scene.background = background;
    this.#plane.visible = true;
    hide.forEach((object, i) => {
      object.visible = shown[i];
    });

    const { uniforms } = this.#blur.material as ShaderMaterial;
    for (const spread of [1.6, 0.7]) {
      for (const [from, to, step] of [
        [this.#target, this.#blurred, [spread / SIZE, 0]],
        [this.#blurred, this.#target, [0, spread / SIZE]],
      ] as const) {
        uniforms.uMap.value = from.texture;
        uniforms.uStep.value = step;
        renderer.setRenderTarget(to);
        this.#blur.render(renderer);
      }
    }
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(alpha);
  }

  /** The floor is only seen from above. */
  seenFrom(z: number): void {
    this.#plane.material.visible = z > this.#plane.position.z;
  }

  dispose(): void {
    this.#target.dispose();
    this.#blurred.dispose();
    this.#depth.dispose();
    this.#plane.geometry.dispose();
    this.#plane.material.dispose();
    this.#blur.dispose();
  }
}
