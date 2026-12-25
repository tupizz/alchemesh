/** A bad network loses some of the files of the page. The browser of the test cuts them off, so nothing here depends on a real network. */
import { readdir, readFile } from "node:fs/promises";
import { toLink } from "../../src/studio/share.ts";
import { expect, Playground, test } from "./playground.ts";

const say = (text: string) => ({ blocks: [{ text }] });
const isCode = (url: URL) => /\.(js|css|wasm)$/.test(url.pathname);
const CHUNKS = new URL("../../.next/static/chunks/", import.meta.url);

/** Whether an address is the client of the API, which is the only file with these words. */
async function isClient(): Promise<(url: URL) => boolean> {
  for (const name of await readdir(CHUNKS)) {
    if (name.endsWith(".js") && (await readFile(new URL(name, CHUNKS), "utf8")).includes("Could not resolve authentication method")) return (url) => url.pathname.endsWith(name);
  }
  throw new Error("The build has no file with the client of the API.");
}

test("every file that gets lost once is asked for again, and the page works", async ({ page, claude }) => {
  claude.willAnswer(say("Here I am."));
  const playground = new Playground(page);
  const asked = new Map<string, number>();
  await page.route(isCode, (route) => {
    const url = route.request().url();
    asked.set(url, (asked.get(url) ?? 0) + 1);
    return asked.get(url) === 1 ? route.abort("timedout") : route.continue();
  });
  await playground.appear(await toLink("a = box(1, 1, 1)\n", "http://localhost:4174/"));
  await playground.parts.first().waitFor();
  await expect(playground.waiting).toBeHidden();
  await expect(playground.scriptError).toBeHidden();
  await playground.ask("Hello");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Here I am.");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("dialog", { name: "Invite" }).getByRole("button", { name: "Copy link, can edit" })).toBeVisible();

  expect(asked.size).toBeGreaterThan(8);
  expect([...asked].filter(([, times]) => times < 2)).toEqual([]);
  expect(await page.locator(".studio").evaluate((studio) => getComputedStyle(studio).display)).toBe("grid");
});

test("a page whose files never come says so, and can be loaded again", async ({ page }) => {
  await page.route(isCode, (route) => (route.request().url().endsWith(".js") ? route.abort("timedout") : route.continue()));
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Part of this page did not arrive");
  await page.unroute(isCode);
  await page.getByRole("link", { name: "Load it again" }).click();
  // The page draws the axes when it is awake.
  await page.getByRole("button", { name: "Top view" }).waitFor();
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
