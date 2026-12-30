import type { BrowserContext, Page } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { drop, emptyIn, filesOnDisk, LOGO, squares } from "./dropping.ts";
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
      if (this.name !== "projects") return request;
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

/** What the browser has on its disk, whatever a page shows. */
const kept = (page: Page): Promise<{ name: string; script: string }[]> =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.open("alchemesh").onsuccess = ({ target }) => {
          const { result } = target as IDBOpenDBRequest;
          result.transaction("projects").objectStore("projects").getAll().onsuccess = ({ target }) => {
            result.close();
            resolve((target as IDBRequest).result);
          };
        };
      }),
  );

const CHAIR = "chair = box(10, 10, 10)\n";
const WORK = `${CHAIR}hour = box(1, 1, 1, at=(20, 0, 0))\n`;

for (const [width, height] of [[1280, 800], [390, 844]])
  test(`at ${width} by ${height} each project has its picture over its name, whole and in the list`, async ({ playground, page }) => {
    await make(playground, CHAIR, "chair");
    await page.setViewportSize({ width, height });
    const projects = new Projects(page);
    await projects.open();
    await projects.names.first().fill("Headphone stand");
    await projects.names.first().press("Enter");
    const card = projects.card("Headphone stand");
    const [list, tile, picture, name] = await Promise.all([projects.list, card, card.getByRole("button", { name: "Open" }), card.getByRole("textbox", { name: "Name" })].map(async (one) => (await one.boundingBox())!));
    expect(picture.x).toBeCloseTo(tile.x, 0);
    expect(name.x).toBeCloseTo(picture.x, 0);
    expect(picture.x + picture.width).toBeLessThanOrEqual(list.x + list.width - 16);
    expect(await card.getByRole("textbox", { name: "Name" }).evaluate((field) => field.scrollWidth - field.clientWidth)).toBe(0);
    for (const button of ["Duplicate", "Delete"]) {
      const { x, width: wide } = (await card.getByRole("button", { name: button }).boundingBox())!;
      expect(x).toBeGreaterThanOrEqual(tile.x);
      expect(x + wide).toBeLessThanOrEqual(tile.x + tile.width + 1);
    }
  });

