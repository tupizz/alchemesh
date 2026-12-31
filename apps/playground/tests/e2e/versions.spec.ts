/** The earlier versions of a project, as somebody finds them who made a mistake or comes back the next day. */
import type { BrowserContext, Page } from "@playwright/test";
import { drop, filesOnDisk, LOGO } from "./dropping.ts";
import { openLate } from "./late.ts";
import { Picture } from "./picture.ts";
import { expect, Playground, test } from "./playground.ts";

const STOOL = "stool = cyl(150, 20)\n";
const TABLE = "table = box(900, 600, 30)\n";
const CUP = "cup = cyl(40, 90)\n";
/** A person who works by hand gets a new version after this long. */
const LATER_MS = 3 * 60_000;

class Versions {
  readonly #page: Page;
  constructor(page: Page) {
    this.#page = page;
  }
  get window() {
    return this.#page.getByRole("dialog", { name: "Projects" });
  }
  get tab() {
    return this.window.getByRole("tab", { name: "Versions" });
  }
  /** The newest one comes first. */
  get all() {
    return this.window.getByRole("listitem");
  }
  get now() {
    return this.window.locator("li[aria-current]");
  }
  async open(): Promise<void> {
    await this.#page.getByRole("button", { name: /^Projects: / }).click();
    await this.tab.click();
    await this.all.first().waitFor();
  }
  async close(): Promise<void> {
    await this.#page.keyboard.press("Escape");
    await expect(this.window).toBeHidden();
  }
  async goBackTo(at: number): Promise<void> {
    await this.all.nth(at).getByRole("button", { name: /^Go back to \d/ }).click();
    await expect(this.window).toBeHidden();
  }
  async count(): Promise<number> {
    await this.open();
    const count = await this.all.count();
    await this.close();
    return count;
  }
}

async function make(playground: Playground, script: string, ...parts: string[]): Promise<void> {
  await playground.replaceScript(script);
  await expect(playground.partNames).toHaveText(parts);
}

/** Another tab of the same person. */
async function tab(context: BrowserContext): Promise<{ page: Page; playground: Playground; versions: Versions }> {
  const page = await context.newPage();
  const playground = new Playground(page);
  await page.goto("/");
  await playground.parts.first().waitFor();
  return { page, playground, versions: new Versions(page) };
}

const writes = (script: string) => ({ blocks: [{ tool: "write_script" as const, input: { script } }] });
const says = (text: string) => ({ blocks: [{ text }] });

/** How many versions the disk has, of all projects. */
const versionsOnDisk = (page: Page) =>
  page.evaluate(async () => {
    // To open it would make it.
    if (!(await indexedDB.databases()).some(({ name }) => name === "alchemesh.versions")) return 0;
    return new Promise<number>((resolve) => {
        const opening = indexedDB.open("alchemesh.versions");
        opening.onsuccess = () => {
          const { result } = opening;
          const counting = result.transaction("versions").objectStore("versions").count();
          counting.onsuccess = () => (result.close(), resolve(counting.result));
        };
      });
  });

test("after a reload, and after the browser was closed, one click goes back to the scene from before a mistake", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  // The mistake: everything is selected, and something else comes in its place.
  await make(playground, TABLE, "table");
  // Its picture takes a while on a slow computer.
  await expect.poll(() => versionsOnDisk(page)).toBe(1);
  await page.reload();
  await expect(playground.partNames).toHaveText(["table"]);
  const versions = new Versions(page);
  await versions.open();
  await expect(versions.all).toHaveCount(2);
  for (const at of [0, 1]) {
    await expect(versions.all.nth(at).locator("img")).toBeVisible();
    await expect(versions.all.nth(at).locator("time")).toHaveText(/^\d{1,2}:\d\d/);
  }
  await page.close();

  const next = await tab(context);
  await next.versions.open();
  await expect(next.versions.all).toHaveCount(2);
  await next.versions.goBackTo(1);
  await expect(next.playground.partNames).toHaveText(["stool"]);
  await next.page.reload();
  await expect(next.playground.partNames).toHaveText(["stool"]);
});

