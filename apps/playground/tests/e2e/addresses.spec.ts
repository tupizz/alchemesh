/** alchemesh.dev shows the presentation, editor.alchemesh.dev is the editor, and what people had at the first one is not lost. */
import type { BrowserContext } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { OTHER } from "../fakes/addresses.ts";
import { expect } from "./playground.ts";
import { bring, CODE, editorIn, expectWhole, keepAtHome, keptBy, KEY, line, listed, namesOf, presentation, RING, STOOL, test, WALL } from "./two-addresses.ts";

const SCENE = "seat = cyl(150, 20)\n";

test.describe("each address", () => {
  test("the first one shows the presentation, and the other one is the editor", async ({ at, page }) => {
    const broken: string[] = [];
    page.on("console", (message) => message.type() === "error" && broken.push(message.text()));
    const first = (await page.goto(at.home))!;
    await expect(presentation(page)).toBeVisible();
    expect(first.headers()["x-robots-tag"]).toBeUndefined();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^https:\/\/alchemesh\.dev\/?$/);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

    await page.goto(`${at.home}/about`);
    expect(page.url()).toBe(`${at.home}/`);
    await expect(presentation(page)).toBeVisible();

    const second = (await page.goto(at.editor))!;
    await editorIn(page);
    expect(second.headers()["x-robots-tag"]).toBe("noindex");
    expect(broken).toEqual([]);
  });

  // Each way opens the whole editor. In parts, no machine needs more than a third of the time for one test.
  for (const part of [0, 1, 2])
    test(`every way from the presentation into the editor ends there, part ${part + 1} of 3`, async ({ at, page }) => {
      await page.goto(at.home);
      let ways: string[] = [];
      const look = async () => {
        const links = await page.locator("main a").evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href).filter((href) => href.startsWith(location.origin) && !href.endsWith("/privacy") && !/#[a-z]+$/.test(href)));
        ways = [...new Set(links)];
        return ways.length;
      };
      // The editor, three demos, five machines on the table, and the person with a chair. The links of the sections get their scene when the page is alive.
      await expect.poll(look).toBe(10);
      for (const way of ways.filter((_, i) => i % 3 === part)) {
        const { hash, search } = new URL(way);
        await page.goto(way);
        await page.getByRole("button", { name: "Top view" }).waitFor();
        expect(new URL(page.url()).origin, way).toBe(at.editor);
        if (hash) expect(new URL(page.url()).hash).toBe(hash);
        if (search) await expect(page.getByText("Scripted demo, not written by Claude")).toBeVisible();
      }
    });
});

test.describe("a link from before", () => {
  /** Everything that leaves the browser, except what follows `#`, which it never sends. */
  const sent = (context: BrowserContext) => {
    const all: string[] = [];
    context.on("request", async (request) => all.push(request.url().split("#")[0], JSON.stringify(await request.allHeaders().catch(() => ({}))), request.postData() ?? ""));
    return all;
  };

  test("opens its scene in the editor, and nothing is painted before it", async ({ at, page, context }) => {
    const painted: string[] = [];
    await context.exposeFunction("sawPaint", (origin: string) => painted.push(origin));
    await context.addInitScript(() => {
      new PerformanceObserver(() => void (globalThis as unknown as { sawPaint: (origin: string) => void }).sawPaint(location.origin)).observe({ type: "paint", buffered: true });
    });
    const all = sent(context);
    const { hash } = new URL(await toLink(SCENE, `${at.home}/`));
    await page.goto(`${at.home}/${hash}`).catch(() => {});
    await page.waitForURL(`${at.editor}/${hash}`);
    await expect((await editorIn(page)).partNames).toHaveText(["seat"]);
    expect(painted).not.toContain(at.home);
    expect(painted).toContain(at.editor);
    expect(all.join("\n")).not.toContain(hash.slice(3));
    // "Back" does not come to a page that only sends people on.
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
  });

  test("an invitation keeps its code to itself, also in a tab that shows the presentation", async ({ at, page, context }) => {
    const all = sent(context);
    await page.goto(at.home);
    await expect(presentation(page)).toBeVisible();
    await page.evaluate((code) => (location.hash = `#edit=${code}`), CODE);
    await page.waitForURL(`${at.editor}/#edit=${CODE}`);
    await page.goto(`${at.home}/#view=${CODE}`).catch(() => {});
    await page.waitForURL(`${at.editor}/#view=${CODE}`);
    expect(all.length).toBeGreaterThan(10);
    expect(all.join("\n")).not.toContain(CODE);
  });

  test("a demo plays in the editor", async ({ at, page }) => {
    await page.goto(`${at.home}/?demo=camper-van`);
    await expect(page.getByText("Scripted demo, not written by Claude")).toBeVisible();
    expect(new URL(page.url()).origin).toBe(at.editor);
  });
});

