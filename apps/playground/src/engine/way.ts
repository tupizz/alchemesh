/**
 * The last number on the way from `near`, which works, to `far`, which does not, and what `at` gives for it. It has
 * three digits, so a person who types it gets the same. `null` when nothing past `near` works.
 */
export function lastOnWay<T>(near: number, far: number, at: (to: number) => T | null, tries = 12): { to: number; found: T } | null {
  let best: { to: number; found: T } | null = null;
  for (let i = 0; i < tries; i++) {
    const middle = Number(((near + far) / 2).toPrecision(3));
    if ((middle - near) * (far - middle) <= 0) break;
    const found = at(middle);
    if (found !== null) [best, near] = [{ to: middle, found }, middle];
    else far = middle;
  }
  return best;
}
