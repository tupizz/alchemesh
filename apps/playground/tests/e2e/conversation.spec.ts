/** A person goes on with one part, message after message. What the model gets is read from what left the page. */
import type { Page } from "@playwright/test";
import type { FakeClaude } from "./fake-claude.ts";
import { allow, expect, Playground, test } from "./playground.ts";

const MUG = `units("mm")
body = cyl(40, 95, z0=0) | cut(cyl(36, 95, z0=4)) | mat("clay", color=(0.9, 0.88, 0.82))
handle = torus(24, 5) | rot(90, 0, 0) | move(52, 0, 50) | mat("glaze", color=(0.9, 0.88, 0.82))
spoon = box(8, 120, 3, z0=0) | move(-80, 0, 0) | mat("steel", color=(0.7, 0.7, 0.72))
`;
const say = (text: string) => ({ blocks: [{ thinking: "A secret plan." }, { text }] });
const edit = (old_text: string, new_text: string) => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
const RED = edit('"glaze", color=(0.9, 0.88, 0.82)', '"glaze", color=(0.8, 0.1, 0.1)');

const choose = (playground: Playground, part: string) => playground.parts.getByRole("button", { name: part, exact: true }).click();
const leaveOut = (page: Page) => page.getByRole("button", { name: /^Leave out/ }).click();
const along = (page: Page) => page.getByRole("checkbox", { name: "Also send the earlier messages" });

/** Says something, and gives back the last message of the first request that it caused. */
async function turn(playground: Playground, claude: FakeClaude, text: string, ...answers: Parameters<FakeClaude["willAnswer"]>): Promise<string> {
  claude.willAnswer(...answers);
  await playground.ask(text);
  await expect(playground.conversation.locator(".answer").last()).toHaveText((answers.at(-1) as ReturnType<typeof say>).blocks[1].text!);
  await expect(playground.send).toBeVisible();
  return sent(claude);
}
const sent = (claude: FakeClaude) => claude.received[0].body.messages.at(-1)!.content.map(({ text }) => text ?? "").join("\n");

/** A mug, its handle a little larger, and nothing selected after it. */
async function largerHandle(playground: Playground, page: Page, claude: FakeClaude): Promise<void> {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: MUG } }] }, say("A mug and a spoon."));
  await playground.ask("A mug with a spoon beside it");
  await playground.giveKey("sk-ant-test", { keep: true });
  await expect(playground.conversation).toContainText("A mug and a spoon.");
  await expect(playground.send).toBeVisible();
  await choose(playground, "handle");
  await turn(playground, claude, "Make this larger", edit("torus(24, 5)", "torus(28, 5)"), say("Larger."));
  await leaveOut(page);
}

async function remember(page: Page, isWanted = true): Promise<void> {
  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Conversation" });
  await dialog.getByRole("checkbox", { name: "Remember in this browser" }).setChecked(isWanted);
  await dialog.getByRole("button", { name: "Close" }).click();
}

/** Brings another account. */
async function connect(playground: Playground, page: Page, key: string): Promise<void> {
  await page.getByRole("button", { name: "Connection", exact: true }).click();
  await playground.connect.getByRole("button", { name: "Anthropic API key" }).click();
  await playground.connect.getByLabel("Anthropic API key", { exact: true }).fill(key);
  await page.getByRole("button", { name: "Use key" }).click();
  await expect(playground.connect).toHaveCount(0);
}

/** Everything that this browser has on its disk. */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const opening = indexedDB.open("alchemesh");
        opening.onsuccess = () => {
          const all = opening.result.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => (opening.result.close(), resolve(JSON.stringify([all.result, { ...localStorage }, { ...sessionStorage }])));
        };
      }),
  );
const action = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Search actions" }).click();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
};
const spoon = MUG.split("\n")[3];

