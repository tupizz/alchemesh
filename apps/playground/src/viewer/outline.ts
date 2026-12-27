import { type Camera, Color, type ColorRepresentation, MeshBasicMaterial, type Scene, ShaderMaterial, Vector2, type WebGLRenderer, WebGLRenderTarget, DoubleSide } from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/** Objects on this layer get the outline. */
export const OUTLINED = 1;

/** Draws a line around what is on its layer, over everything else. */
export class Outline {
  #mask = new WebGLRenderTarget(1, 1, { samples: 4 });
  #white = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide, toneMapped: false });
  #quad = new FullScreenQuad(
    new ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uMask: { value: null }, uTexel: { value: new Vector2() }, uColor: { value: new Color() }, uStrength: { value: 1 }, uFilled: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: /* glsl */ `
        uniform sampler2D uMask;
        uniform vec2 uTexel;
        uniform vec3 uColor;
        uniform float uStrength;
        uniform float uFilled;
        varying vec2 vUv;
        void main() {
          float inside = texture2D(uMask, vUv).r;
          float around = 0.0;
          for (int i = 0; i < 12; i++) {
            float a = float(i) * 0.5235988;
            around = max(around, texture2D(uMask, vUv + vec2(cos(a), sin(a)) * uTexel).r);
          }
          gl_FragColor = vec4(uColor, around * (1.0 - inside * (1.0 - uFilled)) * uStrength);
          #include <colorspace_fragment>
        }`,
    }),
  );

  resize(width: number, height: number, pixelRatio: number): void {
    this.#mask.setSize(width * pixelRatio, height * pixelRatio);
    const { uTexel } = (this.#quad.material as ShaderMaterial).uniforms;
    uTexel.value.set(1.75 / width, 1.75 / height);
  }

  draw(renderer: WebGLRenderer, scene: Scene, camera: Camera, line: ColorRepresentation, strength = 1, isFilled = false): void {
    const { background, environment } = scene;
    const color = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    scene.background = null;
    scene.environment = null;
    scene.overrideMaterial = this.#white;
    camera.layers.set(OUTLINED);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.#mask);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(color, alpha);
    camera.layers.set(0);
    scene.overrideMaterial = null;
    scene.background = background;
    scene.environment = environment;

    const { uMask, uColor, uStrength, uFilled } = (this.#quad.material as ShaderMaterial).uniforms;
    uMask.value = this.#mask.texture;
    uColor.value.set(line);
    uStrength.value = strength;
    uFilled.value = Number(isFilled);
    const { autoClear } = renderer;
    renderer.autoClear = false;
    this.#quad.render(renderer);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    this.#mask.dispose();
    this.#white.dispose();
    this.#quad.dispose();
  }
}
