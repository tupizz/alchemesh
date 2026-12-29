/** Puts a scene in an environment. It knows nothing about parts, tools or panels. */
import {
  Box3,
  type Color,
  DirectionalLight,
  HemisphereLight,
  Matrix4,
  type OrthographicCamera,
  type PerspectiveCamera,
  type Scene,
  Vector3,
  type WebGLRenderer,
} from "three";
import type { Backdrops } from "./backdrops.ts";
import { ContactShadow } from "./contact-shadow.ts";
import { duskOf, LEFT, SKY } from "./dusk.ts";
import type { Environment } from "./environment.ts";
import { Floor } from "./floor.ts";
import { Glow } from "./glow.ts";
import { Grid } from "./grid.ts";
import { type Lamp, Lamps } from "./lamps.ts";
import { Occlusion } from "./occlusion.ts";
import { Pool } from "./pool.ts";
import { Refraction } from "./refraction.ts";

export class Lighting {
  #renderer: WebGLRenderer;
  #scene: Scene;
  #backdrops: Backdrops;
  #environment: Environment;
  #sun = new DirectionalLight();
  /** It has no shadows and is in no reflection. */
  #sky = new HemisphereLight("#dfe6f0", 0, SKY);
  #grid = new Grid();
  #contact = new ContactShadow();
  #floor = new Floor();
  #lamps = new Lamps();
  #pool = new Pool();
  /** Only for a scene with lamps. */
  #glow: Glow | null = null;
  #occlusion = new Occlusion();
  #refraction = new Refraction();
  #size = 1;
  #box = new Box3();

  constructor(renderer: WebGLRenderer, scene: Scene, backdrops: Backdrops, environment: Environment, lamps: readonly Lamp[] = []) {
    this.#renderer = renderer;
    this.#backdrops = backdrops;
    this.#scene = scene;
    this.#environment = environment;
    // The environments are Y-up and the scene is Z-up.
    scene.environmentRotation.set(Math.PI / 2, 0, 0);
    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.set(2048, 2048);
    this.#sun.shadow.radius = 3;
    // It draws every part once more, so it waits for `fit`.
    this.#sun.shadow.autoUpdate = false;
    scene.add(this.#sun, this.#sun.target, this.#sky, this.#grid, this.#contact, this.#floor, this.#lamps, this.#pool);
    this.use(environment, lamps);
  }

  /** With lamps the day ends there, or nobody would see their light. */
  use(day: Environment, lamps: readonly Lamp[]): void {
    const isDusk = lamps.length > 0 && day.around !== null;
    const environment = isDusk ? duskOf(day) : day;
    this.#lamps.show(isDusk ? lamps : []);
    this.#sky.visible = this.#pool.visible = isDusk;
    this.#pool.behind = environment.background;
    if (isDusk) this.#glow ??= new Glow();
    this.#scene.environmentIntensity = isDusk ? LEFT : 1;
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
    this.#contact.draw(this.#renderer, this.#scene, contact ? box : new Box3(), [this.#grid, this.#floor, this.#pool]);
    this.#size = box.getSize(new Vector3()).length();
    this.#box.copy(box);
    this.#lamps.fit(this.#scene, box);
    this.#pool.fit(box);
    if (!sun) return;
    const { shadow } = this.#sun;
    // Also for an empty scene, or the floor would keep the shadow of the one before it.
    shadow.needsUpdate = true;
    if (box.isEmpty()) return;
    const points = shadow.mapSize.x;
    const towards = new Vector3(...sun.towards).normalize();
    // Only as wide as the sun sees the scene, so that no part of the map is empty.
    const turn = new Matrix4().lookAt(towards, new Vector3(), this.#sun.up);
    const seen = box.clone().applyMatrix4(turn.clone().invert());
    const { x, y } = seen.getSize(new Vector3());
    // The size goes in steps and the place by whole points, or every edge would tremble while a part moves.
    const half = stepOver((Math.max(x, y) / 2) * 1.01);
    const radius = stepOver(this.#size / 2);
    const point = (half * 2) / points;
    const center = seen.getCenter(new Vector3()).divideScalar(point).round().multiplyScalar(point).applyMatrix4(turn);
    this.#sun.target.position.copy(center);
    this.#sun.position.copy(center).addScaledVector(towards, radius * 3);
    this.#floor.fit(box, towards, 1 / point);
    shadow.normalBias = radius * 0.0015;
    shadow.bias = -0.0004;
    Object.assign(shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: radius, far: radius * 6 });
    shadow.camera.updateProjectionMatrix();
  }

  /** How many points wide the lines of the floor are. */
  set line(points: number) {
    this.#grid.line = points;
  }

  /** In a hurry the corners keep the light of the room, which takes a second drawing of the scene to know. */
  draw(camera: PerspectiveCamera | OrthographicCamera, distance: number, isInHurry = false): void {
    this.#light(camera, distance, isInHurry, () => this.#render(camera));
    if (this.#lamps.isLit) this.#glow?.draw(this.#renderer, this.#scene, camera);
  }

  /** Draws only what stands in it, once before each of these colours: no background, no floor, and nothing that lies on the floor. */
  drawAlone(camera: PerspectiveCamera | OrthographicCamera, distance: number, colors: readonly Color[], drawn: () => void): void {
    const { background } = this.#scene;
    const under = [this.#grid, this.#floor, this.#contact, this.#pool];
    const shown = under.map(({ visible }) => visible);
    for (const object of under) object.visible = false;
    try {
      this.#light(camera, distance, false, () => {
        for (const color of colors) {
          this.#scene.background = color;
          this.#render(camera);
          drawn();
        }
      });
    } finally {
      this.#scene.background = background;
      under.forEach((object, i) => {
        object.visible = shown[i];
      });
    }
  }

  #render(camera: PerspectiveCamera | OrthographicCamera): void {
    this.#refraction.use(this.#scene.background);
    this.#renderer.render(this.#scene, camera);
  }

  /** Everything that `draw` draws has the light of this camera. */
  #light(camera: PerspectiveCamera | OrthographicCamera, distance: number, isInHurry: boolean, draw: () => void): void {
    const back = camera.getWorldDirection(new Vector3()).negate();
    this.#grid.follow(camera.position.clone().addScaledVector(back, -distance), distance);
    this.#contact.seenFrom("isOrthographicCamera" in camera ? back.z * Infinity || 0 : camera.position.z);
    this.#renderer.toneMapping = this.#environment.tone;
    const isOccluded = this.#environment.around !== null && !isInHurry;
    const around = [this.#grid, this.#floor, this.#contact, this.#pool];
    if (isOccluded) this.#occlusion.prepare(this.#renderer, this.#scene, camera, this.#size, around);
    this.#refraction.prepare(this.#renderer, this.#scene, camera, this.#box, () => {
      if (!isOccluded) this.#occlusion.measure(this.#renderer, this.#scene, camera, around);
      return this.#occlusion.depth;
    });
    try {
      draw();
    } finally {
      if (isOccluded) this.#occlusion.finish();
    }
  }

  dispose(): void {
    this.#sun.dispose();
    this.#grid.geometry.dispose();
    this.#grid.material.dispose();
    this.#contact.dispose();
    this.#floor.dispose();
    this.#lamps.dispose();
    this.#pool.dispose();
    this.#glow?.dispose();
    this.#occlusion.dispose();
    this.#refraction.dispose();
  }
}

/** The next of four steps on the way to twice as much. */
const stepOver = (size: number): number => 2 ** (Math.ceil(Math.log2(size) * 4) / 4);
