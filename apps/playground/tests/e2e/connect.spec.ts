import type { Page } from "@playwright/test";
import { OPENROUTER_KEY } from "./fake-claude.ts";
import { expect, test } from "./playground.ts";

const say = (text: string) => ({ blocks: [{ text }] });
const thought = (text: string) => ({ blocks: [{ thinking: "Hm." }, { text }] });
const SCENE = 'units("mm")\nplate = box(30, 20, 4)\n';

/** Goes to OpenRouter in the window that opens, and allows the key. */
async function allow(page: Page) {
  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Continue with OpenRouter" }).click();
  const window = await opened;
  const closed = window.waitForEvent("close");
  await window.getByRole("link", { name: "Authorize" }).click();
  await closed;
}

test("a person connects OpenRouter, and the scene and the message are still there", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Two holes."));
  await playground.replaceScript(SCENE);
  await playground.ask("Add two holes");
  await allow(page);

  await expect(playground.conversation).toContainText("Two holes.");
  await expect(playground.script).toContainText("plate = box(30, 20, 4)");
  const [{ host, path, key, body }] = claude.received;
  expect({ host, path, key, model: body.model }).toEqual({ host: "openrouter.ai", path: "/api/v1/messages", key: OPENROUTER_KEY, model: "anthropic/claude-opus-5.6" });
  expect(JSON.stringify(body.messages)).toContain("plate = box(30, 20, 4)");

  const [asked] = claude.signIns;
  expect(asked).toMatchObject({ code_challenge_method: "S256", limit: "5", expiration: "7-days", key_label: "Alchemesh" });
  expect(asked.state.length).toBeGreaterThan(20);
  expect(new URL(asked.callback_url).pathname).toBe("/connected");
});

test("the key of OpenRouter is never stored, and a reload forgets it", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Hello."));
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await allow(page);
  await playground.ask("Hello");
  await expect(playground.conversation).toContainText("Hello.");
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, document.documentElement.outerHTML]));
  expect(kept).not.toContain(OPENROUTER_KEY);

  await playground.open();
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
});

test("a code that belongs to someone else does not connect", async ({ playground, page, claude, context }) => {
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("link", { name: "Continue with OpenRouter" })).toHaveAttribute("href", /state=/);
  const stranger = await context.newPage();
  await stranger.goto("/connected?code=code-1&state=not-ours");
  await expect(stranger.getByText("You can close this window.")).toBeVisible();
  expect(stranger.url()).not.toContain("code-1");
  await page.waitForTimeout(500);
  // This page did not even try the code, and still waits for its own.
  await expect(playground.connect.getByRole("alert")).toBeHidden();
  await allow(page);
  await expect(page.getByRole("button", { name: "Connection" })).toBeVisible();
  expect(claude.received).toHaveLength(0);
});

test("when OpenRouter gives no key, the person can try again", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Here I am."));
  claude.refusesKeys = true;
  await playground.ask("Hello");
  await allow(page);
  await expect(playground.connect.getByRole("alert")).toContainText("OpenRouter did not finish");

  claude.refusesKeys = false;
  await expect.poll(() => page.getByRole("link", { name: "Continue with OpenRouter" }).getAttribute("href")).not.toContain(claude.signIns[0].state);
  await allow(page);
  await expect(playground.conversation).toContainText("Here I am.");
});

test("GPT answers in the same conversation, without the thinking of Claude", async ({ playground, page, claude }) => {
  claude.willAnswer(thought("I am Claude."), thought("I am GPT."), thought("Claude again."));
  await playground.ask("Who are you?");
  await allow(page);
  await expect(playground.conversation).toContainText("I am Claude.");
  await expect(playground.send).toBeVisible();

  await page.getByLabel("Model").selectOption("GPT-6.2 Sol");
  await playground.ask("And you?");
  await expect(playground.conversation).toContainText("I am GPT.");
  await expect(playground.send).toBeVisible();
  await page.getByLabel("Model").selectOption("Sonnet 5.6");
  await playground.ask("And now?");
  await expect(playground.conversation).toContainText("Claude again.");

  const [, second, third] = claude.received.map(({ body }) => body);
  expect(second.model).toBe("openai/gpt-6.2-sol");
  expect(JSON.stringify(second.messages)).toContain("I am Claude.");
  expect(JSON.stringify([second.messages, third.messages])).not.toContain('"thinking"');
  expect(third.model).toBe("anthropic/claude-sonnet-5.6");
});

test("a message that waited for a connection goes back to the field when the person gives up", async ({ playground, page }) => {
  await playground.ask("A chair");
  await expect(playground.connect).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(playground.connect).toBeHidden();
  await expect(playground.message).toHaveValue("A chair");
});