test("changes of one part add up, an undo takes back the last one, and what a hand or another request changed stays", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await turn(playground, claude, "A bit more", edit("torus(28, 5)", "torus(32, 5)"), say("Even larger."));
  await turn(playground, claude, "Now make it red", RED, say("Red."));
  await expect(playground.script).toContainText("torus(32, 5)");
  await expect(playground.script).toContainText("color=(0.8, 0.1, 0.1)");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(playground.script).toContainText("torus(32, 5)");
  await expect(playground.script).not.toContainText("color=(0.8, 0.1, 0.1)");
  await expect(playground.script).toContainText(spoon);

  // By hand, and then another part.
  await playground.replaceScript((await playground.script.innerText()).replace("cyl(40, 95", "cyl(44, 95"));
  await choose(playground, "spoon");
  const text = await turn(playground, claude, "Longer", edit("box(8, 120, 3", "box(8, 150, 3"), say("Longer."));
  expect(text).toContain("cyl(44, 95");
  expect(text).toContain("torus(32, 5)");
  expect(text).toContain("<selected_part>spoon</selected_part>");
  expect(text).not.toContain("0.8, 0.1, 0.1");
  await expect(playground.script).toContainText("cyl(44, 95");
  await expect(playground.script).toContainText("torus(32, 5)");
  await expect(playground.partNames).toHaveText(["body", "handle", "spoon"]);
});

test("when the page has to shorten the conversation, the model still knows which part it was about", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: MUG } }] }, say("A mug and a spoon."));
  await playground.ask("A mug with a spoon beside it");
  await allow(page);
  await expect(playground.conversation).toContainText("A mug and a spoon.");
  await expect(playground.send).toBeVisible();
  await choose(playground, "handle");
  await turn(playground, claude, "Make this larger", edit("torus(24, 5)", "torus(28, 5)"), say("Done."));
  await leaveOut(page);
  // Nobody can read the thinking of another maker, so the conversation starts again with its words.
  await page.getByRole("combobox", { name: "Model" }).selectOption({ label: "GPT-6.2 Sol" });
  const text = await turn(playground, claude, "A bit more", edit("torus(28, 5)", "torus(32, 5)"), say("Even larger."));
  expect(claude.received[0].body.messages).toHaveLength(1);
  expect(text).toMatch(/handle selected\): Make this larger/);
  await expect(playground.script).toContainText("torus(32, 5)");
  await expect(playground.script).toContainText(spoon);
});

test("nothing of a conversation is kept until the person asks for it", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await expect.poll(() => kept(page)).toContain("torus(28, 5)");
  expect(await kept(page)).not.toContain("Make this larger");
  await page.reload();
  await expect(playground.partNames).toHaveText(["body", "handle", "spoon"]);
  await expect(playground.conversation).toHaveCount(0);
  expect(await turn(playground, claude, "A bit more", say("Of what?"))).not.toContain("Make this larger");
});

test("a project that remembers goes on after a reload, with the part that it was about", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await page.getByRole("button", { name: "Conversation", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Conversation" });
  await expect(dialog).toContainText("up to 6,000 characters");
  await expect(dialog).toContainText("they go to the model with your next message");
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("checkbox").check();
  await page.keyboard.press("Escape");
  await expect.poll(() => kept(page)).toContain("Make this larger");
  const disk = await kept(page);
  for (const inner of ["A secret plan", "tool_use", "old_text", "vol="]) expect(disk).not.toContain(inner);
  // The key is where the person asked for it, and nowhere else.
  expect(disk.split("sk-ant-test")).toHaveLength(2);

  await page.reload();
  await expect(playground.conversation).toContainText("Make this larger");
  await expect(playground.conversation).toContainText("Larger.");
  await expect(along(page)).toHaveCount(0);
  const text = await turn(playground, claude, "A bit more", edit("torus(28, 5)", "torus(32, 5)"), say("Even larger."));
  expect(text).toMatch(/handle selected\): Make this larger/);
  expect(text).toContain("torus(28, 5)");
  expect(text.split("A bit more")).toHaveLength(2);
  await expect(playground.script).toContainText("torus(32, 5)");
  await expect(playground.script).toContainText(spoon);
  await expect.poll(() => kept(page)).toContain("Even larger.");
});

test("clearing the conversation, or turning it off, takes the words out of the browser and leaves the scene", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await remember(page);
  await expect.poll(() => kept(page)).toContain("Make this larger");
  await expect(page.getByText("≈ $")).toBeVisible();
  await action(page, "Clear the conversation");
  await expect(page.getByText("≈ $")).toHaveCount(0);
  await expect(playground.conversation).toHaveCount(0);
  await expect.poll(() => kept(page)).not.toContain("Make this larger");
  await expect(playground.script).toContainText("torus(28, 5)");
  expect(await turn(playground, claude, "Hello", say("Hi."))).not.toContain("Make this larger");
  // It still remembers.
  await expect.poll(() => kept(page)).toContain("Hi.");
  await remember(page, false);
  await expect.poll(() => kept(page)).not.toContain("Hi.");
  await expect(playground.conversation).toContainText("Hi.");
  await page.reload();
  await expect(playground.partNames).toHaveText(["body", "handle", "spoon"]);
  await expect(playground.conversation).toHaveCount(0);
});

