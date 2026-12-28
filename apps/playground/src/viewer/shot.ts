/** What a video sees: the camera, and where its picture is in the 3D view. */
import { type Box3, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { at, type ScriptCamera } from "../engine/cameras.ts";

/** What stays free around the picture in the 3D view, in points. The shadings are above it, and the time is under it. */
const FREE = { top: 42, bottom: 58, side: 10 };
const HALF_DEGREE = Math.PI / 360;

export interface Size {
  width: number;
  height: number;
}

export interface Frame extends Size {
  left: number;
  top: number;
}

/** The largest place for a picture in the view, in its points. */
export function frameIn({ width, height }: Size, aspect: number): Frame {
  const [across, up] = [Math.max(width - 2 * FREE.side, 1), Math.max(height - FREE.top - FREE.bottom, 1)];
  const wide = Math.min(across, up * aspect);
  const high = wide / aspect;
  return { left: (width - wide) / 2, top: FREE.top + (up - high) / 2, width: wide, height: high };
}

/** A camera of the script, or the one of the view with how much of its height is in the picture. */
export type Source = { script: ScriptCamera } | { view: PerspectiveCamera | OrthographicCamera; share: number };

export class Shot {
  readonly #perspective = new PerspectiveCamera();
  readonly #orthographic = new OrthographicCamera();

  /** The camera at a second. `box` is what the scene fills. */
  aim(source: Source, second: number, aspect: number, box: Box3): PerspectiveCamera | OrthographicCamera {
    if ("script" in source) return this.#aimScript(source.script, second, aspect, box);
    const { view, share } = source;
    if (view instanceof OrthographicCamera) {
      const half = view.top * share;
      Object.assign(this.#orthographic, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    } else {
      this.#perspective.fov = Math.atan(Math.tan(view.fov * HALF_DEGREE) * share) / HALF_DEGREE;
      this.#perspective.aspect = aspect;
    }
    const camera = view instanceof OrthographicCamera ? this.#orthographic : this.#perspective;
    camera.position.copy(view.position);
    camera.quaternion.copy(view.quaternion);
    return finish(camera, view.near, view.far);
  }

  #aimScript(script: ScriptCamera, second: number, aspect: number, box: Box3): PerspectiveCamera {
    const { eye, turn } = at(script, second);
    const camera = this.#perspective;
    camera.fov = script.fov;
    camera.aspect = aspect;
    camera.position.set(...eye);
    camera.quaternion.set(...turn);
    // A near plane as close as the script allows would leave no depth to tell surfaces apart.
    const size = box.getSize(new Vector3()).length();
    const near = Math.max(script.near, box.distanceToPoint(camera.position) * 0.5, size * 1e-3);
    // The shadow on the floor goes further than the scene.
    const far = script.far ?? camera.position.distanceTo(box.getCenter(new Vector3())) + size * 6;
    return finish(camera, near, Math.max(far, near * 1.001));
  }
}

function finish<C extends PerspectiveCamera | OrthographicCamera>(camera: C, near: number, far: number): C {
  camera.clearViewOffset();
  Object.assign(camera, { near, far });
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}