test.describe("the projects of the first address", () => {
  test("are in the editor at the first visit, and stay where they were, and the key does not go along", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, WALL, STOOL, RING);
    await page.goto(at.editor);
    // The one that changed last is open, as it was at the first address, with its file and its conversation.
    const playground = await editorIn(page);
    await expect(playground.partNames).toHaveText(["wall"]);
    await expect(playground.conversation).toContainText("Make it of brick");
    await expect(playground.notices.last()).toContainText("3 projects from alchemesh.dev");
    await expect(page.getByText("is not here", { exact: false })).toHaveCount(0);
    await expectWhole(page);
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("sk-ant");
    await expect((await listed(page)).getByRole("listitem")).toHaveCount(3);
    await expect(bring(page)).toHaveCount(0);

    const first = await context.newPage();
    await first.goto(`${at.home}/icon.svg`);
    expect(await namesOf(first)).toEqual(["Brick wall", "Ring", "Stool"]);
    expect(await first.evaluate((key) => localStorage.getItem(key), KEY)).toBe("sk-ant-secret");
  });

  test("somebody who already works keeps what is open", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, STOOL);
    at.silent.add("/handover");
    await page.goto(at.editor);
    const playground = await editorIn(page);
    await playground.replaceScript("mine = box(1, 2, 3)\n");
    await expect(playground.partNames).toHaveText(["mine"]);
    at.silent.clear();
    await page.reload();
    await expect(playground.notices.last()).toContainText("1 project from alchemesh.dev");
    await expect(playground.partNames).toHaveText(["mine"]);
    expect((await namesOf(page))!.length).toBe(2);
  });

  test("a second visit asks for nothing, and what was deleted stays away", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, WALL, STOOL);
    await page.goto(at.editor);
    await expect.poll(() => namesOf(page)).toEqual(["Brick wall", "Stool"]);
    const playground = await editorIn(page);
    await expect(playground.notices.last()).toContainText("2 projects");
    const list = await listed(page);
    await list.getByRole("listitem", { name: "Stool" }).getByRole("button", { name: "Delete" }).click();
    await expect.poll(() => namesOf(page)).toEqual(["Brick wall"]);
    const asked: string[] = [];
    page.on("request", (request) => asked.push(request.url()));
    await page.reload();
    await editorIn(page);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    expect(asked.filter((address) => address.startsWith(at.home))).toEqual([]);
    expect(await namesOf(page)).toEqual(["Brick wall"]);
    // Also for somebody who asks for them again.
    await page.goto(at.home);
    await expect(presentation(page)).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(line(page)).toHaveCount(0);
  });

  test("a copy that stopped in the middle goes on, and nothing is there twice", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, WALL, STOOL, RING);
    // The frame goes away when the first project is on the disk, so the first address never hears of it.
    await context.addInitScript(() => {
      if (!location.hostname.startsWith("editor.") || sessionStorage.getItem("whole")) return;
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...what) {
        if (this.name === "projects") this.transaction.addEventListener("complete", () => document.querySelector("iframe")?.remove());
        return put.apply(this, what);
      };
    });
    await page.goto(at.editor);
    await expect.poll(async () => (await namesOf(page))?.length ?? 0).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    expect((await namesOf(page))!.length).toBeLessThan(3);
    await page.evaluate(() => sessionStorage.setItem("whole", "yes"));
    await page.reload();
    await expectWhole(page);
  });

  test("two tabs that open at once bring them once", async ({ at, context }) => {
    await keepAtHome(context, at.home, WALL, STOOL, RING);
    const [one, two] = [await context.newPage(), await context.newPage()];
    await Promise.all([one.goto(at.editor), two.goto(at.editor)]);
    await expectWhole(one);
    await two.waitForTimeout(1500);
    await expectWhole(two);
  });

  test("one that changed at both addresses is there as both", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, STOOL);
    await page.goto(at.editor);
    const playground = await editorIn(page);
    await expect(playground.partNames).toHaveText(["stool"]);
    await playground.replaceScript("stool = cyl(150, 45)\n");
    await expect.poll(async () => (await keptBy(page))![0].script).toContain("45");
    await page.close();
    // The page of before was back at the first address for a while.
    await keepAtHome(context, at.home, { ...STOOL, script: "stool = cyl(99, 9)\n", changed: STOOL.changed + 5000, version: 5 });
    const first = await context.newPage();
    await first.goto(at.home);
    const [editor] = await Promise.all([context.waitForEvent("page"), first.getByRole("link", { name: "Open them in the editor" }).click()]);
    await expect.poll(async () => (await keptBy(editor))?.map(({ name, script }) => [name, script.trim()])).toEqual([
      ["Stool", "stool = cyl(150, 45)"],
      ["Stool copy", "stool = cyl(99, 9)"],
    ]);
  });

  test("the editor opens when the first address does not answer, or this browser keeps nothing", async ({ at, page, context }) => {
    at.silent.add("/handover");
    await page.goto(at.editor);
    await expect((await editorIn(page)).parts.first()).toBeVisible();
    const other = await context.newPage();
    await other.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
    await other.goto(at.editor);
    await expect((await editorIn(other)).parts.first()).toBeVisible();
  });

  test("another site gets nothing, and the editor does not listen to it", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, STOOL);
    await page.goto(OTHER);
    const heard = await page.evaluate(async (home) => {
      const heard: unknown[] = [];
      addEventListener("message", ({ data }) => heard.push(data));
      const frame = Object.assign(document.createElement("iframe"), { src: `${home}/handover` });
      document.body.append(frame);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      frame.contentWindow!.postMessage({ alchemesh: "next", kept: null }, "*");
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return heard;
    }, at.home);
    expect(heard).toEqual([]);
    // A window can be opened by everybody, so there only the origin helps.
    await page.evaluate((home) => {
      document.body.innerHTML = `<button>open</button>`;
      Object.assign(window, { heard: [] });
      addEventListener("message", ({ data }) => (window as unknown as { heard: unknown[] }).heard.push(data));
      document.querySelector("button")!.onclick = () => {
        const opened = window.open(`${home}/handover`)!;
        setInterval(() => opened.postMessage({ alchemesh: "next", kept: null }, "*"), 200);
      };
    }, at.home);
    await page.getByRole("button", { name: "open" }).click();
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => (window as unknown as { heard: unknown[] }).heard)).toEqual([]);

    const [editor] = await Promise.all([
      context.waitForEvent("page"),
      page.evaluate((address) => {
        const opened = window.open(address)!;
        const project = { id: "bad", name: "Bad", isNamed: true, script: "bad = box(1, 1, 1)", engine: "", changed: 9e12, room: null, version: 1, writer: "", conversation: null, demo: null };
        setInterval(() => opened.postMessage({ alchemesh: "project", stamp: "1", project, picture: null, files: [] }, "*"), 100);
      }, `${at.editor}/#bring`),
    ]);
    await editorIn(editor);
    await editor.waitForTimeout(2000);
    expect(await namesOf(editor)).not.toContain("Bad");
  });
});

