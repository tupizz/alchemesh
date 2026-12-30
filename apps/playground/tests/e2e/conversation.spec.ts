/** A person goes on with one part, message after message. What the model gets is read from what left the page. */
import type { Page } from "@playwright/test";
import type { FakeClaude } from "./fake-claude.ts";
import { MUG } from "./mug.ts";
import { allow, expect, Playground, test } from "./playground.ts";

const say = (text: string) => ({ blocks: [{ thinking: "A secret plan." }, { text }] });
const edit = (old_text: string, new_text: string) => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
const RED = edit('"glaze", color=(0.9, 0.88, 0.82)', '"glaze", color=(0.8, 0.1, 0.1)');

const choose = (playground: Playground, part: string) => playground.parts.getByRole("button", { name: part, exact: true }).click();
const leaveOut = (page: Page) => page.getByRole("button", { name: /^Leave out/ }).click();
const along = (page: Page) => page.getByRole("checkbox", { name: /^Also send the earlier messages/ });
const model = (page: Page) => page.getByRole("combobox", { name: "Model" });
/** Only in a message: not in the script, in the name of the project or in a part. */
const PRIVATE = "for my aunt Quenilda";
const whole = (claude: FakeClaude) => JSON.stringify(claude.received.map(({ body }) => body));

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
async function connect(playground: Playground, page: Page, key: string, { leavesBehind = false, keeps = false } = {}): Promise<void> {
  await page.getByRole("button", { name: "Connection", exact: true }).click();
  await playground.connect.getByRole("button", { name: "Anthropic API key" }).click();
  if (leavesBehind) await playground.connect.getByRole("checkbox", { name: "Also send the earlier messages to Anthropic" }).uncheck();
  await playground.connect.getByLabel("Anthropic API key", { exact: true }).fill(key);
  if (keeps) await playground.connect.getByLabel("Keep in this browser").check();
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

test("when the conversation gets too long, the model still knows which part it was about, four messages on", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  const long = { status: 413, type: "request_too_large", message: "Too large." };
  await turn(playground, claude, "A bit more", edit("torus(28, 5)", "torus(32, 5)"), say("Even larger."));
  claude.willAnswer(long, edit("torus(32, 5)", "torus(36, 5)"), say("And larger."));
  await playground.ask("And more");
  await expect(playground.conversation).toContainText("And larger.");
  const { messages } = claude.received[1].body;
  expect(messages).toHaveLength(1);
  const text = messages[0].content.map(({ text }) => text ?? "").join("\n");
  expect(text).toMatch(/handle selected\): Make this larger/);
  expect(text).toContain("<selected_before>handle</selected_before>");
  expect(text).toContain("torus(32, 5)");
  await expect(playground.script).toContainText("torus(36, 5)");
  await expect(playground.script).toContainText(spoon);
});

/** At OpenRouter, with a private message to Claude after a look at the scene, and then the handle. */
async function talkToClaude(playground: Playground, page: Page, claude: FakeClaude): Promise<void> {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: MUG } }] }, { blocks: [{ tool: "look", input: { view: "iso" } }] }, say("A mug and a spoon."));
  await playground.ask("A mug with a spoon beside it");
  await allow(page);
  await expect(playground.conversation).toContainText("A mug and a spoon.");
  await expect(playground.send).toBeVisible();
  await choose(playground, "handle");
  await turn(playground, claude, `Make this larger, ${PRIVATE}`, edit("torus(24, 5)", "torus(28, 5)"), say(`Larger, ${PRIVATE}.`));
  expect(whole(claude)).toContain(PRIVATE);
  await leaveOut(page);
  await turn(playground, claude, "A bit more", edit("torus(28, 5)", "torus(32, 5)"), say("Even larger."));
}

