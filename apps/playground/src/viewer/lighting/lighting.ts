/** Puts a scene in an environment. It knows nothing about parts, tools or panels. */
import {
  Box3,
  CanvasTexture,
  CustomBlending,
  DirectionalLight,
  Mesh,
  type Object3D,
  type OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { ContactShadow } from "./contact-shadow.ts";
import type { Environment } from "./environment.ts";
import { Grid } from "./grid.ts";

interface Made {
  background: CanvasTexture;
  around: WebGLRenderTarget | null;
}

export class Lighting {
  #renderer: WebGLRenderer;
  #scene: Scene;
  #environment: Environment;
  #made = new Map<Environment, Made>();
  #sun = new DirectionalLight();
  #grid = new Grid();
  #contact = new ContactShadow();
  /** It is only shadow. Where there is none, people see the background, so it has no edge. */
  #floor = new Mesh(
    new PlaneGeometry(1, 1),
    // Glass shows what three.js calls opaque, so the floor is, and it still blends.
    new ShadowMaterial({ opacity: 0.38, transparent: false, blending: CustomBlending, depthWrite: false }),
  );

  constructor(renderer: WebGLRenderer, scene: Scene, environment: Environment) {
    this.#renderer = renderer;
    this.#scene = scene;
    this.#environment = environment;
    // The environments are Y-up and the scene is Z-up.
    scene.environmentRotation.set(Math.PI / 2, 0, 0);
    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.set(2048, 2048);
    this.#sun.shadow.radius = 4;
    // It draws every part once more, so it waits for `fit`.
    this.#sun.shadow.autoUpdate = false;
    this.#floor.receiveShadow = true;
    this.#floor.renderOrder = -3;
    scene.add(this.#sun, this.#sun.target, this.#grid, this.#contact, this.#floor);
    this.use(environment);
  }

  use(environment: Environment): void {
    this.#environment = environment;
    const { background, around } = this.#make(environment);
    this.#scene.background = background;
    this.#scene.environment = around?.texture ?? null;
    this.#sun.visible = this.#floor.visible = environment.sun !== null;
    this.#sun.intensity = environment.sun?.strength ?? 0;
    this.#grid.visible = environment.hasGrid;
    this.#contact.strength = environment.contact;
  }

  /** The scene changed, and this is the box that it fills. */
  fit(box: Box3): void {
    const { sun, contact } = this.#environment;
    this.#contact.draw(this.#renderer, this.#scene, contact ? box : new Box3(), [this.#grid, this.#floor]);
    if (!sun || box.isEmpty()) return;
    const center = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    // A hair under the lowest point, or the two would fight for the same pixels.
    this.#floor.position.set(center.x, center.y, box.min.z - radius * 0.001);
    this.#floor.scale.setScalar(radius * 8);
    this.#sun.target.position.copy(center);
    this.#sun.position.copy(center).addScaledVector(new Vector3(...sun.towards).normalize(), radius * 3);
    const { shadow } = this.#sun;
    shadow.normalBias = radius * 0.0015;
    shadow.bias = -0.0004;
    Object.assign(shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: radius, far: radius * 6 });
    shadow.camera.updateProjectionMatrix();
    shadow.needsUpdate = true;
  }

  draw(camera: PerspectiveCamera | OrthographicCamera, distance: number): void {
    const back = camera.getWorldDirection(new Vector3()).negate();
    this.#grid.follow(camera.position.clone().addScaledVector(back, -distance), distance);
    this.#contact.seenFrom("isOrthographicCamera" in camera ? back.z * Infinity || 0 : camera.position.z);
    this.#renderer.toneMapping = this.#environment.tone;
    this.#renderer.render(this.#scene, camera);
  }

  dispose(): void {
    for (const { background, around } of this.#made.values()) {
      background.dispose();
      around?.dispose();
    }
    this.#sun.dispose();
    this.#grid.geometry.dispose();
    this.#grid.material.dispose();
    this.#contact.dispose();
    this.#floor.geometry.dispose();
    this.#floor.material.dispose();
  }

  #make(environment: Environment): Made {
    const known = this.#made.get(environment);
    if (known) return known;
    const made = { background: gradient(environment.background), around: environment.around && this.#bake(environment.around()) };
    this.#made.set(environment, made);
    return made;
  }

  #bake(around: Object3D): WebGLRenderTarget {
    const generator = new PMREMGenerator(this.#renderer);
    const scene = new Scene();
    scene.add(around);
    const target = generator.fromScene(scene, 0.02);
    generator.dispose();
    around.traverse((piece) => {
      if (!(piece instanceof Mesh)) return;
      piece.geometry.dispose();
      piece.material.dispose();
    });
    return target;
  }
}

function gradient([top, bottom]: Environment["background"]): CanvasTexture {
  const [width, height] = [256, 1024];
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, height);
  const [from, to] = [top, bottom].map((color) => [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)));
  for (let i = 0; i < width * height; i++) {
    const down = Math.floor(i / width) / (height - 1);
    // Two neighbouring grays, mixed by chance: without it the eye finds a line at each step.
    const chance = Math.random();
    for (let k = 0; k < 3; k++) image.data[i * 4 + k] = Math.floor(from[k] + (to[k] - from[k]) * down + chance);
    image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
