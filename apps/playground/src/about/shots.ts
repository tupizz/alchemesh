/** Where the camera stands for each part of the page, and how it goes from one to the next. Lengths are in metres, with Y up. */
import { MathUtils, Vector3 } from "three";
import { TABLE } from "./table.ts";

export interface Shot {
  eye: Vector3;
  at: Vector3;
  /** From the bottom of the picture to its top, in degrees. */
  fov: number;
  /** How far the picture is moved to the right and up, to leave room for the words. As a part of the width and of the height. */
  aside: [right: number, up: number];
  /** Where the lamp looks, and how bright it is. */
  look: Vector3;
  power: number;
  /** The light of the room. */
  fill: number;
  /** How much what is not in focus is blurred. */
  blur: number;
}

/** A shot of one object: from the side `turn` of its front, `up` above the middle of the picture and `far` away. */
interface Near {
  height: number;
  turn: number;
  up: number;
  far: number;
  fov: number;
  /** From the place of the object. */
  middle?: [x: number, z: number];
  power: number;
  fill?: number;
}

const NEAR: Record<string, Near & { onPhone?: Partial<Near> }> = {
  engine: { height: 0.165, turn: 0.12, up: 0.05, far: 0.78, fov: 27, power: 0.42, onPhone: { turn: -0.25 } },
  // Nearer than where the person walks.
  clock: { height: 0.115, turn: -0.12, up: 0.04, far: 0.31, fov: 45, power: 1.2, fill: 2, onPhone: { turn: -0.45, far: 0.42, fov: 28 } },
  // From where the lamp does not stand before the cup.
  arm: { height: 0.14, turn: -3.61, up: 0.07, far: 0.95, fov: 25, middle: [-0.13, 0.03], power: 0.42, fill: 1.3 },
  walker: { height: 0.07, turn: 0.1, up: 0.04, far: 0.6, fov: 28, power: 0.7, fill: 1.6 },
  van: { height: 0.045, turn: 0.75, up: 0.07, far: 0.5, fov: 27, power: 0.7 },
};

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** As wide as the words of a wide screen expect it. */
const WIDE = 1.6;

/** The whole table. */
export const whole = (isNarrow: boolean, aspect: number): Shot => ({
  ...(isNarrow ? { eye: v(0, 0.54, 2), at: v(0, 0.36, 0), fov: 30 } : { eye: v(0, 0.4, 1.9), at: v(0.185, 0.25, 0), fov: sameWidth(25.5, aspect) }),
  // Its place is the one of the still picture, also on a very wide screen.
  aside: [isNarrow ? 0 : Math.max(0, 1 - WIDE / aspect) / 4, 0],
  look: isNarrow ? v(-0.02, 0, 0) : v(0.3, 0, 0),
  power: 0.9,
  fill: 1,
  blur: 0,
});
/** How far behind the whole table the opening starts. */
export const START = v(-0.22, 0.17, 0.85);

export function near(id: string, isNarrow: boolean, aspect: number): Shot {
  const { at: wide, narrow, turn: own } = TABLE.find((one) => one.id === id)!;
  const { height, turn, up, far, fov, middle = [0, 0], power, fill = 1 } = { ...NEAR[id], ...(isNarrow && NEAR[id].onPhone) };
  const [x, z] = isNarrow ? narrow : wide;
  const at = v(x + middle[0], height, z + middle[1]);
  const angle = own + turn;
  return {
    eye: v(at.x + Math.sin(angle) * far, height + up, at.z + Math.cos(angle) * far),
    at,
    fov: isNarrow ? fov * 1.75 : sameWidth(fov, aspect),
    aside: isNarrow ? [0, 0.26] : [0.2, 0],
    look: v(at.x, height * 0.7, at.z),
    power,
    fill,
    blur: 1,
  };
}

/** A screen that is less wide shows more above and below, and not less from side to side. */
const sameWidth = (fov: number, aspect: number) => 2 * MathUtils.radToDeg(Math.atan(Math.tan(MathUtils.degToRad(fov / 2)) * Math.max(1, WIDE / aspect)));

/** Between two shots. The camera rises a little on its way, over what stands between them. */
export function between(from: Shot, to: Shot, part: number): Shot {
  const mix = (a: number, b: number) => MathUtils.lerp(a, b, part);
  const way = Math.sin(Math.PI * part);
  return {
    eye: from.eye.clone().lerp(to.eye, part).add(v(0, 0.09 * way, 0.12 * way)),
    at: from.at.clone().lerp(to.at, part),
    fov: mix(from.fov, to.fov),
    aside: [mix(from.aside[0], to.aside[0]), mix(from.aside[1], to.aside[1])],
    look: from.look.clone().lerp(to.look, part),
    power: mix(from.power, to.power),
    fill: mix(from.fill, to.fill),
    // On its way everything is sharp, so the focus can change from one object to the other.
    blur: part < 0.5 ? from.blur * Math.max(0, 1 - part * 4) : to.blur * Math.max(0, part * 4 - 3),
  };
}

/** How far on its way the camera is, for how far the next part of the page has come. It rests while somebody reads. */
export const travel = (part: number) => MathUtils.smootherstep(part, 0.08, 0.92);