test("a reload before the picture of a version is ready loses no version", async ({ playground, page }) => {
  // As on a computer that is too slow for it.
  await page.evaluate(() => {
    OffscreenCanvas.prototype.convertToBlob = () => new Promise(() => {});
  });
  await make(playground, STOOL, "stool");
  await make(playground, TABLE, "table");
  await make(playground, CUP, "cup");
  expect(await versionsOnDisk(page)).toBe(0);
  await page.reload();
  await expect(playground.partNames).toHaveText(["cup"]);
  const versions = new Versions(page);
  await versions.open();
  await expect(versions.all).toHaveCount(3);
  await versions.goBackTo(2);
  await expect(playground.partNames).toHaveText(["stool"]);
  await versions.open();
  // The page that wrote them let go of them, so the next ones do not get them again.
  await expect(versions.all).toHaveCount(3);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("alchemesh.left.")))).toEqual([]);
});

test("a version without a picture gets its own when somebody goes back to it", async ({ playground, page }) => {
  await page.evaluate(() => {
    OffscreenCanvas.prototype.convertToBlob = () => new Promise(() => {});
  });
  await make(playground, STOOL, "stool");
  await make(playground, TABLE, "table");
  await make(playground, CUP, "cup");
  await page.reload();
  await expect(playground.partNames).toHaveText(["cup"]);
  const versions = new Versions(page);
  const pictures = versions.window.locator("li img");
  await versions.open();
  await expect(versions.all).toHaveCount(3);
  await expect(pictures).toHaveCount(1);
  await versions.goBackTo(2);
  await expect(playground.partNames).toHaveText(["stool"]);
  await versions.open();
  await expect(versions.all.nth(2).locator("img")).toBeVisible();
  // Nobody went back to the table, and it does not get the picture of another scene.
  await expect(versions.all.nth(1).locator("img")).toHaveCount(0);
  await versions.close();
  await page.reload();
  await expect(playground.partNames).toHaveText(["stool"]);
  await versions.open();
  await expect(versions.all.nth(2).locator("img")).toBeVisible();
  await expect(pictures).toHaveCount(2);
});

test("an answer makes a version, going back loses none, and going back can be taken back", async ({ playground, page, claude }) => {
  await make(playground, STOOL, "stool");
  claude.willAnswer(writes(TABLE), says("A table."), writes(`${TABLE}${CUP}`), says("With a cup."));
  await playground.ask("A table instead");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A table.");
  await expect(playground.stop).toBeHidden();
  await playground.ask("And a cup on it");
  await expect(playground.conversation).toContainText("With a cup.");
  await expect(playground.stop).toBeHidden();
  // The person goes on by hand, and wants to go back right after it.
  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("spoon = box(5, 60, 2)\n");
  await expect(playground.partNames).toHaveText(["cup", "spoon", "table"]);

  const versions = new Versions(page);
  await versions.open();
  // The spoon, the cup, the table, and the stool from before all of it.
  await expect(versions.all).toHaveCount(4);
  await expect(versions.now).toHaveCount(1);
  await versions.goBackTo(3);
  await expect(playground.partNames).toHaveText(["stool"]);
  await versions.open();
  await expect(versions.all).toHaveCount(4);
  await expect(versions.all.nth(3)).toHaveAttribute("aria-current", "true");
  await versions.goBackTo(0);
  await expect(playground.partNames).toHaveText(["cup", "spoon", "table"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.partNames).toHaveText(["stool"]);
});

test("work by hand makes a version after a while, and not at every key", async ({ playground, page }) => {
  let now = Date.now();
  await page.clock.setFixedTime(now);
  await make(playground, STOOL, "stool");
  await expect.poll(() => versionsOnDisk(page)).toBe(1);
  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+End");
  for (const letter of "leg = cyl(20, 400)") await page.keyboard.type(letter);
  await expect(playground.partNames).toHaveText(["leg", "stool"]);
  // Longer than a scene has to rest.
  await page.waitForTimeout(3000);
  expect(await versionsOnDisk(page)).toBe(1);
  await page.clock.setFixedTime((now += LATER_MS));
  await page.keyboard.insertText("\nseat = box(300, 300, 20)\n");
  await expect(playground.partNames).toHaveText(["leg", "seat", "stool"]);
  await expect.poll(() => versionsOnDisk(page)).toBe(2);
});

test("from a version somebody goes on in a new project, with its file, and the first project stays as it is", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\n');
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo"]);
  await make(playground, TABLE, "table");
  const versions = new Versions(page);
  await versions.open();
  await versions.all.nth(1).getByRole("button", { name: "Continue in a new project" }).click();
  await expect(versions.window).toBeHidden();
  await expect(playground.partNames).toHaveText(["logo"]);
  await page.reload();
  await expect(playground.partNames).toHaveText(["logo"]);
  expect(await versions.count()).toBe(1);
  await page.getByRole("button", { name: /^Projects: / }).click();
  await expect(versions.all).toHaveCount(2);
  await versions.all.nth(1).getByRole("button", { name: "Open" }).click();
  await expect(playground.partNames).toHaveText(["table"]);
  expect(await versions.count()).toBeGreaterThanOrEqual(2);
});