test("another company at OpenRouter gets the scene and the part, and none of the words, pictures or work of before", async ({ playground, page, claude }) => {
  await talkToClaude(playground, page, claude);
  // The same company goes on with everything.
  await model(page).selectOption({ label: "Sonnet 5.6" });
  await expect(along(page)).toHaveCount(0);
  await turn(playground, claude, "Go on", say("Yes."));
  expect(whole(claude)).toContain(PRIVATE);

  await model(page).selectOption({ label: "GPT-6.2 Sol" });
  await expect(along(page)).not.toBeChecked();
  const text = await turn(playground, claude, "And more", edit("torus(32, 5)", "torus(36, 5)"), say("And larger."));
  for (const old of [PRIVATE, "Quenilda", "Make this larger", '"type":"image"', "A secret plan"]) expect(whole(claude)).not.toContain(old);
  expect(claude.received[0].body.messages).toHaveLength(1);
  expect(JSON.stringify(claude.received[0].body.messages)).not.toMatch(/tool_use|tool_result/);
  expect(text).toContain("torus(32, 5)");
  // Two messages after it was selected.
  expect(text).toContain("<selected_before>handle</selected_before>");
});

test("the person sends the words on to one company, and to no other one", async ({ playground, page, claude }) => {
  await talkToClaude(playground, page, claude);
  await model(page).selectOption({ label: "GPT-6.2 Sol" });
  await along(page).check();
  // Back at the first one there is nothing to allow, and the box starts empty the next time.
  await model(page).selectOption({ label: "Opus 5.6" });
  await model(page).selectOption({ label: "GPT-6.2 Sol" });
  await expect(along(page)).not.toBeChecked();

  // A try that failed goes on with nobody else when the person takes the tick out for them.
  await along(page).check();
  claude.willAnswer({ status: 400, type: "invalid_request_error", message: "No." });
  await playground.ask("And more");
  await expect(playground.conversation.getByRole("alert")).toBeVisible();
  await connect(playground, page, "sk-ant-second");
  await expect(along(page)).toBeChecked();
  await along(page).uncheck();
  await turn(playground, claude, "And more", say("More."));
  expect(whole(claude)).not.toContain(PRIVATE);
});

test("the words go along when the person says so, without the thinking, the pictures and the work", async ({ playground, page, claude }) => {
  await talkToClaude(playground, page, claude);
  await model(page).selectOption({ label: "GPT-6.2 Sol" });
  await along(page).check();
  const text = await turn(playground, claude, "And more", say("And larger."));
  expect(text).toContain(`Person (handle selected): Make this larger, ${PRIVATE}`);
  expect(JSON.stringify(claude.received[0].body.messages)).not.toMatch(/tool_use|tool_result|"type":"image"|A secret plan/);
});

test("the box is ticked for an account that somebody connects, and once they take the tick out nothing puts it back", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  const open = () => page.getByRole("button", { name: "Connection", exact: true }).click();
  await open();
  await expect(along(page)).toBeChecked();
  await along(page).uncheck();
  // Neither another look at the dialog, nor the other way to connect, nor the key.
  await page.keyboard.press("Escape");
  await open();
  await expect(along(page)).not.toBeChecked();
  await playground.connect.getByRole("button", { name: "Anthropic API key" }).click();
  await expect(along(page)).not.toBeChecked();
  await playground.connect.getByLabel("Anthropic API key", { exact: true }).fill("sk-ant-second");
  await page.getByRole("button", { name: "Use key" }).click();
  await expect(playground.connect).toHaveCount(0);
  await expect(along(page)).not.toBeChecked();
  await turn(playground, claude, "A bit more", say("More."));
  expect(whole(claude)).not.toContain("Make this larger");
  await expect(playground.conversation).toContainText("Sent without the messages above");
});

test("the tick of an account that nobody spoke with yet stays for each of its models, and the free choice of a company comes after it", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await page.getByRole("button", { name: "Connection", exact: true }).click();
  await allow(page);
  await expect(along(page)).toBeChecked();
  await model(page).selectOption({ label: "GPT-6.2 Sol" });
  await expect(page.getByRole("checkbox", { name: "Also send the earlier messages to GPT at OpenRouter" })).toBeChecked();
  await turn(playground, claude, "A bit more", say("More."));
  expect(whole(claude)).toContain("Make this larger");
  // The account is known now, and this only changes who answers.
  await model(page).selectOption({ label: "Opus 5.6" });
  await expect(along(page)).not.toBeChecked();
});

