/** Waiting: for the engine to arrive, and for a scene that takes long. The clock of the page is simulated, the engine is not. */
import { readFile } from "node:fs/promises";
import { toLink } from "../../src/studio/share.ts";
import { chromium, type Page } from "@playwright/test";
import type { FakeClaude } from "./fake-claude.ts";
import { ENDLESS, expect, openScript, Playground, test } from "./playground.ts";

/** Takes a few seconds to calculate, so the clock can run ahead in the middle of it, and nothing to draw. */
const sieve = (name: string, hole: number) => `${name} = box(20, 20, 1) | cut(cyl(${hole}, 3, segs=96), at=[(i % 20 - 9.5, i // 20 - 9.5, 0) for i in range(400)])\n`;
const HEAVY = `${sieve("_sieve", 0.3)}plate = box(20, 20, 1)\n`;
const SMALL = "a = box(1, 1, 1)\n";
const say = (text: string) => ({ blocks: [{ text }] });

/** Keeps the scripts on their way to the engine, so that a scene is calculated for as long as a test needs, on any machine. */
class Runs {
  readonly #page: Page;

  private constructor(page: Page) {
    this.#page = page;
  }

  /** Before the page is there. `isHeld` when the first script waits already. */
  static async of(page: Page, isHeld: boolean): Promise<Runs> {
    await page.addInitScript((isHeld) => {
      const send = Worker.prototype.postMessage;
      let held: (() => void)[] | null = isHeld ? [] : null;
      Worker.prototype.postMessage = function (this: Worker, ...message: [never]) {
        const go = () => send.apply(this, message);
        const { request } = message[0] as { request?: { kind: string } };
        if (held && request?.kind === "run") held.push(go);
        else go();
      };
      Object.assign(window, {
        holdRuns: () => (held ??= []),
        letRunsGo: () => {
          const all = held ?? [];
          held = null;
          for (const go of all) go();
        },
      });
    }, isHeld);
    return new Runs(page);
  }

  async hold(): Promise<void> {
    await this.#page.evaluate(() => void (window as never as { holdRuns(): void }).holdRuns());
  }

  async letGo(): Promise<void> {
    await this.#page.evaluate(() => (window as never as { letRunsGo(): void }).letRunsGo());
  }
}

/** From here on time passes only where the test says so, and no limit ends by itself. */
const stopTime = async (page: Page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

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
    const runs = await Runs.of(page, true);
    await page.clock.install();
    await playground.appear(await linkTo(HEAVY));
    await page.clock.runFor(1500);
    await expect(playground.stopCalculating).toBeVisible();

    await page.clock.fastForward(90_000);
    await runs.letGo();
    await expect(playground.partNames).toHaveText(["plate"]);
    await expect(playground.waiting).toBeHidden();
    await expect(playground.scriptError).toBeHidden();
  });

  test("can be stopped, keeps its script, and can be calculated after that", async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    const runs = await Runs.of(page, true);
    await page.clock.install();
    await playground.appear(await linkTo(HEAVY));
    await page.clock.runFor(1500);
    await playground.stopCalculating.click();
    await expect(playground.waiting).toContainText("Stopped");
    await expect(playground.script).toContainText("_sieve = box(20, 20, 1)");
    await expect(playground.scriptError).toBeHidden();

    await runs.letGo();
    await playground.waiting.getByRole("button", { name: "Calculate again" }).click();
    await expect(playground.partNames).toHaveText(["plate"]);
    await expect(playground.waiting).toBeHidden();
  });
});

