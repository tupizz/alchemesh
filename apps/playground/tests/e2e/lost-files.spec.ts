/** A bad network loses some of the files of the page. The browser of the test cuts them off, so nothing here depends on a real network. */
import { readdir, readFile, stat } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { toHash } from "../../src/room/key.ts";
import { toLink } from "../../src/studio/share.ts";
import { expect, Playground, test } from "./playground.ts";

const say = (text: string) => ({ blocks: [{ text }] });
const isCode = (url: URL) => /\.(js|css|wasm)$/.test(url.pathname);
const CHUNKS = new URL("../../.next/static/chunks/", import.meta.url);

const names = async () => (await readdir(CHUNKS)).filter((name) => name.endsWith(".js"));
const isAt = (name: string) => (url: URL) => url.pathname.endsWith(name);

/** The only file with these words. */
async function fileWith(words: string): Promise<(url: URL) => boolean> {
  for (const name of await names()) if ((await readFile(new URL(name, CHUNKS), "utf8")).includes(words)) return isAt(name);
  throw new Error(`The build has no file with "${words}".`);
}
const isClient = () => fileWith("Could not resolve authentication method");
const isRooms = () => fileWith("/api/rooms/live");

/** The editor and the 3D view, which most visitors wait for. */
async function isLargest(): Promise<(url: URL) => boolean> {
  const sizes = await Promise.all((await names()).map(async (name) => ({ name, size: (await stat(new URL(name, CHUNKS))).size })));
  return isAt(sizes.sort((a, b) => b.size - a.size)[0].name);
}

/** Loses a file some times, each time after a while. */
async function lose(page: Page, file: (url: URL) => boolean, { times = Infinity, after = 0, status = 500 } = {}): Promise<{ asked: number }> {
  const count = { asked: 0 };
  await page.route(file, async (route) => {
    if (++count.asked > times) return route.continue();
    if (after) await new Promise((resolve) => setTimeout(resolve, after));
    await route.fulfill({ status, body: "" });
  });
  return count;
}

const ENGINE = /turbopack-worker[^/]*\.js/;
const MISSING = "Part of this page did not arrive.";
const BOX = toLink("a = box(1, 1, 1)\n", "http://localhost:4174/");
const invitation = (page: Page) => page.getByRole("dialog", { name: "Invite" });

test("every file that gets lost once is asked for again, and the page works", async ({ page, claude }) => {
  claude.willAnswer(say("Here I am."));
  const playground = new Playground(page);
  const asked = new Map<string, number>();
  await page.route(isCode, (route) => {
    const url = route.request().url();
    asked.set(url, (asked.get(url) ?? 0) + 1);
    return asked.get(url) === 1 ? route.abort("timedout") : route.continue();
  });
  await playground.appear(await BOX);
  await playground.parts.first().waitFor();
  await expect(playground.waiting).toBeHidden();
  await expect(playground.scriptError).toBeHidden();
  await playground.ask("Hello");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Here I am.");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("dialog", { name: "Invite" }).getByRole("button", { name: "Copy link, can edit" })).toBeVisible();

  expect(asked.size).toBeGreaterThan(8);
  // When a module is lost together with its Brotli copy, the next try begins with the copy, and that one arrives.
  const times = (url: string) => Math.max(asked.get(url) ?? 0, asked.get(url.replace("/static/", "/static/br/")) ?? 0);
  expect([...asked.keys()].filter((url) => times(url) < 2)).toEqual([]);
  expect(await page.locator(".studio").evaluate((studio) => getComputedStyle(studio).display)).toBe("grid");
});

