import { expect, test } from "./playground.ts";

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
  await playground.replaceScript("slow = [sphere(10, segs=256) | cut(sphere(10, segs=256) | move(1 + i*0.1, 2, 3)) for i in range(60)]\n");
  await page.clock.runFor(1000);
  await page.clock.fastForward(20_000);
  await page.clock.runFor(1000);
  await expect(playground.scriptError).toContainText("more than 20 seconds");

  await playground.replaceScript("a = box(1, 1, 1)\n");
  await page.clock.runFor(1000);
  await expect(playground.partNames).toHaveText(["a"]);
});

test("four hundred copies are one part of the list, and the view still turns", async ({ playground, page }) => {
  await playground.replaceScript("peg = cyl(2, 6)\npegs = inst(peg, at=[(x*6 + 6, y*6, 0) for x in range(20) for y in range(20)])\n");
  await expect(playground.parts.filter({ hasText: "copies" })).toContainText("400");

  const top = page.getByRole("button", { name: "View top" });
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

  await page.getByRole("tab", { name: "Script" }).click();
  await expect(playground.script).toBeVisible();
  await expect(playground.message).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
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

  await playground.replaceScript('units("mm")\nplate = box(6, 6, 4)\n');
  await playground.parts.getByRole("button", { name: "plate", exact: true }).click();
  await expect(playground.properties).toContainText("6 × 6 × 4 mm");
  await playground.cameraStops();
  await page.mouse.click(x + height * 0.2, y);
  await expect(playground.properties).toBeHidden();
});

test("a long line is read to its end without scrolling", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\nshade = cyl(30, 40)\n  | mat("enamel", color=(0.76, 0.2, 0.12), roughness=0.35, double_sided=true)\n');
  await expect(playground.partNames).toHaveText(["shade"]);
  const pane = page.locator(".cm-scroller");
  expect(await pane.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  const [end, line] = [await page.getByText("double_sided").boundingBox(), await page.locator(".cm-line", { hasText: "enamel" }).boundingBox()];
  expect(end!.y).toBeGreaterThan(line!.y + 15);
});