test("a version still has its file when the script of now does not name it, also after a reload", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\n');
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo"]);
  await make(playground, TABLE, "table");
  await expect.poll(() => versionsOnDisk(page)).toBeGreaterThanOrEqual(1);
  await page.reload();
  await expect(playground.partNames).toHaveText(["table"]);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(playground.partNames).toHaveText(["table"]);
  expect((await filesOnDisk(page)).length).toBe(1);
  const versions = new Versions(page);
  await versions.open();
  await versions.goBackTo(1);
  await expect(playground.partNames).toHaveText(["logo"]);
  await expect(playground.scriptError).toBeHidden();
});

test("a new file does not take the place of one that only a version names", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\n');
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo"]);
  await make(playground, TABLE, "table");
  await page.reload();
  await expect(playground.partNames).toHaveText(["table"]);
  await drop(page, { name: "logo.svg", body: LOGO.replace("M10 10H90V50H10Z", "M10 10H90V90H10Z") });
  await expect(playground.parts).toHaveCount(2);
  await expect.poll(() => filesOnDisk(page)).toHaveLength(2);
  await expect(playground.script).toContainText("logo-2.svg");
});

test("the camera stays where the person had it", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  await make(playground, `${STOOL}leg = cyl(20, 400)\n`, "leg", "stool");
  await page.getByRole("button", { name: "Top view" }).click();
  await playground.cameraStops();
  const seen = async () => {
    await page.mouse.move(5, 5);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await playground.cameraStops();
    return page.locator(".viewport canvas").screenshot();
  };
  const before = await seen();
  const versions = new Versions(page);
  await versions.open();
  await versions.goBackTo(1);
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.partNames).toHaveText(["leg", "stool"]);
  expect((await seen()).equals(before)).toBe(true);
});

/** A post that is in the same place in every scene, before the body, so it says whether the camera moved. */
const post = (size: number) => `units("mm")\npost = box(10, 10, 60, z0=0) | color(0.9, 0, 0)\nbody = box(${size}, ${size}, ${size}, at=(${-size / 2 - 20}, ${size / 2 + 20}, 0), z0=0)\n`;

/** What the camera shows once it stands still, without the pointer on anything. */
const still = async (playground: Playground, page: Page) => {
  await page.mouse.move(5, 5);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await playground.cameraStops();
  return Picture.take(page);
};

/** The edges of what is red in the view. */
const redAt = async (playground: Playground, page: Page) => {
  const at = (await still(playground, page)).find((r, g, b) => r > 110 && g < r / 2.5 && b < r / 2.5);
  // A list of so many points is too long for the arguments of Math.min.
  return at.reduce(([left, right, top, bottom], [x, y]) => [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)], [Infinity, -Infinity, Infinity, -Infinity]);
};

