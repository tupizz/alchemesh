/** What stands on the table and works. */
import { type Bone, Box3, type CanvasTexture, Group, type Material, Mesh, MeshStandardMaterial, type Object3D, type PerspectiveCamera, SpotLight, Vector3 } from "three";
import { ALONE } from "./film.ts";
import type { Model } from "./glb.ts";
import { contact, dress } from "./light.ts";
import { headlight } from "./room.ts";
import type { Standing } from "./table.ts";

export class Machine {
  readonly standing: Standing;
  readonly link: HTMLAnchorElement;
  /** Turned by a hand, in radians. */
  turned = 0;
  /** From 0, when it stands still, to 1. */
  speed = 1;
  body = new Group();
  #soft: CanvasTexture;
  #model: Model | null = null;
  #second = 0;
  /** What it fills around its place, at the second that a picture shows. */
  #box = new Box3();
  #lights: ((bright: number) => void)[] = [];
  /** Somebody who walks takes the box and the shadow along. */
  #walk: { bone: Bone; from: Vector3; shadow: Object3D; ahead: Vector3 } | null = null;

  constructor(standing: Standing, model: Model, link: HTMLAnchorElement, soft: CanvasTexture) {
    this.standing = standing;
    this.link = link;
    this.#soft = soft;
    this.replace(model);
  }

  /** The same machine, made with other numbers. */
  replace(model: Model): void {
    const { turn, scale, still = 0 } = this.standing;
    const { body } = this;
    const { x, z } = body.position;
    if (this.#model) free(body);
    body.clear();
    this.#model = model;
    this.#lights = [];
    body.add(model.model);
    body.position.set(0, 0, 0);
    body.rotation.y = turn;
    body.scale.setScalar(scale);
    model.at(still);
    // The box of a person comes from the bones.
    body.updateMatrixWorld(true);
    // On the table, also when its script has its middle at zero.
    body.position.y = -new Box3().setFromObject(body).min.y;
    body.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      mesh.castShadow = mesh.receiveShadow = true;
      dress(mesh.material);
      this.#electric(mesh.material);
    });
    body.updateMatrixWorld(true);
    this.#box.setFromObject(model.model);
    const shadow = contact(body, this.#soft);
    body.attach(shadow);
    // The light in the air is no part of what a finger touches, or of what stands on the table.
    if (this.standing.id === "van") this.#headlights(model.model);
    const bone = model.model.getObjectByProperty("isBone", true) as Bone | undefined;
    const from = bone?.getWorldPosition(new Vector3());
    this.#walk = bone && from ? { bone, from, shadow, ahead: shadow.position.clone().sub(body.worldToLocal(from.clone())) } : null;
    [body.position.x, body.position.z] = [x, z];
    this.#pose();
  }

  put(isNarrow: boolean): void {
    const { at, narrow, isAside = false } = this.standing;
    const [x, z] = isNarrow ? narrow : at;
    this.link.hidden = isNarrow && isAside;
    [this.body.position.x, this.body.position.z] = [x, z];
    // Where two links meet, the click is for the machine in front.
    this.link.style.setProperty("--front", `${Math.round(100 * (1 + z))}`);
    this.body.updateMatrixWorld(true);
  }

  /** Where it is on the table. */
  get spot(): Vector3 {
    return (this.#walk ? this.#walk.bone.getWorldPosition(new Vector3()) : this.body.position.clone()).setY(0);
  }

  work(passed: number): void {
    this.#second += passed * this.speed;
    this.#pose();
  }

  /** As in the still picture. */
  stand(): void {
    this.#second = 0;
    this.#pose();
  }

  light(bright: number): void {
    for (const set of this.#lights) set(bright);
  }

  #pose(): void {
    const { turn, still = 0 } = this.standing;
    const { seconds, at } = this.#model!;
    this.body.rotation.y = turn + this.turned;
    if (seconds) at((this.#second + still) % seconds);
    this.body.updateMatrixWorld(true);
    if (!this.#walk) return;
    const { bone, shadow, ahead } = this.#walk;
    const { x, z } = this.body.worldToLocal(bone.getWorldPosition(new Vector3()));
    shadow.position.set(x + ahead.x, shadow.position.y, z + ahead.z);
  }

  #electric(material: Material): void {
    if (!(material instanceof MeshStandardMaterial) || !material.emissive.getHex()) return;
    const { emissiveIntensity } = material;
    this.#lights.push((bright) => (material.emissiveIntensity = emissiveIntensity * bright));
  }

  /** Where the script of the van has its two lamps, in metres. */
  #headlights(model: Group): void {
    for (const side of [-1, 1]) {
      const light = new SpotLight("#ffe2a8", 0, 1.1, 0.42, 0.8, 1.5);
      light.position.set(0.094, 0.036, side * 0.024);
      light.target.position.set(0.4, 0, side * 0.03);
      const air = headlight();
      air.position.copy(light.position);
      light.layers.enable(ALONE);
      model.add(light, light.target, air);
      this.#lights.push((bright) => {
        light.intensity = 0.5 * bright;
        air.material.uniforms.on.value = bright;
      });
    }
  }

  /** Puts its link over it. */
  cover(camera: PerspectiveCamera, width: number, height: number): void {
    const [xs, ys]: [number[], number[]] = [[], []];
    const { min, max } = this.#box;
    const { x: along, z: away } = this.#walk ? this.spot.sub(this.#walk.from) : this.body.position;
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
      const seen = new Vector3(x + along, y, z + away).project(camera);
      xs.push(((seen.x + 1) / 2) * width);
      ys.push(((1 - seen.y) / 2) * height);
    }
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    this.link.style.setProperty("--left", `${left}px`);
    Object.assign(this.link.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(...xs) - left}px`, height: `${Math.max(...ys) - top}px` });
  }
}

function free(old: Object3D): void {
  old.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    mesh.geometry.dispose();
    (mesh.material as Material).dispose();
  });
}