for (const [what, isLost] of [
  ["all its files", async () => (url: URL) => url.pathname.endsWith(".js")],
  // React starts, waits for this one, and holds every click until it comes.
  ["its largest file", isLargest],
] as const) {
  for (const how of ["the link", "the browser"]) {
    test(`a page without ${what} says so, and ${how} loads it again with the scene and the message`, async ({ page }) => {
      const file = await isLost();
      await lose(page, file);
      const address = await BOX;
      await page.setViewportSize({ width: 900, height: 500 });
      await page.goto(address);
      const playground = new Playground(page);
      await playground.message.fill("A chair with four legs");
      await expect(page.getByRole("alert")).toContainText(MISSING);
      await page.unroute(file);
      if (how === "the link") await page.getByRole("link", { name: "Load it again" }).click();
      else await page.reload();
      await playground.parts.first().waitFor();
      await expect(playground.partNames).toHaveText(["a"]);
      expect(page.url()).toBe(address);
      await expect(playground.message).toHaveValue("A chair with four legs");
      await expect(playground.send).toBeEnabled();
      expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
    });
  }
}

for (const second of ["", "The second"]) {
  test(`a message waits for a page that is awake, ${second ? "and gives way to a newer one" : "through two reloads"}, and comes back once`, async ({ page }) => {
    let wake = () => {};
    const awake = new Promise<void>((resolve) => (wake = resolve));
    await page.route("**/*.js", async (route) => {
      await awake;
      await route.continue();
    });
    await page.setViewportSize({ width: 900, height: 500 });
    await page.goto(await BOX, { waitUntil: "commit" });
    const playground = new Playground(page);
    const isAwake = () => page.getByRole("button", { name: "Top view" }).waitFor();
    await playground.message.fill("The first");
    await page.reload({ waitUntil: "commit" });
    await playground.message.waitFor();
    await page.reload({ waitUntil: "commit" });
    await playground.message.fill(second);
    wake();
    await isAwake();
    await expect(playground.message).toHaveValue(second || "The first");
    await playground.message.fill("");
    await page.reload();
    await isAwake();
    await expect(playground.message).toHaveValue("");
  });
}

test("a message that was sent after a visit to another page does not come back", async ({ playwright }) => {
  // Playwright turns off the memory of the browser for whole pages.
  const browser = await playwright.chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
  const page = await browser.newPage();
  await page.addInitScript(() => addEventListener("pageshow", ({ persisted }) => Object.assign(window, { isFromMemory: persisted })));
  const playground = await small(page, await BOX);
  await playground.message.fill("Sent later");
  // The browser takes no page that is still loading.
  await expect(async () => {
    await page.goto("http://localhost:4174/privacy");
    await page.goBack({ waitUntil: "commit" });
    expect(await page.evaluate(() => Reflect.get(window, "isFromMemory"))).toBe(true);
  }).toPass();
  await expect(playground.message).toHaveValue("Sent later");
  await playground.message.fill("");
  await page.reload();
  await page.getByRole("button", { name: "Top view" }).waitFor();
  await expect(playground.message).toHaveValue("");
  await browser.close();
});

test("the largest file comes late and gets lost twice, and the page still works", async ({ page }) => {
  const file = await lose(page, await isLargest(), { times: 2, after: 400 });
  await page.goto("/", { waitUntil: "commit" });
  const playground = new Playground(page);
  await playground.message.fill("A chair");
  await playground.parts.first().waitFor();
  await expect(playground.message).toHaveValue("A chair");
  expect(file.asked).toBe(3);
});

