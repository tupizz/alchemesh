/** What a person made looks like a thing in a place, and the place is not part of it. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

const BLOCK = 'units("mm")\nblock = box(40, 40, 120, z0=0) | mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)\n';

/** The block in the middle of a field that is wide enough for its shadow. */
const FIELD = `${BLOCK}corners = box(2, 2, 2) | array(2, step=(238, 0, 0)) | array(2, step=(0, 238, 0)) | move(-119, -119, 0)\n`;

/** Nothing is selected, and the keys are for the camera. */
async function show(playground: Playground, script: string, part: string): Promise<void> {
  await playground.work(script, part);
  await playground.page.keyboard.press("Escape");
  await expect(playground.properties).toBeHidden();
}
const shade = (page: Page, name: "Solid" | "Material") => page.getByRole("radio", { name }).click();

test("one side of a thing is in the light, and the other is not", async ({ playground, page }) => {
  await show(playground, BLOCK, "block");
  await playground.fit("1");
  const front = (await Picture.take(page)).light(0.5, 0.5);
  await playground.fit("3");
  const right = (await Picture.take(page)).light(0.5, 0.5);
  expect(front).toBeGreaterThan(right * 1.5);
  // The dark side still has a colour.
  expect(right).toBeGreaterThan(50);
});

test("a thing stands on a bright floor with its shadow beside it, and the grid is there to model", async ({ playground, page }) => {
  await show(playground, FIELD, "block");
  await playground.fit("7");
  // From above, with Y up on the screen. The sun is at the lower left. No axis goes through these places.
  const beside = async () => {
    const picture = await Picture.take(page);
    const aside = (0.13 * picture.height) / picture.width;
    return { shadow: picture.light(0.5 + aside, 0.3), lit: picture.light(0.5 - aside, 0.7), axis: picture.rows(0.1, ([red, green]) => red > green + 20).length };
  };
  const seen = await beside();
  expect(seen.lit).toBeGreaterThan(150);
  expect(seen.shadow).toBeLessThan(seen.lit * 0.85);
  expect(seen.axis).toBe(0);
  await shade(page, "Solid");
  await playground.cameraStops();
  const grid = await beside();
  expect(grid.lit).toBeLessThan(110);
  expect(grid.axis).toBeGreaterThan(0);
});

test("a scene that becomes empty takes its shadow along", async ({ playground, page }) => {
  await show(playground, FIELD, "block");
  await playground.fit("7");
  const beside = async () => {
    const picture = await Picture.take(page);
    const aside = (0.13 * picture.height) / picture.width;
    // At one height, because the background gets lighter towards the bottom.
    return picture.light(0.5 + aside, 0.3) / picture.light(0.5 - aside, 0.3);
  };
  expect(await beside()).toBeLessThan(0.85);
  await playground.replaceScript('units("mm")\n');
  await expect(playground.partNames).toHaveCount(0);
  await playground.cameraStops();
  expect(await beside()).toBeGreaterThan(0.98);
});

test("a shadow is sharp where a thing stands, and soft far from it", async ({ playground, page }) => {
  await show(playground, 'units("mm")\npole = box(12, 12, 160, z0=0) | mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)\n', "pole");
  await playground.fit("7");
  // Far enough to see more of it.
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 200);
  await playground.cameraStops();
  const picture = await Picture.take(page);
  // From above, the shadow goes up and to the right. Its left edge is what is neither lit nor dark.
  const edge = (y: number) => {
    const row = Array.from({ length: picture.width - 40 }, (_, i) => picture.light((i + 20) / picture.width, y, 3));
    const [lit, dark] = [row[0], Math.min(...row)];
    const inside = (light: number) => (lit - light) / (lit - dark);
    return row.findIndex((light) => inside(light) > 0.8) - row.findIndex((light) => inside(light) > 0.2);
  };
  expect(edge(0.25)).toBeGreaterThan(edge(0.39) + 5);
});

