/** A downloaded file has what the person sees: a part that they hide stays out of it, in every format. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";

/** A block of 1000 with a hole of 40 through it, the tool that cut the hole, a leg and two copies of the leg. */
const SCENE = `units("mm")
tool = box(2, 2, 30)
block = box(10, 10, 10) | cut(tool)
leg = box(2, 2, 5, at=(20, 0, 0))
legs = inst(leg, at=[(20, 0, 0), (40, 0, 0)])
`;
const line = (page: Page) => page.getByRole("menu", { name: "Download" }).getByRole("note");
const openMenu = (page: Page) => page.getByRole("button", { name: "Download", exact: true }).click();

async function download(page: Page, format: string): Promise<Buffer> {
  await openMenu(page);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: format }).click()]);
  return readFile(await file.path());
}

/** The volume that the triangles of a binary STL close. */
function volume(stl: Buffer): number {
  let sum = 0;
  for (let at = 84; at < stl.length; at += 50) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from({ length: 9 }, (_, i) => stl.readFloatLE(at + 12 + i * 4));
    sum += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return sum;
}

async function begin(playground: Playground): Promise<void> {
  await playground.replaceScript(SCENE);
  await expect(playground.partNames).toHaveText(["block", "leg", "leg copies", "tool"]);
}

test("a hidden part stays out of the file, and the hole that it cut stays in", async ({ playground, page }) => {
  await begin(playground);
  expect(volume(await download(page, ".stl"))).toBeCloseTo(960 + 120 + 3 * 20, 1);

  await page.getByRole("button", { name: "Hide tool" }).click();

  expect(volume(await download(page, ".stl"))).toBeCloseTo(960 + 3 * 20, 1);
  const glb = (await download(page, ".glb")).toString("latin1");
  expect(glb).toContain('"block"');
  expect(glb).not.toContain('"tool"');
  expect((await download(page, ".step")).toString("latin1")).not.toContain("'tool'");
  const seen = await download(page, "as in the scene .3mf");
  await page.getByRole("button", { name: "Show tool" }).click();
  const all = await download(page, "as in the scene .3mf");
  expect(seen.length).toBeLessThan(all.length);
});

test("copies and the part that they copy are hidden one without the other", async ({ playground, page }) => {
  await begin(playground);
  await page.getByRole("button", { name: "Hide leg", exact: true }).click();
  expect(volume(await download(page, ".stl"))).toBeCloseTo(960 + 120 + 2 * 20, 1);

  await page.getByRole("button", { name: "Show leg", exact: true }).click();
  await page.getByRole("button", { name: "Hide leg copies" }).click();
  expect(volume(await download(page, ".stl"))).toBeCloseTo(960 + 120 + 20, 1);
});

test("the menu says how many parts the file gets, only while something is hidden", async ({ playground, page }) => {
  await begin(playground);
  await openMenu(page);
  await expect(page.getByRole("menuitem", { name: "as in the scene .3mf" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Hide tool" }).click();
  await openMenu(page);
  await expect(line(page)).toHaveText("3 of 4 parts, without the hidden one");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Hide leg", exact: true }).click();
  await openMenu(page);
  await expect(line(page)).toHaveText("2 of 4 parts, without the 2 hidden ones");
});

test("a scene with every part hidden has no file, and the menu says why", async ({ playground, page }) => {
  await playground.replaceScript("a = box(1, 1, 1)\n");
  await expect(playground.partNames).toHaveText(["a"]);
  await page.getByRole("button", { name: "Hide a", exact: true }).click();
  await openMenu(page);

  await expect(line(page)).toHaveText("Every part is hidden");
  await expect(page.getByRole("menuitem", { name: ".stl" })).toBeDisabled();
});
