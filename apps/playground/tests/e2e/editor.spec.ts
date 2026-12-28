import type { Page } from "@playwright/test";
import { drop } from "./dropping.ts";
import { ENDLESS, expect, type Playground, test } from "./playground.ts";

test("an error marks its line and the last good scene stays", async ({ playground, page }) => {
  await playground.replaceScript("a = box(1, 1, 1)\nb = bocks(1, 1, 1)\n");

  await expect(playground.scriptError).toContainText("Line 2");
  await expect(page.locator(".code-error")).toHaveText("b = bocks(1, 1, 1)");
  await expect(playground.partNames).toHaveText(["bulb", "foot", "shade", "stem", "switch"]);

  await playground.replaceScript("a = box(1, 1, 1)\n");
  await expect(playground.scriptError).toBeHidden();
  await expect(playground.partNames).toHaveText(["a"]);
});

test("a script that never ends is stopped, and the next one runs", async ({ playground, page }) => {
  await page.clock.install();
  await playground.replaceScript(ENDLESS);
  await page.clock.runFor(1000);
  await page.clock.fastForward(20_000);
  await page.clock.runFor(1000);
  await expect(playground.waiting).toContainText("more than 20 seconds");

  await playground.replaceScript("a = box(1, 1, 1)\n");
  await page.clock.runFor(1000);
  await expect(playground.partNames).toHaveText(["a"]);
});

test("four hundred copies are one part of the list, and the view still turns", async ({ playground, page }) => {
  const drawn = async () => Number((await page.locator(".stats").innerText()).match(/([\d,]+) triangles/)![1].replaceAll(",", ""));
  await playground.replaceScript("peg = cyl(2, 6)\n");
  await expect(playground.partNames).toHaveText(["peg"]);
  const one = await drawn();
  await playground.replaceScript("peg = cyl(2, 6)\npegs = inst(peg, at=[(x*6 + 6, y*6, 0) for x in range(20) for y in range(20)])\n");
  await expect(playground.parts.filter({ hasText: "copies" })).toContainText("400");
  await expect.poll(drawn).toBe(401 * one);

  const top = page.getByRole("button", { name: "Top view" });
  const before = await top.getAttribute("transform");
  const view = (await page.locator("canvas").boundingBox())!;
  await page.mouse.move(view.x + 300, view.y + 300);
  await page.mouse.down();
  await page.mouse.move(view.x + 380, view.y + 380, { steps: 4 });
  await page.mouse.up();
  await expect(top).not.toHaveAttribute("transform", before!);
});

test("a part of the list shows its measures and its lines, and can be hidden", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\nplate = box(30, 20, 4)\npin = cyl(2, 10)\n');
  await expect(playground.partNames).toHaveText(["pin", "plate"]);
  await playground.parts.filter({ hasText: "plate" }).getByRole("button", { name: "plate", exact: true }).click();

  await expect(playground.properties).toContainText("30 × 20 × 4 mm");
  await expect(playground.properties).toContainText("2,400 mm³");
  await expect(playground.properties).toContainText("Closed");
  await expect(page.locator(".code-part")).toHaveText("plate = box(30, 20, 4)");

  await page.getByRole("button", { name: "Hide plate" }).click();
  await expect(page.getByRole("button", { name: "Show plate" })).toBeVisible();
});

test("a phone shows the scene and one panel at a time", async ({ playground, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("canvas")).toBeVisible();
  await expect(playground.message).toBeVisible();
  await expect(playground.script).toBeHidden();

  await page.getByRole("tab", { name: "Script", exact: true }).click();
  await expect(playground.script).toBeVisible();
  await expect(playground.message).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("nothing in the view lies on something else, however narrow it is", async ({ playground, page }) => {
  await playground.replaceScript("ball = icosphere(1, 5) | subsurf(1)\nfoot = box(4, 4, 1)\n");
  await expect(playground.parts).toHaveCount(2);
  await playground.parts.getByRole("button", { name: "foot", exact: true }).click();
  const view = page.getByRole("region", { name: "3D view" });
  const things = [view.getByText(/^2 parts/), view.getByRole("radiogroup", { name: "Shading" }), view.getByRole("radiogroup", { name: "Tool" }), view.locator(".view-side")];
  for (const width of [1440, 1100, 1000, 900, 821, 700, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const boxes = await Promise.all(things.map(async (thing) => (await thing.boundingBox())!));
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        const isApart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(isApart, `${width} wide: ${JSON.stringify([a, b])}`).toBe(true);
      }),
    );
  }
});

