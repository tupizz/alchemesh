import type { Object3D, ToneMapping } from "three";
import type { Vec3 } from "../../engine/types.ts";

/** Where a scene stands: what is behind it, what is under it, and what gives it light. */
export interface Environment {
  /** The colours behind the scene, at the top and at the bottom of the view. */
  background: [top: string, bottom: string];
  tone: ToneMapping;
  /** Lines and axes to work on. Without them there is a floor that only shows shadows. */
  hasGrid: boolean;
  /** How dark the patch is where the scene touches the floor. */
  contact: number;
  /** The light that throws the shadows. `towards` goes from the scene to it. */
  sun: { towards: Vec3; strength: number } | null;
  /** What gives light from every side and is in every reflection. It is Y-up, as three.js is. `behind` is how much of their light the bright sheets at the back give. */
  around: ((behind?: number) => Object3D) | null;
}
