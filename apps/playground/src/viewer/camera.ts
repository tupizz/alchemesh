import { Box3, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { reach, type Solid } from "./reach.ts";

export type ViewName = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";

const HALF = Math.PI / 2;
const ANGLES: Record<ViewName, [yaw: number, pitch: number]> = {
  front: [-HALF, 0],
  back: [HALF, 0],
  right: [0, 0],
  left: [Math.PI, 0],
  top: [-HALF, HALF],
  bottom: [-HALF, -HALF],
  iso: [-0.95, 0.3],
};
const FOV = 32;
const TWEEN_MS = 320;
/** What stays free around a scene. */
const MARGIN = 1.12;

/** Where someone looks from. */
export interface Pose {
  yaw: number;
  pitch: number;
  distance: number;
  target: [x: number, y: number, z: number];
  isOrthographic: boolean;
}

interface Place extends Omit<Pose, "target" | "isOrthographic"> {
  target: Vector3;
}

/** A turntable camera: it orbits a point and keeps Z up, as Blender does by default. */
export class TurntableCamera {
  readonly perspective = new PerspectiveCamera(FOV);
  readonly orthographic = new OrthographicCamera();
  isOrthographic = false;

  #pose: Place = { yaw: ANGLES.iso[0], pitch: ANGLES.iso[1], distance: 5, target: new Vector3() };
  #tween: { from: Place; to: Place; start: number } | null = null;
  #aspect = 1;
  #radius = 1;

  get active(): PerspectiveCamera | OrthographicCamera {
    return this.isOrthographic ? this.orthographic : this.perspective;
  }

  get distance(): number {
    return this.#pose.distance;
  }

  get pose(): Pose {
    const { yaw, pitch, distance, target } = this.#pose;
    return { yaw, pitch, distance, target: target.toArray(), isOrthographic: this.isOrthographic };
  }

  /** Goes where someone else is. */
  goTo({ target, isOrthographic, ...place }: Pose, animate: boolean): void {
    this.isOrthographic = isOrthographic;
    this.#go({ ...place, target: new Vector3(...target) }, animate);
  }

  /** True while the view looks straight along an axis. */
  get isAligned(): boolean {
    const quarter = (angle: number) => Math.abs(angle / HALF - Math.round(angle / HALF)) < 1e-4;
    return quarter(this.#pose.yaw) && quarter(this.#pose.pitch);
  }

  resize(aspect: number): void {
    this.#aspect = aspect;
  }

  orbit(dx: number, dy: number): void {
    this.#take();
    this.#pose.yaw -= dx * 0.0065;
    this.#pose.pitch = Math.max(-HALF, Math.min(HALF, this.#pose.pitch + dy * 0.0065));
  }

  /** Moves the scene with the pointer. The arguments are fractions of the height of the view. */
  pan(dx: number, dy: number): void {
    this.#take();
    const height = 2 * this.#pose.distance * Math.tan((FOV * Math.PI) / 360);
    const { right, up } = this.#axes();
    this.#pose.target.addScaledVector(right, -dx * height).addScaledVector(up, dy * height);
  }

  zoom(factor: number): void {
    this.#take();
    this.#pose.distance = Math.max(this.#radius * 0.02, Math.min(this.#radius * 60, this.#pose.distance * factor));
  }

  look(view: ViewName, animate: boolean): void {
    const [yaw, pitch] = ANGLES[view];
    const turn = Math.PI * 2;
    // The short way round.
    const near = yaw + Math.round((this.#pose.yaw - yaw) / turn) * turn;
    this.#go({ ...this.#goal(), yaw: near, pitch }, animate);
  }

  /** Moves the camera so that the shapes fill the view, from the angle it has now. */
  frame(solids: Solid[], animate: boolean): void {
    if (!solids.length) return;
    const box = solids.reduce((all, one) => all.union(one.box), new Box3());
    const goal = this.#goal();
    const target = box.getCenter(new Vector3());
    const { right, up, back } = axes(goal.yaw, goal.pitch);
    const tanV = Math.tan((FOV * Math.PI) / 360);
    // One direction for each edge of the view: whatever is further out needs a camera further back.
    // So does what is nearer, but only in perspective.
    const edges = [right.multiplyScalar(1 / (tanV * this.#aspect)), up.multiplyScalar(1 / tanV)].flatMap((edge) => [edge, edge.clone().negate()]);
    const distance = Math.max(...edges.map((edge) => (this.isOrthographic ? edge : edge.add(back))).map((edge) => reach(solids, edge) - target.dot(edge)));
    this.#radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-6);
    this.#go({ ...goal, target, distance: Math.max(distance * MARGIN, this.#radius * 0.1) }, animate);
  }

  /** How high the eye is, or will be at the end of the movement. */
  get height(): number {
    const { target, distance, pitch } = this.#goal();
    return target.z + distance * Math.sin(pitch);
  }

  /** Writes the pose to the camera. Returns true while a movement is in progress. */
  update(now: number): boolean {
    if (this.#tween) {
      const { from, to, start } = this.#tween;
      const t = Math.min(1, (now - start) / TWEEN_MS);
      const k = 1 - (1 - t) ** 4;
      this.#pose.yaw = from.yaw + (to.yaw - from.yaw) * k;
      this.#pose.pitch = from.pitch + (to.pitch - from.pitch) * k;
      this.#pose.distance = from.distance * (to.distance / from.distance) ** k;
      this.#pose.target.lerpVectors(from.target, to.target, k);
      if (t === 1) this.#tween = null;
    }
    const { yaw, pitch, distance, target } = this.#pose;
    const { right, up, back } = axes(yaw, pitch);
    const reach = this.#radius * 3;
    this.perspective.aspect = this.#aspect;
    this.perspective.near = Math.max(distance - reach, distance * 0.01);
    this.perspective.far = distance * 12 + reach * 4;
    const half = distance * Math.tan((FOV * Math.PI) / 360);
    Object.assign(this.orthographic, {
      left: -half * this.#aspect,
      right: half * this.#aspect,
      top: half,
      bottom: -half,
      near: -(distance + reach) * 4,
      far: (distance + reach) * 4,
    });
    for (const camera of [this.perspective, this.orthographic]) {
      camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, back));
      camera.position.copy(target).addScaledVector(back, distance);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
    return this.#tween !== null;
  }

  #axes() {
    return axes(this.#pose.yaw, this.#pose.pitch);
  }

  #goal(): Place {
    return this.#tween?.to ?? { ...this.#pose, target: this.#pose.target.clone() };
  }

  #go(to: Place, animate: boolean): void {
    if (animate) this.#tween = { from: { ...this.#pose, target: this.#pose.target.clone() }, to, start: performance.now() };
    else {
      this.#tween = null;
      this.#pose = { ...to, target: to.target.clone() };
    }
  }

  /** The person has the camera: stop any movement where it is. */
  #take(): void {
    this.#tween = null;
  }
}

function axes(yaw: number, pitch: number) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return {
    right: new Vector3(-sy, cy, 0),
    up: new Vector3(-sp * cy, -sp * sy, cp),
    back: new Vector3(cp * cy, cp * sy, sp),
  };
}