test.describe("a scene that this browser kept", () => {
  /** Writes a script that nobody waits for, and comes back to it. */
  const comeBackTo = async (page: Page, script: string): Promise<{ playground: Playground; runs: Runs }> => {
    const playground = new Playground(page);
    const runs = await Runs.of(page, true);
    await page.clock.install();
    await playground.appear("/");
    await playground.replaceScript(script);
    await page.clock.runFor(2000);
    await page.reload();
    await expect(playground.script).toContainText(script.slice(0, 12));
    await page.clock.runFor(2000);
    await expect(playground.stopCalculating).toBeVisible();
    return { playground, runs };
  };

  test("says what makes a divided part quicker, and only for one", async ({ page, claude }) => {
    claude.willAnswer();
    const { playground, runs } = await comeBackTo(page, `${HEAVY}round = box(1, 1, 1) | subsurf(2)\n`);
    await page.clock.fastForward(20_000);
    await expect(playground.waiting).toContainText("This takes more than 20 seconds. Try fewer divisions");
    await runs.letGo();
  });

  test("has the limit after a reload, and goes on when the person wants it", async ({ page, claude }) => {
    claude.willAnswer();
    const { playground, runs } = await comeBackTo(page, HEAVY);
    await page.clock.fastForward(20_000);
    await expect(playground.waiting).toContainText("This takes more than 20 seconds");
    await expect(playground.waiting).not.toContainText("divisions");
    await expect(playground.scriptError).toBeHidden();

    await playground.waiting.getByRole("button", { name: "Calculate anyway" }).click();
    await page.clock.runFor(2000);
    await page.clock.fastForward(90_000);
    await expect(playground.stopCalculating).toBeVisible();
    await runs.letGo();
    await expect(playground.partNames).toHaveText(["plate"]);
    await expect(playground.waiting).toBeHidden();
  });

  test("gives its place at once to a new script", async ({ page, claude }) => {
    claude.willAnswer();
    const { playground, runs } = await comeBackTo(page, ENDLESS);
    await runs.letGo();
    await stopTime(page);
    await playground.replaceScript(SMALL);
    await page.clock.runFor(2000);
    await expect(playground.partNames).toHaveText(["a"]);
    await expect(playground.waiting).toBeHidden();
  });
});

test.describe("a change that takes too long", () => {
  let runs: Runs;

  test.beforeEach(async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    runs = await Runs.of(page, false);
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
    await runs.hold();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.clock.runFor(2000);
    await expect(playground.stopCalculating).toBeVisible();
    await page.clock.fastForward(60_000);
    await runs.letGo();
    await expect(playground.waiting).toBeHidden();
    await expect(playground.script).not.toContainText("slow =");
    await expect(playground.partNames).toHaveText(["plate"]);
  });

  test("leaves the clock of the next change alone while the scene of before comes back", async ({ page }) => {
    const playground = new Playground(page);
    await runs.hold();
    await page.getByRole("button", { name: "Undo" }).click();
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(SMALL);
    await page.clock.runFor(2000);
    await expect(playground.stopCalculating).toBeVisible();
    await page.clock.fastForward(60_000);
    await runs.letGo();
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

test.describe("a link whose scene never ends", () => {
  const write = (script: string) => ({ blocks: [{ tool: "write_script", input: { script } }] });

  test.beforeEach(async ({ page }) => {
    const playground = new Playground(page);
    await page.clock.install();
    await playground.appear(await linkTo(ENDLESS));
    await page.clock.runFor(1500);
    await expect(playground.stopCalculating).toBeVisible();
  });

  test("lets a message go, and gives way to what the model makes", async ({ page, claude }) => {
    claude.willAnswer(write(SMALL), say("A box."));
    const playground = new Playground(page);
    await playground.ask("This never ends, make it a box");
    await playground.giveKey();
    await expect.poll(() => claude.received.length).toBe(1);
    await stopTime(page);
    await expect(playground.script).toContainText("a = box(1, 1, 1)");
    await page.clock.runFor(1000);
    await expect(playground.partNames).toHaveText(["a"]);
    await page.clock.resume();
    await expect(playground.conversation).toContainText("A box.");
  });

  test("does not keep the person from stopping the model, whatever it waits for", async ({ page, claude }) => {
    claude.willAnswer({ blocks: [{ tool: "look", input: { view: "iso" } }] });
    const playground = new Playground(page);
    await playground.ask("What is this?");
    await playground.giveKey();
    await expect.poll(() => claude.received.length).toBe(1);
    await expect(playground.conversation).toContainText("Look");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
    await expect(playground.script).toHaveAttribute("contenteditable", "true");
    await expect(playground.stopCalculating).toBeVisible();
  });

  test("gives way to the script that a person writes over it", async ({ page, claude }) => {
    claude.willAnswer();
    const playground = new Playground(page);
    await stopTime(page);
    await playground.replaceScript(SMALL);
    await page.clock.runFor(1000);
    await expect(playground.partNames).toHaveText(["a"]);
    await expect(playground.waiting).toBeHidden();
  });
});

test("a model has the limit of time also when there is no scene before its own", async ({ page, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: ENDLESS } }] }, { blocks: [{ tool: "write_script", input: { script: SMALL } }] }, say("Fixed."));
  const playground = new Playground(page);
  await page.clock.install();
  await playground.appear(await linkTo("a = nope(1)\n"));
  await playground.ask("Fix it");
  await playground.giveKey();
  await expect(playground.script).toContainText("slow =");
  await page.clock.runFor(1500);
  await expect(playground.stopCalculating).toBeVisible();
  await page.clock.fastForward(20_000);
  await expect(playground.conversation).toContainText("Fixed.");
  expect(JSON.stringify(claude.received[1].body.messages.at(-1)!.content)).toContain("more than 20 seconds");
  await expect(playground.partNames).toHaveText(["a"]);
});

