/** The panel of a part for somebody who writes no code: its colour and its real measures come first. */
import type { Page } from "@playwright/test";
import { boxesOf } from "./measure.ts";
import { expect, type Playground, test } from "./playground.ts";

test.use({ startsWithScript: false });

const SLAB = 'units("m")\ntable = box(1, 1, 1, at=(0, 0, 0.5)) | scale(1, 1, 0.1) | move(0, 0, 0.45)\n';
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const field = (playground: Playground, name: string) => playground.properties.getByRole("textbox", { name, exact: true });
const numbers = (playground: Playground) => playground.properties.getByRole("button", { name: "All numbers" });

/** From now on, every value that the field shows. */
async function follow(playground: Playground, name: string): Promise<() => Promise<string[]>> {
  const shown = await field(playground, name).evaluateHandle((input) => {
    const values: string[] = [];
    new MutationObserver(() => values.push(input.getAttribute("value")!)).observe(input, { attributeFilter: ["value"] });
    return values;
  });
  return () => shown.jsonValue();
}

async function write(playground: Playground, name: string, value: string): Promise<void> {
  await expect(field(playground, name)).toBeEnabled();
  await field(playground, name).fill(value);
  await playground.page.keyboard.press("Enter");
}

test("0.2 in the height makes the part 0.2 high, on the base that it had, and one undo takes it back", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  const before = await textOf(page);
  await expect(field(playground, "Height")).toHaveValue("0.1");
  await write(playground, "Height", "0.2");
  await expect.poll(async () => (await boxesOf(await textOf(page))).get("table")!.max[2]).toBeCloseTo(0.65, 6);
  expect((await boxesOf(await textOf(page))).get("table")!.min[2]).toBeCloseTo(0.45, 6);
  await expect(field(playground, "Height")).toHaveValue("0.2");
  await expect(field(playground, "Width")).toHaveValue("1");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);
  await expect(field(playground, "Height")).toHaveValue("0.1");
});

test("a new measure stays in the field while the engine still works on it", async ({ playground, page }) => {
  await playground.open();
  // So many holes take the engine long enough for somebody to see what the field says.
  await playground.work('units("m")\nplate = box(4, 4, 1, at=(0, 0, 0.5)) | cut(cyl(0.05, 3, segs=64), at=[(-1.8 + 0.4*(i % 10), -1.8 + 0.4*(i // 10), 0) for i in range(100)])\n', "plate");
  await expect(field(playground, "Height")).toBeEnabled();
  const shown = await follow(playground, "Height");
  await write(playground, "Height", "3");
  await expect(playground.script).toContainText("box(4, 4, 3,");
  await expect(field(playground, "Height")).toHaveValue("3");
  expect(await shown()).not.toContain("1");
});

test("zero, less than zero and a word change nothing, and the field goes back", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  const before = await textOf(page);
  for (const wrong of ["0", "-3", "tall"]) {
    await write(playground, "Width", wrong);
    await expect(field(playground, "Width")).toHaveValue("1");
  }
  expect(await textOf(page)).toBe(before);
});

test("a round part stays round, and a drag of the number is one step to undo", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\ncup = cyl(0.5, 1, at=(0, 0, 0.5))\n', "cup");
  const before = await textOf(page);
  await expect(field(playground, "Width")).toBeEnabled();
  const box = (await field(playground, "Width").boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 8, { steps: 8 });
  const shown = await follow(playground, "Width");
  await page.mouse.up();
  await expect(field(playground, "Depth")).toHaveValue(await field(playground, "Width").inputValue());
  await expect(field(playground, "Depth")).not.toHaveValue("1");
  expect(await shown(), "the number does not go back when the hand lets go").not.toContain("1");
  await expect(playground.script).not.toContainText("scale");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);
});

