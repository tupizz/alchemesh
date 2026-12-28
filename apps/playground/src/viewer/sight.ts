import { type OrthographicCamera, type PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";

/** Pixels from the top left corner of the view. */
export interface Pointer {
  x: number;
  y: number;
}

/** What a camera sees at one moment, in pixels. */
export class Sight {
  readonly camera: PerspectiveCamera | OrthographicCamera;
  readonly size: Vector2;

  constructor(camera: PerspectiveCamera | OrthographicCamera, size: Vector2) {
    this.camera = camera.clone();
    this.size = size;
  }

  /** From a point to the eye. */
  back(point: Vector3): Vector3 {
    if ("isOrthographicCamera" in this.camera) return this.camera.getWorldDirection(new Vector3()).negate();
    return this.camera.position.clone().sub(point).normalize();
  }

  /** Close to one pixel at this point, and always a round number. */
  step(point: Vector3): number {
    const height = "isOrthographicCamera" in this.camera ? this.camera.top * 2 : 2 * this.camera.position.distanceTo(point) * Math.tan((this.camera.fov * Math.PI) / 360);
    return 10 ** Math.floor(Math.log10((2 * height) / this.size.y));
  }

  line({ x, y }: Pointer): Raycaster {
    return rayFrom(this.camera, (x / this.size.x) * 2 - 1, 1 - (y / this.size.y) * 2);
  }

  onScreen(point: Vector3): Pointer {
    const { x, y } = point.clone().project(this.camera);
    return { x: ((x + 1) / 2) * this.size.x, y: ((1 - y) / 2) * this.size.y };
  }
}

/** From the eye through a place of the view, which goes from -1 to 1. */
export function rayFrom(camera: PerspectiveCamera | OrthographicCamera, x: number, y: number): Raycaster {
  const ray = new Raycaster();
  ray.layers.enableAll();
  ray.setFromCamera(new Vector2(x, y), camera);
  // The flat view also shows what is on this side of its camera.
  if ("isOrthographicCamera" in camera) ray.ray.recast(camera.near);
  return ray;
}