test("the list counts as a person does", async ({ playground }) => {
  await playground.replaceScript([10, 2, 1].map((n) => `leg${n} = cyl(2, 10) | move(${n * 6}, 0, 0)\n`).join(""));
  await expect(playground.partNames).toHaveText(["leg1", "leg2", "leg10"]);
});

test("a part that gets smaller by hand looks smaller, because the camera stays", async ({ playground, page }) => {
  await playground.work('units("mm")\nplate = box(30, 30, 4)\n', "plate");
  await playground.fit("7");
  const { x, y, height } = await playground.middle();
  await page.mouse.click(x + height * 0.2, y);
  await expect(playground.properties).toContainText("30 × 30 × 4 mm");

  await playground.script.getByText("30", { exact: true }).first().dblclick();
  await page.keyboard.type("6");
  await playground.script.getByText("30", { exact: true }).dblclick();
  await page.keyboard.type("6");
  await playground.parts.getByRole("button", { name: "plate", exact: true }).click();
  await expect(playground.properties).toContainText("6 × 6 × 4 mm");
  await playground.cameraStops();
  await page.mouse.click(x + height * 0.2, y);
  await expect(playground.properties).toBeHidden();
});

/** The most that a colour of one picture is away from the other, of 255. */
const difference = (page: Page, one: Buffer, other: Buffer): Promise<number> =>
  page.evaluate(
    async (pictures) => {
      const [a, b] = await Promise.all(
        pictures.map(async (picture) => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(atob(picture), (byte) => byte.charCodeAt(0))]));
          const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      return a.reduce((most, value, at) => Math.max(most, Math.abs(value - b[at])), 0);
    },
    [one.toString("base64"), other.toString("base64")],
  );

test("another scene pasted over the whole script is in the view, and so is the old one after an undo", async ({ playground, page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const canvas = page.locator("canvas");
  await playground.cameraStops();
  const lamp = await canvas.screenshot();

  // The first scene is hundreds of units tall and this one three, so the old place of the camera shows a dot.
  await page.evaluate(() => navigator.clipboard.writeText('units("m")\nground = box(12, 10, 0.2) | align(z, max, 0)\nwall = box(5, 4, 2.8, z0=0)\nroof = box(6, 5, 0.3, z0=2.8)\n'));
  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+V");
  await expect(playground.partNames).toHaveText(["ground", "roof", "wall"]);
  await playground.cameraStops();
  const house = await canvas.screenshot();
  await page.getByRole("button", { name: "Frame all" }).click();
  await playground.script.hover();
  await playground.cameraStops();
  expect(await difference(page, house, await canvas.screenshot())).toBeLessThan(8);

  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.partNames).toContainText(["shade"]);
  await playground.cameraStops();
  expect(await difference(page, lamp, await canvas.screenshot())).toBeLessThan(8);
});