test("whoever goes back to no account does not send it what they said to theirs", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await page.getByRole("button", { name: "Connection", exact: true }).click();
  await playground.connect.getByRole("button", { name: "Disconnect Anthropic" }).click();
  await expect(along(page)).not.toBeChecked();
});

test("a project that remembers a talk with one company sends it to another one after a reload only with the tick", async ({ playground, page, claude }) => {
  await talkToClaude(playground, page, claude);
  await model(page).selectOption({ label: "GPT-6.2 Sol" });
  await turn(playground, claude, `Hello, ${PRIVATE}`, say("Hi."));
  await remember(page);
  await expect.poll(() => kept(page)).toContain("Quenilda");
  await page.reload();
  await expect(playground.conversation).toContainText("Quenilda");
  await playground.ask("And more");
  claude.willAnswer(say("More."));
  const box = playground.connect.getByRole("checkbox", { name: "Also send the earlier messages to Claude at OpenRouter" });
  await expect(box).toBeChecked();
  await box.uncheck();
  await playground.giveKey();
  await expect(playground.conversation).toContainText("More.");
  expect(whole(claude)).not.toContain("Quenilda");
  expect(sent(claude)).toContain("<selected_before>handle</selected_before>");
});

test("nobody in a shared scene gets a word of the conversation", async ({ playground, page, claude, browser }) => {
  const wires = { mine: "", theirs: "" };
  const listen = (page: Page, who: keyof typeof wires) =>
    page.on("websocket", (socket) => {
      const hear = ({ payload }: { payload: string | Buffer }) => void (wires[who] += Buffer.from(payload).toString("latin1"));
      socket.on("framesent", hear);
      socket.on("framereceived", hear);
    });
  listen(page, "mine");
  await largerHandle(playground, page, claude);
  await turn(playground, claude, `A bit more, ${PRIVATE}`, edit("torus(28, 5)", "torus(32, 5)"), say(`For Quenilda.`));
  await remember(page);
  await page.getByRole("button", { name: "Invite" }).click();
  await expect.poll(() => page.url()).toContain("#");
  const friend = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": crypto.randomUUID() } });
  const theirs = new Playground(await friend.newPage());
  listen(theirs.page, "theirs");
  await theirs.page.goto(page.url());
  await expect(theirs.partNames).toHaveText(["body", "handle", "spoon"]);
  await page.keyboard.press("Escape");
  await turn(playground, claude, `Now make it red, ${PRIVATE}`, RED, say("Red, for Quenilda."));
  await expect(theirs.script).toContainText("color=(0.8, 0.1, 0.1)");
  // The wire shows what the script says, so it would show the message too.
  for (const wire of Object.values(wires)) {
    expect(wire).toContain("torus(32, 5)");
    expect(wire).not.toContain("Quenilda");
  }
  await expect(theirs.conversation).toHaveCount(0);
  expect(await theirs.page.content()).not.toContain("Quenilda");
  expect(await kept(theirs.page)).not.toContain("Quenilda");
  await expect(playground.conversation).toContainText("Quenilda");
  await friend.close();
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
  expect(text).toContain("<selected_before>handle</selected_before>");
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

test("another account gets the messages of before with the scene and the part, and only the scene and the part without the tick", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await connect(playground, page, "sk-ant-second", { leavesBehind: true });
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
  await expect(along(page)).toBeChecked();
  const together = await turn(playground, claude, "Now make it red", RED, say("Red."));
  expect(together).toContain("Person: A bit more");
  expect(together).not.toContain("A secret plan");
  expect(together).not.toContain("Make this larger");
  await expect(playground.script).toContainText("torus(32, 5)");
});

test("a new account that answers nothing leaves the conversation with the one before it", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await connect(playground, page, "sk-ant-wrong", { leavesBehind: true });
  claude.willAnswer({ status: 401, type: "authentication_error", message: "invalid x-api-key" });
  await playground.ask("A bit more");
  await expect(playground.conversation.getByRole("alert")).toBeVisible();
  expect(sent(claude)).not.toContain("Make this larger");
  await expect(page.getByRole("checkbox", { name: "Also send the earlier messages to Anthropic" })).not.toBeChecked();

  // The message that got no answer goes out again with the right key.
  claude.willAnswer(say("More."));
  await connect(playground, page, "sk-ant-right");
  await expect(playground.conversation.locator(".answer").last()).toHaveText("More.");
  expect(sent(claude)).toMatch(/handle selected\): Make this larger/);
});

