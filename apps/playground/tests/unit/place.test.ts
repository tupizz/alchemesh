/** Where a tip goes: near its control, on the screen, and on top of nothing that a person may want to click. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Box, place } from "../../src/studio/place.ts";

const SCREEN = { width: 390, height: 844 };
const TIP = { width: 120, height: 26 };
const box = (left: number, top: number, width = 40, height = 40): Box => ({ left, top, width, height });
const at = (spot: { left: number; top: number }): Box => ({ ...spot, ...TIP });
const meets = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

test("under a control of the top bar, without leaving the screen", () => {
  const spot = place(box(345, 0), TIP, SCREEN, [box(300, 0)]);
  assert.equal(spot.side, "bottom");
  assert.ok(spot.left + TIP.width <= SCREEN.width);
  assert.ok(spot.top >= 40);
});

test("beside a control in a column, because the next one is under it", () => {
  const column = [box(10, 100), box(10, 141), box(10, 182)];
  for (const [i, control] of column.entries()) {
    const others = column.filter((_, k) => k !== i);
    const spot = place(control, TIP, SCREEN, others);
    assert.ok(others.every((other) => !meets(at(spot), other)), `the tip of ${i} covers another control`);
    assert.ok(!meets(at(spot), control));
  }
});

test("outside the panel when the whole panel is made of controls", () => {
  const panel = box(200, 0, 190, 400);
  const rows = Array.from({ length: 10 }, (_, i) => [box(200, i * 40, 150), box(350, i * 40)]).flat();
  const eye = rows[9];
  const spot = place(eye, TIP, SCREEN, rows.filter((row) => row !== eye), panel);
  assert.equal(spot.side, "left");
  assert.ok(spot.left + TIP.width <= panel.left);
});

test("when there is no free place it stays on the screen and off its own control", () => {
  const wall = Array.from({ length: 220 }, (_, i) => box((i % 10) * 39, Math.floor(i / 10) * 39, 39, 39));
  const [control] = wall.splice(55, 1);
  const spot = place(control, TIP, SCREEN, wall);
  assert.ok(!meets(at(spot), control));
  assert.ok(spot.left >= 0 && spot.top >= 0 && spot.left + TIP.width <= SCREEN.width && spot.top + TIP.height <= SCREEN.height);
});
