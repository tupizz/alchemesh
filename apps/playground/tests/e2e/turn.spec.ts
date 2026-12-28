import type { Page } from "@playwright/test";
import { arm } from "./arm.ts";
import { expect, type Playground, test } from "./playground.ts";

const BOX = 'units("mm")\nblock = box(30, 20, 10) | move(0, 0, 5)\n';
/** How far a hand that means to go straight goes to the side. */
const TREMOR = 8;

interface Place {
  x: number;
  y: number;
}

/** From above, where the ring is a circle around the middle of the view. */
async function fromAbove(playground: Playground, script = BOX, part = "block"): Promise<{ middle: Place; ball: Place; radius: number; angle: number }> {
  await playground.work(script, part);
  await playground.fit("7");
  const middle = await playground.middle();
  const ball = await ballAt(playground.page);
  return { middle, ball, radius: Math.hypot(ball.x - middle.x, ball.y - middle.y), angle: Math.atan2(middle.y - ball.y, ball.x - middle.x) };
}

async function ballAt(page: Page): Promise<Place> {
  const { x, y, width, height } = (await page.locator(".pull").boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

/** What is read aloud while the hand pulls. */
const corner = (page: Page) => page.locator(".stats[role=status]");

const on = ({ x, y }: Place, angle: number, radius: number): Place => ({ x: x + Math.cos(angle) * radius, y: y - Math.sin(angle) * radius });

test("a pull straight out sizes the part, and a hand that trembles does not turn it", async ({ playground, page }) => {
  const { middle, ball, radius, angle } = await fromAbove(playground);
  await page.mouse.move(ball.x, ball.y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    const { x, y } = on(middle, angle, radius * (1 + i / 20));
    const side = i === 20 ? 0 : i % 2 ? TREMOR : -TREMOR;
    await page.mouse.move(x + Math.sin(angle) * side, y + Math.cos(angle) * side);
    await expect(page.locator(".pulled")).not.toContainText(/[1-9]\d*°/);
  }
  await expect(page.locator(".pulled")).toContainText("×2");
  await expect(corner(page)).toHaveText("Scale 2");
  await page.mouse.up();
  await expect(playground.script).toContainText("block = box(60, 40, 20) | move(0, 0, 10)");
  await expect(playground.properties).toContainText("60 × 40 × 20 mm");
});

test("the panel has the real size of the part while the hand sizes it, and after that", async ({ playground, page }) => {
  const { middle, ball, radius, angle } = await fromAbove(playground);
  const width = playground.properties.getByLabel("Width", { exact: true });
  await expect(width).toHaveValue("30");
  const pull = async (from: Place, to: number) => {
    const there = on(middle, angle, to);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(there.x, there.y, { steps: 6 });
    await expect(page.locator(".pulled")).toContainText("×1.5");
  };
  await pull(ball, radius * 1.5);
  await expect(width).toHaveValue("45");
  await expect(playground.properties.getByLabel("Height", { exact: true })).toHaveValue("15");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(width).toHaveValue("30");

  await pull(ball, radius * 1.5);
  await page.mouse.up();
  await expect(playground.script).toContainText("block = box(45, 30, 15) | move(0, 0, 7.5)");
  await expect(width).toHaveValue("45");
  // The numbers of the shape say the same, also when only a side is chosen.
  await page.mouse.click(middle.x + 60, middle.y + 45);
  await expect(playground.properties.getByLabel("box width")).toHaveValue("45");
  await page.keyboard.press("Escape");
  await width.fill("60");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("block = box(60, 30, 15)");
});

test("a pull around turns the part, and a hand that trembles does not size it", async ({ playground, page }) => {
  const { middle, ball, radius, angle } = await fromAbove(playground);
  await page.mouse.move(ball.x, ball.y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    const { x, y } = on(middle, angle + (i / 20) * (Math.PI / 2), radius + (i === 20 ? 0 : i % 2 ? TREMOR : -TREMOR));
    await page.mouse.move(x, y);
    await expect(page.locator(".pulled")).not.toContainText("×");
  }
  await expect(page.locator(".pulled")).toContainText("90°");
  await expect(corner(page)).toHaveText("Rotate Z 90°");
  await page.mouse.up();
  await expect(playground.script).toContainText("block = box(30, 20, 10) | rot(0, 0, 90) | move(0, 0, 5)");
});

test("one pull turns and sizes, and one undo takes all of it back", async ({ playground, page }) => {
  const { middle, ball, radius, angle } = await fromAbove(playground);
  const there = on(middle, angle + Math.PI / 4, radius * 1.5);
  await page.mouse.move(ball.x, ball.y);
  await page.mouse.down();
  await page.mouse.move(there.x, there.y, { steps: 6 });
  await expect(page.locator(".pulled")).toContainText("45° ×1.5");
  await expect(corner(page)).toHaveText("Rotate Z 45°, scale 1.5");
  await page.mouse.up();
  await expect(playground.script).toContainText("block = box(45, 30, 15) | rot(0, 0, 45) | move(0, 0, 7.5)");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(playground.script).toContainText("block = box(30, 20, 10) | move(0, 0, 5)");
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(playground.script).toContainText("box(45, 30, 15) | rot(0, 0, 45) |");
});

test("Shift lets the ball go to where it was held before", async ({ playground, page }) => {
  const { middle, ball, radius, angle } = await fromAbove(playground);
  const there = on(middle, angle + 4 / radius, radius + 5);
  await page.mouse.move(ball.x, ball.y);
  await page.mouse.down();
  await page.mouse.move(there.x, there.y, { steps: 3 });
  await expect(page.locator(".pulled")).not.toContainText(/[1-9]\d*°|×/);
  await page.keyboard.down("Shift");
  await page.mouse.move(there.x + 1, there.y);
  await expect(page.locator(".pulled")).toContainText(/[1-9]°.*×1\.0\d/);
  await page.keyboard.up("Shift");
  await page.keyboard.press("Escape");
  await expect(playground.script).toContainText("block = box(30, 20, 10) | move(0, 0, 5)");
});

test("the line of the ring only turns, however far the hand goes from it", async ({ playground, page }) => {
  const { middle, radius, angle } = await fromAbove(playground);
  const from = on(middle, angle + 0.6, radius);
  const to = on(middle, angle + 0.6 + Math.PI / 6, radius * 1.8);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(page.locator(".pulled")).toContainText("30°");
  await page.mouse.up();
  await expect(playground.script).toContainText("block = box(30, 20, 10) | rot(0, 0, 30) | move(0, 0, 5)");
});

test("the ring is not lit any more when the pointer goes on to the ball", async ({ playground, page }) => {
  const { middle, ball, radius, angle } = await fromAbove(playground);
  const line = on(middle, angle + 1, radius);
  // The dark edge of the line is what a pointer lights up.
  const near = { x: Math.round(line.x) - 6, y: Math.round(line.y) - 6, width: 12, height: 12 };
  await page.mouse.move(middle.x, middle.y - radius - 60);
  await playground.cameraStops();
  const rest = await page.screenshot({ clip: near });
  const beside = on(middle, angle + 0.3, radius);
  await page.mouse.move(beside.x, beside.y);
  await expect.poll(async () => (await page.screenshot({ clip: near })).equals(rest)).toBe(false);
  await page.mouse.move(ball.x, ball.y);
  await expect.poll(async () => (await page.screenshot({ clip: near })).equals(rest)).toBe(true);
});

test("the ring is not lit any more when the hand lets go far from it, nor after an undo", async ({ playground, page }) => {
  const { middle, radius, angle } = await fromAbove(playground);
  const line = on(middle, angle + 3, radius);
  const near = { x: Math.round(line.x) - 6, y: Math.round(line.y) - 6, width: 12, height: 12 };
  const isAtRest = async () => (await page.screenshot({ clip: near })).equals(rest);
  await page.mouse.move(middle.x, middle.y - radius - 60);
  await playground.cameraStops();
  const rest = await page.screenshot({ clip: near });
  const from = on(middle, angle + 1, radius);
  const to = on(middle, angle + 1.4, radius + 70);
  await page.mouse.move(from.x, from.y);
  await expect.poll(isAtRest).toBe(false);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(playground.script).toContainText("rot(");
  await expect.poll(isAtRest).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(playground.script).not.toContainText("rot(");
  await playground.cameraStops();
  expect(await isAtRest()).toBe(true);
});

test("what a variable turns still turns with it after a pull", async ({ playground, page }) => {
  const script = 'units("mm")\ntilt = 30\nblock = box(30, 20, 10) | rot(0, 0, tilt)\n';
  const { middle, ball, radius, angle } = await fromAbove(playground, script);
  const there = on(middle, angle + Math.PI / 3, radius);
  await page.mouse.move(ball.x, ball.y);
  await page.mouse.down();
  await page.mouse.move(there.x, there.y, { steps: 8 });
  await page.mouse.up();
  await expect(playground.script).toContainText("| rot(0, 0, tilt)");
  // 30 of the variable and 60 of the hand.
  await expect(playground.properties).toContainText("20 × 30 × 10 mm");
});

test("a part that a joint holds has no ring", async ({ playground, page }) => {
  await playground.work(arm(), "floor");
  await expect(page.locator(".pull")).toBeVisible();
  await playground.parts.getByRole("button", { name: "fore", exact: true }).click();
  await expect(page.locator(".pull")).toBeHidden();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true });

  test("a finger has 44 pixels for the ball, and beside it still turns the view", async ({ playground, page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Add a shape" }).first().tap();
    await page.locator("#shapes").getByRole("button", { name: "Box" }).tap();
    const ball = page.locator(".pull");
    await expect(ball).toBeVisible();
    await playground.cameraStops();
    const { width, height } = (await ball.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);

    const hand = await page.context().newCDPSession(page);
    const drag = async (from: Place, by: Place) => {
      const at = (part: number) => [{ x: from.x + by.x * part, y: from.y + by.y * part }];
      await hand.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
      for (let i = 1; i <= 5; i++) await hand.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / 5) });
      await hand.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await playground.cameraStops();
    };
    const compass = () => page.locator(".compass").innerHTML();
    const written = async () => {
      await page.getByRole("tab", { name: "Script" }).tap();
      const text = await playground.script.textContent();
      await page.getByRole("tab", { name: "Parts" }).tap();
      return text;
    };

    const [view, script] = [await compass(), await written()];
    // Out from the ball, away from the ring and the part. A browser gives a finger that is only just beside it to the ball.
    const place = await ballAt(page);
    const at = await page.locator("canvas").first().boundingBox();
    await drag({ x: place.x > at!.x + at!.width / 2 ? place.x - 60 : place.x + 60, y: place.y - 50 }, { x: 40, y: 0 });
    expect(await compass()).not.toBe(view);
    expect(await written()).toBe(script);
    // Wherever the camera is, no button lies over it.
    for (let i = 0; i < 4; i++) {
      await drag({ x: at!.x + 80, y: at!.y + at!.height * 0.75 }, { x: 30, y: -25 });
      const now = await ballAt(page);
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, now)).toBe("pull");
    }

    // The far ends of its 44 pixels. A browser looks for buttons up to 16 pixels around a finger, and a button beside the ball would take these.
    const turned = await compass();
    for (const [dx, dy] of [[14, 14], [-14, 14], [14, -14], [-14, -14]]) {
      const there = await ballAt(page);
      const finger = { x: there.x + dx, y: there.y + dy, radiusX: 16, radiusY: 16 };
      await hand.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
      await hand.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...finger, y: finger.y + 50 }] });
      await expect(page.locator(".pulled"), `${dx} and ${dy} from its middle`).toBeVisible();
      await hand.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await playground.cameraStops();
      expect(await compass()).toBe(turned);
    }
  });

  test("a finger that starts on the line of the ring turns the view, and not the part", async ({ playground, page }) => {
    const small = 'units("mm")\nfloor = box(200, 200, 2, at=(0, 0, -1))\nblock = box(20, 20, 10) | move(0, 0, 5)\n';
    await fromAbove(playground, small);
    const script = await playground.script.textContent();
    await page.setViewportSize({ width: 390, height: 844 });
    await playground.fit("7");
    const [middle, ball] = [await playground.middle(), await ballAt(page)];
    const radius = Math.hypot(ball.x - middle.x, ball.y - middle.y);
    const from = on(middle, Math.atan2(middle.y - ball.y, ball.x - middle.x) + 2, radius);
    const view = await page.locator(".compass").innerHTML();
    const hand = await page.context().newCDPSession(page);
    await hand.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let i = 1; i <= 5; i++) await hand.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + i * 6, y: from.y - i * 8 }] });
    await hand.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await playground.cameraStops();
    expect(await page.locator(".compass").innerHTML()).not.toBe(view);
    await page.getByRole("tab", { name: "Script" }).tap();
    expect(await playground.script.textContent()).toBe(script);
  });
});