/** What a tab keeps besides the projects. */
const stored = (page: Page) => page.evaluate(() => ({ ...localStorage }));

/** The next page that reads this key has it, and at once another tab leaves something else. `null` takes the key out. */
const whileReading = (page: Page, key: string, left: Record<string, string> | null) =>
  page.addInitScript(
    ([key, left]) => {
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (name) {
        const value = read.call(this, name);
        if (this === localStorage && value?.includes(key) && !read.call(sessionStorage, "decided")) {
          sessionStorage.setItem("decided", "yes");
          if (!left) this.removeItem(name);
          else for (const [name, value] of Object.entries(left)) if (value !== read.call(this, name)) this.setItem(name, value);
        }
        return value;
      };
    },
    [key, left] as const,
  );

/** The key of another account, kept by another tab. Gives back what is stored then. */
async function keepElsewhere(page: Page, key: string): Promise<Record<string, string>> {
  const tab = new Playground(await page.context().newPage());
  await tab.page.goto("/");
  await expect(tab.partNames.first()).toBeVisible();
  await connect(tab, tab.page, key, { keeps: true });
  await expect.poll(() => stored(tab.page).then((all) => JSON.stringify(all))).toContain(key);
  const all = await stored(tab.page);
  await tab.page.close();
  return all;
}

test("a key that another tab changes while this one opens never gets the conversation of the account beside it", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await turn(playground, claude, `Hello, ${PRIVATE}`, say("Hi."));
  await remember(page);
  await expect.poll(() => kept(page)).toContain(PRIVATE);
  const theirs = await stored(page);
  await keepElsewhere(page, "sk-ant-other");
  // This page reads that key, and the first account comes back before it reads anything else.
  await whileReading(page, "sk-ant-other", theirs);
  await page.reload();
  await expect(playground.conversation).toContainText(PRIVATE);
  await turn(playground, claude, "A bit more", say("More."));
  expect(claude.received[0].key).toBe("sk-ant-other");
  expect(whole(claude)).not.toContain(PRIVATE);
});

test("a key that a page of an earlier version kept does not get the conversation of the account before it", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await turn(playground, claude, `Hello, ${PRIVATE}`, say("Hi."));
  await remember(page);
  await expect.poll(() => kept(page)).toContain(PRIVATE);
  // It only knows the key.
  await page.evaluate(() => localStorage.setItem("alchemesh.anthropic-key", "sk-ant-other"));
  await page.reload();
  await expect(playground.conversation).toContainText(PRIVATE);
  await turn(playground, claude, "A bit more", say("More."));
  expect(claude.received[0].key).toBe("sk-ant-other");
  expect(whole(claude)).not.toContain(PRIVATE);
});