test.describe("two tabs and one project", () => {
  /** The first tab works on something else, with its list open. The second one opened "Chair" since, and wrote in it. */
  async function elsewhere(playground: Playground, page: Page, context: BrowserContext) {
    const projects = new Projects(page);
    await make(playground, CHAIR, "chair");
    await projects.open();
    await projects.names.first().fill("Chair");
    await projects.names.first().press("Enter");
    await projects.list.getByRole("button", { name: "New project" }).click();
    await make(playground, STOOL, "stool");
    await projects.open();
    const other = await tab(context);
    await other.projects.open();
    await other.projects.card("Chair").getByRole("button", { name: "Open" }).click();
    await expect(other.playground.partNames).toHaveText(["chair"]);
    await make(other.playground, WORK, "chair", "hour");
    await expect.poll(async () => (await kept(other.page)).map(({ script }) => script)).toContain(WORK);
    return { projects, other };
  }

  test("a new name from a list that was open for a while is only a new name", async ({ playground, page, context }) => {
    const { projects, other } = await elsewhere(playground, page, context);
    await other.page.close();
    await projects.card("Chair").getByRole("textbox", { name: "Name" }).fill("Garden chair");
    await projects.card("Chair").getByRole("textbox", { name: "Name" }).press("Enter");
    await expect.poll(async () => (await kept(page)).find(({ name }) => name === "Garden chair")?.script).toBe(WORK);
  });

  test("a delete from such a list brings back all of it with Undo", async ({ playground, page, context }) => {
    const { projects, other } = await elsewhere(playground, page, context);
    await other.page.close();
    await projects.card("Chair").getByRole("button", { name: "Delete" }).click();
    await expect.poll(async () => (await kept(page)).length).toBe(1);
    await projects.list.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await kept(page)).find(({ name }) => name === "Chair")?.script).toBe(WORK);
  });

  test("a delete right after the other tab closed waits for the browser to give the project back", async ({ playground, page, context }) => {
    const { projects, other } = await elsewhere(playground, page, context);
    await other.page.close();
    // The browser can take a moment to give the lock back. Here it takes 300 ms after the click.
    await page.evaluate(async () => {
      const id = await new Promise<string>((resolve) => {
        indexedDB.open("alchemesh").onsuccess = ({ target }) => {
          const { result } = target as IDBOpenDBRequest;
          result.transaction("projects").objectStore("projects").getAll().onsuccess = ({ target }) => {
            result.close();
            resolve((target as IDBRequest<{ id: string; name: string }[]>).result.find(({ name }) => name === "Chair")!.id);
          };
        };
      });
      await new Promise<void>((held) => {
        void navigator.locks.request(`alchemesh.project.${id}`, () => {
          held();
          return new Promise((release) => document.addEventListener("click", () => setTimeout(release, 300), { capture: true, once: true }));
        });
      });
    });
    await projects.card("Chair").getByRole("button", { name: "Delete" }).click();
    await expect(projects.list.getByRole("button", { name: "Undo" })).toBeVisible();
    expect((await kept(page)).map(({ name }) => name)).toEqual(["Untitled"]);
  });

  test("a project that another tab works on is not deleted from such a list", async ({ playground, page, context }) => {
    const { projects } = await elsewhere(playground, page, context);
    await projects.card("Chair").getByRole("button", { name: "Delete" }).click();
    await expect(projects.card("Chair").getByRole("button", { name: "In another tab" })).toBeDisabled();
    expect((await kept(page)).map(({ name }) => name).toSorted()).toEqual(["Chair", "Untitled"]);
  });

  /** Both have the same scene open. WebKit takes the lock from a page that it keeps for the back button, and stealing it does the same here. */
  async function together(playground: Playground, page: Page, context: BrowserContext) {
    await make(playground, CHAIR, "chair");
    await expect.poll(async () => (await kept(page)).length).toBe(1);
    const other = await tab(context);
    await other.page.evaluate(async () => {
      const { held } = await navigator.locks.query();
      await navigator.locks.request(held!.find(({ name }) => name!.startsWith("alchemesh.project."))!.name!, { steal: true }, () => {});
    });
    await other.projects.open();
    await other.projects.list.getByRole("button", { name: "Open", exact: true }).click();
    await expect(other.playground.partNames).toHaveText(["chair"]);
    return other;
  }

  /** And the other one has worked in it since. */
  async function withoutLock(playground: Playground, page: Page, context: BrowserContext) {
    const other = await together(playground, page, context);
    await make(other.playground, WORK, "chair", "hour");
    await expect.poll(async () => (await kept(page)).map(({ script }) => script)).toEqual([WORK]);
    return other;
  }

  test("a page that comes back shows what was done in the meantime", async ({ playground, page, context }) => {
    const other = await withoutLock(playground, page, context);
    await other.page.close();
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect(playground.partNames).toHaveText(["chair", "hour"]);
    await make(playground, `${WORK}leg = cyl(2, 5, at=(40, 0, 0))\n`, "chair", "hour", "leg");
    await expect.poll(async () => (await kept(page)).length).toBe(1);
  });

  test("a page that did not hear of it keeps its own work beside it, and says so", async ({ playground, page, context }) => {
    const other = await withoutLock(playground, page, context);
    const mine = `${CHAIR}leg = cyl(2, 5, at=(40, 0, 0))\n`;
    await make(playground, mine, "chair", "leg");
    await expect(playground.notices).toContainText("Another tab changed this project. What you have here is now “Desk lamp copy”.");
    await expect.poll(async () => (await kept(page)).map(({ script }) => script).toSorted()).toEqual([WORK, mine].toSorted());
    await page.reload();
    await expect(playground.partNames).toHaveText(["chair", "leg"]);
    await other.page.reload();
    await expect(other.playground.partNames).toHaveText(["chair", "hour"]);
  });

  test("such a page only gives a new name first, and the other work still stays", async ({ playground, page, context }) => {
    const other = await withoutLock(playground, page, context);
    const projects = new Projects(page);
    await projects.open();
    await projects.names.first().fill("Garden");
    await projects.names.first().press("Enter");
    await expect.poll(() => kept(page)).toEqual([expect.objectContaining({ name: "Garden", script: WORK })]);
    await page.keyboard.press("Escape");
    const mine = `${CHAIR}leg = cyl(2, 5, at=(40, 0, 0))\n`;
    await make(playground, mine, "chair", "leg");
    await expect.poll(async () => (await kept(page)).map(({ script }) => script).toSorted()).toEqual([WORK, mine].toSorted());
    await Promise.all([page.reload(), other.page.reload()]);
    await expect(playground.partNames).toHaveText(["chair", "leg"]);
    await expect(other.playground.partNames).toHaveText(["chair", "hour"]);
  });

  const MINE = `${CHAIR}leg = cyl(2, 5, at=(40, 0, 0))\n`;
  const LATER = `${WORK}hand = box(1, 1, 1, at=(60, 0, 0))\n`;
  /** The disk takes nothing from this page from now on. */
  const refuse = (page: Page) =>
    page.evaluate(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
  /** The page goes away with something that the disk refused. */
  async function goAwayWith(script: string, { page, playground }: { page: Page; playground: Playground }, ...parts: string[]) {
    await refuse(page);
    await make(playground, script, ...parts);
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("Not saved: no space left");
    await page.goto("about:blank");
  }

  test("what one tab could not save is there later, also when the other one saves after it", async ({ playground, page, context }) => {
    const other = await together(playground, page, context);
    await goAwayWith(MINE, { page, playground }, "chair", "leg");
    await make(other.playground, LATER, "chair", "hand", "hour");
    await expect.poll(async () => (await kept(other.page)).map(({ script }) => script)).toEqual([LATER]);
    await other.page.close();
    const next = await tab(context);
    await expect.poll(async () => (await kept(next.page)).map(({ script }) => script).toSorted()).toEqual([LATER, MINE].toSorted());
    await next.page.reload();
    await next.playground.parts.first().waitFor();
    expect(await kept(next.page)).toHaveLength(2);
  });

  test("two tabs that could save nothing both have their work later", async ({ playground, page, context }) => {
    const other = await together(playground, page, context);
    await goAwayWith(MINE, { page, playground }, "chair", "leg");
    await goAwayWith(LATER, other, "chair", "hand", "hour");
    const next = await tab(context);
    await expect.poll(async () => (await kept(next.page)).map(({ script }) => script).toSorted()).toEqual([LATER, MINE].toSorted());
  });

  test("a delete after that is a delete", async ({ playground, page, context }) => {
    const other = await together(playground, page, context);
    await goAwayWith(MINE, { page, playground }, "chair", "leg");
    await other.projects.open();
    await other.projects.list.getByRole("button", { name: "Delete" }).click();
    await expect.poll(async () => (await kept(other.page)).length).toBe(0);
    await other.page.close();
    const next = await tab(context);
    await next.projects.open();
    await next.projects.expectNames();
    expect(await kept(next.page)).toEqual([]);
  });
});