test("a file that gets lost before the styles arrive is asked for again", async ({ page }) => {
  let lost = () => {};
  const loss = new Promise<void>((resolve) => (lost = resolve));
  await page.route(/\.css$/, async (route) => {
    await loss;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  const largest = await isLargest();
  await lose(page, largest, { times: 1 });
  page.on("requestfinished", (request) => largest(new URL(request.url())) && lost());
  await page.goto("/", { waitUntil: "commit" });
  await new Playground(page).parts.first().waitFor();
});

for (const [width, height] of [
  [1440, 900],
  [1100, 800],
  [830, 700],
  [390, 780],
]) {
  test(`the words about a lost file are in sight, over no button, in a window of ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.install();
    await lose(page, await isLargest());
    await page.goto("/");
    const words = page.getByRole("alert");
    await expect(async () => {
      await page.clock.runFor(2000);
      await expect(words).toBeVisible({ timeout: 200 });
    }).toPass();
    const covered = await words.evaluate((box) => {
      const { left, right, top, bottom } = box.getBoundingClientRect();
      return [...document.querySelectorAll("button, textarea")]
        .filter((control) => control.checkVisibility({ visibilityProperty: true }) && !box.contains(control))
        .filter((control) => {
          const at = control.getBoundingClientRect();
          return at.left < right && at.right > left && at.top < bottom && at.bottom > top;
        })
        .map((control) => control.getAttribute("aria-label") ?? control.textContent);
    });
    expect(covered).toEqual([]);
  });
}

/** A page of 900 by 500 with one box, because without a graphics card a large one takes long to draw. */
async function small(page: Page, address: string): Promise<Playground> {
  await page.setViewportSize({ width: 900, height: 500 });
  const playground = new Playground(page);
  await playground.appear(address);
  return playground;
}

test("the words about lost styles are in sight without the styles", async ({ page }) => {
  await page.route(/\.css$/, (route) => route.fulfill({ status: 404, body: "" }));
  await small(page, await BOX);
  const words = page.getByRole("alert").filter({ hasText: MISSING });
  await words.waitFor();
  const { x, y, width, height } = (await words.boundingBox())!;
  expect([x >= 0, y >= 0, x + width <= 900, y + height <= 500]).toEqual([true, true, true, true]);
});

/** The link to a shared scene that somebody made before. */
async function linkTo(script: string, page: Page): Promise<string> {
  const answer = await page.request.post("/api/rooms", { headers: { "sec-fetch-site": "same-origin" }, data: { script } });
  return `/${toHash(await answer.json())}`;
}

test("what a person writes while they invite stays, for them and for their friend", async ({ page }) => {
  await lose(page, await isRooms(), { times: 2 });
  // The server also takes a moment.
  await page.route("**/api/rooms", async (route) => {
    if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  const playground = await small(page, await BOX);
  await playground.parts.first().waitFor();
  const asksServer = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/rooms"));
  await page.getByRole("button", { name: "Invite" }).click();
  await playground.script.press("ControlOrMeta+End");
  await page.keyboard.insertText("b = box(2, 2, 2)\n");
  await asksServer;
  await page.keyboard.insertText("c = box(3, 3, 3)\n");
  await invitation(page).waitFor();
  await expect(playground.partNames).toHaveText(["a", "b", "c"]);
  await expect(playground.script).toContainText("c = box(3, 3, 3)");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.script).not.toContainText("c = box");
  await expect(playground.script).toContainText("a = box");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(playground.partNames).toHaveText(["a", "b", "c"]);

  // Now the page has only what a friend would get from the server.
  await page.reload();
  await playground.parts.first().waitFor();
  await expect(playground.partNames).toHaveText(["a", "b", "c"]);
});

test("a link to a shared scene says that it opens, and takes no text until then", async ({ page, claude }) => {
  claude.willAnswer();
  let arrives = () => {};
  const arrival = new Promise<void>((resolve) => (arrives = resolve));
  await page.route(await isRooms(), async (route) => {
    await arrival;
    await route.continue();
  });
  const friend = await small(page, await linkTo("a = box(1, 1, 1)\n", page));
  await expect(friend.waiting).toHaveText("Opening the shared scene");
  await friend.script.click();
  await page.keyboard.insertText("mine = box(9, 9, 9)");
  await expect(friend.script).not.toContainText("mine");
  await friend.ask("A lid");
  await expect(friend.message).toHaveValue("A lid");
  // The search does not send it either, and the link of the room stays in the address.
  await page.getByRole("button", { name: "Search actions" }).click();
  await page.keyboard.type("a zebra castle");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Copy link" })).toHaveAttribute("aria-disabled", "true");
  arrives();
  await friend.parts.first().waitFor();
  await expect(friend.partNames).toHaveText(["a"]);
  await expect(friend.waiting).toBeHidden();
  await expect(friend.message).toHaveValue("A lid");
  await expect(friend.send).toBeEnabled();
});

/** Someone else who has the link deletes the scene for everyone. */
const deleteRoom = (link: string, page: Page) =>
  page.evaluate(
    ([access, code]) =>
      new Promise<void>((resolve) => {
        const socket = new WebSocket(`${location.origin.replace("http", "ws")}/api/rooms/live`);
        socket.onopen = () => socket.send(JSON.stringify({ access, code, person: 1, secret: crypto.randomUUID() }));
        socket.onmessage = () => socket.send(new Uint8Array([4]));
        socket.onclose = () => resolve();
      }),
    link.slice("/#".length).split("="),
  );

test("a friend without an engine keeps their copy when the shared scene is deleted", async ({ page, claude }) => {
  claude.willAnswer();
  const script = "a = box(1, 1, 1)\n";
  const link = await linkTo(script, page);
  await page.route(ENGINE, (route) => route.fulfill({ status: 500, body: "" }));
  const friend = await small(page, link);
  await expect(friend.script).toContainText("a = box(1, 1, 1)");
  await deleteRoom(link, page);
  await expect(friend.conversation).toContainText("The shared scene was deleted. You now work on a copy of your own.");
  await expect(friend.script).toContainText("a = box(1, 1, 1)");
});

test("a shared scene that cannot be opened leaves a page that works, and opens after a reload", async ({ page }) => {
  const link = await linkTo("a = box(1, 1, 1)\n", page);
  const rooms = await isRooms();
  await lose(page, rooms);
  const friend = await small(page, link);
  await friend.conversation.getByRole("alert").waitFor();
  await expect(friend.conversation.getByRole("alert")).toHaveText(`${MISSING} Reload the page to open the shared scene.`);
  await friend.replaceScript("mine = box(9, 9, 9)");
  await expect(friend.partNames).toHaveText(["mine"]);
  await expect(friend.waiting).toBeHidden();

  expect(page.url()).toContain(link);
  await page.unroute(rooms);
  await page.reload();
  await friend.parts.first().waitFor();
  await expect(friend.partNames).toHaveText(["a"]);
});

test("whoever leaves between the code of the shared scenes and the connection has left", async ({ page }) => {
  // The browser works out the key to look, and that takes as long as the test wants.
  await page.addInitScript(() => {
    const { subtle } = crypto;
    const digest = subtle.digest.bind(subtle);
    const go = new Promise<void>((resolve) => Object.assign(window, { go: resolve }));
    subtle.digest = async (...input) => {
      Object.assign(window, { isInGap: true });
      await go;
      return digest(...input);
    };
  });
  const friend = await small(page, `/#edit=${"A".repeat(22)}`);
  await page.waitForFunction(() => "isInGap" in window);
  await friend.waiting.getByRole("button", { name: "Leave the shared scene" }).click();
  await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await friend.replaceScript("mine = box(9, 9, 9)");
  await expect(friend.partNames).toHaveText(["mine"]);
  await expect(page.getByText("Reconnecting")).toBeHidden();
  await expect(page.getByRole("button", { name: "Copy link" }).first()).toBeVisible();
});

for (const how of ["comes", "is lost"]) test(`whoever left before the code of the shared scenes ${how} keeps what they write`, async ({ page }) => {
  let ends = () => {};
  const end = new Promise<void>((resolve) => (ends = resolve));
  let connections = 0;
  page.on("websocket", () => connections++);
  await page.route(await isRooms(), async (route) => {
    await end;
    await (how === "comes" ? route.continue() : route.fulfill({ status: 500, body: "" }));
  });
  const friend = await small(page, `/#edit=${"A".repeat(22)}`);
  await friend.waiting.getByRole("button", { name: "Leave the shared scene" }).click();
  await friend.replaceScript("mine = box(9, 9, 9)");
  await expect(friend.partNames).toHaveText(["mine"]);
  ends();
  // Longer than all the tries for a file.
  await page.waitForTimeout(how === "comes" ? 2000 : 10_000);
  await expect(friend.script).toContainText("mine = box(9, 9, 9)");
  await expect(friend.conversation.getByRole("alert")).toHaveCount(0);
  expect([connections, new URL(page.url()).hash]).toEqual([0, `#edit=${"A".repeat(22)}`]);
});

test("a file that is gone for good has the same words in the chat and in the invitation, and makes no room", async ({ page, claude }) => {
  claude.willAnswer();
  const [client, rooms] = [await isClient(), await isRooms()];
  await lose(page, client, { status: 404 });
  await lose(page, rooms, { status: 404 });
  let made = 0;
  page.on("request", (request) => (made += Number(request.method() === "POST" && request.url().endsWith("/api/rooms"))));
  const playground = await small(page, await BOX);
  await playground.ask("Hello");
  await page.getByRole("button", { name: "Invite" }).click();
  const words = `${MISSING} Copy the link to your scene to keep it, then reload the page.`;
  await expect(playground.conversation.getByRole("alert")).toContainText(words);
  await expect(invitation(page).getByRole("alert")).toHaveText(words);
  expect(made).toBe(0);
});

test("an engine that arrives for a message also builds the scene that waited for it", async ({ page, claude }) => {
  claude.willAnswer(say("Here I am."));
  await page.route(ENGINE, (route) => route.fulfill({ status: 500, body: "" }));
  await page.clock.install();
  const playground = await small(page, await BOX);
  const pass = (until: () => Promise<void>) =>
    expect(async () => {
      await page.clock.runFor(2000);
      await until();
    }).toPass();
  const fast = { timeout: 200 };
  await pass(() => expect(playground.waiting).toContainText("The engine could not be downloaded", fast));
  await playground.ask("Hello");
  await pass(() => expect(playground.conversation.getByRole("alert")).toContainText("The engine could not be downloaded", fast));
  await page.unroute(ENGINE);
  await playground.conversation.getByRole("button", { name: "Try again" }).click();
  await playground.giveKey();
  await pass(() => expect(playground.conversation).toContainText("Here I am.", fast));
  await pass(() => expect(playground.parts.first()).toBeVisible(fast));
  await expect(playground.waiting).toBeHidden();
});

test("a page that breaks says so, and its button loads it again", async ({ page }) => {
  // A browser without WebGL, the first time.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("test.visited")) return;
    sessionStorage.setItem("test.visited", "yes");
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toHaveText("Something went wrong in Alchemesh.");
  await page.getByRole("button", { name: "Reload" }).click();
  await new Playground(page).parts.first().waitFor();
});

test("what a person writes before the page is awake stays, and can be sent", async ({ page, claude }) => {
  claude.willAnswer(say("Here I am."));
  let wake = () => {};
  const awake = new Promise<void>((resolve) => (wake = resolve));
  await page.route("**/*.js", async (route) => {
    await awake;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const playground = new Playground(page);
  await playground.message.pressSequentially("A chair");
  wake();
  await expect(playground.send).toBeEnabled();
  await expect(playground.message).toHaveValue("A chair");
  await playground.send.click();
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A chair");
  await expect(playground.conversation).toContainText("Here I am.");
});

test("a message waits for a client that takes 25 seconds to come", async ({ page, claude }) => {
  claude.willAnswer(say("Here I am."));
  let arrives = () => {};
  const arrival = new Promise<void>((resolve) => (arrives = resolve));
  await page.route(await isClient(), async (route) => {
    await arrival;
    await route.continue();
  });
  await page.clock.install();
  const playground = new Playground(page);
  await playground.appear("/");
  await playground.ask("Hello");
  await page.clock.fastForward(25_000);
  await expect(playground.stop).toBeVisible();
  await expect(playground.conversation.getByRole("alert")).toBeHidden();
  arrives();
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Here I am.");
});

test("a person can stop a message whose client does not come, and send it again when it does", async ({ page, claude }) => {
  claude.willAnswer(say("Here I am."));
  await page.route(await isClient(), () => new Promise(() => {}));
  const playground = new Playground(page);
  await playground.appear("/");
  await playground.ask("Hello");
  await playground.stop.click();
  await expect(playground.send).toBeVisible();
  await expect(playground.message).toBeEditable();
  expect(claude.received).toHaveLength(0);
});