test("the edge of a shadow goes from dark to light without grain", async ({ playground, page }) => {
  // The sun leaves the shadow of the pole over the middle of the slab.
  const chalk = 'mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)';
  await show(playground, `units("mm")\nslab = box(400, 400, 10, z0=-10) | ${chalk}\npole = box(20, 20, 100, z0=0, at=(-30, -45, 0)) | ${chalk}\n`, "slab");
  await playground.fit("7");
  for (let i = 0; i < 16; i++) await page.mouse.wheel(0, -200);
  await playground.cameraStops();
  const picture = await Picture.take(page);
  const back = [0.45, 0.5, 0.55].map((y) => {
    const row = Array.from({ length: Math.round(picture.width * 0.45) }, (_, i) => picture.light(0.5 + i / picture.width, y, 1));
    expect(Math.max(...row)).toBeGreaterThan(row[0] * 1.2);
    return row.slice(1).reduce((sum, light, i) => sum + Math.max(0, row[i] - light), 0);
  });
  // With grain it is more than 100, and what is left are the steps between two colours.
  expect(back.reduce((sum, value) => sum + value)).toBeLessThan(40);
});

test("the shadow of a thing stays as it is while someone moves another one", async ({ playground, page }) => {
  const chalk = 'mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)';
  await playground.work(`units("mm")\nslab = box(200, 200, 10, z0=-10) | ${chalk}\npole = box(20, 20, 60, z0=0, at=(25, -20, 0)) | ${chalk}\nother = box(20, 20, 20, z0=0, at=(160, 0, 0)) | ${chalk}\n`, "other");
  await playground.fit("7");
  await playground.cameraStops();
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.keyboard.type("gx");
  const around = async () => {
    const picture = await Picture.take(page);
    return Array.from({ length: 60 * 60 }, (_, i) => picture.light(0.5 + ((i % 60) - 30) / picture.width, 0.5 + (Math.floor(i / 60) - 30) / picture.height, 1));
  };
  const first = await around();
  // It has an edge of the shadow in it.
  expect(Math.max(...first)).toBeGreaterThan(Math.min(...first) * 1.2);
  const changes: number[] = [];
  for (const step of [3, 8, 15, 21, 30]) {
    await page.mouse.move(x + step, y);
    await playground.cameraStops();
    const now = await around();
    changes.push(Math.max(...now.map((light, i) => Math.abs(light - first[i]))));
  }
  await page.keyboard.press("Escape");
  expect(Math.max(...changes)).toBeLessThan(6);
});

test("dark green keeps its gray, as in a photo", async ({ playground, page }) => {
  await show(playground, 'units("mm")\nhedge = box(40, 40, 60, z0=0) | mat("leaf", color=(0.08, 0.13, 0.04), roughness=0.9)\n', "hedge");
  await playground.fit("1");
  const [, green, blue] = (await Picture.take(page)).colour(0.5, 0.5);
  // Green alone would be 0.3, which is what the swatch has.
  expect(blue / green).toBeGreaterThan(0.36);
});

test("the light of the room does not reach the inside of a deep hole, and stays on the wall around it", async ({ playground, page }) => {
  const chalk = 'mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)';
  // From the right, which the sun does not reach, the back of the hole and the wall look the same way.
  await show(playground, `units("mm")\nwall = box(80, 100, 100) | sub(box(60, 40, 40) | move(20, 0, 0)) | ${chalk}\n`, "wall");
  await playground.fit("3");
  const picture = await Picture.take(page);
  const aside = (0.35 * picture.height) / picture.width;
  const [hole, wall] = [picture.light(0.5, 0.5), picture.light(0.5 + aside, 0.5)];
  // How dark is a matter of taste for a drawing this quick. Without the room being hidden, both are the same.
  expect(hole).toBeLessThan(wall * 0.85);
  expect(hole).toBeGreaterThan(15);
  // The camera sees through this pane from behind, so it hides nothing.
  await show(playground, `units("mm")\nwall = box(80, 100, 100) | sub(box(60, 40, 40) | move(20, 0, 0)) | ${chalk}\npane = sheet([[(50, -45, 45), (50, 45, 45)], [(50, -45, -45), (50, 45, -45)]], open=true)\n`, "wall");
  await playground.fit("3");
  expect(Math.abs((await Picture.take(page)).light(0.5, 0.5) - hole)).toBeLessThan(6);
  // As bright as a block without a hole.
  await show(playground, `units("mm")\nwall = box(80, 100, 100) | ${chalk}\n`, "wall");
  await playground.fit("3");
  expect(Math.abs((await Picture.take(page)).light(0.5 + aside, 0.5) - wall)).toBeLessThan(6);
});