test("the conversation of a project stays with it: no copy, link or other project has it, and it goes when the project does", async ({ playground, page, claude, browser }) => {
  await largerHandle(playground, page, claude);
  await remember(page);
  await expect.poll(() => kept(page)).toContain("Make this larger");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => page.url()).toContain("#");
  const friend = await browser.newContext();
  const theirs = new Playground(await friend.newPage());
  await theirs.appear(page.url());
  await expect(theirs.partNames).toHaveText(["body", "handle", "spoon"]);
  await expect(theirs.conversation).toHaveCount(0);
  expect(await kept(theirs.page)).not.toContain("Make this larger");
  await friend.close();

  await page.getByRole("button", { name: /^Projects: / }).click();
  const list = page.getByRole("dialog", { name: "Projects" });
  await list.getByRole("button", { name: "Duplicate" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  expect((await kept(page)).split("Make this larger")).toHaveLength(2);
  await list.getByRole("listitem", { name: /copy$/ }).getByRole("button", { name: "Open" }).click();
  await expect(playground.partNames).toHaveText(["body", "handle", "spoon"]);
  await expect(playground.conversation).toHaveCount(0);
  expect(await turn(playground, claude, "A bit more", say("Of what?"))).not.toContain("Make this larger");

  await page.getByRole("button", { name: /^Projects: / }).click();
  await list.getByRole("listitem", { name: "A mug with a spoon beside it", exact: true }).getByRole("button", { name: "Delete" }).click();
  await expect(list.getByRole("button", { name: "Undo" })).toBeVisible();
  expect(await kept(page)).not.toContain("Make this larger");
});

test("an answer that is late for its project changes no other one, and is not remembered there", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await remember(page);
  claude.willAnswer({ ...edit("torus(28, 5)", "torus(32, 5)"), holdAfter: "torus(32" }, say("Late."));
  await playground.ask("A bit more");
  await claude.held;
  // The page does not let a project go while the model builds, so the tab goes to the address again.
  await page.reload();
  claude.resume();
  await expect(playground.conversation).toContainText("Make this larger");
  await expect(playground.script).toContainText("torus(28, 5)");
  await action(page, "New project");
  await expect(playground.parts).toHaveCount(0);
  await expect(playground.conversation).toHaveCount(0);
  expect(await turn(playground, claude, "Hello", say("Hi."))).not.toMatch(/larger|torus/);
  expect(await kept(page)).not.toContain("Late.");
});

test("another account gets the scene and the part, and the messages of before only when the person says so", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await connect(playground, page, "sk-ant-second");
  await expect(along(page)).not.toBeChecked();
  const alone = await turn(playground, claude, "A bit more", edit("torus(28, 5)", "torus(32, 5)"), say("Even larger."));
  expect(claude.received[0].key).toBe("sk-ant-second");
  expect(claude.received[0].body.messages).toHaveLength(1);
  expect(alone).not.toContain("Make this larger");
  expect(alone).toContain("<selected_before>handle</selected_before>");
  expect(alone).toContain("torus(28, 5)");
  await expect(playground.conversation).toContainText("Sent without the messages above");
  await expect(along(page)).toHaveCount(0);

  await connect(playground, page, "sk-ant-third");
  await along(page).check();
  const together = await turn(playground, claude, "Now make it red", RED, say("Red."));
  expect(together).toContain("Person: A bit more");
  expect(together).not.toContain("A secret plan");
  expect(together).not.toContain("Make this larger");
  await expect(playground.script).toContainText("torus(32, 5)");
});

test("a new account that answers nothing leaves the conversation with the one before it", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await connect(playground, page, "sk-ant-wrong");
  claude.willAnswer({ status: 401, type: "authentication_error", message: "invalid x-api-key" });
  await playground.ask("A bit more");
  await expect(playground.conversation.getByRole("alert")).toBeVisible();
  await expect(along(page)).not.toBeChecked();
  await along(page).check();
  await connect(playground, page, "sk-ant-right");
  expect(await turn(playground, claude, "And more", say("More."))).toMatch(/handle selected\): Make this larger/);
});
