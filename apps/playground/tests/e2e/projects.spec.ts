import type { BrowserContext, Page } from "@playwright/test";
import { expect, Playground, test } from "./playground.ts";

const STOOL = "stool = cyl(150, 20)\n";

class Projects {
  readonly #page: Page;
  constructor(page: Page) {
    this.#page = page;
  }
  get button() {
    return this.#page.getByRole("button", { name: /^Projects: / });
  }
  get list() {
    return this.#page.getByRole("dialog", { name: "Projects" });
  }
  get names() {
    return this.list.getByRole("listitem").getByRole("textbox", { name: "Name" });
  }
  card(name: string) {
    return this.list.getByRole("listitem", { name, exact: true });
  }
  async open(): Promise<void> {
    await this.button.click();
    await this.list.getByRole("button", { name: "New project" }).waitFor();
  }
  async expectNames(...names: string[]): Promise<void> {
    await expect(this.names).toHaveCount(names.length);
    for (const [i, name] of names.entries()) await expect(this.names.nth(i)).toHaveValue(name);
  }
}

/** Another tab of the same person. */
async function tab(context: BrowserContext, address = "/"): Promise<{ page: Page; playground: Playground; projects: Projects }> {
  const page = await context.newPage();
  const playground = new Playground(page);
  await page.goto(address);
  await playground.parts.first().waitFor();
  return { page, playground, projects: new Projects(page) };
}

async function make(playground: Playground, script: string, ...parts: string[]): Promise<void> {
  await playground.replaceScript(script);
  await expect(playground.partNames).toHaveText(parts);
}

test("a scene is still there after a reload, and after the browser was closed", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await page.reload();
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.close();
  const next = await tab(context);
  await expect(next.playground.partNames).toHaveText(["stool"]);
  await expect(next.playground.script).toContainText("stool = cyl(150, 20)");
});

test("the last word is kept, also when the tab closes right after it", async ({ playground, page, context }) => {
  await playground.replaceScript(STOOL);
  await page.close();
  const next = await tab(context);
  await expect(next.playground.partNames).toHaveText(["stool"]);
});

test("the last word is kept when the page goes away before the disk has it", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  // From here on nothing gets to the disk.
  await page.evaluate(() => {
    IDBDatabase.prototype.transaction = () => ({ objectStore: () => ({ put: () => ({}) }), commit() {} }) as unknown as IDBTransaction;
  });
  await playground.replaceScript("table = box(900, 600, 30)\n");
  await page.reload();
  await expect(playground.partNames).toHaveText(["table"]);
  // The disk has it now, and nothing is left beside it.
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("alchemesh.left")))).toEqual([]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["table"]);
});

test("Escape right after the list was asked for closes it, however slow the disk is", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  // The list has everything when the test says so.
  await page.evaluate(() => {
    const { getAll } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.getAll = function (...input) {
      const request = getAll.apply(this, input);
      const { transaction } = this;
      let told: (() => void) | null = null;
      Object.defineProperty(transaction, "oncomplete", { set: (then) => (told = then) });
      request.addEventListener("success", () => Object.assign(window, { answer: () => told!() }));
      return request;
    };
  });
  const list = page.getByRole("dialog", { name: "Projects" });
  await page.keyboard.press("ControlOrMeta+O");
  await page.waitForFunction(() => "answer" in window);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  const answer = () => page.evaluate(() => {
    (window as unknown as { answer: () => void }).answer();
    Reflect.deleteProperty(window, "answer");
  });
  await answer();
  await page.waitForTimeout(300);
  await expect(list).toBeHidden();
  // The next time it has everything again.
  await page.keyboard.press("ControlOrMeta+O");
  await page.waitForFunction(() => "answer" in window);
  await answer();
  await expect(list.getByRole("button", { name: "Open", exact: true })).toHaveCount(1);
});

test("what does not work yet is kept too", async ({ playground, page }) => {
  await playground.replaceScript(`${STOOL}leg = cyl(`);
  await expect(playground.scriptError).toBeVisible();
  await page.reload();
  await expect(playground.script).toContainText("leg = cyl(");
  await expect(playground.scriptError).toBeVisible();
});

test("two tabs work on two scenes, and neither takes the place of the other", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  const other = await tab(context);
  await expect(other.playground.partNames).not.toHaveText(["stool"]);
  await make(other.playground, "table = box(900, 600, 30)\n", "table");
  await make(playground, `${STOOL}leg = cyl(20, 400)\n`, "leg", "stool");
  await other.page.reload();
  await expect(other.playground.partNames).toHaveText(["table"]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["leg", "stool"]);

  const projects = new Projects(page);
  await projects.open();
  await expect(projects.names).toHaveCount(2);
  await expect(projects.list.getByRole("button", { name: "In another tab" })).toBeDisabled();
});

test("a new scene, a copy, and back to the first one, each with its picture", async ({ playground, page }) => {
  const projects = new Projects(page);
  await make(playground, STOOL, "stool");
  await projects.open();
  await projects.names.first().fill("Bar stool");
  await projects.names.first().press("Enter");
  await expect(projects.card("Bar stool").locator("img")).toBeVisible();

  await projects.list.getByRole("button", { name: "New project" }).click();
  await expect(projects.list).toBeHidden();
  await expect(playground.script).toHaveText("");
  await expect(playground.parts).toHaveCount(0);
  await make(playground, "table = box(900, 600, 30)\n", "table");
  // Undo stays inside a project.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.script).not.toContainText("stool");
  await make(playground, "table = box(900, 600, 30)\n", "table");

  await projects.open();
  await projects.expectNames("Untitled", "Bar stool");
  await projects.card("Bar stool").getByRole("button", { name: "Duplicate" }).click();
  await projects.expectNames("Bar stool copy", "Untitled", "Bar stool");
  await projects.card("Bar stool").getByRole("button", { name: "Open" }).click();
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["stool"]);
});