test.describe("a scene that waits for a file", () => {
  const TABLE = { name: "sales.csv", body: "shop,value\nRio,24\nRecife,32\n" };
  const CHART = 'rows = load_csv("sales.csv", header=true)\nfirst = box(900, 700, rows[0][1] * 100, z0=0) | move(-2000, 0, 0)\nsecond = box(900, 700, rows[1][1] * 100, z0=0) | move(2000, 0, 0)\n';
  /** Whether "Frame all" has nothing left to do. */
  const isFramed = async (playground: Playground, page: Page) => {
    await playground.script.hover();
    await playground.cameraStops();
    const before = await page.locator("canvas").screenshot();
    await page.getByRole("button", { name: "Frame all" }).click();
    await playground.script.hover();
    await playground.cameraStops();
    return (await difference(page, before, await page.locator("canvas").screenshot())) < 8;
  };
  const started = async (playground: Playground) => {
    await playground.replaceScript("dot = box(10, 10, 10)\n");
    await expect(playground.partNames).toHaveText(["dot"]);
    await playground.cameraStops();
  };
  const come = async (playground: Playground, page: Page, ...parts: string[]) => {
    await expect(playground.scriptError).toContainText("sales.csv");
    await drop(page, TABLE);
    await expect(playground.partNames).toHaveText(parts);
  };

  test("is in the view when the file comes", async ({ playground, page }) => {
    await started(playground);
    await playground.replaceScript(CHART);
    await come(playground, page, "first", "second");
    expect(await isFramed(playground, page)).toBe(true);
  });

  test("is in the view too when somebody wrote it below the last one", async ({ playground, page }) => {
    await started(playground);
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(CHART);
    await come(playground, page, "dot", "first", "second");
    expect(await isFramed(playground, page)).toBe(true);
  });

  test("leaves a near view alone when only the name of the file changed", async ({ playground, page }) => {
    await started(playground);
    await playground.replaceScript(CHART);
    await come(playground, page, "first", "second");
    await playground.cameraStops();
    const { x, y } = await playground.middle();
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -300);
    await playground.script.getByText("sales.csv").dblclick({ position: { x: 20, y: 8 } });
    await page.keyboard.insertText("shops");
    await expect(playground.scriptError).toContainText("shops.csv");
    await drop(page, { name: "shops.csv", body: "shop,value\nRio,24\nRecife,45\n" });
    await expect(playground.scriptError).toHaveCount(0);
    expect(await isFramed(playground, page)).toBe(false);
  });

  test("leaves the camera to a person who moved it while they looked for the file", async ({ playground, page }) => {
    await started(playground);
    await playground.replaceScript(CHART);
    await expect(playground.scriptError).toContainText("sales.csv");
    const { x, y } = await playground.middle();
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 200);
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("# the sales of last month\n");
    await come(playground, page, "first", "second");
    expect(await isFramed(playground, page)).toBe(false);
  });
});

test("a part that arrived in few frames has the shadow of its place", async ({ playground, page }) => {
  const canvas = page.locator("canvas");
  await playground.cameraStops();
  // A movement gets its first frame at once, and the next one only after its end.
  await page.evaluate(() => {
    let inFrame = false;
    window.requestAnimationFrame = (draw) =>
      window.setTimeout(
        () => {
          inFrame = true;
          draw(performance.now());
          inFrame = false;
        },
        inFrame ? 400 : 0,
      );
  });
  await playground.replaceScript('units("mm")\nspinner = cyl(5, 60, z0=0) | add(cyl(70, 4, z0=8))\n');
  await expect(playground.partNames).toHaveText(["spinner"]);
  await page.waitForTimeout(1500);
  const arrived = await canvas.screenshot();

  await page.getByRole("button", { name: "Hide spinner" }).click();
  await page.getByRole("button", { name: "Show spinner" }).click();
  await page.waitForTimeout(1500);
  expect(await difference(page, arrived, await canvas.screenshot())).toBeLessThan(8);
});

test("a long line is read to its end without scrolling", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\nshade = cyl(30, 40)\n  | mat("enamel", color=(0.76, 0.2, 0.12), roughness=0.35, double_sided=true)\n');
  await expect(playground.partNames).toHaveText(["shade"]);
  const pane = page.locator(".cm-scroller");
  expect(await pane.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  const [end, line] = [await page.getByText("double_sided").boundingBox(), await page.locator(".cm-line", { hasText: "enamel" }).boundingBox()];
  expect(end!.y).toBeGreaterThan(line!.y + 15);
});
