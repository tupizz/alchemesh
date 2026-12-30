/** The steps of an answer: what each of them says, and where they go when it ends. */
import type { Answer, Block } from "../../src/agent/replay.ts";
import { expect, type Playground, test } from "./playground.ts";

const STOOL = `units("mm")
base = cyl(40, 8, z0=0)
post = cyl(6, 80, z0=8)
seat = cyl(45, 6, z0=88)
`;
const write = (script: string): Block => ({ tool: "write_script", input: { script } });
const edit = (old_text: string, new_text: string): Block => ({ tool: "edit_script", input: { old_text, new_text } });
const LOOK: Block = { tool: "look", input: { view: "iso" } };
const CHECK: Block = { tool: "check", input: { part: "" } };
const say = (text: string): Answer => ({ blocks: [{ text }] });

const step = (playground: Playground, words: string) => playground.conversation.locator(".step").filter({ hasText: words });
const shown = (playground: Playground) => playground.conversation.locator(".step:visible");
const crosses = (playground: Playground) => playground.conversation.locator('.step[data-state="failed"]:visible');
const work = (playground: Playground) => playground.conversation.getByRole("button", { name: /^Worked for/ });

async function answered(playground: Playground, ask: string, last: string): Promise<void> {
  await playground.ask(ask);
  if (!(await playground.page.getByRole("combobox", { name: "Model" }).isVisible())) await playground.giveKey();
  await expect(playground.conversation).toContainText(last);
  await expect(playground.send).toBeVisible();
}

test("only the step that changed the script says how much, also when they all arrive together", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [write(STOOL), LOOK, CHECK, edit("cyl(45, 6", "cyl(60, 6"), LOOK] }, say("A stool."));
  await answered(playground, "A stool", "A stool.");
  // The lamp had 5 parts and the stool has 3.
  await expect(step(playground, "Wrote the script")).toContainText("+3 −5 parts");
  await expect(step(playground, "Edited the script")).toContainText("1 line");
  await expect(step(playground, "Edited the script")).not.toContainText("part");
  await expect(step(playground, "Looked at the scene")).toHaveText(["Looked at the scene", "Looked at the scene"]);
  await expect(step(playground, "Measured")).toHaveText("Measured");
});

test("a look and a measure after a script that failed are one line with it, and once it is corrected nothing looks failed", async ({ playground, claude }) => {
  const seen = Promise.withResolvers<void>();
  claude.willAnswer({ blocks: [write(`${STOOL}cap = cone_of_doom(3)\n`), LOOK, LOOK, CHECK] }, { blocks: [edit("cone_of_doom(3)", "cyl(3, 3, z0=94)")], thinksUntil: [seen.promise] }, say("A stool with a cap."));
  await playground.ask("A stool with a cap");
  await playground.giveKey();
  // While nobody has corrected it, it is one failure and not four.
  await expect(crosses(playground)).toHaveCount(1);
  await expect(crosses(playground)).toContainText("Wrote a script with an error, and could not check it");
  await expect(shown(playground)).toHaveCount(1);
  seen.resolve();
  await expect(playground.conversation).toContainText("A stool with a cap.");
  await expect(playground.send).toBeVisible();
  await expect(playground.conversation.locator('.step[data-state="failed"]')).toHaveCount(0);
  await expect(step(playground, "Wrote a script with an error, fixed later")).toHaveCount(1);
});

test("a change that was never made stays a failure, also beside another one that worked", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [write(STOOL)] }, { blocks: [edit("no such line", "x"), edit("cyl(45, 6", "cyl(60, 6")] }, say("A wider seat."));
  await answered(playground, "A stool with a wide seat", "A wider seat.");
  await expect(crosses(playground)).toHaveText("An edit did not work");
});

test("the steps of an answer that ended are one line, which opens to all of them with the keyboard", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ thinking: "Three legs." }, { text: "First the stool." }, write(STOOL), LOOK], thinksMs: 1200 }, { blocks: [edit("cyl(45, 6", "cyl(60, 6"), LOOK, CHECK] }, say("A stool with a wide seat."));
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A stool with a wide seat.");
  await expect(work(playground)).toHaveText(/^Worked for \d+ s, 5 steps$/);
  await expect(shown(playground)).toHaveCount(0);
  await expect(playground.conversation.getByText(/^Thought for/)).toBeHidden();
  await expect(playground.conversation.getByText("First the stool.")).toBeVisible();
  // The picture of the scene under it does not push it away.
  await expect(playground.conversation.getByText("A stool with a wide seat.")).toBeInViewport({ ratio: 1 });
  await expect(playground.conversation.getByRole("img", { name: "The scene after this answer" })).toBeVisible();

  await expect(work(playground)).toHaveAttribute("aria-expanded", "false");
  await work(playground).focus();
  await page.keyboard.press("Enter");
  await expect(work(playground)).toHaveAttribute("aria-expanded", "true");
  await expect(shown(playground)).toHaveText([/^Wrote the script/, /^Looked at/, /^Edited the script/, /^Looked at/, /^Measured/]);
  await expect(playground.conversation.getByText(/^Thought for/)).toBeVisible();
  await expect(work(playground)).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(shown(playground)).toHaveCount(0);
});

test("the last step is in sight while the model works, on a phone too", async ({ playground, page, claude }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Chat" }).click();
  const seen = Promise.withResolvers<void>();
  claude.willAnswer({ blocks: [write(STOOL), LOOK, LOOK, LOOK] }, { blocks: [LOOK, LOOK, CHECK] }, { ...say("Done."), thinksUntil: [seen.promise] });
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(step(playground, "Measured")).toBeInViewport({ ratio: 1 });
  await expect(playground.conversation.getByRole("status")).toBeInViewport({ ratio: 1 });
  await expect(work(playground)).toHaveCount(0);
  seen.resolve();
  await expect(playground.conversation).toContainText("Done.");
  await expect(work(playground)).toBeVisible();
});

test("a failure that stayed is in sight beside the folded steps", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [write(STOOL), LOOK] }, { blocks: [edit("no such line", "x")] }, say("The seat is as it was."));
  await answered(playground, "A stool with a wide seat", "The seat is as it was.");
  await expect(work(playground)).toHaveText(/3 steps$/);
  await expect(shown(playground)).toHaveText(["An edit did not work"]);
});

test("a single step stays as it is", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [write(STOOL)] }, say("A stool."));
  await answered(playground, "A stool", "A stool.");
  await expect(step(playground, "Wrote the script")).toBeVisible();
  await expect(work(playground)).toHaveCount(0);
});