const showsAll = async (playground: Playground, page: Page) => {
  const seen = await still(playground, page);
  await page.getByRole("button", { name: "Frame all" }).click();
  expect((await still(playground, page)).apart(seen, 8)).toBeLessThan(3);
};

for (const [what, earlier, now, moves] of [["much larger", 600, 60, true], ["much smaller", 60, 600, true], ["a little larger", 75, 60, false], ["a little smaller", 60, 75, false]] as const)
  test(`going back to a scene that is ${what} ${moves ? "shows all of it" : "keeps the camera"}, and so do Undo and Redo`, async ({ playground, page }) => {
    await make(playground, post(earlier), "body", "post");
    await make(playground, post(now), "body", "post");
    await playground.fit();
    const before = await redAt(playground, page);
    const shows = async (size: number) => {
      await expect(playground.script).toContainText(`box(${size},`);
      if (moves) await showsAll(playground, page);
      else expect(await redAt(playground, page)).toEqual(before);
    };
    const versions = new Versions(page);
    await versions.open();
    await versions.goBackTo(1);
    await shows(earlier);
    await page.getByRole("button", { name: "Undo" }).click();
    await shows(now);
    await page.getByRole("button", { name: "Redo" }).click();
    await shows(earlier);
  });

test("undo and redo leave the camera on a detail that is still there", async ({ playground, page }) => {
  await make(playground, post(600), "body", "post");
  await make(playground, post(60), "body", "post");
  await playground.fit();
  const versions = new Versions(page);
  await versions.open();
  await versions.goBackTo(1);
  await expect(playground.script).toContainText("box(600,");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.script).toContainText("box(60,");
  // Only the middle of the post is in the view.
  await playground.parts.getByRole("button", { name: "post", exact: true }).click();
  await page.keyboard.press(".");
  await page.keyboard.press("Escape");
  await playground.cameraStops();
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  const before = await redAt(playground, page);
  expect(before[3] - before[2]).toBeGreaterThan(500);
  for (const [name, size] of [["Redo", 600], ["Undo", 60]] as const) {
    await page.getByRole("button", { name }).click();
    await expect(playground.script).toContainText(`box(${size},`);
    expect(await redAt(playground, page)).toEqual(before);
  }
});

test("only the pictures that somebody sees are read from the disk", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  const versions = new Versions(page);
  await versions.open();
  await versions.close();
  // As a long project left them.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("alchemesh.versions");
        opening.onsuccess = () => {
          const transaction = opening.result.transaction(["versions", "pictures"], "readwrite");
          const [all, pictures] = [transaction.objectStore("versions"), transaction.objectStore("pictures")];
          all.getAll().onsuccess = ({ target }) => {
            const [{ id, ...first }] = (target as IDBRequest<{ id: number; script: string }[]>).result;
            pictures.get(id).onsuccess = ({ target }) => {
              const picture = (target as IDBRequest<Blob>).result;
              for (let i = 0; i < 99; i++) all.put({ ...first, script: `${first.script}# ${i}` }).onsuccess = ({ target }) => pictures.put(picture, (target as IDBRequest<number>).result);
            };
          };
          transaction.oncomplete = () => (opening.result.close(), resolve());
        };
      }),
  );
  await versions.open();
  await expect(versions.all).toHaveCount(100);
  await expect(versions.all.first().locator("img")).toBeVisible();
  expect(await versions.window.locator("img").count()).toBeLessThan(30);
  await versions.all.last().scrollIntoViewIfNeeded();
  await expect(versions.all.last().locator("img")).toBeVisible();
});

