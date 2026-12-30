/** What the conversation shows of the work of the model. */
import { expect, test } from "./playground.ts";

const STOOL = `units("mm")
base = cyl(40, 8, z0=0)
post = cyl(6, 80, z0=8)
seat = cyl(45, 6, z0=88)
`;
const say = (text: string) => ({ blocks: [{ text }] });

test("the thinking stays in the conversation, in one line that opens", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ thinking: "Three legs never wobble." }, { text: "A stool with three legs." }] });
  await playground.ask("How many legs?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A stool with three legs.");
  const line = playground.conversation.getByText(/^Thought for \d+ s$/);
  await expect(line).toBeVisible();
  await expect(page.getByText("Three legs never wobble.")).toBeHidden();
  await line.click();
  await expect(page.getByText("Three legs never wobble.")).toBeVisible();
});

test("each step says what it changed, and opens the lines", async ({ playground, claude }) => {
  claude.willAnswer(
    { blocks: [{ tool: "write_script", input: { script: STOOL } }] },
    { blocks: [{ tool: "edit_script", input: { old_text: "cyl(45, 6", new_text: "cyl(60, 6" } }] },
    { blocks: [{ tool: "edit_script", input: { old_text: "nothing like this", new_text: "x" } }] },
    say("A stool."),
  );
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A stool.");
  await playground.conversation.getByRole("button", { name: /^Worked for/ }).click();
  // The lamp had 5 parts, and the stool has 3.
  const wrote = playground.conversation.getByRole("group").filter({ hasText: "Wrote the script" });
  await expect(wrote).toContainText("+3 −5 parts");
  const edited = playground.conversation.locator(".step").filter({ hasText: "Edited the script" });
  await expect(edited).toContainText("1 line");
  await expect(edited).not.toContainText("parts");
  await edited.getByText("Edited the script").click();
  await expect(edited.locator("del")).toHaveText(["seat = cyl(45, 6, z0=88)"]);
  await expect(edited.locator("ins")).toHaveText(["seat = cyl(60, 6, z0=88)"]);
  await expect(edited).not.toContainText("units");
  await expect(edited.locator("ins")).toBeInViewport({ ratio: 1 });
  await expect(playground.conversation).toContainText("An edit did not work");
});

test("a step that failed says how much it wrote, and nothing about parts that did not change", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: "a = cyl(40, 8)\nb = cylinder_of_doom(1)\nc = box(1, 1, 1)\n" } }] }, say("I made a mistake."));
  await playground.ask("Go");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("I made a mistake.");
  const step = playground.conversation.locator(".step").filter({ hasText: "Wrote a script with an error" });
  await expect(step).toContainText(/\d+ lines/);
  await expect(step).not.toContainText("part");
});

test("the picture that the model saw opens large, and closes with a key", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "look", input: { view: "iso" } }] }, say("I see a lamp."));
  await playground.parts.getByRole("button", { name: "foot", exact: true }).click();
  await playground.ask("What do you see?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("I see a lamp.");
  const small = playground.conversation.getByRole("button", { name: "The scene at this step, open it large" });
  const width = (await small.boundingBox())!.width;
  await small.click();
  const large = page.getByRole("dialog").getByRole("img");
  expect((await large.boundingBox())!.width).toBeGreaterThan(width * 3);
  await page.keyboard.press("Escape");
  await expect(large).toBeHidden();
  await expect(playground.properties.getByRole("heading")).toHaveText("foot");
});

test("the message shows the part that goes with it, and it can be left out", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Taller."), say("Brighter."));
  const composer = page.getByRole("form", { name: "Message" });
  await expect(composer.getByRole("button", { name: /Leave out/ })).toHaveCount(0);
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  await expect(composer).toContainText("shade");
  await playground.ask("Make it taller");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Taller.");
  await expect(playground.conversation.locator(".person")).toContainText("shade");

  await composer.getByRole("button", { name: "Leave out shade" }).click();
  await expect(composer).not.toContainText("shade");
  await expect(playground.message).toBeFocused();
  await playground.ask("Brighter light");
  await expect(playground.conversation).toContainText("Brighter.");
  const [first, second] = claude.received.map(({ body }) => JSON.stringify(body.messages.at(-1)));
  expect(first).toContain("<selected_part>shade</selected_part>");
  expect(second).not.toContain("selected_part");
});

test("a list in an answer is a list, with the second line of a point under its first", async ({ playground, claude }) => {
  const text = "The parts fit like this.\n\n**Fits**\n- **Lid:** goes in from the back and rests on an edge that is wide enough to hold it while the glue dries.\n- **Pins:** two each, 3 mm.\n  - The left one is longer.\n\nThen print it:\n1. The body\n2. The lid\n\nIt is 180 - 20 mm wide.";
  claude.willAnswer(say(text));
  await playground.ask("How does it fit?");
  await playground.giveKey();
  const answer = playground.conversation.locator(".answer");
  await expect(answer).toContainText("180 - 20 mm wide.");
  await expect(answer.getByRole("list")).toHaveCount(3);
  await expect(answer.getByRole("listitem")).toHaveCount(5);
  await expect(answer).not.toContainText("- Lid");
  await expect(answer).not.toContainText("**");
  await expect(answer.getByRole("list").nth(1)).toHaveText("The left one is longer.");
  await expect(answer.locator("ol")).toHaveText(/The body\s*The lid/);
  // Every line of a long point starts at the same place.
  const starts = await answer.getByRole("listitem").first().evaluate((item) => {
    const range = document.createRange();
    range.selectNodeContents(item);
    return [...new Set([...range.getClientRects()].filter(({ width }) => width > 0).map(({ top, left }) => [Math.round(top / 8), Math.round(left)] as const).reduce((lines, [top, left]) => lines.set(top, Math.min(left, lines.get(top) ?? Infinity)), new Map<number, number>()).values())];
  });
  expect(starts).toHaveLength(1);
});
