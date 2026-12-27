import { expect, Playground, test } from "./playground.ts";

const BOX = `a = box(1, 1, 1)\nb = box(1, 1, 1) | move(2, 0, 0)\nc = box(1, 1, 1) | move(4, 0, 0)\n`;
const LAMP = ["bulb", "foot", "shade", "stem", "switch"];
const say = (text: string) => ({ blocks: [{ text }] });

for (const { name, call, reason } of [
  { name: "an input that does not match the tool", call: { tool: "write_script", input: { text: BOX } }, reason: "INVALID_INPUT" },
  { name: "an edit of text that is not there", call: { tool: "edit_script", input: { old_text: "no such text", new_text: "x" } }, reason: "not" },
  { name: "a script that the engine refuses", call: { tool: "edit_script", input: { old_text: "foot = cyl(70", new_text: "foot = cylinder_of(70" } }, reason: "line 7" },
]) {
  test(`Claude is told about ${name}`, async ({ playground, claude }) => {
    claude.willAnswer({ blocks: [call] }, say("I will try something else."));
    await playground.ask("Change it");
    await playground.giveKey();
    await expect(playground.conversation).toContainText("I will try something else.");

    const [result] = claude.received[1].body.messages.at(-1)!.content;
    expect(result.is_error).toBe(true);
    expect(JSON.stringify(result.content)).toContain(reason);
    await expect(playground.partNames).toHaveText(LAMP);
  });
}

test("the text of an edit that the engine refuses stays in the script, so Claude only corrects it", async ({ playground, claude }) => {
  const edit = (old_text: string, new_text: string) => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
  claude.willAnswer(edit("foot = cyl(70", "foot = cylinder_of(75"), edit("cylinder_of(75", "cyl(75"), say("The foot is wider."));
  await playground.ask("Make the foot wider");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("The foot is wider.");

  const [refused, corrected] = claude.received.slice(1).map(({ body }) => body.messages.at(-1)!.content[0]);
  expect([refused.is_error, corrected.is_error]).toEqual([true, false]);
  await expect(playground.script).toContainText("foot = cyl(75");
  await expect(playground.scriptError).toBeHidden();
});

test("Claude is asked again when its tool call is not JSON", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { raw: '{"script": "a = box(1, 1, 1)\\n" oops' } }] }, { blocks: [{ tool: "write_script", input: { script: BOX } }] }, say("Three boxes."));
  await playground.ask("Three boxes");
  await playground.giveKey();

  await expect(playground.conversation).toContainText("Three boxes.");
  await expect(playground.partNames).toHaveText(["a", "b", "c"]);
});

for (const { name, answer, words, action } of [
  { name: "a wrong key", answer: { status: 401, type: "authentication_error", message: "invalid x-api-key" }, words: "did not accept this key", action: "Anthropic API key" },
  { name: "a key without credit", answer: { status: 402, type: "billing_error", message: "no credit" }, words: "no credit left", action: "Anthropic API key" },
  { name: "a rate limit", answer: { status: 429, type: "rate_limit_error", message: "slow down", headers: { "retry-after": "30" } }, words: "Try again in 30 seconds", action: "Try again" },
  { name: "an overload", answer: { status: 529, type: "overloaded_error", message: "Overloaded" }, words: "overloaded", action: "Try again" },
]) {
  test(`${name} is named, and the message can be sent again`, async ({ playground, page, claude }) => {
    claude.willAnswer(answer, say("Here I am."));
    await playground.ask("Hello");
    await playground.giveKey("sk-ant-first");
    await expect(playground.conversation.getByRole("alert")).toContainText(words);

    if (action === "Try again") await page.getByRole("button", { name: action }).click();
    else await playground.giveKey("sk-ant-second");

    await expect(playground.conversation).toContainText("Here I am.");
    const [, second] = claude.received;
    expect(second.key).toBe(action === "Try again" ? "sk-ant-first" : "sk-ant-second");
    expect(second.body.messages).toHaveLength(1);
  });
}

for (const { name, end } of [
  { name: "the connection drops", end: "drop" },
  { name: "the person presses stop", end: "stop" },
]) {
  test(`when ${name} in the middle of a script, the finished lines stay`, async ({ playground, claude }) => {
    claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: BOX } }], holdAfter: "c = box(1, " });
    await playground.ask("Three boxes");
    await playground.giveKey();
    await claude.held;
    await expect(playground.script).toContainText("c = box(1");

    if (end === "stop") await playground.stop.click();
    else claude.hangUp();

    await expect(playground.send).toBeVisible();
    await expect(playground.script).not.toContainText("c = ");
    await expect(playground.partNames).toHaveText(["a", "b"]);
    await expect(playground.scriptError).toBeHidden();
    await expect(playground.conversation.getByRole("button", { name: "Try again" })).toBeVisible({ visible: end === "drop" });
    expect(claude.received).toHaveLength(1);
    claude.resume();
  });
}

test.describe("the network falls right after the first scene", () => {
  test.beforeEach(async ({ page, claude }) => {
    claude.willAnswer();
    // The page gets the client of the API when it has nothing else to do. Here that moment did not come.
    await page.addInitScript(() => {
      window.requestIdleCallback = () => 0;
    });
    await new Playground(page).open();
    await page.context().setOffline(true);
  });

  test("a message says so, and goes out when the network is back", async ({ page, claude }) => {
    const playground = new Playground(page);
    await playground.ask("Hello");
    await expect(playground.conversation.getByRole("alert")).toContainText("The connection to Alchemesh was lost.");
    await expect(playground.send).toBeVisible();

    await page.context().setOffline(false);
    claude.willAnswer(say("Here I am."));
    await playground.conversation.getByRole("button", { name: "Try again" }).click();
    await playground.giveKey();
    await expect(playground.conversation).toContainText("Here I am.");
  });

  test("the demo says so, and plays when the network is back", async ({ page, claude }) => {
    const playground = new Playground(page);
    await page.getByRole("button", { name: "A little toy camper van" }).click();
    await expect(playground.conversation.getByRole("alert")).toContainText("The connection to Alchemesh was lost.");

    await page.context().setOffline(false);
    await playground.conversation.getByRole("button", { name: "Try again" }).click();
    await expect(playground.script).toContainText("wheel_r");
    expect(claude.received).toHaveLength(0);
  });
});
