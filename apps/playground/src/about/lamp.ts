/** The lamp of the table. Its head turns to a point, and its light can be seen in the air. */
import { Box3, Group, Mesh, MeshBasicMaterial, type MeshStandardMaterial, PointLight, Quaternion, SpotLight, Vector3 } from "three";
import { beam, type Beam, glow } from "./room.ts";

/** As in the script of the lamp. */
const LIMIT = (75 * Math.PI) / 180;
const HEAD = ["wrist", "shade", "lining", "socket", "bulb"];
const DOWN = new Vector3(0, -1, 0);

export class Lamp {
  readonly model: Group;
  #head = new Group();
  #wrist: Vector3;
  /** From the wrist to the bulb, as the script has them. */
  #rest: Vector3;
  #light = new SpotLight("#ffdcb0", 0, 0, 0.92, 0.85, 1.3);
  #inside = new PointLight("#ffb96b", 0, 0.3, 2);
  #bulb = new MeshBasicMaterial();
  #beam: Beam;

  constructor(model: Group, dots: number, pixels: number) {
    this.model = model;
    const middle = (name: string) => new Box3().setFromObject(model.getObjectByName(name)!).getCenter(new Vector3());
    this.#wrist = middle("wrist");
    this.#rest = middle("bulb").sub(this.#wrist);
    const reach = this.#rest.length();
    this.#rest.normalize();
    // The head turns around the wrist, away from the bulb that the script gives it.
    this.#head.position.copy(this.#wrist);
    model.add(this.#head);
    for (const name of HEAD) this.#head.attach(model.getObjectByName(name)!);
    model.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      const name = mesh.name + mesh.parent!.name;
      mesh.castShadow = /foot|post|collar|hip/.test(name);
      mesh.receiveShadow = true;
      if (name.includes("bulb")) mesh.material = this.#bulb;
      // The bulb is so near that its light would wash out the colour of the arm.
      if (!/lower|upper/.test(name)) return;
      const enamel = (mesh.material as MeshStandardMaterial).clone();
      enamel.color.multiplyScalar(0.55);
      mesh.material = enamel;
    });

    const { shadow } = this.#light;
    this.#light.castShadow = true;
    shadow.mapSize.set(2048, 2048);
    Object.assign(shadow, { radius: 5, bias: -0.0005, normalBias: 0.002 });
    shadow.camera.near = 0.03;
    this.#light.position.copy(this.#rest).multiplyScalar(reach);
    this.#light.target.position.copy(this.#rest);
    this.#inside.position.copy(this.#rest).multiplyScalar(reach);
    this.#beam = beam(this.#rest.clone().multiplyScalar(reach * 0.9), dots, pixels);
    for (const part of this.#beam.parts) part.quaternion.setFromUnitVectors(DOWN, this.#rest);
    this.#head.add(this.#light, this.#light.target, this.#inside, ...this.#beam.parts);
  }

  aim(point: Vector3): void {
    const towards = point.clone().sub(this.#wrist).sub(this.model.position).normalize();
    if (DOWN.angleTo(towards) > LIMIT) towards.copy(DOWN).applyAxisAngle(DOWN.clone().cross(towards).normalize(), LIMIT);
    this.#head.quaternion.copy(new Quaternion().setFromUnitVectors(this.#rest, towards));
  }

  /** `on` goes from 0 to 1, `power` is for what it lights, and `air` for what can be seen of it on its way. */
  shine(on: number, power: number, air: number, second: number): void {
    this.#light.intensity = 7.5 * on * power;
    this.#inside.intensity = 0.05 * on;
    this.#bulb.color.copy(glow(on));
    this.#beam.set(on * air, second);
  }

  /** Less table takes less light, or every tap lights all of it. */
  set angle(angle: number) {
    this.#light.angle = angle;
  }

  /** For a computer that draws slowly. */
  lighten(): void {
    const { shadow } = this.#light;
    shadow.mapSize.set(1024, 1024);
    shadow.map?.dispose();
    shadow.map = null;
  }
}