test.describe("the presentation", () => {
  test("says nothing to somebody without projects, and leaves nothing behind", async ({ at, page }) => {
    await page.goto(at.home);
    await expect(presentation(page)).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    await expect(line(page)).toHaveCount(0);
    expect(await page.evaluate(async () => (await indexedDB.databases()).length + localStorage.length)).toBe(0);
  });

  test("the line of the presentation opens the projects in the editor, and goes away", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, WALL, STOOL, RING);
    await page.goto(at.home);
    await expect(presentation(page)).toBeVisible();
    await expect(line(page)).toBeVisible();
    const [editor] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open them in the editor" }).click()]);
    await expectWhole(editor);
    await expect((await editorIn(editor)).partNames).toHaveText(["wall"]);
    await expect(line(page)).toHaveCount(0);
    expect(new URL(editor.url()).hash).toBe("");
    await page.reload();
    await expect(presentation(page)).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(line(page)).toHaveCount(0);
  });

  for (const [width, height] of [[1280, 800], [390, 844]])
    test(`at ${width} points its line covers nothing and moves nothing`, async ({ at, page, context }) => {
      await page.setViewportSize({ width, height });
      // Or the person on the table walks, and takes a link along.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(at.home);
      const places = () => page.locator("main section").first().locator("h1, a, p, canvas").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON()));
      await page.locator("section[data-live]").waitFor();
      const before = await places();
      await keepAtHome(context, at.home, STOOL);
      await page.reload();
      await page.locator("section[data-live]").waitFor();
      await expect(line(page)).toBeVisible();
      expect(await places()).toEqual(before);
      const box = (await line(page).locator("..").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      const under = await page.locator("main section").first().locator("h1, a, p").evaluateAll((all, box) => all.filter((one) => {
        const { left, right, top, bottom, width } = one.getBoundingClientRect();
        return width > 0 && left < box.x + box.width && right > box.x && top < box.y + box.height && bottom > box.y;
      }).map((one) => one.textContent), box);
      expect(under).toEqual([]);
    });
});