test("a thing that one can see through still has a shadow", async ({ playground, page }) => {
  await show(playground, 'units("mm")\nfloor = box(400, 400, 10, z0=-10) | mat("chalk", color=(0.8, 0.8, 0.8), roughness=0.9)\nveil = box(100, 100, 120, z0=0) | mat("veil", color=(0.3, 0.5, 0.8), alpha=0.6)\n', "veil");
  await playground.fit("7");
  const picture = await Picture.take(page);
  // The sun is at the lower left, and these two places are as far from the thing.
  const floor = (side: number) => picture.light(0.5 + (side * 0.12 * picture.height) / picture.width, 0.5 - side * 0.2);
  expect(floor(1)).toBeLessThan(floor(-1) * 0.8);
});

test("glass hides nothing of the room, also when a part has something solid as well", async ({ playground, page }) => {
  const wall = 'units("mm")\nwall = box(240, 10, 160, z0=0, at=(0, 25, 0)) | mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)\n';
  const beside = async (script: string) => {
    await show(playground, script, "wall");
    await playground.fit("1");
    const picture = await Picture.take(page);
    // Right beside the glass, and far under its cap.
    return picture.light(0.5 + (0.13 * picture.height) / picture.width, 0.72, 3);
  };
  const alone = await beside(wall);
  const glass = `_glass = box(40, 40, 100, z0=0) | mat("glass", color=(0.8, 0.9, 0.8), transmission=0.9)\n_cap = box(20, 20, 10, z0=100) | mat("rubber", color=(0.05, 0.05, 0.05))\njar = _glass | add(_cap)\n`;
  expect(Math.abs((await beside(wall + glass)) - alone)).toBeLessThan(6);
});

/** What a frame in a hurry does not draw: the shapes of the scene, their corners, and the blur of these. */
const LEFT_OUT = 3;

/**
 * A card that takes for ever, with frames that come 200 ms after someone asked for them.
 * The page reads a clock that only the frames and the card move, so the speed of the machine of the test changes nothing.
 */
async function slowDown(page: Page): Promise<{ drawn(): Promise<{ frames: number[]; after: number }>; late(isLate: boolean): Promise<void> }> {
  await page.evaluate(() => {
    // How many times each frame drew, and how many times the page drew since the last one.
    const log = { frames: [] as number[], after: 0, isSlow: true };
    let time = performance.now();
    performance.now = () => time;
    const card = WebGL2RenderingContext.prototype;
    for (const name of ["drawElements", "drawArrays"] as const) {
      const draw = card[name] as (...input: unknown[]) => void;
      Object.assign(card, { [name](this: WebGL2RenderingContext, ...input: unknown[]) {
        log.after++;
        draw.apply(this, input);
      } });
    }
    card.getSyncParameter = () => {
      if (!log.isSlow) return card.SIGNALED;
      time += 200;
      return card.UNSIGNALED;
    };
    window.requestAnimationFrame = (then) => {
      const ms = log.isSlow ? 200 : 16;
      const due = time + ms;
      return window.setTimeout(() => {
        time = Math.max(time, due);
        const before = log.after;
        log.after = 0;
        then(time);
        // A frame that something else asked for draws nothing.
        if (log.after) log.frames.push(log.after);
        log.after = log.after ? 0 : before;
      }, ms);
    };
    Object.assign(window, { log });
  });
  type Log = { log: { frames: number[]; after: number; isSlow: boolean } };
  return {
    // The camera takes the same frames everywhere, and a slow machine takes longer for them.
    drawn: () => page.evaluate(async () => {
      const { log } = window as unknown as Log;
      const drawn = () => `${log.frames.length} ${log.after}`;
      for (let last = ""; last !== drawn(); ) {
        last = drawn();
        await new Promise((wait) => setTimeout(wait, 500));
      }
      return { frames: log.frames.splice(0), after: log.after };
    }),
    late: (isLate) => page.evaluate((isLate) => void ((window as unknown as Log).log.isSlow = isLate), isLate),
  };
}

