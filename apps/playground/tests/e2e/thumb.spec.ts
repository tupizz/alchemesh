/** Measure the element a finger reaches. Several buttons draw only the middle of their target. */
import type { Locator, Page } from "@playwright/test";
import { hold, squares } from "./dropping.ts";
import { expect, Playground, test } from "./playground.ts";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: "reduce", startsWithScript: false });

async function reaches(control: Locator) {
  await control.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const missed = await control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    return [[-19, 0], [19, 0], [0, -19], [0, 19]].filter(([dx, dy]) => !element.contains(document.elementFromPoint(x + dx, y + dy)));
  });
  expect.soft(missed, await control.getAttribute("aria-label") ?? await control.innerText()).toEqual([]);
}

async function slide(page: Page, control: Locator, dx: number, dy: number) {
  const { x, y, width, height } = (await control.boundingBox())!;
  const finger = await page.context().newCDPSession(page);
  const at = (t: number) => [{ x: x + width / 2 + dx * t, y: y + height / 2 + dy * t }];
  await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= 5; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / 5) });
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await finger.detach();
}

async function shade(page: Page) {
  const playground = new Playground(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Parts" }).tap();
  await playground.parts.getByRole("button", { name: "shade", exact: true }).tap();
  await page.getByRole("button", { name: "All numbers" }).tap();
  const field = playground.properties.getByRole("textbox", { name: "rot ry" });
  await field.evaluate((input) => input.scrollIntoView({ block: "center" }));
  return { field, playground };
}

test("the message and its actions take the whole tap, also in a narrow panel", async ({ page }) => {
  const editor = new Playground(page);
  await editor.openChat();
  await editor.message.fill("A desk lamp");
  for (const [width, height] of [[360, 740], [390, 844], [820, 1180], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await reaches(editor.message);
    for (const name of ["Add a picture", "Connect Claude or GPT", "Conversation", "Send"]) await reaches(page.getByRole("button", { name, exact: true }));
  }
  const talk = page.getByRole("button", { name: "Conversation" });
  const { x, y, width, height } = (await talk.boundingBox())!;
  await page.touchscreen.tap(x + width / 2 + 17, y + height / 2);
  await expect(editor.connect).toBeVisible();
  await reaches(editor.connect.getByRole("button", { name: "Close" }));
  await reaches(editor.connect.getByText("Remember in this browser"));
  await editor.connect.getByRole("button", { name: "Close" }).tap();
  const chat = page.getByRole("tab", { name: "Chat" });
  await chat.tap();
  await chat.tap();
  expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
});

test("the spaces between suggestions and between connection options belong to the buttons", async ({ page }) => {
  await new Playground(page).openChat();
  for (const control of await page.locator(".start > :is(button, a)").all()) await reaches(control);
  await page.getByRole("button", { name: "Connect Claude or GPT" }).tap();
  await reaches(page.getByRole("button", { name: "Anthropic API key" }));
  await page.getByRole("button", { name: "Anthropic API key" }).tap();
  for (const control of await page.locator("dialog[open] :is(button, a, label, input[type=password])").all()) await reaches(control);
});

test("a tap just beyond the corner removes only that picture", async ({ page }) => {
  await new Playground(page).openChat();
  const picking = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add a picture" }).tap();
  await (await picking).setFiles([48, 80].map((size) => ({ name: `${size}.png`, mimeType: "image/png", buffer: squares(size, size) })));
  const second = page.getByRole("img", { name: "Picture 2" });
  await expect(second).toBeVisible();
  const keep = await second.getAttribute("src");
  const remove = page.getByRole("button", { name: "Take out picture 1" });
  const icon = (await remove.locator("svg").boundingBox())!;
  const x = icon.x + icon.width / 2 + 14;
  const y = icon.y + icon.height / 2;
  expect(await remove.evaluate((button, [x, y]) => button.contains(document.elementFromPoint(x, y)), [x, y])).toBe(true);
  await page.touchscreen.tap(x, y);
  await expect(second).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Picture 1" })).toHaveAttribute("src", keep!);
});

test("a number takes the tap at its edge and a small tremor still means typing", async ({ page }) => {
  const { field } = await shade(page);
  await reaches(field);
  const before = await field.inputValue();
  await slide(page, field, 5, 1);
  expect(await field.inputValue()).toBe(before);
  await expect(field).toBeFocused();
});

test("a vertical drag on a number scrolls, a horizontal drag edits once", async ({ page }) => {
  const { field, playground } = await shade(page);
  const before = Number(await field.inputValue());
  const scroll = () => playground.properties.evaluate((panel) => panel.scrollTop);
  const top = await scroll();
  await slide(page, field, 12, -84);
  await expect.poll(scroll).toBeGreaterThan(top);
  await expect(field).toHaveValue(String(before));
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await slide(page, field, 30, 2);
  await expect(field).toHaveValue(String(before + 10));
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect(field).toHaveValue(String(before));
});

test("the person on the landing page answers beside the narrow figure", async ({ page }) => {
  await page.goto("/about");
  const person = page.getByRole("link", { name: "Open the person" });
  await page.locator("section[data-live]").waitFor();
  await expect(person).toBeInViewport();
  const { x, y, width, height } = (await person.boundingBox())!;
  const beside = x + width / 2 - 19;
  const middle = y + height / 2;
  expect(await person.evaluate((link, [x, y]) => link.contains(document.elementFromPoint(x, y)), [beside, middle])).toBe(true);
  await page.touchscreen.tap(beside, middle);
  await expect(person).toHaveAttribute("data-lit");
});

test("each camera button owns its half of the gap and a finger there never orbits the scene", async ({ page }) => {
  await page.goto("/");
  const frame = page.getByRole("button", { name: "Frame all" });
  const perspective = page.getByRole("button", { name: "Perspective" });
  await reaches(frame);
  await reaches(perspective);
  const { x, y, width, height } = (await perspective.boundingBox())!;
  const axis = page.getByRole("button", { name: "Top view" });
  const before = await axis.boundingBox();
  const pressed = await page.evaluateHandle(() => {
    const targets: string[] = [];
    document.addEventListener("pointerdown", (event) => targets.push((event.target as Element).closest("button")?.ariaLabel ?? "scene"));
    return targets;
  });
  await page.touchscreen.tap(x + width / 2, y + height / 2 - 19);
  await page.touchscreen.tap(x + width / 2, y + height / 2 - 23);
  expect(await pressed.jsonValue()).toEqual(["Perspective", "Frame all"]);
  expect(await axis.boundingBox()).toEqual(before);
});

test("the compass gives each point to the closest end of an axis", async ({ page }) => {
  await page.goto("/");
  const directions = page.getByRole("group", { name: "View direction" }).getByRole("button");
  await expect(directions).toHaveCount(6);
  const misses = await directions.evaluateAll((ends) => {
    const points = ends.map((end) => {
      const { x, y, width, height } = end.getBoundingClientRect();
      return { end, x: x + width / 2, y: y + height / 2 };
    });
    const compass = ends[0].closest("svg")!.getBoundingClientRect();
    const missed = [];
    for (let x = compass.left + 2; x < compass.right; x += 4)
      for (let y = compass.top + 2; y < compass.bottom; y += 4) {
        const distances = points.map((point) => ({ end: point.end, d: Math.hypot(point.x - x, point.y - y) })).sort((a, b) => a.d - b.d);
        const [first, second] = distances;
        if (first.d < 19 && second.d - first.d > 2 && !first.end.contains(document.elementFromPoint(x, y))) missed.push([x, y]);
      }
    return missed.length;
  });
  expect(misses).toBe(0);
});

test("the sheet switches do not take the first playback buttons or the first track", async ({ page }) => {
  const editor = new Playground(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Script" }).tap();
  await editor.replaceScript("go = animate(keys=[(0, 1), (2, 9)])\nplate = box(10, 20, 30) | move(go, 0, 0)\n");
  await page.getByRole("slider", { name: "Time" }).fill("1");
  await reaches(page.getByRole("slider", { name: "Time" }));
  // Chromium on Linux has no system menu for a long touch. Ask whether the browser may show one.
  const allowsMenu = await page.getByRole("group", { name: "Motion" }).getByRole("status").evaluate((time) =>
    time.dispatchEvent(new PointerEvent("contextmenu", { pointerType: "touch", bubbles: true, cancelable: true })),
  );
  expect.soft(allowsMenu).toBe(false);
  await page.getByRole("button", { name: "Download", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Video" }).tap();
  const video = page.getByRole("region", { name: "Video" });
  await reaches(video.getByRole("button", { name: "Close" }));
  await reaches(video.getByRole("radio", { name: "16:9" }));
  await reaches(video.getByRole("button", { name: "Make video" }));
  await video.getByRole("button", { name: "Close" }).tap();
  await page.getByRole("button", { name: "Dope Sheet" }).tap();
  const first = page.getByRole("button", { name: "First frame" });
  const { x, y, width, height } = (await first.boundingBox())!;
  const frame = page.getByRole("region", { name: "Dope Sheet" }).getByRole("textbox");
  await expect(frame).toHaveValue("30");
  const summary = page.getByRole("button", { name: "Summary" }).last();
  expect.soft(await summary.evaluate((row) => {
    const box = row.getBoundingClientRect();
    return row.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 3));
  })).toBe(true);
  await page.touchscreen.tap(x + width / 2, y + height / 2 + 14);
  await expect.soft(frame).toHaveValue("0", { timeout: 3000 });
  await page.setViewportSize({ width: 820, height: 1180 });
  await reaches(first);
  await reaches(page.getByRole("button", { name: "Insert key" }));
});

test("the suggested width and the axis of an imported part take a full tap", async ({ page }) => {
  const editor = new Playground(page);
  await page.goto("/");
  await page.getByRole("tab", { name: "Script" }).tap();
  await editor.replaceScript('units("mm")\ntube = cyl(20, 30) | cut(cyl(15, 40))\n');
  await page.getByRole("tab", { name: "Parts" }).tap();
  await editor.parts.getByRole("button", { name: "tube", exact: true }).tap();
  const width = editor.properties.getByLabel("Width", { exact: true });
  await width.fill("20");
  await width.press("Enter");
  await reaches(editor.properties.getByRole("button", { name: /^Use / }));
  const drop = await hold(page, { name: "post.obj", body: "v 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n" });
  await drop();
  await expect(editor.properties).toContainText("post");
  await page.getByRole("button", { name: "All numbers" }).tap();
  const up = editor.properties.getByRole("checkbox", { name: "Y up" });
  await up.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const { x, y, height } = (await up.boundingBox())!;
  await page.touchscreen.tap(x + 7, y + height / 2 - 18);
  await expect(up).toBeChecked({ timeout: 3000 });
});
