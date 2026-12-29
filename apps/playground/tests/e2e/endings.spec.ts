/** An answer that does not reach its end leaves a scene that works, and the conversation goes on. */
import type { Page } from "@playwright/test";
import type { Answer } from "../../src/agent/replay.ts";
import { expect, type Playground, test } from "./playground.ts";

const LAMP = ["bulb", "foot", "shade", "stem", "switch"];
const STOOL = `units("mm")
base = cyl(40, 8, z0=0)
post = cyl(6, 80, z0=8)
seat = cyl(45, 6, z0=88)
`;
const say = (text: string): Answer => ({ blocks: [{ text }] });
const write = (script: string): Answer => ({ blocks: [{ tool: "write_script", input: { script } }] });
const edit = (old_text: string, new_text: string): Answer => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
/** The model reached the most that one answer may have, in the middle of a script. */
const cutIn = (script: string): Answer => ({ blocks: [{ tool: "write_script", input: { raw: JSON.stringify({ script }).slice(0, -2) } }], stop: "max_tokens" });
const cutWhileThinking: Answer = { blocks: [{ thinking: "The seat is at 88, so" }], stop: "max_tokens" };

const alert = (playground: Playground) => playground.conversation.getByRole("alert");
const scriptOf = async (page: Page) => (await page.locator(".cm-line").allTextContents()).join("\n");

test("an answer that is cut in its first script leaves the finished parts, and the next message goes on from there", async ({ playground, claude }) => {
  claude.willAnswer(cutIn(`${STOOL}cushion = cyl(44, 1`), say("I will add the cushion."));
  await playground.ask("A stool with a cushion");
  await playground.giveKey();

  await expect(alert(playground)).toHaveText("The answer was too long and was cut, but the parts that were finished stay. Ask for it in smaller steps.");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await expect(playground.scriptError).toBeHidden();
  await expect(playground.script).not.toContainText("cushion");
  await expect(playground.conversation.locator(".step").last()).toHaveText("Did not finish the script");

  await playground.ask("Go on");
  await expect(playground.conversation).toContainText("I will add the cushion.");
  const sent = JSON.stringify(claude.received.at(-1)!.body.messages);
  for (const known of ["A stool with a cushion", "too long and was cut", "seat = cyl(45, 6, z0=88)", "Go on"]) expect(sent).toContain(known);
});

test("an answer that is cut while it writes a scene again leaves the one that worked", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), cutIn(`units("mm")\nfloor = box(900, 900, 4)\nwall = box(900, 4, 90`));
  await playground.ask("A stool");
  await playground.giveKey();

  await expect(alert(playground)).toHaveText("The answer was too long and was cut, but the last version that worked stays. Ask for it in smaller steps.");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  expect(await scriptOf(page)).toBe(STOOL);
});

test("a scene of the person is not lost when the answer that changes it is cut", async ({ playground, page, claude }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  claude.willAnswer(cutIn(`units("mm")\nfloor = box(900, 900, 4)\nwall = box(900, 4, 90`));
  await playground.ask("Make it more realistic");
  await playground.giveKey();

  await expect(alert(playground)).toHaveText("The answer was too long and was cut, so the scene is as it was before your message. Ask for it in smaller steps.");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  expect(await scriptOf(page)).toBe(STOOL);
});

test("an answer that is cut before it writes anything says so, and the model still knows what was asked", async ({ playground, claude }) => {
  claude.willAnswer(cutWhileThinking, write(STOOL), say("A stool."));
  await playground.ask("A stool with three legs");
  await playground.giveKey();
  await expect(alert(playground)).toHaveText("The answer was too long and was cut. Ask for it in smaller steps.");
  await expect(playground.partNames).toHaveText(LAMP);

  await playground.ask("Go on");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  const sent = JSON.stringify(claude.received[1].body.messages);
  expect(sent).toContain("A stool with three legs");
  expect(sent).toContain("too long and was cut");
});

test("an edit of the start lamp that is cut leaves the lamp, and says so", async ({ playground, page, claude }) => {
  const before = await scriptOf(page);
  const half = JSON.stringify({ old_text: "tall = 330", new_text: "tall = 500\nwide = box(900, 900, 4)\nmore = box(90" }).slice(0, -2);
  claude.willAnswer({ blocks: [{ tool: "edit_script", input: { raw: half } }], stop: "max_tokens" });
  await playground.ask("Make it taller");
  await playground.giveKey();
  await expect(alert(playground)).toHaveText("The answer was too long and was cut, so the scene is as it was before your message. Ask for it in smaller steps.");
  await expect(playground.partNames).toHaveText(LAMP);
  expect(await scriptOf(page)).toBe(before);
});