test("a machine that is late for its frames draws less while the camera moves, and everything after it", async ({ playground, page }) => {
  // Small enough to be quick without a graphics card too.
  await page.setViewportSize({ width: 900, height: 500 });
  await show(playground, BLOCK, "block");
  await playground.fit("1");
  const still = await Picture.take(page);
  const card = await slowDown(page);
  // The page finds out that it is late. A glide to another view takes two frames.
  await playground.fit("7");
  await playground.fit("3");
  await card.drawn();
  await playground.fit("1");
  const { frames, after } = await card.drawn();
  expect(frames.length).toBeGreaterThan(0);
  // What they left out comes without a frame of its own. The shadow on the floor, which nobody sees from the side, may be in any of them.
  expect(Math.max(...frames)).toBeLessThanOrEqual(after - LEFT_OUT + 1);
  expect((await Picture.take(page)).difference(still)).toBeLessThan(8);

  // A click moves nothing, so the light stays as it is.
  const { x, y } = await playground.middle();
  await page.mouse.click(x, y);
  await expect(playground.properties).toBeVisible();
  const clicked = await card.drawn();
  expect(Math.min(...clicked.frames)).toBeGreaterThanOrEqual(after);
  expect(clicked.after).toBe(0);
});

test("a machine that was late only for a while draws everything again", async ({ playground, page }) => {
  await page.setViewportSize({ width: 900, height: 500 });
  await show(playground, BLOCK, "block");
  const card = await slowDown(page);
  await playground.fit("7");
  await playground.fit("3");
  await card.drawn();
  await card.late(false);
  // The page sees it when this movement stops.
  await playground.fit("1");
  expect((await card.drawn()).after).toBeGreaterThan(0);
  await playground.fit("3");
  const { frames, after } = await card.drawn();
  expect(frames.length).toBeGreaterThan(1);
  expect(after).toBe(0);
});

test("on a late machine a shape that changes many times draws less, and everything after the last change", async ({ playground, page }) => {
  await page.setViewportSize({ width: 900, height: 500 });
  await playground.work(BLOCK, "block");
  const card = await slowDown(page);
  await card.late(false);
  // The camera stays where it is, so only the shape changes.
  await playground.fit("7");
  const height = playground.properties.getByLabel(/^box /).nth(2);
  const change = async (value: number) => {
    await card.drawn();
    await height.fill(String(value));
    await height.press("Enter");
    let drawn = await card.drawn();
    await expect.poll(async () => drawn.frames.length || (drawn = await card.drawn()).frames.length).toBeGreaterThan(0);
    return drawn;
  };
  const whole = Math.max(...(await change(110)).frames);
  await card.late(true);
  await playground.fit("3");
  await playground.fit("7");
  for (const value of [100, 90, 80]) {
    const { frames, after } = await change(value);
    expect(Math.max(...frames)).toBeLessThanOrEqual(whole - LEFT_OUT);
    expect(after).toBeGreaterThan(0);
  }
});

test("the shadow goes with a thing that someone moves", async ({ playground, page }) => {
  await playground.work(FIELD, "block");
  await playground.fit("7");
  const beside = async () => {
    await playground.cameraStops();
    const picture = await Picture.take(page);
    return picture.light(0.5 + (0.13 * picture.height) / picture.width, 0.3);
  };
  const dark = await beside();
  await page.keyboard.type("gx-90");
  await expect.poll(beside).toBeGreaterThan(dark * 1.15);
  await page.keyboard.press("Escape");
  await expect.poll(beside).toBeLessThan(dark * 1.05);
});