test("what would make an oval of a hole is shown and not offered, and a person has only a height", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\nplate = box(2, 2, 1, at=(-1, 0, 0.5)) | add(box(2, 2, 1, at=(1, 0, 0.5))) | cut(cyl(0.4, 3))\nana = person(at=(4, 0, 0))\n', "plate");
  await expect(playground.properties.locator(".look")).toContainText("Width4 m");
  await expect(field(playground, "Width")).toHaveCount(0);
  await playground.parts.getByRole("button", { name: "ana", exact: true }).click();
  await expect(field(playground, "Height")).toHaveValue("1.7");
  await expect(playground.properties.locator(".look")).not.toContainText("Width");
  await write(playground, "Height", "1.5");
  await expect(playground.script).toContainText("person(height=1.5, at=(4, 0, 0))");
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
});

test("the height of a person is in the unit of the scene, and one that nobody has changes nothing", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("mm")\nana = person()\n', "ana");
  await expect(field(playground, "Height")).toHaveValue("1700");
  await write(playground, "Height", "1600");
  await expect(playground.script).toContainText("person(height=1.6)");
  await expect(field(playground, "Height")).toHaveValue("1600");
  const before = await textOf(page);
  await write(playground, "Height", "2500");
  await expect(field(playground, "Height")).toHaveValue("1600");
  expect(await textOf(page)).toBe(before);
  await expect(playground.scriptError).toBeHidden();
});

test("a person with a body and a hand of their own has each number in the list, and still one height", async ({ playground }) => {
  await playground.open();
  await playground.work('units("cm")\nana = person("sit", build=0.4, legs=0.5, waist=-0.3, face=7, hair=(0.2, 0.13, 0.08), haircut="full", left_hand=(0.3, -0.4, 1.1), turn=30, at=(50, 0, 0))\n', "ana");
  await expect(field(playground, "Height")).toHaveValue("170");
  await numbers(playground).click();
  for (const [name, value] of [["build", "0.4"], ["legs", "0.5"], ["waist", "-0.3"], ["face", "7"], ["turn", "30"]])
    await expect(field(playground, `person ${name}`)).toHaveValue(value);
  await write(playground, "person legs", "-0.5");
  await expect(playground.script).toContainText("legs=-0.5,");
  await write(playground, "Height", "160");
  await expect(playground.script).toContainText('person("sit", height=1.6, build=0.4, legs=-0.5,');
  await expect(field(playground, "Height")).toHaveValue("160");
  await expect(field(playground, "person left hand z")).toHaveValue("1.1");
  await expect(playground.scriptError).toBeHidden();
});

/** What a person sees of a colour, whatever the script says about it. */
const colour = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });

test("the skin, the hair and the clothes of a person are a colour each, and no number says the same again", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\nana = person(top=(0, 0, 1), eyes=(0, 1, 0), smile=0.5)\n', "ana");
  const before = await textOf(page);
  await expect(playground.properties.locator('.look input[type="color"]')).toHaveCount(5);
  await expect(colour(playground, "Top")).toHaveValue("#0000ff");
  await expect(colour(playground, "Eyes")).toHaveValue("#00ff00");
  await numbers(playground).click();
  await expect(field(playground, "person smile")).toBeVisible();
  await expect(playground.properties.getByRole("textbox", { name: /red|green|blue/ })).toHaveCount(0);

  // Somebody without hair gets some, and nothing else in the line changes.
  await colour(playground, "Hair").fill("#803300");
  await expect(playground.script).toContainText("person(top=(0, 0, 1), eyes=(0, 1, 0), smile=0.5, hair=(0.502, 0.2, 0))");
  await expect(colour(playground, "Hair")).toHaveValue("#803300");
  await colour(playground, "Top").fill("#ff0000");
  await expect(playground.script).toContainText("person(top=(1, 0, 0), eyes=(0, 1, 0), smile=0.5, hair=(0.502, 0.2, 0))");
  await expect(playground.scriptError).toBeHidden();
  for (let time = 0; time < 2; time++) await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);
});