test("a check of an earlier scene says so", async ({ playground, page, claude }) => {
  const tool = (tool: string, input: Record<string, unknown>) => ({ blocks: [{ tool, input }] });
  claude.willAnswer(tool("write_script", { script: "a = box(2, 2, 2)\nc = box(2, 2, 2) | move(1, 0, 0)\n" }), tool("check", { part: "" }), tool("write_script", { script: "a = nope(1)\n" }), tool("check", { part: "" }), say("Done."));
  await playground.ask("Check it");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Done.");
  const told = [2, 4].map((at) => JSON.stringify(claude.received[at].body.messages.at(-1)!.content));
  expect(told[0]).not.toContain("earlier scene");
  expect(told[1]).toContain("This is an earlier scene");
  expect(told[1]).toContain("LINT");
});

test("the buttons of the view stay off the words on a small phone", async ({ page, claude }) => {
  claude.willAnswer();
  await page.setViewportSize({ width: 320, height: 568 });
  const playground = new Playground(page);
  await page.route("**/*.wasm", (route) => route.abort());
  await playground.appear("/");
  await expect(playground.waiting).toContainText("The engine could not be downloaded");
  const words = (await playground.waiting.boundingBox())!;
  for (const name of ["Frame all", "Perspective"]) {
    const button = (await page.getByRole("button", { name }).boundingBox())!;
    const isApart = button.x >= words.x + words.width || button.y + button.height <= words.y || button.y >= words.y + words.height;
    expect(isApart, name).toBe(true);
  }
});

test("the model reads that its script took too long, or that the person stopped it, and goes on", async ({ playground, page, claude }) => {
  const write = (script: string) => ({ blocks: [{ tool: "write_script", input: { script } }] });
  claude.willAnswer(write(ENDLESS), write(`${ENDLESS}a = box(1, 1, 1)\n`), write(ENDLESS.replace("slow", "slower")), write(SMALL), say("One box."));
  await page.clock.install();
  await playground.ask("Many spheres");
  await playground.giveKey();
  await expect(playground.stopCalculating).toBeVisible();
  await page.clock.fastForward(20_000);
  // The same slow line with one more after it needs no other 20 seconds.
  await expect.poll(() => claude.received.length).toBe(3);
  await page.clock.runFor(1500);
  await playground.stopCalculating.click();
  await expect(playground.conversation).toContainText("One box.");

  const told = claude.received.slice(1, 4).map(({ body }) => JSON.stringify(body.messages.at(-1)!.content));
  expect(told[0]).toContain("more than 20 seconds");
  expect(told[1]).toContain("more than 20 seconds");
  expect(told[2]).toContain("The person stopped it");
  await expect(playground.partNames).toHaveText(["a"]);
  await expect(playground.waiting).toBeHidden();
});