test("projects of an earlier page, and what it left beside them, are still there", async ({ playground, page, context }) => {
  await expect(playground.parts.first()).toBeVisible();
  const early = (id: string, script: string, changed: number) => ({ id, name: id, isNamed: true, script, engine: "0.1.0", changed, room: null });
  await page.evaluate(
    ({ projects, left }) =>
      new Promise<void>((resolve) => {
        for (const [key, text] of Object.entries(left)) localStorage.setItem(`alchemesh.left.${key}`, text);
        indexedDB.open("alchemesh").onsuccess = ({ target }) => {
          const { result } = target as IDBOpenDBRequest;
          const transaction = result.transaction("projects", "readwrite");
          for (const project of projects) transaction.objectStore("projects").put(project);
          transaction.oncomplete = () => resolve();
        };
      }),
    {
      projects: [early("one", CHAIR, 1), early("two", STOOL, 2)],
      // One that nobody can read, a change that the disk did not get, one that is older than what the disk has, and a project that it never had.
      left: { broken: "{", one: JSON.stringify(early("one", WORK, 5)), two: JSON.stringify(early("two", CHAIR, 1)), three: JSON.stringify(early("three", "lamp = cyl(1, 2)\n", 6)) },
    },
  );
  const next = await tab(context);
  const scripts = async () => Object.fromEntries((await kept(next.page)).map(({ name, script }) => [name, script]));
  await expect.poll(scripts).toEqual({ one: WORK, two: STOOL, "two copy": CHAIR, three: "lamp = cyl(1, 2)\n" });

  await next.projects.open();
  await next.projects.card("two").getByRole("button", { name: "Open" }).click();
  await expect(next.playground.partNames).toHaveText(["stool"]);
  await make(next.playground, `${STOOL}leg = cyl(20, 400)\n`, "leg", "stool");
  await make(next.playground, `${STOOL}leg = cyl(20, 500)\n`, "leg", "stool");
  await next.page.reload();
  await expect(next.playground.partNames).toHaveText(["leg", "stool"]);
  await expect.poll(scripts).toEqual({ one: WORK, two: `${STOOL}leg = cyl(20, 500)\n`, "two copy": CHAIR, three: "lamp = cyl(1, 2)\n" });
  expect((await kept(next.page)).every((project) => Number.isInteger((project as unknown as { version: number }).version))).toBe(true);
});