test("a second click on a person keeps their colours in the panel", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\nana = person(top=(0, 0, 1), hair=(0.2, 0.1, 0))\n', "ana");
  await playground.fit("1");
  const { x, y } = await playground.middle();
  // The first click is about the person, and the second one about the side of them that is there.
  await page.mouse.click(x, y - 100);
  await expect(playground.properties.getByRole("heading", { name: "ana" })).toBeVisible();
  await page.mouse.click(x, y - 100);
  await page.waitForTimeout(1000);
  await expect(playground.properties.getByText("All facing")).toHaveCount(0);
  await expect(colour(playground, "Top")).toBeEnabled();
  await numbers(playground).click();
  await expect(playground.properties.getByRole("textbox", { name: /red|green|blue/ })).toHaveCount(0);
});

test("somebody who is painted all over has one colour", async ({ playground }) => {
  await playground.open();
  await playground.work('units("m")\nana = person(top=(0, 0, 1)) | color(1, 0, 0)\n', "ana");
  await expect(colour(playground, "Color")).toHaveValue("#ff0000");
  await expect(colour(playground, "Top")).toHaveCount(0);
});

for (const [name, size] of [["a wide window", null], ["a phone", { width: 390, height: 844 }]] as const) {
  test(`only a hand that was moved has a line in ${name}, and it goes back to the pose`, async ({ playground, page }) => {
    await playground.open();
    await playground.work('units("m")\nana = person(right_hand=(-0.45, -0.25, 1.15), smile=0.5, right_foot=(-0.14, -0.33, 0.41))\n', "ana");
    if (size) {
      await page.setViewportSize(size);
      await page.getByRole("tab", { name: "Parts" }).click();
    }
    const back = playground.properties.getByRole("button", { name: /^Put the .* back$/ });
    await expect(back).toHaveCount(2);
    for (const [side, value] of [["x", "-0.45"], ["y", "-0.25"], ["z", "1.15"]]) await expect(field(playground, `person right hand ${side}`)).toHaveValue(value);
    // Every number can be read whole, and a finger can hit the button.
    for (const input of await playground.properties.locator(".point input").all()) expect(await input.evaluate((one: HTMLInputElement) => one.scrollWidth <= one.clientWidth)).toBe(true);
    // And each is one line high.
    for (const name of await playground.properties.locator(".point dt").all()) expect((await name.boundingBox())!.height).toBeLessThan(24);
    if (size) for (const button of await back.all()) expect((await button.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await write(playground, "person right hand z", "1.25");
    if (size) await page.getByRole("tab", { name: "Script" }).click();
    await expect(playground.script).toContainText("right_hand=(-0.45, -0.25, 1.25), smile=0.5");
    if (size) await page.getByRole("tab", { name: "Parts" }).click();

    await page.getByRole("button", { name: "Put the right hand back" }).click();
    await expect(back).toHaveCount(1);
    await page.getByRole("button", { name: "Put the right foot back" }).click();
    await expect(back).toHaveCount(0);
    if (size) await page.getByRole("tab", { name: "Script" }).click();
    await expect(playground.script).toContainText("ana = person(smile=0.5)");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(playground.script).toContainText("ana = person(smile=0.5, right_foot=(-0.14, -0.33, 0.41))");
  });
}

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test(`the three measures of a part can be read whole at ${width} by ${height}`, async ({ playground, page }) => {
    await playground.open();
    for (const [script, size] of [
      ['units("m")\na = box(0.9105, 0.5354, 1.724)\n', "0.9105 × 0.5354 × 1.724 m"],
      ['units("mm")\na = box(1234.5, 1000.25, 0.1234)\n', /^1235 × 1000 × 0.1234 mm$|^1234 × 1000 × 0.1234 mm$/],
      ['units("mm")\na = box(10, 20, 30)\n', "10 × 20 × 30 mm"],
    ] as const) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await playground.work(script, "a");
      await page.setViewportSize({ width, height });
      if (width < 820) await page.getByRole("tab", { name: "Parts" }).click();
      if ((await numbers(playground).getAttribute("aria-expanded")) === "false") await numbers(playground).click();
      const row = playground.properties.locator(".size dd");
      await expect(row).toHaveText(size);
      await row.scrollIntoViewIfNeeded();
      const parts = await row.evaluate((dd) => {
        const { left, right, top, bottom } = dd.getBoundingClientRect();
        return [...dd.querySelectorAll("span")].map((one) => one.getBoundingClientRect()).every((one) => one.left >= left && one.right <= right && one.top >= top && one.bottom <= bottom);
      });
      expect(parts).toBe(true);
    }
  });
}

