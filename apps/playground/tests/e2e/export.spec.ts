/** The file of a conversation, from the button to the disk. The cases that matter most are those that went wrong. */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { allow, expect, Playground, test } from "./playground.ts";
import { OPENROUTER_KEY } from "./fake-claude.ts";

const COMMAND = fileURLToPath(new URL("../../../../scripts/conversation.mjs", import.meta.url));
const STOOL = 'units("mm")\nseat = cyl(150, 20)\n';
const write = (script: string) => ({ blocks: [{ thinking: "A plan." }, { tool: "write_script", input: { script } }] });
const LOOK = { blocks: [{ tool: "look", input: { view: "iso" } }] };
const say = (text: string) => ({ blocks: [{ text }] });

const open = (page: Page) => page.getByRole("button", { name: "Conversation", exact: true }).click();
const dialog = (page: Page) => page.getByRole("dialog", { name: "Conversation" });

/** Presses the button, and gives back where the file is and what it says. */
async function download(page: Page) {
  await open(page);
  const [file] = await Promise.all([page.waitForEvent("download"), dialog(page).getByRole("button", { name: "Download the conversation" }).click()]);
  await dialog(page).getByRole("button", { name: "Close" }).click();
  const path = await file.path();
  const text = await readFile(path, "utf8");
  return { name: file.suggestedFilename(), path, text, ...JSON.parse(text) };
}

test("after an error and a second try, the file has both, the picture and no key, and the command reads it", async ({ playground, page, claude }, info) => {
  claude.willAnswer({ status: 529, type: "overloaded_error", message: "Overloaded sk-ant-secret-0123" }, write(STOOL), LOOK, say("A stool."));
  await playground.ask("A stool");
  await playground.giveKey("sk-ant-secret-0123", { keep: true });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(playground.conversation).toContainText("A stool.");
  await expect(playground.send).toBeVisible();

  const { name, path, text, page: made, turns } = await download(page);
  expect(name).toBe("alchemesh.conversation.json");
  expect(text).not.toContain("sk-ant-secret-0123");
  expect(turns.map(({ end }: { end: { how: string } }) => end.how)).toEqual(["failed", "done"]);
  expect(turns[0].end.words).toContain("Claude is overloaded");
  const [wrote, looked] = turns[1].requests.map(({ blocks }: { blocks: object[] }) => blocks.at(-1));
  expect(wrote).toMatchObject({ tool: "write_script", ok: true, script: { after: STOOL } });
  expect(looked.image.data.length).toBeGreaterThan(500);
  expect(turns[1].requests[0].usage).toMatchObject({ input_tokens: 1000, output_tokens: 1000 });
  expect(made.version).toMatch(/^[a-f0-9]{40}$/);
  expect(made.engine).toMatch(/^\d+\.\d+\.\d+/);
  expect(made.browser).toContain("Chrome");

  const shown = execFileSync(process.execPath, [COMMAND, path], { encoding: "utf8" });
  await info.attach("command.txt", { body: shown });
  expect(shown).toContain("529");
  expect(shown).toContain("✓ write_script");
});

test("an answer that somebody stops has its file while it goes on and after, with the script that had arrived", async ({ playground, page, claude }) => {
  claude.willAnswer({ ...write(`${STOOL}leg = box(20, 20, 300)\nbar = box(5, 5, 5)\n`), holdAfter: "leg = box" });
  await playground.ask("A stool");
  await playground.giveKey();
  await claude.held;
  expect((await download(page)).turns[0].end).toBeNull();
  await playground.stop.click();
  await expect(playground.notices).toContainText("You stopped the answer");
  const { turns } = await download(page);
  expect(turns[0].end.how).toBe("stopped");
  expect(turns[0].requests[0].blocks.at(-1).input.raw).toContain("seat = cyl(150, 20)");
  claude.hangUp();
});

test("a conversation that got too long has its first messages in the file, and OpenRouter's key is not there", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), say("A stool."), { status: 413, type: "request_too_large", message: "Too large." }, say("It is oak."));
  await playground.ask("A stool");
  await allow(page);
  await expect(playground.conversation).toContainText("A stool.");
  await expect(playground.send).toBeVisible();
  await playground.ask("Which wood?");
  await expect(playground.conversation).toContainText("It is oak.");
  await expect(playground.send).toBeVisible();
  const { text, turns } = await download(page);
  expect(turns.map(({ asked, through }: { asked: string; through: string }) => [asked, through])).toEqual([["A stool", "openrouter"], ["Which wood?", "openrouter"]]);
  expect(turns[1].requests[0].error.status).toBe(413);
  expect(text).not.toContain(OPENROUTER_KEY);
});

test("a cleared conversation is gone from the file, and a remembered one is there after a reload, without a second key", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), say("A stool."), say("Oak."));
  await playground.ask("The first stool");
  await playground.giveKey("sk-ant-test", { keep: true });
  await expect(playground.conversation).toContainText("A stool.");
  await expect(playground.send).toBeVisible();
  await open(page);
  await dialog(page).getByRole("checkbox", { name: "Remember in this browser" }).check();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await page.reload();
  await expect(playground.conversation).toContainText("The first stool");
  const kept = await download(page);
  expect(kept.earlier.map(({ text }: { text: string }) => text)).toEqual(["The first stool", "A stool."]);
  expect(kept.turns).toEqual([]);

  await open(page);
  await dialog(page).getByRole("button", { name: "Clear the conversation" }).click();
  await open(page);
  await expect(dialog(page).getByRole("button", { name: "Download the conversation" })).toBeDisabled();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await playground.ask("Which wood?");
  await expect(playground.conversation).toContainText("Oak.");
  await expect(playground.send).toBeVisible();
  expect((await download(page)).text).not.toContain("The first stool");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("the window fits, and a tap saves the file", async ({ page, claude }) => {
    const playground = new Playground(page);
    await playground.openChat();
    claude.willAnswer(say("Hello."));
    await playground.ask("Hi");
    await playground.giveKey();
    await expect(playground.conversation).toContainText("Hello.");
    await page.getByRole("button", { name: "Conversation", exact: true }).tap();
    const button = dialog(page).getByRole("button", { name: "Download the conversation" });
    const box = (await dialog(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await Promise.all([page.waitForEvent("download"), button.tap()]);
  });
});

test("the search has it, only when there is a conversation", async ({ playground, page, claude }) => {
  const look = async () => {
    await page.keyboard.press("ControlOrMeta+K");
    await page.getByRole("combobox", { name: "Search actions" }).fill("download the conversation");
  };
  const option = page.getByRole("option", { name: /Download the conversation/ });
  await look();
  await expect(option).toHaveCount(0);
  await page.keyboard.press("Escape");
  claude.willAnswer(say("Hello."));
  await playground.ask("Hi");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Hello.");
  await look();
  await expect(option).toBeVisible();
  await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
});