test("the shadow of a thing in the hand is the one that it has after", async ({ playground, page }) => {
  await playground.work('units("mm")\ncube = box(16, 16, 16, z0=0) | move(20, 0, 0)\npole = box(12, 12, 100, z0=0)\n', "cube");
  await playground.fit("7");
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 200);
  const box = (await page.locator("canvas").boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height - 30);
  await page.keyboard.type("gx30");
  await playground.cameraStops();
  const held = await Picture.take(page);
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("move(50, 0, 0)");
  await playground.cameraStops();
  const left = await Picture.take(page);
  // Where the shadow of the cube starts, up and to the left of it.
  const places = Array.from({ length: 60 }, (_, i) => [0.8 + (i % 6) * 0.01, 0.36 + Math.floor(i / 6) * 0.006]);
  expect(Math.max(...places.map(([x, y]) => Math.abs(held.light(x, y, 3) - left.light(x, y, 3))))).toBeLessThan(4);
});

test("metal shows bright strips and the dark between them", async ({ playground, page }) => {
  await show(playground, 'units("mm")\npole = cyl(20, 100, segs=128) | mat("brass", color=(0.86, 0.66, 0.32), metallic=1, roughness=0.2)\n', "pole");
  await playground.fit("1");
  const picture = await Picture.take(page);
  // The pole is a third of the height wide.
  const half = (0.14 * picture.height) / picture.width;
  const across = Array.from({ length: 60 }, (_, i) => picture.light(0.5 + half * (i / 30 - 1), 0.5, 3));
  expect(Math.max(...across)).toBeGreaterThan(Math.min(...across) * 1.6);
  expect(across.reduce((sum, light) => sum + light) / across.length).toBeGreaterThan(95);
});

test("a scene fills the view when it opens", async ({ playground, page }) => {
  await show(playground, BLOCK, "block");
  await playground.fit("1");
  const picture = await Picture.take(page);
  const own = picture.light(0.5, 0.5);
  const rows = picture.rows(0.5, ([red, green, blue]) => Math.abs((red + green + blue) / 3 - own) < 12);
  expect((rows.at(-1)! - rows[0]) / picture.height).toBeGreaterThan(0.8);
  expect((rows.at(-1)! - rows[0]) / picture.height).toBeLessThan(0.98);
});

test("a deep thing fills a view along its axis, which has no depth", async ({ playground, page }) => {
  await show(playground, 'units("mm")\ntunnel = box(40, 400, 40) | mat("red", color=(0.8, 0.05, 0.05))\n', "tunnel");
  await playground.fit("1");
  const picture = await Picture.take(page);
  const columns = Array.from({ length: 200 }, (_, i) => i / 200).filter((x) => picture.rows(x, ([red, green]) => red > green * 2 + 40).length > 20);
  expect(columns.at(-1)! - columns[0]).toBeGreaterThan(0.86);
  expect(columns.at(-1)! - columns[0]).toBeLessThan(0.98);
});

test("a round thing fills the view too, though the corners of its box are empty", async ({ playground, page }) => {
  await show(playground, 'units("mm")\ndisc = cyl(200, 6, segs=96) | mat("red", color=(0.8, 0.05, 0.05))\n', "disc");
  await playground.fit();
  const picture = await Picture.take(page);
  const columns = Array.from({ length: 200 }, (_, i) => i / 200).filter((x) => picture.rows(x, ([red, green]) => red > green * 2 + 40).length);
  expect(columns.at(-1)! - columns[0]).toBeGreaterThan(0.86);
  expect(columns.at(-1)! - columns[0]).toBeLessThan(0.98);
});