test("a part that is chosen again has its measures again", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  const look = playground.properties.locator(".look");
  await expect(field(playground, "Height")).toBeEnabled();
  for (let time = 0; time < 2; time++) {
    await page.keyboard.press("Escape");
    await expect(look).toHaveCount(0);
    await playground.parts.getByRole("button", { name: "table", exact: true }).click();
    for (const [side, value] of [["Width", "1"], ["Depth", "1"], ["Height", "0.1"]]) {
      await expect(field(playground, side)).toHaveValue(value);
      await expect(field(playground, side)).toBeEnabled();
    }
  }
  await write(playground, "Height", "0.2");
  await expect.poll(async () => (await boxesOf(await textOf(page))).get("table")!.max[2]).toBeCloseTo(0.65, 6);
});

test("a change of the script does not wait for the measures of a heavy part", async ({ playground, page }) => {
  await playground.open();
  const heavy = "a = sphere(10, segs=64) | smooth_add(box(14, 14, 14), 2) | smooth_add(cyl(4, 40), 2)\n";
  await playground.replaceScript(`${heavy}b = box(1, 1, 1, at=(30, 0, 0))\n`);
  await expect(playground.partNames).toHaveText(["a", "b"]);
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    const asked: string[] = ((window as unknown as { asked: string[] }).asked = []);
    Worker.prototype.postMessage = function (this: Worker, ...message: unknown[]) {
      const { request } = message[0] as { request?: { kind: string; script?: string } };
      if (request) asked.push(`${request.kind}${request.script?.includes("c = ") ? " of the new script" : ""}`);
      Reflect.apply(post, this, message);
    };
  });
  const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
  await playground.parts.getByRole("button", { name: "a", exact: true }).click();
  await expect.poll(asked).toContain("extent");
  await playground.replaceScript(`${heavy}c = box(1, 1, 1, at=(30, 0, 0))\n`);
  await expect(playground.partNames).toHaveText(["a", "c"]);
  // The question about the old script ends with the change: at most one more turn was on its way. It has work for longer than this.
  await page.waitForTimeout(1000);
  const order = await asked();
  const change = order.indexOf("run of the new script");
  expect(change).toBeGreaterThan(0);
  expect(order.slice(change + 1).filter((one) => one === "extent").length).toBeLessThan(2);
  // The click in the script chose what is written there.
  await playground.parts.getByRole("button", { name: "a", exact: true }).click();
  await expect(playground.properties.locator(".look")).toContainText("Width20.06 m");
});

test("the measures stay in the panel while a change of the part takes the place of their question", async ({ playground, page }) => {
  await playground.open();
  await playground.replaceScript("a = sphere(10, segs=64) | smooth_add(box(14, 14, 14), 2) | smooth_add(cyl(4, 40), 2)\n");
  await playground.parts.getByRole("button", { name: "a", exact: true }).click();
  await numbers(playground).click();
  await playground.properties.locator(".look").evaluate((look) => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => seen.push(look.isConnected ? look.textContent! : "gone")).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  // The measures of this part take seconds, and the change comes in the middle of them.
  await write(playground, "sphere radius", "12");
  await expect(playground.properties.locator(".look")).toContainText("Width24 m");
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((text) => !["Width", "Depth", "Height"].every((side) => text.includes(side)))).toEqual([]);
});