test("an answer that ends with a script that does not run leaves the last one that did", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), edit("cyl(45, 6", "cylinder_of_doom(45, 6"), say("A stool with a better seat."), say("Sorry."));
  await playground.ask("A stool");
  await playground.giveKey();

  await expect(alert(playground)).toHaveText("The last script did not run, but the last version that worked stays.");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await expect(playground.scriptError).toBeHidden();
  expect(await scriptOf(page)).toBe(STOOL);

  // The model does not take it for a change by hand.
  await playground.ask("What happened?");
  await expect(playground.conversation).toContainText("Sorry.");
  const sent = JSON.stringify(claude.received.at(-1)!.body.messages);
  expect(sent).toContain("The last script did not run");
  expect(sent.lastIndexOf("seat = cyl(45, 6, z0=88)")).toBeGreaterThan(sent.indexOf("cylinder_of_doom"));
});

test("an answer that needs too many steps leaves the last version that worked", async ({ playground, page, claude }) => {
  const measure: Answer = { blocks: [{ tool: "check", input: { part: "seat" } }] };
  claude.willAnswer(write(STOOL), ...Array.from({ length: 22 }, () => measure), edit("cyl(45, 6", "cylinder_of_doom(45, 6"), say("Now it is done."));
  await playground.ask("A stool");
  await playground.giveKey();

  await expect(alert(playground)).toHaveText("Claude stopped after 24 steps, but the last version that worked stays. Send a message to go on.");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  expect(await scriptOf(page)).toBe(STOOL);
  expect(claude.received).toHaveLength(24);

  await playground.ask("Go on");
  await expect(playground.conversation).toContainText("Now it is done.");
});

test("a connection that drops in the middle of an edit leaves the scene whole, and the message can be sent again", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), { ...edit("seat = cyl(45, 6, z0=88)", "seat = cyl(45, 6, z0=88)\nback = box(90, 6, 120, z0=94)"), holdAfter: "back = box(90" }, say("With a back."));
  await playground.ask("A chair");
  await playground.giveKey();
  await claude.held;
  claude.hangUp();

  await expect(alert(playground)).toContainText("The connection to Anthropic was lost, but the last version that worked stays.");
  expect(await scriptOf(page)).toBe(STOOL);
  await playground.conversation.getByRole("button", { name: "Try again" }).click();
  await expect(playground.conversation).toContainText("With a back.");
});

test("a script that the person left with an error is not taken away by an answer that does not touch it", async ({ playground, page, claude }) => {
  const mine = `${STOOL}cushion = cylinder_of_mine(44)\n`;
  await playground.replaceScript(mine);
  await expect(playground.scriptError).toBeVisible();
  claude.willAnswer(say("There is no cylinder_of_mine."), edit("cylinder_of_mine(44)", "cylinder_of_doom(44)"), say("Fixed."));
  await playground.ask("What is wrong?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("There is no cylinder_of_mine.");
  await expect(playground.send).toBeVisible();
  await expect(alert(playground)).toHaveCount(0);
  expect(await scriptOf(page)).toBe(mine);

  await playground.ask("Fix it");
  await expect(alert(playground)).toHaveText("The last script did not run, so the scene is as it was before your message.");
  expect(await scriptOf(page)).toBe(mine);
});

test("a script that only waits for a file of the person stays", async ({ playground, page, claude }) => {
  const waits = `${STOOL}chair = load("chair.glb")\n`;
  claude.willAnswer(write(waits), say("Drop chair.glb on the page."));
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await playground.ask("Put my chair.glb beside it");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Drop chair.glb on the page.");
  await expect(playground.send).toBeVisible();
  await expect(playground.scriptError).toContainText("This page does not have chair.glb");
  await expect(alert(playground)).toHaveCount(0);
  expect(await scriptOf(page)).toBe(waits);
});

test("who stops a new version keeps what they saw of it, reads so, and gets the one before back with undo", async ({ playground, page, claude }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  claude.willAnswer({ ...write(`units("mm")\nfloor = box(900, 900, 4)\nwall = box(900, 4, 900)\n`), holdAfter: "wall = box(900" });
  await playground.ask("Make it a room");
  await playground.giveKey();
  await claude.held;
  await playground.stop.click();
  await expect(playground.notices).toHaveText("You stopped the answer, but the parts that were finished stay.");
  await expect(playground.partNames).toHaveText(["floor"]);
  claude.resume();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  expect(await scriptOf(page)).toBe(STOOL);
});