test("a deleted project comes back with Undo, and the open one can go too", async ({ playground, page }) => {
  const projects = new Projects(page);
  await make(playground, STOOL, "stool");
  await projects.open();
  await projects.list.getByRole("button", { name: "New project" }).click();
  await make(playground, "table = box(900, 600, 30)\n", "table");
  await projects.open();
  await projects.names.nth(1).fill("Stool");
  await projects.names.nth(1).press("Enter");

  await projects.card("Stool").getByRole("button", { name: "Delete" }).click();
  await projects.list.getByRole("button", { name: "Undo" }).click();
  await projects.expectNames("Untitled", "Stool");
  await projects.card("Untitled").getByRole("button", { name: "Delete" }).click();
  await page.keyboard.press("Escape");
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["stool"]);
  await projects.open();
  await projects.expectNames("Stool");
});

test("the link of someone else does not touch the work of before, and becomes a project when it changes", async ({ playground, page, context }) => {
  await make(playground, "theirs = box(10, 10, 10)\n", "theirs");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/#s=/);
  const link = page.url();
  const me = await (await context.browser()!.newContext()).newPage();
  const [mine, projects] = [new Playground(me), new Projects(me)];
  await me.goto(new URL("/", link).href);
  await mine.parts.first().waitFor();
  await make(mine, STOOL, "stool");
  await me.goto("about:blank");
  await me.goto(link);
  await expect(mine.partNames).toHaveText(["theirs"]);
  await projects.open();
  await projects.expectNames("Desk lamp");
  await me.keyboard.press("Escape");

  await make(mine, "theirs = box(20, 20, 20)\n", "theirs");
  // The link still has the scene of before, so it does not stay in the address.
  await expect(me).toHaveURL(/\/$/);
  await me.reload();
  await expect(mine.partNames).toHaveText(["theirs"]);
  await expect(mine.script).toContainText("20, 20, 20");
  await projects.open();
  await projects.expectNames("Untitled", "Desk lamp");
  await me.context().close();
});

test("the first message gives the project its name", async ({ playground, page, claude }) => {
  const projects = new Projects(page);
  claude.willAnswer({ blocks: [{ text: "Here." }] });
  await playground.ask("A garden chair with slats, and a cushion for the winter");
  await playground.giveKey();
  await expect(playground.send).toBeVisible();
  await make(playground, STOOL, "stool");
  await projects.open();
  await projects.expectNames("A garden chair with slats, and a cushion");
  expect(claude.received.length).toBeGreaterThan(0);
});

test.describe("when the browser cannot keep anything", () => {
  const broken: [string, () => void][] = [
    ["it has no database", () => Object.defineProperty(window, "indexedDB", { value: undefined })],
    ["it refuses", () => (IDBFactory.prototype.open = () => { throw new DOMException("no", "SecurityError"); })],
    ["it never answers", () => (IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest)],
  ];
  for (const [how, breakIt] of broken) {
    test(`${how}: the page works as before, without projects`, async ({ context }) => {
      await context.addInitScript(breakIt);
      const { playground, projects } = await tab(context);
      await make(playground, STOOL, "stool");
      await expect(projects.button).toBeHidden();
    });
  }

  test("a full disk is said once, the work goes on, and the next change that fits is kept", async ({ context }) => {
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if ((window as unknown as { hasSpace?: true }).hasSpace) return put.apply(this, args);
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    const { page, playground } = await tab(context);
    await make(playground, STOOL, "stool");
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("Not saved: no space left");
    await page.evaluate(() => Object.assign(window, { hasSpace: true }));
    await make(playground, `${STOOL}leg = cyl(20, 400)\n`, "leg", "stool");
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("");
    await page.reload();
    await expect(playground.partNames).toHaveText(["leg", "stool"]);
  });

  test("a later version of the page has the projects: this one leaves them alone and says that it keeps nothing", async ({ playground, page, context }) => {
    await make(playground, STOOL, "stool");
    await page.evaluate(() => new Promise((resolve) => (indexedDB.open("alchemesh", 99).onsuccess = resolve)));
    await page.reload();
    await playground.parts.first().waitFor();
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("Not saved: reload the page");
    await context.close();
  });
});

test("a reload in the middle of an answer comes back to a scene that worked", async ({ playground, page, claude }) => {
  await make(playground, STOOL, "stool");
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: "table = box(900, 600, 30)\nleg = cyl(20, 400)\n" } }], holdAfter: "table = box(900, 600, 30)\n" });
  await playground.ask("Now a table");
  await playground.giveKey();
  await claude.held;
  await expect(playground.partNames).toHaveText(["table"]);
  await page.reload();
  claude.hangUp();
  await expect(playground.partNames).toHaveText(["stool"]);

  // Who stops it has seen what it made, and keeps that.
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: "table = box(900, 600, 30)\nleg = cyl(20, 400)\n" } }], holdAfter: "table = box(900, 600, 30)\n" });
  await playground.ask("Now a table");
  await playground.giveKey();
  await claude.held;
  await expect(playground.partNames).toHaveText(["table"]);
  await playground.stop.click();
  await expect(playground.stop).toBeHidden();
  await page.reload();
  claude.hangUp();
  await expect(playground.partNames).toHaveText(["table"]);
});