test.describe("what the disk refused", () => {
  test("the browser closes the database, the work goes on, and the next page has it", async ({ context }) => {
    await context.addInitScript(() => {
      const { open } = IDBFactory.prototype;
      IDBFactory.prototype.open = function (...input: Parameters<typeof open>) {
        const request = open.apply(this, input);
        request.addEventListener("success", () => Object.assign(window, { closeDatabase: () => request.result.close() }));
        return request;
      };
    });
    const { page, playground } = await tab(context);
    await make(playground, CHAIR, "chair");
    await page.evaluate(() => (window as unknown as { closeDatabase: () => void }).closeDatabase());
    await make(playground, WORK, "chair", "hour");
    await page.reload();
    await expect(playground.partNames).toHaveText(["chair", "hour"]);
  });

  test("a scene that did not fit is there after another project was open, once there is space", async ({ context }) => {
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (sessionStorage.getItem("isFull")) throw new DOMException("full", "QuotaExceededError");
        return put.apply(this, args);
      };
    });
    const { page, playground, projects } = await tab(context);
    await make(playground, CHAIR, "chair");
    await page.evaluate(() => sessionStorage.setItem("isFull", "yes"));
    await make(playground, WORK, "chair", "hour");
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("Not saved: no space left");
    await page.evaluate(() => sessionStorage.removeItem("isFull"));
    await projects.open();
    await projects.list.getByRole("button", { name: "New project" }).click();
    await expect(playground.script).toHaveText("");
    await projects.open();
    await projects.card("Desk lamp").getByRole("button", { name: "Open" }).click();
    await expect(playground.partNames).toHaveText(["chair", "hour"]);
  });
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

test("what a demo made has its picture, although it still talked after its last change", async ({ playground, page, context }) => {
  test.setTimeout(120_000);
  await page.goto("/?demo=bearing-holder");
  await expect(playground.stop).toBeVisible();
  await expect(playground.parts).toHaveCount(4, { timeout: 60_000 });
  await expect(playground.send).toBeVisible({ timeout: 60_000 });
  // Nobody opens the list here, because that takes a picture too.
  await page.waitForTimeout(4000);
  await page.close();
  const next = await tab(context, await toLink("cup = cyl(80, 40)\n", "/"));
  await next.projects.open();
  await expect(next.projects.list.locator("img")).toHaveCount(1);
});

test("a project gets its picture after a reload that came before it", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  await page.reload();
  await expect(playground.partNames).toHaveText(["stool"]);
  const projects = new Projects(page);
  await projects.open();
  await expect(projects.list.getByRole("listitem").locator("img")).toBeVisible();
});

test("a scene that lost its image keeps the picture from before", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  await drop(page, { name: "squares.png", body: squares() });
  await expect(playground.script).toContainText('texture="squares.png"');
  await expect.poll(() => filesOnDisk(page)).toEqual(["squares.png"]);
  const projects = new Projects(page);
  /** What is in it, dot by dot. The page may not fetch its own pictures. */
  const picture = () =>
    projects.list.getByRole("listitem").locator("img").evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
      canvas.getContext("2d")!.drawImage(image, 0, 0);
      return canvas.toDataURL();
    });
  await projects.open();
  const before = await picture();
  await page.evaluate(() => new Promise<void>((done) => {
    const opening = indexedDB.open("alchemesh.files");
    opening.onsuccess = () => {
      const work = opening.result.transaction("files", "readwrite");
      work.objectStore("files").clear();
      work.oncomplete = () => (opening.result.close(), done());
    };
  }));
  await page.reload();
  await expect(page.getByRole("button", { name: /does not have squares.png/ })).toBeVisible();
  // The page would have taken one by itself.
  await page.waitForTimeout(3000);
  await projects.open();
  expect(await picture()).toBe(before);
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

