import { expect, test } from "./playground.ts";

const PLATE = 'units("mm")\nplate = box(30, 20, 4)\n';

test("G, an axis and a number move the part, and one undo takes it back", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  for (const key of ["g", "x", "1", "2", ".", "5"]) await page.keyboard.press(key);
  await expect(page.getByRole("status").filter({ hasText: "Move X" })).toHaveText("Move X 12.5 mm");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("plate = box(30, 20, 4) | move(12.5, 0, 0)");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(playground.script).not.toContainText("move");
  await expect(page.getByRole("button", { name: "Redo" })).toBeEnabled();
});

test("a drag of an arrow writes the move while it happens, and only along that arrow", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  await page.keyboard.press("1");
  await playground.cameraStops();
  const { x, y, height } = await playground.middle();
  await page.mouse.move(x + height * 0.12, y);
  await page.mouse.down();
  await page.mouse.move(x + height * 0.12 + 40, y + 25, { steps: 3 });
  await expect(playground.script).toContainText(/move\(\d+(\.\d+)?, 0, 0\)/);
  await page.mouse.move(x + height * 0.12 + 80, y + 25, { steps: 3 });
  await page.mouse.up();
  await expect(playground.script).toContainText(/move\(\d+(\.\d+)?, 0, 0\)/);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.script).not.toContainText("move");
});

test("a turn and a scale change the measures of the engine", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  for (const key of ["r", "z", "9", "0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.properties).toContainText("20 × 30 × 4 mm");
  for (const key of ["s", "z", "2", "Enter"]) await page.keyboard.press(key);
  await expect(playground.properties).toContainText("20 × 30 × 8 mm");
});

test("Escape takes a gesture back and leaves nothing to undo", async ({ playground, page }) => {
  await playground.open();
  // The place of the shade has a line of its own. The socket of the bulb, inside the stem, has the same place.
  const place = page.locator(".cm-line", { hasText: /^\s*\| move\(reach \+ 20, 0, tall\*0\.86 - 56\)$/ });
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  await expect(place).toHaveCount(1);
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.keyboard.press("g");
  await page.mouse.move(x + 90, y + 40, { steps: 3 });
  await expect(place).toHaveCount(0);
  await page.keyboard.press("Escape");

  await expect(place).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("a number of the panel can be typed or dragged, and the script says the same", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  const width = page.getByRole("textbox", { name: "box width" });
  await width.click();
  await page.keyboard.type("50");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("box(50, 20, 4)");
  await expect(playground.properties).toContainText("50 × 20 × 4 mm");

  const field = (await page.getByRole("textbox", { name: "box depth" }).boundingBox())!;
  await page.mouse.move(field.x + 20, field.y + 8);
  await page.mouse.down();
  await page.mouse.move(field.x + 50, field.y + 8, { steps: 5 });
  await page.mouse.up();
  await expect(playground.script).toContainText("box(50, 30, 4)");
  await expect(playground.properties).toContainText("50 × 30 × 4 mm");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.script).toContainText("box(50, 20, 4)");
});

test("a variable of the script changes from the part that uses it", async ({ playground, page }) => {
  await playground.work('units("mm")\nwide = 30\na = box(wide, 5, 5)\nb = box(wide, 5, 5) | move(0, 20, 0)\n', "a");
  await page.getByRole("textbox", { name: "box wide" }).click();
  await page.keyboard.type("44");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("wide = 44");
  await playground.parts.getByRole("button", { name: "b", exact: true }).click();
  await expect(playground.properties).toContainText("44 × 5 × 5 mm");
});

test("a colour goes to the script and comes back the same", async ({ playground, page }) => {
  await playground.work('units("mm")\nplate = box(30, 20, 4)\n  | mat("oak", color=(1, 0, 0), roughness=0.4)\n', "plate");
  await page.getByLabel("Color").fill("#336699");
  await expect(playground.script).toContainText('mat("oak", color=(0.2, 0.4, 0.6), roughness=0.4)');
  await expect(page.getByLabel("Color")).toHaveValue("#336699");
});

test("the keys of the view do nothing while the person types", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  await playground.message.click();
  await page.keyboard.type("grass");
  await expect(playground.message).toHaveValue("grass");
  await expect(playground.script).toContainText("plate = box(30, 20, 4)");
  await expect(playground.script).not.toContainText("move");
});

test("Claude's change and the person's change are undone one by one", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: PLATE } }] }, { blocks: [{ text: "A plate." }] });
  await playground.ask("A plate");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A plate.");
  await playground.parts.getByRole("button", { name: "plate", exact: true }).click();
  for (const key of ["g", "z", "5", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("move(0, 0, 5)");

  const undo = page.getByRole("button", { name: "Undo" });
  await undo.click();
  await expect(playground.script).not.toContainText("move");
  await expect(playground.partNames).toHaveText(["plate"]);
  await undo.click();
  await expect(playground.script).toContainText("Desk lamp");
});

test("the view stays still when a person moves a part far away", async ({ playground, page }) => {
  await playground.work(`${PLATE}pin = cyl(3, 10) | move(0, 40, 0)\n`, "plate");
  await playground.cameraStops();
  const { x, y } = await playground.middle();
  const place = { x: x - 20, y: y + 20 };
  await playground.parts.getByRole("button", { name: "pin", exact: true }).click();
  await page.mouse.move(x, y);
  for (const key of ["g", "x", "5", "0", "0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("move(500, 40, 0)");
  await playground.cameraStops();

  await page.mouse.click(place.x, place.y);
  await expect(playground.properties).toContainText("30 × 20 × 4 mm");
});

test("Escape closes the download menu and keeps the part selected", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(playground.properties).toBeVisible();
});

test("a gesture goes on when the scene of the one before arrives late", async ({ playground, page }) => {
  await playground.work(`${PLATE}slow = sphere(5, segs=700) | move(0, 60, 0)\n`, "plate");
  await page.waitForTimeout(1500);
  for (const key of ["g", "x", "5", "0", "Enter", "g", "x", "1"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("move(51, 0, 0)");
  await page.waitForTimeout(1500);
  await expect(page.getByRole("status").filter({ hasText: "Move X" })).toHaveText("Move X 1 mm");
  for (const key of ["0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("move(60, 0, 0)");
});