test("all the numbers are one click away, and stay open for the next part and the next visit", async ({ playground, page }) => {
  await playground.open();
  await playground.work(`${SLAB}cup = cyl(0.1, 0.2)\n`, "table");
  await expect(field(playground, "scale sz")).toBeHidden();
  await numbers(playground).click();
  await expect(numbers(playground)).toHaveAttribute("aria-expanded", "true");
  await expect(field(playground, "scale sz")).toHaveValue("0.1");
  await playground.parts.getByRole("button", { name: "cup", exact: true }).click();
  await expect(field(playground, "cyl radius")).toBeVisible();
  await page.reload();
  await playground.parts.getByRole("button", { name: "cup", exact: true }).click();
  await expect(field(playground, "cyl radius")).toBeVisible();
  await numbers(playground).click();
  await expect(field(playground, "cyl radius")).toBeHidden();
});

test("the image of a part is in sight too, takes no zero, and keeps its size when the part grows", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\nwall = box(2, 0.2, 2, at=(0, 0, 1)) | mat("brick", texture="brick.png") | box_uv(size=0.5)\n', "wall");
  const before = await textOf(page);
  await expect(field(playground, "Image width")).toHaveValue("0.5");
  await expect(numbers(playground)).toHaveAttribute("aria-expanded", "false");
  await write(playground, "Image width", "0");
  await expect(field(playground, "Image width")).toHaveValue("0.5");
  expect(await textOf(page)).toBe(before);
  await write(playground, "Width", "3");
  await expect(playground.script).toContainText('wall = box(3, 0.2, 2, at=(0, 0, 1)) | mat("brick", texture="brick.png") | box_uv(size=0.5)');
  await write(playground, "Image width", "0.25");
  await expect(playground.script).toContainText("box_uv(size=0.25)");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.script).toContainText("box_uv(size=0.5)");
  await expect(playground.script).toContainText("box(3, 0.2, 2");
});

test("the numbers of a chosen face are there without another click", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\ncup = cyl(0.5, 1)\n', "cup");
  const { x, y } = await playground.middle();
  await page.mouse.click(x, y);
  await expect(field(playground, "cyl radius")).toHaveValue("0.5");
  await expect(numbers(playground)).toHaveCount(0);
});

test("on a phone the colour and every measure are large enough for a finger, and in sight without a scroll", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("Parts", { exact: true }).click();
  for (const target of [playground.properties.getByLabel("Material"), playground.properties.getByLabel("Color"), ...["Width", "Depth", "Height"].map((name) => field(playground, name))]) {
    await expect(target).toBeInViewport({ ratio: 1 });
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect((await numbers(playground).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // What opens under the edge of the screen would look like nothing happened.
  await numbers(playground).click();
  await expect(field(playground, "box width")).toBeInViewport({ ratio: 1 });
  await expect(numbers(playground)).toBeInViewport({ ratio: 1 });
});

for (const width of [1280, 390])
  test(`there is a space between a measure and its unit in a window of ${width}`, async ({ playground, page }) => {
    await playground.open();
    await playground.work('units("mm")\nplate = box(10, 20, 30)\n', "plate");
    await page.setViewportSize({ width, height: 844 });
    if (width < 821) await page.getByRole("tab", { name: "Parts", exact: true }).click();
    await expect(field(playground, "Width")).toHaveValue("10");
    const space = await field(playground, "Width").evaluate((input) => {
      const number = input.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(input).paddingRight);
      return input.nextElementSibling!.getBoundingClientRect().left - number;
    });
    expect(space).toBeGreaterThan(3);
    expect(space).toBeLessThan(8);
  });

for (const width of [360, 390, 768])
  test(`nothing of the chat shows through another tab in a window of ${width}`, async ({ playground, page }) => {
    await playground.open();
    await page.setViewportSize({ width, height: 844 });
    const arrow = page.locator(".send svg");
    await page.getByRole("tab", { name: "Chat" }).click();
    await expect(arrow.filter({ visible: true })).toHaveCount(1);
    for (const tab of ["Parts", "Script"]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.locator(".chat *").filter({ visible: true })).toHaveCount(0);
    }
  });