/** A plate of 100 by `depth`, always under the same name. */
const logo = (depth: number) => ({ name: "logo.svg", body: `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="${depth}mm" viewBox="0 0 100 ${depth}"><path d="M0 0H100V${depth}H0Z"/></svg>` });

/** Two projects, "Wide" and "Narrow". Each one got a file of its own, and both files are called logo.svg. */
async function twoLogos(playground: Playground, page: Page): Promise<Projects> {
  const projects = new Projects(page);
  for (const [name, depth] of [["Wide", 80], ["Narrow", 20]] as const) {
    await projects.open();
    await projects.list.getByRole("button", { name: "New project" }).click();
    await expect(playground.script).toHaveText("");
    await emptyIn(playground, "mm");
    await drop(page, logo(depth));
    await expect(playground.partNames).toHaveText(["logo"]);
    await projects.open();
    await projects.names.first().fill(name);
    await projects.names.first().press("Enter");
    await page.keyboard.press("Escape");
    await expect(projects.list).toBeHidden();
  }
  return projects;
}

async function expectLogo(playground: Playground, depth: number): Promise<void> {
  await expect(playground.partNames).toHaveText(["logo"]);
  await playground.parts.getByRole("button", { name: "logo", exact: true }).click();
  await expect(playground.properties).toContainText(`100 × ${depth} × 1`);
  await expect(playground.scriptError).toBeHidden();
}

async function go(projects: Projects, name: string): Promise<void> {
  await projects.open();
  await projects.card(name).getByRole("button", { name: "Open" }).click();
  await expect(projects.list).toBeHidden();
}