for (const isAnother of [false, true])
  test(`another tab ${isAnother ? "keeps another account" : "disconnects"} while this one reads the key of an earlier version, and that stays`, async ({ playground, page, claude }) => {
    await largerHandle(playground, page, claude);
    await turn(playground, claude, `Hello, ${PRIVATE}`, say("Hi."));
    await remember(page);
    await expect.poll(() => kept(page)).toContain(PRIVATE);
    const left = isAnother ? await keepElsewhere(page, "sk-ant-other") : null;
    await page.evaluate(() => localStorage.setItem("alchemesh.anthropic-key", "sk-ant-test"));
    await whileReading(page, "sk-ant-test", left);
    await page.reload();
    await expect(playground.conversation).toContainText(PRIVATE);
    const now = JSON.stringify(await stored(page));
    expect.soft(now).not.toContain("sk-ant-test");
    if (isAnother) expect.soft(now).toContain("sk-ant-other");

    // What the person decided last counts for the next page.
    await page.reload();
    await expect(playground.conversation).toContainText(PRIVATE);
    if (isAnother) {
      await turn(playground, claude, "A bit more", say("More."));
      expect(claude.received[0].key).toBe("sk-ant-other");
      expect(whole(claude)).not.toContain(PRIVATE);
    } else {
      const before = claude.received.length;
      await playground.ask("A bit more");
      await expect(playground.connect).toBeVisible();
      expect(claude.received).toHaveLength(before);
    }
  });

const OTHER_HANDLE = 'handle = box(60, 12, 12, z0=0) | move(0, 90, 0) | mat("wood", color=(0.5, 0.3, 0.2))\n';
const DRAWER = `units("mm")
front = box(200, 20, 120, z0=0) | mat("oak", color=(0.6, 0.45, 0.3))
handle = box(60, 12, 12, z0=54) | move(0, -16, 0) | mat("brass", color=(0.8, 0.65, 0.3))
`;
const withoutHandle = (script: string) => script.replace(/^handle.*\n/m, "");
const larger = MUG.replace("torus(24, 5)", "torus(28, 5)");

for (const [what, steps] of [
  ["another scene has a part with the same name", [[withoutHandle(larger), ["body", "spoon"]], [DRAWER, ["front", "handle"]]]],
  ["another scene is pasted over the script", [[DRAWER, ["front", "handle"]]]],
  ["the part is taken out and another one gets its name", [[withoutHandle(larger), ["body", "spoon"]], [withoutHandle(larger) + OTHER_HANDLE, ["body", "handle", "spoon"]]]],
] as [string, [script: string, parts: string[]][]][])
  test(`${what}: the model is not told that the new one was selected before`, async ({ playground, page, claude }) => {
    await largerHandle(playground, page, claude);
    await remember(page);
    for (const [script, parts] of steps) {
      await playground.replaceScript(script);
      await expect.poll(async () => (await playground.partNames.allTextContents()).sort()).toEqual(parts);
    }
    // The conversation gets too long here, and starts again after the reload.
    claude.willAnswer({ status: 413, type: "request_too_large", message: "Too large." }, say("More."));
    await playground.ask("A bit more");
    await expect(playground.conversation).toContainText("More.");
    await expect(playground.send).toBeVisible();
    const shortened = JSON.stringify(claude.received[1].body.messages);
    await page.reload();
    await expect(playground.conversation).toContainText("More.");
    const reopened = await turn(playground, claude, "And more", say("And more."));
    for (const text of [shortened, reopened]) {
      expect(text).toContain("handle selected): Make this larger");
      expect(text).toContain(steps.at(-1)![0].match(/handle = box\([\d, ]+/)![0]);
      expect.soft(text).not.toContain("<selected_before>");
    }
  });

test("a part that a hand changes, or that an undo brings back, is still the one of before", async ({ playground, page, claude }) => {
  await largerHandle(playground, page, claude);
  await remember(page);
  await playground.replaceScript(withoutHandle(larger));
  await expect(playground.partNames).toHaveText(["body", "spoon"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.partNames).toHaveText(["body", "handle", "spoon"]);
  await playground.replaceScript(larger.replace("torus(28, 5)", "torus(30, 6)").replace("cyl(40, 95", "cyl(42, 95"));
  await expect.poll(() => kept(page)).toContain("torus(30, 6)");
  await page.reload();
  await expect(playground.conversation).toContainText("Larger.");
  const text = await turn(playground, claude, "A bit more", say("More."));
  expect(text).toContain("<selected_before>handle</selected_before>");
  expect(text).toContain("torus(30, 6)");
});
