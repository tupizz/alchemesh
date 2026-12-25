/** Puts a scene in an environment. It knows nothing about parts, tools or panels. */
import {
  Box3,
  CustomBlending,
  DirectionalLight,
  Mesh,
  OneFactor,
  type OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  type Scene,
  ShadowMaterial,
  Vector3,
  type WebGLRenderer,
  ZeroFactor,
} from "three";
import type { Backdrops } from "./backdrops.ts";
import { ContactShadow } from "./contact-shadow.ts";
import type { Environment } from "./environment.ts";
import { Grid } from "./grid.ts";

export class Lighting {
  #renderer: WebGLRenderer;
  #scene: Scene;
  #backdrops: Backdrops;
  #environment: Environment;
  #sun = new DirectionalLight();
  #grid = new Grid();
  #contact = new ContactShadow();
  /** It is only shadow. Where there is none, people see the background, so it has no edge. */
  #floor = new Mesh(
    new PlaneGeometry(1, 1),
    // Glass shows what three.js calls opaque, so the floor is, and it still blends. What was solid stays solid.
    new ShadowMaterial({ opacity: 0.38, transparent: false, blending: CustomBlending, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor, depthWrite: false }),
  );

  constructor(renderer: WebGLRenderer, scene: Scene, backdrops: Backdrops, environment: Environment) {
    this.#renderer = renderer;
    this.#backdrops = backdrops;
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
    const { background, around } = this.#backdrops.of(environment);
    this.#scene.background = background;
    this.#scene.environment = around;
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
    this.#sun.dispose();
    this.#grid.geometry.dispose();
    this.#grid.material.dispose();
    this.#contact.dispose();
    this.#floor.geometry.dispose();
    this.#floor.material.dispose();
  }
}