test("each project comes back with its own files, also when they have the same name", async ({ playground, page }) => {
  const projects = await twoLogos(playground, page);
  await go(projects, "Wide");
  await expectLogo(playground, 80);
  await go(projects, "Narrow");
  await expectLogo(playground, 20);

  // The other file of that name is still not this one, and Undo and Redo know both.
  await go(projects, "Wide");
  await expectLogo(playground, 80);
  await drop(page, logo(50));
  await expect(playground.script).toContainText('load("logo-2.svg")');
  await expect(playground.partNames).toHaveText(["logo", "logo_2"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expectLogo(playground, 80);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(playground.partNames).toHaveText(["logo", "logo_2"]);
  await expect(playground.scriptError).toBeHidden();
  await go(projects, "Narrow");
  await expectLogo(playground, 20);
});

test("a copy of a project has its files, and a deleted one gets them back with Undo", async ({ playground, page }) => {
  const projects = await twoLogos(playground, page);
  await projects.open();
  for (const name of ["Narrow", "Wide"]) await projects.card(name).getByRole("button", { name: "Duplicate" }).click();
  await projects.card("Wide copy").waitFor();
  await projects.card("Wide").getByRole("button", { name: "Delete" }).click();
  await projects.list.getByRole("button", { name: "Undo" }).click();
  await projects.card("Wide").getByRole("button", { name: "Open" }).click();
  await expectLogo(playground, 80);
  await go(projects, "Wide copy");
  await expectLogo(playground, 80);
  await go(projects, "Narrow copy");
  await expectLogo(playground, 20);
});

test("the files of each project are still there after a reload, and after the browser was closed", async ({ playground, page, context }) => {
  await twoLogos(playground, page);
  await page.reload();
  await expectLogo(playground, 20);
  await page.close();

  const next = await tab(context);
  await expectLogo(next.playground, 20);
  await go(next.projects, "Wide");
  await expectLogo(next.playground, 80);
  // One more, and a part that is made by hand after it.
  await drop(next.page, logo(50));
  await expect(next.playground.partNames).toHaveText(["logo", "logo_2"]);
  await next.page.reload();
  await expect(next.playground.partNames).toHaveText(["logo", "logo_2"]);
  await expect(next.playground.scriptError).toBeHidden();
  // The page before this one opens the projects with this number, and fails with a higher one.
  await next.page.evaluate(() => new Promise((resolve, reject) => Object.assign(indexedDB.open("alchemesh", 1), { onsuccess: resolve, onerror: reject })));
});

test("a file that a link asks for is asked for once, and stays after a reload", async ({ playground, page, context }) => {
  const link = await toLink('logo = load("logo.svg")\nbadge = load("badge.svg") | move(0, 200, 0)\n', "/");
  await playground.appear(link);
  await expect(playground.scriptError).toContainText("This page does not have logo.svg");
  // Who only looks keeps nothing.
  expect(await filesOnDisk(page)).toEqual([]);

  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.scriptError).toContainText("This page does not have badge.svg");
  await page.reload();
  await expect(playground.scriptError).toContainText("This page does not have badge.svg");
  await drop(page, { name: "badge.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["badge", "logo"]);
  // It was no change of the script, so there is nothing to take back.
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();

  await page.reload();
  await expect(playground.partNames).toHaveText(["badge", "logo"]);
  await expect(playground.scriptError).toBeHidden();
  await page.close();
  // The same link, on another day.
  const next = await tab(context, link);
  await expect(next.playground.partNames).toHaveText(["badge", "logo"]);
  await next.projects.open();
  await next.projects.expectNames("Untitled");
});

test("a file that a link asked for is there in a second tab with the same link, while the first one is open", async ({ playground, page, context }) => {
  const link = await toLink('logo = load("logo.svg")\n', "/");
  const expectSize = async ({ page, partNames, properties, parts }: Playground, size: string) => {
    await expect(partNames).toHaveText(["logo"]);
    await parts.getByRole("button", { name: "logo", exact: true }).click();
    await expect(properties, page.url()).toContainText(size);
  };
  await playground.appear(link);
  await expect(playground.scriptError).toContainText("This page does not have logo.svg");
  await drop(page, { name: "logo.svg", body: LOGO });
  await expectSize(playground, "80 × 40 × 1 m");
  await expect.poll(() => filesOnDisk(page)).toEqual(["logo.svg"]);

  const other = await context.newPage();
  const second = new Playground(other);
  await second.appear(link);
  await expectSize(second, "80 × 40 × 1 m");
  // Who only looks keeps nothing, so there is still one project, and it is the one of the first tab.
  const projects = new Projects(other);
  await projects.open();
  await projects.expectNames("Untitled");
  await other.keyboard.press("Escape");
  expect(await filesOnDisk(other)).toEqual(["logo.svg"]);

  // What the second one changes is a scene of its own, with its file.
  await second.replaceScript('logo = load("logo.svg") | scale(0.5)\n');
  await expectSize(second, "40 × 20 × 0.5 m");
  await expect.poll(() => filesOnDisk(other)).toEqual(["logo.svg", "logo.svg"]);
  await other.reload();
  await expectSize(second, "40 × 20 × 0.5 m");
  await page.reload();
  await expectSize(playground, "80 × 40 × 1 m");
});

test("a second tab gets a copy with the files, and takes none from the first", async ({ playground, page, context }) => {
  await twoLogos(playground, page);
  await expect.poll(() => filesOnDisk(page)).toHaveLength(2);
  const second = await tab(context);
  await go(second.projects, "Wide");
  await expectLogo(second.playground, 80);
  // The first tab goes on with "Narrow", which the second one cannot open.
  await page.reload();
  await expectLogo(playground, 20);
});

test("on the disk, a copy has files of its own, and a deleted project leaves none", async ({ playground, page, context }) => {
  const projects = await twoLogos(playground, page);
  await projects.open();
  await projects.card("Wide").getByRole("button", { name: "Duplicate" }).click();
  await projects.card("Wide copy").waitFor();
  await projects.card("Wide").getByRole("button", { name: "Delete" }).click();
  await projects.list.getByRole("button", { name: "Undo" }).click();
  await projects.card("Wide").waitFor();
  await page.close();

  const next = await tab(context);
  for (const name of ["Wide copy", "Wide"]) {
    await go(next.projects, name);
    await expectLogo(next.playground, 80);
  }
  await next.projects.open();
  expect(await filesOnDisk(next.page)).toHaveLength(3);
  for (const name of ["Wide", "Wide copy", "Narrow"]) await next.projects.card(name).getByRole("button", { name: "Delete" }).click();
  await expect(next.projects.list.getByRole("button", { name: "Undo" })).toHaveCount(3);
  await expect.poll(() => filesOnDisk(next.page)).toEqual([]);
});

test("a file that neither the script nor a version names any more leaves the disk when the project opens again", async ({ playground, page }) => {
  await twoLogos(playground, page);
  await expect.poll(() => filesOnDisk(page)).toHaveLength(2);
  await make(playground, STOOL, "stool");
  // The paste kept the scene with the logo. The stool is the first version of a page that knows of no other.
  await page.goto("/privacy");
  await page.evaluate(() => new Promise((resolve) => (indexedDB.deleteDatabase("alchemesh.versions").onsuccess = resolve)));
  await page.goto("/");
  await expect(playground.partNames).toHaveText(["stool"]);
  await expect.poll(() => filesOnDisk(page)).toEqual(["logo.svg"]);
});

test("a file of a project that is gone leaves the disk when the page opens", async ({ playground, page }) => {
  await twoLogos(playground, page);
  await expect.poll(() => filesOnDisk(page)).toHaveLength(2);
  // As when the browser closed between the project and its files.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("alchemesh.files");
        opening.onsuccess = () => {
          const writing = opening.result.transaction("files", "readwrite");
          writing.objectStore("files").put({ project: "gone", name: "lost.svg", bytes: new Blob(["lost"]) });
          writing.oncomplete = () => (opening.result.close(), resolve());
        };
      }),
  );
  expect(await filesOnDisk(page)).toContain("lost.svg");
  await page.reload();
  await expectLogo(playground, 20);
  await expect.poll(() => filesOnDisk(page)).toEqual(["logo.svg", "logo.svg"]);
});