test.describe("nobody loses a scene", () => {
  test("a project from before there were versions opens as it was, and its scene is the first version", async ({ playground, page }) => {
    await make(playground, STOOL, "stool");
    await page.goto("/privacy");
    await page.evaluate(() => new Promise((resolve) => (indexedDB.deleteDatabase("alchemesh.versions").onsuccess = resolve)));
    await page.goto("/");
    await expect(playground.partNames).toHaveText(["stool"]);
    await make(playground, TABLE, "table");
    const versions = new Versions(page);
    await versions.open();
    await expect(versions.all).toHaveCount(2);
    await versions.goBackTo(1);
    await expect(playground.partNames).toHaveText(["stool"]);
  });

  test("a page that closes in the middle of an answer leaves the scene from before it as a version", async ({ playground, page, claude }) => {
    await make(playground, STOOL, "stool");
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(CUP);
    claude.willAnswer({ ...writes(TABLE), holdAfter: "table = box(900" });
    await playground.ask("A table instead");
    await playground.giveKey();
    await claude.held;
    await page.reload();
    claude.hangUp();
    await make(playground, TABLE, "table");
    const versions = new Versions(page);
    await versions.open();
    await versions.goBackTo(1);
    await expect(playground.partNames).toHaveText(["cup", "stool"]);
  });

  test("a script that does not work yet is there again after going back and forth", async ({ playground, page }) => {
    await make(playground, STOOL, "stool");
    await expect.poll(() => versionsOnDisk(page)).toBe(1);
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("leg = cyl(");
    await expect(playground.scriptError).toBeVisible();
    const versions = new Versions(page);
    await versions.open();
    // Nobody asked for one with an error yet.
    await expect(versions.all).toHaveCount(1);
    await versions.goBackTo(0);
    await expect(playground.scriptError).toBeHidden();
    await expect(playground.script).not.toContainText("leg");
    await versions.open();
    await expect(versions.all).toHaveCount(2);
    await versions.all.first().getByRole("button", { name: /^Go back to .*, with an error$/ }).click();
    await expect(playground.script).toContainText("leg = cyl(");
  });

  test("a full disk gives up old versions, and keeps the scene of now", async ({ context }) => {
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      const remove = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (sessionStorage.getItem("isFull")) throw new DOMException("full", "QuotaExceededError");
        return put.apply(this, args);
      };
      IDBObjectStore.prototype.delete = function (...args: Parameters<typeof remove>) {
        if (this.name === "versions") sessionStorage.removeItem("isFull");
        return remove.apply(this, args);
      };
    });
    const { page, playground, versions } = await tab(context);
    await make(playground, STOOL, "stool");
    await make(playground, CUP, "cup");
    await expect.poll(() => versionsOnDisk(page)).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => sessionStorage.setItem("isFull", "yes"));
    await make(playground, TABLE, "table");
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("isFull"))).toBeNull();
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("");
    await page.reload();
    await expect(playground.partNames).toHaveText(["table"]);
    await versions.open();
  });

  test("a disk that takes nothing more does not stop the person: they go back, and Undo works", async ({ context }) => {
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (sessionStorage.getItem("isFull")) throw new DOMException("full", "QuotaExceededError");
        return put.apply(this, args);
      };
    });
    const { page, playground, versions } = await tab(context);
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    await versions.open();
    await expect(versions.all).toHaveCount(2);
    await page.evaluate(() => sessionStorage.setItem("isFull", "yes"));
    await versions.goBackTo(1);
    await expect(playground.partNames).toHaveText(["stool"]);
    await expect(page.getByRole("status", { name: "Project" })).toHaveText("Not saved: no space left");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(playground.partNames).toHaveText(["table"]);
  });

  for (const [how, breakIt] of [
    ["refuses", () => {
      const { open } = IDBFactory.prototype;
      IDBFactory.prototype.open = function (name, version) {
        if (name === "alchemesh.versions") throw new DOMException("no", "SecurityError");
        return open.call(this, name, version);
      };
    }],
    ["never opens", () => {
      const { open } = IDBFactory.prototype;
      IDBFactory.prototype.open = function (name, version) {
        return name === "alchemesh.versions" ? ({} as IDBOpenDBRequest) : open.call(this, name, version);
      };
    }],
  ] as const)
    test(`a browser that ${how} the versions still keeps the projects`, async ({ context, claude }) => {
      await context.addInitScript(breakIt);
      const { page, playground, versions } = await tab(context);
      await make(playground, STOOL, "stool");
      claude.willAnswer(writes(TABLE), says("A table."));
      await playground.ask("A table instead");
      await playground.giveKey();
      await expect(playground.conversation).toContainText("A table.");
      await expect(playground.stop).toBeHidden();
      await page.reload();
      await expect(playground.partNames).toHaveText(["table"]);
      await page.getByRole("button", { name: /^Projects: / }).click();
      await expect(versions.all).toHaveCount(1);
      await expect(versions.tab).toBeDisabled();
    });

  test("versions that come late are all there", async ({ playground, page, context }) => {
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    await expect.poll(() => versionsOnDisk(page)).toBeGreaterThanOrEqual(1);
    await page.close();
    await openLate(context, ["alchemesh.versions"]);
    const next = await tab(context);
    await expect(next.playground.partNames).toHaveText(["table"]);
    await next.page.waitForTimeout(2500);
    await next.page.evaluate(() => (window as unknown as { answer: () => void }).answer());
    await next.versions.open();
    await expect(next.versions.all).toHaveCount(2);
  });

  test("a deleted project gets its versions back with Undo, and otherwise leaves none", async ({ playground, page, context }) => {
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    const versions = new Versions(page);
    expect(await versions.count()).toBe(2);
    await page.getByRole("button", { name: /^Projects: / }).click();
    await versions.window.getByRole("button", { name: "Delete" }).click();
    await versions.window.getByRole("button", { name: "Undo" }).click();
    await versions.close();
    expect(await versions.count()).toBe(2);
    await page.getByRole("button", { name: /^Projects: / }).click();
    await versions.window.getByRole("button", { name: "Delete" }).click();
    await versions.window.getByRole("button", { name: "Undo" }).waitFor();
    // A page that opens now throws nothing away that can still come back.
    const other = await tab(context);
    await other.page.waitForTimeout(1000);
    expect(await versionsOnDisk(page)).toBe(2);
    await other.page.close();
    await versions.close();
    await expect.poll(() => versionsOnDisk(page)).toBe(0);
  });

  test("versions of a project that is gone are deleted by the next page", async ({ playground, page }) => {
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    const versions = new Versions(page);
    expect(await versions.count()).toBe(2);
    await page.getByRole("button", { name: /^Projects: / }).click();
    await versions.window.getByRole("button", { name: "Delete" }).click();
    await versions.window.getByRole("button", { name: "Undo" }).waitFor();
    // The page closes before the list does.
    await page.reload();
    await expect.poll(() => versionsOnDisk(page)).toBe(0);
  });

  test("a disk that does not answer about a deleted project keeps its versions, and the next page deletes them", async ({ playground, page }) => {
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    const versions = new Versions(page);
    expect(await versions.count()).toBe(2);
    await page.getByRole("button", { name: /^Projects: / }).click();
    await versions.window.getByRole("button", { name: "Delete" }).click();
    await versions.window.getByRole("button", { name: "Undo" }).waitFor();
    await page.evaluate(() => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        if (this.name === "projects") throw new DOMException("The disk does not answer.", "UnknownError");
        return get.call(this, key);
      };
    });
    await versions.close();
    await page.waitForTimeout(1000);
    expect(await versionsOnDisk(page)).toBe(2);
    await page.reload();
    await expect.poll(() => versionsOnDisk(page)).toBe(0);
  });

  test("a page that starts looks for versions without a project, and reads no script for it", async ({ playground, page }) => {
    await make(playground, STOOL, "stool");
    expect(await new Versions(page).count()).toBe(1);
    await page.addInitScript(() => {
      const reads: string[] = ((window as unknown as { reads: string[] }).reads = []);
      const [getAll, openKeyCursor] = [IDBObjectStore.prototype.getAll, IDBIndex.prototype.openKeyCursor];
      IDBObjectStore.prototype.getAll = function (...all) {
        if (this.name === "versions") reads.push("scripts");
        return getAll.apply(this, all);
      };
      IDBIndex.prototype.openKeyCursor = function (...all) {
        if (this.objectStore.name === "versions") reads.push("names");
        return openKeyCursor.apply(this, all);
      };
    });
    await page.reload();
    await expect(playground.partNames).toHaveText(["stool"]);
    await expect.poll(() => page.evaluate(() => (window as unknown as { reads: string[] }).reads)).toEqual(["names"]);
  });

  test("a second tab has a copy of its own, and neither changes the versions of the other", async ({ playground, page, context }) => {
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    const versions = new Versions(page);
    expect(await versions.count()).toBe(2);
    const other = await tab(context);
    await make(other.playground, CUP, "cup");
    expect(await other.versions.count()).toBeLessThanOrEqual(2);
    await other.versions.open();
    await other.versions.close();
    await versions.open();
    await expect(versions.all).toHaveCount(2);
    await versions.goBackTo(1);
    await expect(playground.partNames).toHaveText(["stool"]);
    await expect(other.playground.partNames).toHaveText(["cup"]);
  });

  test("the page from before versions can still open the projects", async ({ playground, page }) => {
    await make(playground, STOOL, "stool");
    await make(playground, TABLE, "table");
    expect(await new Versions(page).count()).toBe(2);
    // As that page asks for them.
    const stores = await page.evaluate(
      () =>
        new Promise<string[]>((resolve, reject) => {
          const opening = indexedDB.open("alchemesh", 1);
          opening.onsuccess = () => (opening.result.close(), resolve([...opening.result.objectStoreNames]));
          opening.onerror = () => reject(opening.error);
        }),
    );
    expect(stores).toEqual(["pictures", "projects"]);
  });
});