test("the floor cannot be selected or downloaded", async ({ playground, page }) => {
  await playground.work(BLOCK, "block");
  await playground.fit("7");
  const box = (await page.locator("canvas").boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + box.height - 40);
  await expect(playground.properties).toBeHidden();

  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
  const glb = await readFile(await download.path());
  const { nodes, extensionsUsed = [] } = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  expect(nodes.map(({ name }: { name: string }) => name)).toEqual(["block"]);
  expect(extensionsUsed).not.toContain("KHR_lights_punctual");
});

test("the page draws nothing while nothing changes", async ({ playground }) => {
  await playground.cameraStops();
  expect(await playground.framesInASecond()).toBe(0);
});

test.describe("a lamp in the script", () => {
  const LAMP = 'light("point", at=(0, 0, 90), color=(1, 0.6, 0.2), intensity=0.6)\n';
  /** Two posts, the second one far from the lamp. */
  const POSTS = 'units("mm")\nnear = box(20, 20, 60, z0=0) | move(-60, 0, 0) | mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)\nfar = box(60, 60, 60, z0=0) | move(500, 300, 0) | mat("chalk")\n';
  /** From above. In the corner there is only the floor. */
  const seen = async (playground: Playground, page: Page, script: string) => {
    await playground.replaceScript(script);
    await expect(playground.partNames).toHaveText(["far", "near"]);
    await playground.cameraStops();
    await playground.fit("7");
    const picture = await Picture.take(page);
    return { picture, corner: picture.light(0.03, 0.03) };
  };

  test("ends the day, and what is far from it can still be read", async ({ playground, page }) => {
    const day = await seen(playground, page, POSTS);
    const dusk = await seen(playground, page, POSTS + LAMP);
    expect(dusk.corner).toBeLessThan(day.corner * 0.5);
    expect(dusk.corner).toBeGreaterThan(25);
    const lightest = (picture: Picture) => Math.max(...[0.7, 0.75, 0.8, 0.85, 0.9].flatMap((x) => [0.1, 0.2, 0.3, 0.4].map((y) => picture.light(x, y))));
    expect(lightest(dusk.picture)).toBeGreaterThan(dusk.corner + 25);
    const again = await seen(playground, page, POSTS);
    expect(Math.abs(again.corner - day.corner)).toBeLessThan(4);
  });

  test("leaves the day alone in a script with a sun", async ({ playground, page }) => {
    const day = await seen(playground, page, POSTS);
    const both = await seen(playground, page, `${POSTS}${LAMP}sun(at=(1, -1, 3), intensity=2)\n`);
    expect(Math.abs(both.corner - day.corner)).toBeLessThan(4);
  });

  test("lights the floor in its colour, and a shade over it keeps the light in, unless the shade glows", async ({ playground, page }) => {
    const POST = 'units("mm")\npost = box(4, 4, 4, z0=0) | move(-100, -100, 0)\nother = box(4, 4, 4, z0=0) | move(100, 100, 0)\n';
    const lid = (look: string) => `lid = box(60, 60, 4, z0=30) | move(40, 0, 0) | mat("lid", color=(0.5, 0.5, 0.5)${look})\n`;
    const light = 'light("point", at=(40, 0, 60), color=(1, 0.6, 0.2), intensity=0.3)\n';
    /** How red the floor is beside the lid, where its shadow falls when it lets no light out. */
    const warmth = async (script: string, parts: string[]) => {
      await playground.replaceScript(script);
      await expect(playground.partNames).toHaveText(parts);
      await playground.cameraStops();
      await playground.fit("7");
      const picture = await Picture.take(page);
      const aside = (0.38 * picture.height) / picture.width;
      const [red, , blue] = picture.colour(0.5 + aside, 0.5);
      return red - blue;
    };
    const open = await warmth(POST + light, ["other", "post"]);
    expect(open).toBeGreaterThan(25);
    const shut = await warmth(POST + lid("") + light, ["lid", "other", "post"]);
    const glowing = await warmth(POST + lid(", emissive=(0.3, 0.2, 0.1)") + light, ["lid", "other", "post"]);
    expect(shut).toBeLessThan(open / 3);
    expect(glowing).toBeGreaterThan(open * 0.7);
  });
});