/** Every write of a file waits for one before it that takes this long. */
const slowFiles = (context: BrowserContext, ms: number) =>
  context.addInitScript((ms) => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof transaction>) {
      if (this.name === "alchemesh.files" && args[1] === "readwrite") {
        const store = transaction.apply(this, args).objectStore("files");
        const end = performance.now() + ms;
        const again = () => performance.now() < end && (store.count().onsuccess = again);
        again();
      }
      return transaction.apply(this, args);
    };
  }, ms);

test("a part that is on the screen is still there after a reload, also when the disk is slow", async ({ context }) => {
  await slowFiles(context, 700);
  const { page, playground } = await tab(context);
  await make(playground, STOOL, "stool");
  await drop(page, logo(20));
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await expect(playground.scriptError).toBeHidden();
});

test("a disk that does not answer keeps no part from the screen, and the page says which file is not saved", async ({ context }) => {
  await slowFiles(context, 60_000);
  const { page, playground } = await tab(context);
  await make(playground, STOOL, "stool");
  await drop(page, logo(20));
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await expect(playground.conversation.getByRole("alert")).toHaveText(["logo.svg is not saved yet. If you reload now, the page asks for it again."]);
  // Once is enough, and the next one has a name of its own.
  await drop(page, logo(50));
  await expect(playground.partNames).toHaveText(["logo", "logo_2", "stool"]);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(2);
  await expect(playground.conversation.getByRole("alert").last()).toContainText("logo-2.svg is not saved yet.");
});

test("without space for a file the project is kept, and the page says that it will ask for the file", async ({ context }) => {
  await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === "files") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  const { page, playground } = await tab(context);
  await make(playground, STOOL, "stool");
  await drop(page, logo(20));
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await expect(playground.conversation.getByRole("alert")).toHaveText(["This browser has no space for logo.svg. After a reload the page asks for it again."]);
  await expect(page.getByRole("status", { name: "Project" })).toHaveText("");
  // Once is enough.
  await make(playground, `${STOOL}logo = load("logo.svg")\nleg = cyl(20, 400)\n`, "leg", "logo", "stool");
  await expect(playground.conversation.getByRole("alert")).toHaveCount(1);
  await page.reload();
  await expect(playground.scriptError).toContainText("This page does not have logo.svg.");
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
