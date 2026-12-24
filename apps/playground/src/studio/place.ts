/** Finds a place for a tip next to what it is about. */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
type Size = Pick<Box, "width" | "height">;
export type Side = "bottom" | "top" | "right" | "left";
export interface Spot {
  left: number;
  top: number;
  side: Side;
}

const GAP = 6;
const EDGE = 4;
const SLIDE = 12;

/**
 * The first place where the tip covers none of the `others`: next to the middle of a side, then a
 * little further along it, then beside the panel. If all fail, it covers as few as it can.
 */
export function place(anchor: Box, size: Size, screen: Size, others: Box[], panel?: Box): Spot {
  const beside = panel ? around(panel, anchor, size).filter(({ side }) => isBeside(side)) : [];
  const spots = [...slides(anchor, size).flatMap((by) => around(anchor, anchor, size, by)), ...beside].map((spot) => ({
    ...spot,
    left: isBeside(spot.side) ? spot.left : within(spot.left, size.width, screen.width),
    top: isBeside(spot.side) ? within(spot.top, size.height, screen.height) : spot.top,
  }));
  const fits = spots.filter(({ left, top }) => left >= 0 && top >= 0 && left + size.width <= screen.width && top + size.height <= screen.height);
  const covered = (spot: Spot) => others.filter((other) => meet({ ...spot, ...size }, other)).length;
  return (fits.length ? fits : spots).reduce((best, spot) => (covered(spot) < covered(best) ? spot : best));
}

const isBeside = (side: Side) => side === "left" || side === "right";

/** How far from the middle a tip may go and still touch what it is about, the nearest first. */
function slides(anchor: Box, { width }: Size): number[] {
  const most = (anchor.width + width) / 2;
  return [0, ...Array.from({ length: Math.ceil(most / SLIDE) }, (_, i) => Math.min(most, (i + 1) * SLIDE)).flatMap((by) => [-by, by])];
}

/** On each side of `edge`, in line with the middle of `anchor` or `by` this much beside it. */
function around(edge: Box, anchor: Box, { width, height }: Size, by = 0): Spot[] {
  const left = anchor.left + (anchor.width - width) / 2 + by;
  const top = anchor.top + (anchor.height - height) / 2;
  return [
    { side: "bottom", left, top: edge.top + edge.height + GAP },
    { side: "top", left, top: edge.top - height - GAP },
    { side: "right", left: edge.left + edge.width + GAP, top },
    { side: "left", left: edge.left - width - GAP, top },
  ];
}

const within = (at: number, size: number, space: number) => Math.max(EDGE, Math.min(at, space - size - EDGE));

const meet = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
