import { Box3, Matrix4, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { Turn } from "../engine/cameras.ts";
import { reach, type Solid } from "./reach.ts";
import type { Frame, Size } from "./shot.ts";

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
/** From the lower to the upper edge of the view, in degrees. A camera that took the place of another one has the lens of that one until it frames something. */
const FOV = 32;
/** Half of the height of the view, at a distance of one. */
const TAN = Math.tan((FOV * Math.PI) / 360);
const TWEEN_MS = 320;
/** What stays free around a scene. */
const MARGIN = 1.12;

/** What a scene leaves free at the left and at the right, as parts of the width of the view. */
export interface Free {
  left: number;
  right: number;
}
const EVEN: Free = { left: (1 - 1 / MARGIN) / 2, right: (1 - 1 / MARGIN) / 2 };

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
  fov: number;
}

/** Another camera, and where its picture is in the view. */
export interface Sight {
  eye: readonly [x: number, y: number, z: number];
  turn: Turn;
  fov: number;
  frame: Frame;
  view: Size;
}

/** A turntable camera: it orbits a point and keeps Z up, as Blender does by default. */
export class TurntableCamera {
  readonly perspective = new PerspectiveCamera(FOV);
  readonly orthographic = new OrthographicCamera();
  isOrthographic = false;

  #pose: Place = { yaw: ANGLES.iso[0], pitch: ANGLES.iso[1], distance: 5, target: new Vector3(), fov: FOV };
  #tween: { from: Place; to: Place; start: number } | null = null;
  #aspect = 1;
  #free = EVEN;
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
    this.#go({ ...place, target: new Vector3(...target), fov: FOV }, animate);
  }

  /**
   * Goes on from where another camera is, so that what its picture shows stays where it is in the view.
   * From then on it turns around what is `distance` in front of it. It keeps Z up.
   */
  takeFrom({ eye, turn, fov, frame, view }: Sight, distance: number): void {
    const half = (Math.tan((fov * Math.PI) / 360) * view.height) / frame.height;
    const rotation = new Quaternion(...turn);
    const back = new Vector3(0, 0, 1).applyQuaternion(rotation);
    const up = new Vector3(0, 1, 0).applyQuaternion(rotation);
    // Straight up and straight down, only the upper edge of the picture says where it is turned to.
    const side = Math.hypot(back.x, back.y) > 1e-4 ? back : up.multiplyScalar(-Math.sign(back.z));
    // The picture is not in the middle of the view, because the time is under it.
    const lift = view.height / 2 - (frame.top + frame.height / 2);
    const pitch = Math.asin(Math.max(-1, Math.min(1, back.z))) + Math.atan((lift * 2 * half) / view.height);
    const yaw = Math.atan2(side.y, side.x);
    this.isOrthographic = false;
    const place = { yaw, pitch: Math.max(-HALF, Math.min(HALF, pitch)), distance, fov: (Math.atan(half) * 360) / Math.PI };
    this.#go({ ...place, target: new Vector3(...eye).addScaledVector(axes(place.yaw, place.pitch).back, -distance) }, false);
  }

  /** True while the view looks straight along an axis. */
  get isAligned(): boolean {
    const quarter = (angle: number) => Math.abs(angle / HALF - Math.round(angle / HALF)) < 1e-4;
    return quarter(this.#pose.yaw) && quarter(this.#pose.pitch);
  }

  /** With more to leave free at the right than at the left, a wide scene stands beside the middle. */
  resize(aspect: number, free = EVEN): void {
    this.#aspect = aspect;
    this.#free = free;
  }

  orbit(dx: number, dy: number): void {
    this.#take();
    this.#pose.yaw -= dx * 0.0065;
    this.#pose.pitch = Math.max(-HALF, Math.min(HALF, this.#pose.pitch + dy * 0.0065));
  }

  /** Moves the scene with the pointer. The arguments are fractions of the height of the view. */
  pan(dx: number, dy: number): void {
    this.#take();
    const height = 2 * this.#pose.distance * Math.tan((this.#pose.fov * Math.PI) / 360);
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
    const { distance, fov, ...goal } = this.#goal();
    // As much of the scene as the lens of now shows.
    const wider = Math.tan((fov * Math.PI) / 360) / TAN;
    this.#go({ ...goal, yaw: near, pitch, distance: distance * wider, fov: FOV }, animate);
  }

  /** Moves the camera so that the shapes fill the view, from the angle it has now. */
  frame(solids: Solid[], animate: boolean): void {
    if (!solids.length) return;
    const box = solids.reduce((all, one) => all.union(one.box), new Box3());
    const goal = this.#goal();
    const target = box.getCenter(new Vector3());
    this.#radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-6);
    const { high, left, right } = this.#room(solids, { ...goal, target });
    let distance = Math.max(high, left, right);
    if (this.#free.right > this.#free.left && right > Math.max(high, left)) {
      // Only the right end needs more, so the camera goes to that side, and back no further than both ends need then.
      // It does not come nearer than for a scene in the middle, because there are buttons below too.
      const [atLeft, atRight] = [margin(this.#free.left), margin(this.#free.right)];
      distance = Math.max(...Object.values(this.#room(solids, { ...goal, target }, EVEN)), (right * atLeft + left * atRight) / (atLeft + atRight));
      target.addScaledVector(axes(goal.yaw, goal.pitch).right, ((right - distance) / atRight) * TAN * this.#aspect);
    }
    this.#go({ ...goal, target, distance: Math.max(distance, this.#radius * 0.1), fov: FOV }, animate);
  }

  /** Whether the shapes have their place in the view, or will have it at the end of the movement. */
  holds(solids: Solid[]): boolean {
    const goal = this.#goal();
    // The same shapes give the same number, up to what is lost in a sum.
    return !solids.length || Math.max(...Object.values(this.#room(solids, goal))) <= goal.distance * (1 + 1e-6);
  }

  /** How far from the target the camera has to be, so that the shapes fill the view and no more: for its height, and for each side. */
  #room(solids: Solid[], { yaw, pitch, target }: Pick<Place, "yaw" | "pitch" | "target">, free = this.#free): { high: number; left: number; right: number } {
    const { right, up, back } = axes(yaw, pitch);
    // One direction for each edge of the view: whatever is further out needs a camera further back.
    // So does what is nearer, but only in perspective.
    const depth = this.isOrthographic ? new Vector3() : back.multiplyScalar(MARGIN);
    const need = (edge: Vector3, scale: number) => {
      const way = edge.clone().multiplyScalar(scale).add(depth);
      return reach(solids, way) - target.dot(way);
    };
    const wide = TAN * this.#aspect;
    return {
      high: Math.max(need(up, MARGIN / TAN), need(up, -MARGIN / TAN)),
      left: need(right, -margin(free.left) / wide),
      right: need(right, margin(free.right) / wide),
    };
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
      this.#pose.fov = from.fov + (to.fov - from.fov) * k;
      this.#pose.target.lerpVectors(from.target, to.target, k);
      if (t === 1) this.#tween = null;
    }
    const { yaw, pitch, distance, target, fov } = this.#pose;
    const { right, up, back } = axes(yaw, pitch);
    const reach = this.#radius * 3;
    this.perspective.fov = fov;
    this.perspective.aspect = this.#aspect;
    this.perspective.near = Math.max(distance - reach, distance * 0.01);
    this.perspective.far = distance * 12 + reach * 4;
    const half = distance * Math.tan((fov * Math.PI) / 360);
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

/** How many times as wide as a scene the view is, when both sides have this much free. */
const margin = (free: number) => 1 / (1 - 2 * free);

function axes(yaw: number, pitch: number) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return {
    right: new Vector3(-sy, cy, 0),
    up: new Vector3(-sp * cy, -sp * sy, cp),
    back: new Vector3(cp * cy, cp * sy, sp),
  };
}