test("with the keyboard alone", async ({ playground, page }) => {
  await make(playground, STOOL, "stool");
  await make(playground, TABLE, "table");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("versions");
  await page.keyboard.press("Enter");
  const versions = new Versions(page);
  await expect(versions.all).toHaveCount(2);
  await expect(versions.tab).toHaveAttribute("aria-selected", "true");
  // The two halves, the way out, and then each version with its copy.
  for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
  await expect(versions.all.nth(1).getByRole("button", { name: /^Go back to \d/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(versions.window).toBeHidden();
  await expect(playground.partNames).toHaveText(["stool"]);
  await versions.open();
  await versions.tab.press("ArrowLeft");
  await expect(versions.window.getByRole("button", { name: "New project" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(versions.tab).toBeFocused();
  await expect(versions.window.getByRole("button", { name: /^Now \d.*, Today$/ })).toHaveCount(1);
});

test.describe("with a finger at 390 by 844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the versions fit, and a tap goes back", async ({ page, claude }) => {
    const playground = new Playground(page);
    await playground.openChat();
    claude.willAnswer(writes(STOOL), says("A stool."), writes(TABLE), says("A table."));
    await playground.ask("A stool");
    await playground.giveKey();
    await expect(playground.conversation).toContainText("A stool.");
    await expect(playground.stop).toBeHidden();
    await playground.ask("A table");
    await expect(playground.conversation).toContainText("A table.");
    await expect(playground.stop).toBeHidden();
    const versions = new Versions(page);
    await page.getByRole("button", { name: /^Projects: / }).tap();
    await versions.tab.tap();
    await expect(versions.all.nth(1)).toBeVisible();
    expect(await versions.window.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().right <= innerWidth)).toBe(true);
    for (const name of [/^Go back to/, "Continue in a new project"]) {
      const { width, height } = (await versions.all.nth(1).getByRole("button", { name }).boundingBox())!;
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(28);
    }
    await versions.all.nth(1).getByRole("button", { name: /^Go back to \d/ }).tap();
    await page.getByRole("tab", { name: "Parts" }).tap();
    await expect(playground.partNames).toHaveText(["stool"]);
  });
});
