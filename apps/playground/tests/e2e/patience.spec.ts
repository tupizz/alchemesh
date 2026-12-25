/** Waiting: for the engine to arrive, and for a scene that takes long. The clock of the page is simulated, the engine is not. */
import { readFile } from "node:fs/promises";
import { toLink } from "../../src/studio/share.ts";
import { expect, Playground, test } from "./playground.ts";

/** Takes a few seconds to calculate, so the clock can run ahead in the middle of it, and nothing to draw. */
const HEAVY = "_sieve = box(20, 20, 1) | cut(cyl(0.3, 3, segs=96), at=[(i % 20 - 9.5, i // 20 - 9.5, 0) for i in range(400)])\nplate = box(20, 20, 1)\n";
/** Takes longer than any test. */
const ENDLESS = "slow = union([sphere(10, segs=96) | cut(sphere(10, segs=96) | move(1 + i*0.1, 2 + j*0.1, 3)) for i in range(60) for j in range(60)])\n";
const SMALL = "a = box(1, 1, 1)\n";
const say = (text: string) => ({ blocks: [{ text }] });

const linkTo = (script: string) => toLink(script, "http://localhost:4174/");

test.describe("the engine", () => {
  test("a slow download says what it waits for, and does not count as a slow script", async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    let arrives = () => {};
    const arrival = new Promise<void>((resolve) => (arrives = resolve));
    await page.route("**/*.wasm", async (route) => {
      await arrival;
      await route.continue();
    });
    await page.clock.install();
    await playground.appear("/");
    await page.clock.runFor(2000);
    await expect(playground.waiting).toHaveText("Loading the engine");

    await page.clock.fastForward(25_000);
    await page.clock.runFor(1000);
    await expect(playground.waiting).toHaveText("Loading the engine");

    arrives();
    await expect(playground.parts).toHaveCount(5);
    await expect(playground.waiting).toBeHidden();
    await expect(playground.scriptError).toBeHidden();
  });

  test("an engine that cannot be downloaded says so, and comes when the person tries again", async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    await page.route("**/*.wasm", (route) => route.abort());
    await playground.appear("/");
    await expect(playground.waiting).toContainText("The engine could not be downloaded");

    await page.unroute("**/*.wasm");
    await playground.waiting.getByRole("button", { name: "Try again" }).click();
    await expect(playground.parts).toHaveCount(5);
    await expect(playground.waiting).toBeHidden();
    // The words about the operations come from the engine too.
    await playground.script.getByText("cyl", { exact: true }).first().hover();
    await expect(page.getByRole("tooltip")).toContainText("cyl(");
  });
});

test.describe("a scene that somebody already made", () => {
  test("opens, however long it takes", async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    await page.clock.install();
    await playground.appear(await linkTo(HEAVY));
    await page.clock.runFor(1500);
    await expect(playground.stopCalculating).toBeVisible();

    await page.clock.fastForward(90_000);
    await expect(playground.partNames).toHaveText(["plate"]);
    await expect(playground.waiting).toBeHidden();
    await expect(playground.scriptError).toBeHidden();
  });

  test("can be stopped, keeps its script, and can be calculated after that", async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    await page.clock.install();
    await playground.appear(await linkTo(HEAVY));
    await page.clock.runFor(1500);
    await playground.stopCalculating.click();
    await expect(playground.waiting).toContainText("Stopped");
    await expect(playground.script).toContainText("_sieve = box(20, 20, 1)");
    await expect(playground.scriptError).toBeHidden();

    await playground.waiting.getByRole("button", { name: "Calculate again" }).click();
    await expect(playground.partNames).toHaveText(["plate"]);
    await expect(playground.waiting).toBeHidden();
  });
});

test.describe("a change that takes too long", () => {
  test.beforeEach(async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    await page.clock.install();
    await playground.appear(await linkTo(HEAVY));
    await expect(playground.partNames).toHaveText(["plate"]);
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(ENDLESS);
    await page.clock.runFor(2000);
    await expect(playground.stopCalculating).toBeVisible();
    await page.clock.fastForward(20_000);
    await expect(playground.waiting).toContainText("This takes more than 20 seconds");
    await expect(playground.partNames).toHaveText(["plate"]);
  });

  test("does not take the scene away from a download", async ({ page }) => {
    const playground = new Playground(page);
    await page.getByRole("button", { name: "Download" }).click();
    const saved = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: ".glb" }).click();
    await page.clock.runFor(2000);
    await page.clock.fastForward(60_000);
    expect((await readFile(await (await saved).path())).subarray(0, 4).toString()).toBe("glTF");
  });

  test("can be undone, though the scene of before takes long too", async ({ page }) => {
    const playground = new Playground(page);
    await page.getByRole("button", { name: "Undo" }).click();
    await page.clock.runFor(2000);
    await expect(playground.stopCalculating).toBeVisible();
    await page.clock.fastForward(60_000);
    await expect(playground.waiting).toBeHidden();
    await expect(playground.script).not.toContainText("slow =");
    await expect(playground.partNames).toHaveText(["plate"]);
  });

  test("leaves the clock of the next change alone while the scene of before comes back", async ({ page }) => {
    const playground = new Playground(page);
    await page.getByRole("button", { name: "Undo" }).click();
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(SMALL);
    await page.clock.runFor(2000);
    await expect(playground.stopCalculating).toBeVisible();
    await page.clock.fastForward(60_000);
    await expect(playground.partNames).toHaveText(["a", "plate"]);
  });

  test("goes on without a limit when the person wants it", async ({ page }) => {
    const playground = new Playground(page);
    await playground.waiting.getByRole("button", { name: "Calculate anyway" }).click();
    await page.clock.runFor(2000);
    await page.clock.fastForward(300_000);
    await page.clock.runFor(1000);
    await expect(playground.stopCalculating).toBeVisible();
    await playground.stopCalculating.click();
    await expect(playground.waiting).toContainText("Stopped");
  });
});

test("the model reads that its script took too long, or that the person stopped it, and goes on", async ({ playground, page, claude }) => {
  const write = (script: string) => ({ blocks: [{ tool: "write_script", input: { script } }] });
  claude.willAnswer(write(ENDLESS), write(`${ENDLESS}# again\n`), write(SMALL), say("One box."));
  await page.clock.install();
  await playground.ask("Many spheres");
  await playground.giveKey();
  await expect(playground.stopCalculating).toBeVisible();
  await page.clock.fastForward(20_000);
  await expect.poll(() => claude.received.length).toBe(2);
  await playground.stopCalculating.click();
  await expect(playground.conversation).toContainText("One box.");

  const told = claude.received.slice(1, 3).map(({ body }) => JSON.stringify(body.messages.at(-1)!.content));
  expect(told[0]).toContain("more than 20 seconds");
  expect(told[1]).toContain("The person stopped it");
  await expect(playground.partNames).toHaveText(["a"]);
  await expect(playground.waiting).toBeHidden();
});