test.describe("a script of the model that was too slow", () => {
  const edit = (old_text: string, new_text: string) => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
  const told = (claude: FakeClaude) => claude.received.slice(1).map(({ body }) => JSON.stringify(body.messages.at(-1)!.content));
  /** Lets the limit of time pass while the engine is in the middle of a script. */
  const waitTooLong = async ({ page, stopCalculating }: Playground) => {
    await page.clock.runFor(1500);
    await expect(stopCalculating).toBeVisible();
    await page.clock.fastForward(20_000);
  };

  test("is calculated when the model writes it again in two halves", async ({ playground, page, claude }) => {
    const last = "plate = box(20, 20, 1)\n";
    const rest = `${sieve("_second", 0.31)}lid = box(20, 20, 1, at=(0, 0, 9))\n`;
    const write = (script: string) => ({ blocks: [{ tool: "write_script", input: { script } }] });
    claude.willAnswer({ ...write(HEAVY + rest), holdAfter: HEAVY }, write(HEAVY), edit(last, last + rest), say("Both."));
    await page.clock.install();
    await playground.ask("Two sieves");
    await playground.giveKey();
    await claude.held;
    await expect(playground.partNames).toHaveText(["plate"]);
    claude.resume();
    await expect(playground.script).toContainText("lid =");
    await waitTooLong(playground);
    await expect(playground.conversation).toContainText("Both.");

    expect(told(claude)[0]).toContain("more than 20 seconds");
    expect(told(claude)[1]).toContain("parts=1");
    expect(told(claude)[2]).toContain("parts=2");
    await expect(playground.partNames).toHaveText(["lid", "plate"]);
    await expect(playground.waiting).toBeHidden();
  });

  test("is calculated when the last line of an edit makes the first one quick", async ({ page, claude }) => {
    claude.willAnswer({ ...edit("copies = 1\n", "copies = 20\nholes = 2\n"), holdAfter: "copies = 20\n" }, say("Two holes in each."));
    const playground = new Playground(page);
    await page.clock.install();
    const rows = "_rows = [box(20, 20, 1) | cut(cyl(0.3 + k*0.001, 3, segs=96), at=[(i % 20 - 9.5, i // 20 - 9.5, 0) for i in range(holes)]) for k in range(copies)]\n";
    await playground.appear(await linkTo(`holes = 400\ncopies = 1\n${rows}plate = box(20, 20, 1)\n`));
    await expect(playground.partNames).toHaveText(["plate"]);
    await playground.ask("Twenty of them");
    await playground.giveKey();
    await claude.held;
    await waitTooLong(playground);
    await expect(playground.stopCalculating).toBeHidden();
    claude.resume();
    await expect(playground.conversation).toContainText("Two holes in each.");

    expect(told(claude)[0]).toContain("parts=1");
    await expect(playground.waiting).toBeHidden();
  });
});

test("an engine that breaks says so, and the next script gets a new one", async () => {
  // With little memory the real engine breaks on a scene that is large, and not huge.
  const browser = await chromium.launch({ channel: "chromium", args: ["--js-flags=--wasm-max-mem-pages=600"] });
  const page = await browser.newPage({ baseURL: "http://localhost:4174" });
  await openScript(page.context());
  const playground = new Playground(page);
  await playground.appear(await linkTo("balls = [sphere(5 + k*0.01, segs=200) | move(k * 12, 0, 0) for k in range(60)]\n"));
  await expect(playground.scriptError).toContainText("This script needs more memory than the page has");
  await expect(playground.waiting).toBeHidden();
  await playground.replaceScript(SMALL);
  await expect(playground.partNames).toHaveText(["a"]);
  await browser.close();
});
