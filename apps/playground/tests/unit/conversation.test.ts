/**
 * The real agent talks to the real server of the free trial, with the real engine. Only the model is
 * a script. Its answers weigh what Haiku 5.5 sent on 2026-12-24 for the same four messages.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Agent, type AgentEvent } from "../../src/agent/agent.ts";
import { type Before, Conversation } from "../../src/agent/conversation.ts";
import { recent } from "../../src/agent/prompt.ts";
import { trialLine } from "../../src/agent/providers.ts";
import { ALL_REFERENCES, type Reference, TRIAL_REFERENCES } from "../../src/agent/reference.ts";
import { type Answer, type Block, replay } from "../../src/agent/replay.ts";
import { Session } from "../../src/engine/session.ts";
import { explain } from "../../src/studio/problems.ts";
import { replaceOnce } from "../../src/language/replace.ts";
import { trial } from "../../src/trial/trial.ts";
import { FakeStore } from "../fakes/store.ts";

let session: Session;
before(async () => {
  session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
});

type Message = { role: string; content: { type: string; id?: string; tool_use_id?: string; text?: string; content?: unknown }[] };

/** What the API, or a service in front of it, is reported to answer with a 400: a turn that is empty or ends with thinking, a text without words, and a call of a tool without its result in the next turn. */
const isWrong = (messages: Message[]) =>
  messages.some(({ content }, i) => !content.length || content.at(-1)!.type === "thinking" || content.some(({ type, text, id }) => (type === "text" && !text?.trim()) || (type === "tool_use" && !messages[i + 1]?.content.some(({ tool_use_id }) => tool_use_id === id))));

// The page asks its own site.
Object.assign(globalThis, { location: new URL("https://alchemesh.dev/") });

/** What can happen to an answer on its way. */
type Accident = (events: string[]) => string[];
const notJson: Accident = (events) => events.map((event) => event.replace('"partial_json":"{', '"partial_json":"{{'));
const overloaded = (after: number): Accident => (events) => [...events.slice(0, after), 'event: error\ndata: {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}\n\n'];

/** A person at the page. The model gives the answers in order, and the first ones have the accidents. */
function visit(answers: Answer[], { most = 1e9, script = "", words = "", messagesADay = 100, accidents = [] as Accident[], sees = 12_000 } = {}) {
  const page = { selected: [] as string[], script, asked: "", statuses: [] as number[], sent: [] as Message[][], events: [] as AgentEvent[] };
  const store = new FakeStore();
  const model = replay(answers, { characters: 1e6, every: 0, pause: 0 });
  const server: typeof fetch = async (url, init) => {
    if (String(url).startsWith("https://store.test")) return Response.json(store.pipeline(String(init!.body)));
    if (isWrong(JSON.parse(String(init!.body)).messages)) return Response.json({ type: "error", error: { type: "invalid_request_error", message: "Wrong." } }, { status: 400 });
    const events = (await (await model(url, init)).text()).split(/(?<=\n\n)/);
    return new Response((accidents.shift()?.(events) ?? events).join(""));
  };
  const env = { NEXT_PUBLIC_FREE_TRIAL: "on", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "store-token", FREE_TRIAL_PER_PERSON: String(messagesADay) };
  const client = new Anthropic({
    apiKey: "free-trial",
    maxRetries: 0,
    fetch: async (_, init) => {
      const request = new Request("https://alchemesh.dev/api/trial/v1/messages", { method: "POST", headers: new Headers(init!.headers), body: init!.body });
      request.headers.set("sec-fetch-site", "same-origin");
      const { messages } = JSON.parse(String(init!.body));
      const refuses = JSON.stringify(messages).length > most;
      const response = refuses
        ? Response.json({ type: "error", error: { type: "request_too_large", message: "Too large." } }, { status: 413 })
        : await trial(request, env, { token: "site-token", reference: async () => "", after: () => {}, fetch: server });
      page.statuses.push(response.status);
      page.sent.push(messages);
      return response;
    },
  });
  const run = async (text: string) => {
    page.script = text;
    const result = session.run(text);
    if (result.ok) agent.see({ script: text, parts: new Map(result.parts.map(({ name, geometry }) => [name, geometry])) });
    return result.ok ? { ok: true, report: result.report } : { ok: false, report: result.message };
  };
  const agent = new Agent(
    {
      script: () => page.script,
      selected: () => page.selected,
      reference: async () => "",
      writing: () => {},
      editing: () => {},
      interrupted: () => {},
      write: run,
      edit: async (from, to) => {
        const edited = replaceOnce(page.script, from, to);
        return "error" in edited ? { ok: false, report: edited.error } : run(edited.script);
      },
      look: async () => ({ picture: { type: "image/webp", bytes: new Uint8Array(sees).fill(page.sent.length) }, words }),
      check: async (part) => session.check(part),
      effects: async () => session.effects([page.asked]),
    },
    (event) => page.events.push(event),
  );
  const ask = async (text: string, pictures: Reference[] = []) => {
    page.asked = page.script;
    return agent.send({ ...(await trialLine()), client }, "claude-haiku-5-5", text, new AbortController().signal, pictures);
  };
  return { page, ask, agent };
}

const scene = (name: string, parts: number) =>
  ['units("m")', ...Array.from({ length: parts }, (_, i) => `${name}_${i} = box(1, 2, 3) | move(${i * 2}, 0, 1.5) | mat("${name}", color=(0.5, 0.4, 0.3), roughness=0.8)`)].join("\n");
const think = (bytes: number): Block => ({ thinking: "Planning.", signature: "s".repeat(bytes) });
const write = (script: string, thinking = 5_000): Answer => ({ blocks: [think(thinking), { tool: "write_script", input: { script } }] });
const look = (thinking = 2_000): Answer => ({ blocks: [think(thinking), { tool: "look", input: { view: "iso" } }] });
const edit = (old_text: string, new_text: string): Answer => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
const say = (text: string): Answer => ({ blocks: [{ text }] });
const words = (messages: Message[]) => JSON.stringify(messages);

const FOUR = ["A chess rook, 45 mm tall", "a house with trees", "the house is too simple make it more realistic", "a super realistic 3d scene with a house car moving and trees, make realistic as possible"];
const ANSWERS = [
  ...[write(scene("rook", 6)), look(), say("A rook.")],
  ...[write(scene("cabin", 14)), look(), write(scene("house", 14)), look(), say("A house with three trees.")],
  ...[write(scene("villa", 40), 31_000), look(), say("Two floors, a porch and a chimney.")],
  ...[write(scene("street", 75), 22_000), look()],
  ...[0, 1, 2, 3, 4].map((i) => edit(`street_${i} = box(1, 2, 3)`, `street_${i} = box(1, 2, 4)`)),
  ...[look(), say("A street with a red car.")],
];

test("a person improves a scene again and again, and the free trial never refuses the conversation", async () => {
  const { page, ask } = visit(ANSWERS);
  for (const message of FOUR) await ask(message);
  assert.deepEqual([...new Set(page.statuses)], [200]);
  assert.equal(page.statuses.length, ANSWERS.length);
  assert.match(page.script, /street_4 = box\(1, 2, 4\)/);

  // Whatever was let go, the model still knows what was asked, what it answered and what is there now.
  const last = words(page.sent.at(-1)!);
  for (const known of [...FOUR, "A house with three trees.", "Two floors, a porch and a chimney.", "street_74 = box"]) assert.ok(last.includes(known), known);
  assert.ok(!last.includes("cabin_0"));
  assert.ok(last.split('"type":"image"').length - 1 <= 2);
});

test("four messages are four messages for the free trial, also when the conversation starts again in the middle of one", async () => {
  const { page, ask } = visit(ANSWERS, { messagesADay: 4 });
  for (const message of FOUR) await ask(message);
  assert.deepEqual([...new Set(page.statuses)], [200]);
  assert.ok(page.sent.some((messages) => messages.length === 1 && words(messages).includes("already started")), "it never started again in the middle");
  await assert.rejects(ask("And a dog"), { status: 429 });
});

test("a message counts once, also when the first answers to it cannot be read", async () => {
  for (const broken of [1, 2]) {
    const { page, ask } = visit([...Array.from({ length: broken + 1 }, () => write(scene("stool", 2))), say("A stool.")], { messagesADay: 1, accidents: Array.from({ length: broken }, () => notJson) });
    await ask("A stool");
    assert.deepEqual(page.statuses, Array.from({ length: broken + 2 }, () => 200));
    assert.match(page.script, /stool_1/);
    await assert.rejects(ask("And a table"), { status: 429 });
  }
});

/** What the page says when the free trial does not finish a message. */
const problem = (asked: Promise<void>) => asked.then(() => null, (error) => explain(error, false, { maker: "Claude", provider: null }));

test("Claude is overloaded only after it took the message: the page says so, and the only message of the day is answered at the next try", async () => {
  for (const after of [0, 1]) {
    const { page, ask } = visit([say("Never read."), say("A stool.")], { messagesADay: 1, accidents: [overloaded(after)] });
    assert.deepEqual(await problem(ask("A stool")), { text: "Claude cannot answer right now.", fix: "retry" });
    await ask("A stool");
    assert.equal(page.sent.at(-1)!.length, 1);
    await assert.rejects(ask("And a table"), { status: 429 });
  }
});

test("an answer that stops too early is asked for once, counts once, and is not called a change that could not be read", async () => {
  const early: Accident = (events) => events.slice(0, 3);
  const { page, ask } = visit([say("A stool."), say("Never asked for.")], { messagesADay: 1, accidents: [early, early, early] });
  assert.deepEqual(await problem(ask("A stool")), { text: "The connection to Alchemesh was lost.", fix: "retry" });
  assert.deepEqual(page.statuses, [200]);
  await assert.rejects(ask("A stool"), { status: 429 });
});

test("a model that ends its turn without a word or a tool leaves a conversation that goes on", async () => {
  const silent: Answer[] = [
    ...[{ blocks: [] }, { blocks: [{ text: "" }] }, { blocks: [{ text: "\n\n" }] }],
    ...[{ blocks: [think(10)] }, { blocks: [think(10), { text: "" }] }, { blocks: [think(10), { text: "\n\n" }] }],
    // It stops for a tool, and names none.
    ...[{ blocks: [think(10)], stop: "tool_use" as const }, { blocks: [{ text: "Let me look." }], stop: "tool_use" as const }],
  ];
  for (const nothing of silent) {
    const { page, ask } = visit([write(scene("stool", 2)), nothing, nothing, say("It is oak.")]);
    for (const message of ["A stool", "Is it stable?", "Which wood is it?"]) await ask(message);
    assert.deepEqual(page.statuses, [200, 200, 200, 200]);
    for (const known of ["A stool", "stool_1", "Is it stable?", "Which wood is it?"]) assert.ok(words(page.sent.at(-1)!).includes(known), known);
  }
});

test("a model that sends an empty line before it uses a tool goes on", async () => {
  const { page, ask } = visit([{ blocks: [think(10), { text: "\n\n" }, { tool: "write_script", input: { script: scene("stool", 2) } }] }, say("A stool.")]);
  await ask("A stool");
  assert.deepEqual(page.statuses, [200, 200]);
});

test("a model that only looked, until the conversation started again, knows that it began, and the message counts once", async () => {
  const { page, ask } = visit([...Array.from({ length: 6 }, () => look()), say("It is a lamp.")], { messagesADay: 1, script: scene("lamp", 3) });
  await ask("What is this?");
  assert.deepEqual([...new Set(page.statuses)], [200]);
  const again = page.sent.find((messages, i) => i > 0 && messages.length === 1)!;
  assert.ok(again, "it never started again");
  assert.match(words(again), /already started/);
  assert.match(words(again), /"type":"image"/);
  await assert.rejects(ask("And this?"), { status: 429 });
});

test("a conversation only grows, or starts again without the thinking of before", async () => {
  const { page, ask } = visit(ANSWERS);
  for (const message of FOUR) await ask(message);
  let restarts = 0;
  for (const [i, messages] of page.sent.entries()) {
    const before = page.sent[i - 1] ?? [];
    if (words(messages.slice(0, before.length)) === words(before)) continue;
    restarts++;
    assert.equal(messages.length, 1);
    assert.doesNotMatch(words(messages), /"thinking"|tool_use/);
  }
  // Each one gives up what the prompt cache has.
  assert.ok(restarts >= 1 && restarts <= 4, String(restarts));
});

test("when it starts again in the middle of the work, the model knows what it did and what the engine said", async () => {
  const { page, ask } = visit([write(scene("wall", 60), 40_000), edit("wall_0 = box(1, 2, 3)", "wall_0 = nothing(1)"), edit("wall_0 = nothing(1)", "wall_0 = box(9, 9, 9)"), say("Done.")]);
  await ask("A wall");
  const again = page.sent.find((messages, i) => i > 0 && messages.length === 1)!;
  assert.ok(again, "it never started again");
  const text = words(again);
  assert.match(text, /A wall/);
  assert.match(text, /already started/);
  assert.match(text, /wall_59/);
  assert.match(page.script, /wall_0 = box\(9, 9, 9\)/);
});

test("a server that takes less than it says gets the short conversation, and the person sees nothing", async () => {
  const { page, ask } = visit([write(scene("shed", 10)), look(), say("A shed."), say("A door.")], { most: 22_000 });
  await ask("A shed");
  await ask("With a door");
  assert.ok(page.statuses.includes(413));
  assert.equal(page.statuses.at(-1), 200);
  assert.match(words(page.sent.at(-1)!), /With a door/);
});

test("when it starts again, a picture of one part does not pass for the whole scene", async () => {
  const close: Answer = { blocks: [{ tool: "look", input: { view: "front", part: "ball" } }] };
  const { page, ask } = visit([write(scene("room", 10)), look(), look(), close, say("A room."), say("Blue.")], { words: "Other parts hide ball from here, so it is shown alone." });
  await ask("A room");
  await ask("Make the room blue");
  const again = page.sent.at(-1)!;
  assert.equal(again.length, 1);
  const at = again[0].content.findIndex(({ type }) => type === "image");
  const before = words(again).slice(0, words(again).indexOf('"type":"image"'));
  assert.ok(at > 0);
  assert.match(before, /front/);
  assert.match(before, /ball/);
  assert.match(before, /shown alone/);
});

test("a scene that does not fit alone is refused once, and the conversation stays as it was", async () => {
  const { page, ask } = visit([say("Fine.")], { script: scene("city", 700) });
  await assert.rejects(ask("Add a tree"), { status: 413 });
  assert.deepEqual(page.statuses, [413]);
  page.script = scene("village", 3);
  await ask("Add a tree");
  const messages = page.sent.at(-1)!;
  assert.equal(messages.length, 1);
  assert.equal(words(messages).split("Add a tree").length - 1, 1);
  assert.match(words(messages), /village_2/);
});

const MUG = 'units("mm")\nbody = cyl(40, 95, z0=0) | cut(cyl(36, 95, z0=4))\nhandle = torus(24, 5) | rot(90, 0, 0) | move(52, 0, 50)\nspoon = box(8, 120, 3, z0=0) | move(-80, 0, 0)\n';

test("when it starts again, the model still knows which part each request was about", async () => {
  const { page, ask } = visit([write(MUG), look(), look(), say("A mug and a spoon."), edit("torus(24, 5)", "torus(28, 5)"), look(), say("Done."), say("More.")]);
  await ask("A mug with a spoon beside it");
  page.selected = ["handle"];
  await ask("Make this larger");
  // The person clicks beside the scene, and goes on.
  page.selected = [];
  const from = page.sent.length;
  await ask("A bit more");
  const [first] = page.sent[from];
  assert.equal(page.sent[from].length, 1, "it did not start again");
  const text = first.content.map(({ text }) => text ?? "").join("\n");
  assert.match(text, /handle[^\n]*Make this larger/);
  assert.doesNotMatch(text, /handle[^\n]*A mug with a spoon/);
  // The scene as it is now, once, and not the one of before.
  assert.equal(text.split("torus(28, 5)").length - 1, 1);
  assert.doesNotMatch(text, /torus\(24, 5\)/);
  assert.equal(text.split("A bit more").length - 1, 1);
});

test("another conversation about the same scene knows what the last message was about, and none of its words", () => {
  const page = { script: MUG, selected: [] as string[] };
  const mug = new Map([["body", "1"], ["handle", "1"], ["spoon", "1"]]);
  const limits = { text: 1e6, images: 9, bytes: 1e6 };
  const words = (before: Before, { parts = mug as Map<string, string> | null, selected = [] as string[] } = {}) => {
    const conversation = new Conversation(before);
    if (parts) conversation.see({ script: MUG, parts });
    conversation.ask("A bit more", { ...page, selected }, limits);
    return JSON.stringify(conversation.messages);
  };
  assert.match(words({ about: ["handle"] }), /handle<\/selected_before>/);
  assert.doesNotMatch(words({ about: ["handle"] }), /earlier/);
  // Whoever writes at once is faster than the first scene.
  assert.match(words({ about: ["handle"] }, { parts: null }), /handle<\/selected_before>/);
  // Somebody took the part out in the meantime, or chose another one.
  assert.doesNotMatch(words({ about: ["handle"] }, { parts: new Map([["body", "1"]]) }), /selected_before/);
  assert.doesNotMatch(words({ about: ["handle"] }, { selected: ["spoon"] }), /selected_before/);
  const carried = words({ said: [{ who: "person", text: "Larger", about: ["handle"] }, { who: "model", text: "Done." }] });
  assert.match(carried, /handle selected\): Larger/);
  assert.equal(carried.split("A bit more").length - 1, 1);
});

test("a browser keeps the last messages that fit, each one whole", () => {
  const said = Array.from({ length: 9 }, (_, i) => ({ who: "person" as const, text: `${i}`.repeat(1000) }));
  assert.deepEqual(recent(said), said.slice(3));
  assert.deepEqual(recent([...said, { who: "model", text: "x".repeat(6001) }]), []);
  assert.deepEqual(recent(said.slice(0, 2)), said.slice(0, 2));
  // The names of the parts count too.
  assert.equal(recent([{ who: "person", text: "x".repeat(5_999), about: ["handle"] }]).length, 0);
});

test("the part of before gives way when something else can be meant", () => {
  const limits = { text: 1e6, images: 9, bytes: 1e6 };
  const scene = (changes: Record<string, string> = {}) => new Map(Object.entries({ body: "1", handle: "1", spoon: "1", ...changes }));
  /** Each message with the parts that are selected for it, and the scene after it. */
  const after = (...turns: [text: string, selected: string[], parts: Map<string, string>][]) => {
    const conversation = new Conversation();
    conversation.see({ script: MUG, parts: scene() });
    for (const [text, selected, parts] of turns) {
      conversation.ask(text, { script: MUG, selected }, limits);
      conversation.see({ script: MUG, parts });
      conversation.report([], { script: MUG, selected }, limits);
    }
    return conversation.about;
  };
  const larger: Parameters<typeof after>[0] = ["Larger", ["handle"], scene({ handle: "2" })];
  assert.deepEqual(after(larger), ["handle"]);
  assert.deepEqual(after(larger, ["A bit more", [], scene({ handle: "3" })], ["And more", [], scene({ handle: "4" })]), ["handle"]);
  // The body had to follow, and it was the handle that the person pointed at.
  assert.deepEqual(after(["Larger", ["handle"], scene({ handle: "2", body: "2" })]), ["handle"]);
  // Another choice, another part in the work, or another part in the words.
  assert.deepEqual(after(larger, ["Longer", ["spoon"], scene({ handle: "2", spoon: "2" })]), ["spoon"]);
  assert.deepEqual(after(larger, ["a colher mais longa", [], scene({ handle: "2", spoon: "2" })]), []);
  assert.deepEqual(after(larger, ["What is the Spoon made of?", [], scene({ handle: "2" })]), []);
  // Started over, also when the new scene has a handle too.
  assert.deepEqual(after(larger, ["Start over with a cup", [], new Map([["cup", "1"], ["handle", "9"]])]), []);
  assert.deepEqual(after(["Start over with a cup", ["handle"], new Map([["cup", "1"], ["handle", "9"]])]), []);
});

test("a part that went away is not the one of before when another one gets its name", () => {
  const limits = { text: 1e6, images: 9, bytes: 1e6 };
  const mug = { script: MUG, parts: new Map([["body", "1"], ["handle", "1"], ["spoon", "1"]]) };
  const without = { script: MUG.replace(/^handle.*\n/m, ""), parts: new Map([["body", "1"], ["spoon", "1"]]) };
  const drawer = { script: "front = box(200, 20, 120)\nhandle = box(60, 12, 12)\n", parts: new Map([["front", "7"], ["handle", "7"]]) };
  const after = (...scenes: (typeof mug)[]) => {
    const conversation = new Conversation();
    conversation.see(mug);
    conversation.ask("Larger", { ...mug, selected: ["handle"] }, limits);
    for (const scene of scenes) conversation.see(scene);
    return conversation;
  };
  const other = { ...mug, parts: new Map([...mug.parts, ["handle", "9"]]) };
  assert.deepEqual(after(without, other).about, []);
  assert.deepEqual(after(without, drawer).about, []);
  assert.deepEqual(after(drawer).about, []);
  // Undone, moved in the script, or changed where it is.
  assert.deepEqual(after(without, mug).about, ["handle"]);
  assert.deepEqual(after(drawer, mug).about, ["handle"]);
  assert.deepEqual(after(other).about, ["handle"]);
  // One number that all parts follow.
  assert.deepEqual(after({ script: `${MUG}scale(2)\n`, parts: new Map([["body", "2"], ["handle", "2"], ["spoon", "2"]]) }).about, ["handle"]);

  // The new one can be chosen, and what was said stays true.
  const conversation = after(without, other);
  conversation.ask("Rounder", { ...other, selected: ["handle"] }, limits);
  assert.deepEqual(conversation.about, ["handle"]);
  assert.deepEqual(conversation.said[0], { who: "person", text: "Larger", about: ["handle"] });
  // A message that nobody answered takes its choice with it.
  const undone = after(without, other);
  undone.ask("Rounder", { ...other, selected: ["handle"] }, limits)();
  assert.deepEqual(undone.about, []);
});

test("work on another part counts, also when the message was there before the first scene", () => {
  const limits = { text: 1e6, images: 9, bytes: 1e6 };
  const conversation = new Conversation({ about: ["handle"] });
  const page = { script: MUG, selected: [] };
  conversation.ask("A bit more", page, limits);
  conversation.see({ script: MUG, parts: new Map([["handle", "1"], ["spoon", "1"]]) });
  conversation.see({ script: MUG, parts: new Map([["handle", "2"], ["spoon", "1"]]) });
  conversation.report([], page, limits);
  assert.deepEqual(conversation.about, ["handle"]);
  conversation.see({ script: MUG, parts: new Map([["handle", "2"], ["spoon", "2"]]) });
  conversation.report([], page, limits);
  assert.deepEqual(conversation.about, []);
});

test("the model hears once what its edits did, at the end of the answer that has them, and nothing while the script has an error", async () => {
  const start = 'units("cm")\ntable = box(100, 60, 4, at=(0, 0, 70))\ncup = cyl(4, 9, at=(0, 0, 76.4))\nwall = box(200, 5, 250, at=(0, 60, 125))';
  const both = { blocks: [...edit("cyl(4, 9, at=(0, 0, 76.4))", "cyl(4, 9, at=(0, 0, 90))").blocks, ...edit("0, 90))", "0, 95))").blocks] };
  const { page, ask } = visit([both, edit("cyl(4, 9", "cyl(5, 9"), edit("cyl(5, 9", "cylinder_of_doom(5, 9"), edit("cylinder_of_doom(5, 9", "cyl(5, 9"), edit("0, 95))", "0, 76.4))"), say("Done.")]);
  page.script = start;
  await ask("A wider cup");
  const heard = page.sent.slice(1).map((messages) => messages.at(-1)!.content.map(({ content }) => String(content)));
  assert.doesNotMatch(heard[0][0], /Since the message/);
  assert.match(heard[0][1], /Since the message: changed cup\. .*\n- cup no longer touches table\.\nin the air: nothing holds cup\. .*$/);
  // The same again, an error, and the same again.
  for (const [report] of heard.slice(1, 4)) assert.doesNotMatch(report, /Since the message/);
  // The wider cup is in the air too. The table was there before the message, and nobody touched it.
  assert.deepEqual(heard.slice(1, 5).map(([report]) => /nothing holds (.*?)\. /.exec(report)?.[1]), ["cup", undefined, undefined, undefined]);
  assert.match(heard[4][0], /Since the message: changed cup\. All other parts are as they were\.$/);
});

const CUT = "The answer was too long and was cut, so the scene is as it was before your message.";
const cut = (thinking: string): Answer => ({ blocks: [{ thinking }], stop: "max_tokens" });

test("the model reads what the person asked and how the answer ended, after an answer that was cut", async () => {
  const { page, ask, agent } = visit([cut("The walls are 8 m, so"), say("A castle.")]);
  await assert.rejects(ask("A castle with four towers"), { reason: "length" });
  agent.told(CUT);
  await ask("Go on");
  const last = words(page.sent.at(-1)!);
  assert.ok(last.indexOf("A castle with four towers") < last.indexOf(CUT) && last.indexOf(CUT) < last.indexOf("Go on"), last);
});

test("what the page said about a cut answer is still known when the conversation starts again", async () => {
  const { page, ask, agent } = visit([cut("s".repeat(10)), write(scene("castle", 60), 40_000), say("A castle.")]);
  await assert.rejects(ask("A castle with four towers"), { reason: "length" });
  agent.told(CUT);
  await ask("Go on");
  const again = page.sent.at(-1)!;
  assert.equal(again.length, 1);
  assert.ok(words(again).includes(CUT));
});

test("a message that nobody answered goes out once, whatever the page said about it", async () => {
  const { page, ask, agent } = visit([say("Fine.")], { script: scene("city", 700) });
  await assert.rejects(ask("Add a tree"), { status: 413 });
  agent.told("This scene is too big for the free trial.");
  page.script = "";
  await ask("Add a tree");
  assert.equal(words(page.sent.at(-1)!).split("Add a tree").length - 1, 1);
  assert.doesNotMatch(words(page.sent.at(-1)!), /too big/);
});

test("a message that was declined is not sent along with the next one", async () => {
  const { page, ask, agent } = visit([{ blocks: [{ text: "No." }], stop: "refusal" }, say("A stool.")]);
  await assert.rejects(ask("Something bad"), { reason: "refusal" });
  agent.told("Claude declined this request.");
  await ask("A stool");
  assert.doesNotMatch(words(page.sent.at(-1)!), /Something bad|declined/);
});

/** A picture that a person sent, as heavy as the page lets one be. Its bytes tell which one it is. */
const picture = (mark: number): Reference => {
  const of = (bytes: number) => ({ type: "image/webp" as const, bytes: new Uint8Array(bytes).fill(mark) });
  return { full: of(250_000), shares: [of(45_000), of(22_500), of(15_000)] };
};
/** Which of the pictures of the person a request has. A picture of the scene is filled with a number below 100. */
const shown = (messages: Message[]) =>
  messages.flatMap(({ content }) => content.flatMap((block) => ("source" in block ? [Buffer.from((block.source as { data: string }).data.slice(0, 4), "base64")[0]] : []))).filter((mark) => mark >= 100);

test("the free trial takes each request of a conversation with pictures, and the model has them in every one, also after it started again", async () => {
  const { page, ask } = visit([...ANSWERS, look(), say("Closer.")], { sees: 45_000 });
  await ask(FOUR[0], [picture(100)]);
  await ask(FOUR[1], [picture(101), picture(102)]);
  for (const message of [...FOUR.slice(2), "closer to the picture"]) await ask(message);
  assert.deepEqual([...new Set(page.statuses)], [200]);
  assert.ok(page.sent.filter(({ length }) => length === 1).length > 1, "it never started again");
  const second = page.sent.findIndex((messages) => shown(messages).includes(101));
  for (const messages of page.sent.slice(0, second)) assert.deepEqual(shown(messages), [100]);
  for (const messages of page.sent.slice(second)) assert.deepEqual(shown(messages), [100, 101, 102]);
});

test("beside the pictures of the person and the longest script, the model still gets what it looks at", async () => {
  const { page, ask } = visit([look(), look(), look(), say("It is close.")], { sees: 45_000, script: scene("town", 380) });
  assert.ok(Buffer.byteLength(page.script) > 35_000);
  await ask("Is this like the pictures?", [picture(100), picture(101), picture(102)]);
  assert.deepEqual(page.statuses, [200, 200, 200, 200]);
  for (const [i, messages] of page.sent.entries()) {
    assert.deepEqual(shown(messages), [100, 101, 102]);
    if (i) assert.ok(words(messages).includes(Buffer.alloc(300, i).toString("base64")), `request ${i} lacks the last look`);
  }
});

test("the free trial keeps the last three pictures, and another account the last eight at full size", () => {
  const page = { script: MUG, selected: [] };
  for (const [line, most, bytes] of [[TRIAL_REFERENCES, 3, 15_000], [ALL_REFERENCES, 8, 250_000]] as const) {
    const conversation = new Conversation();
    for (let i = 0; i < 10; i++) conversation.ask("And this", page, { text: 1e7, images: 99, bytes: 1e8 }, [picture(100 + i)], line);
    conversation.startAgain(page);
    const all = conversation.messages as Message[];
    assert.deepEqual(shown(all), Array.from({ length: most }, (_, i) => 110 - most + i));
    assert.ok(words(all).length > most * bytes * 1.3 && words(all).length < most * bytes * 1.4 + 5_000);
  }
});

test("a message that is only a picture says what to do with it, and has no text without words", async () => {
  const { page, ask } = visit([say("A chair.")]);
  await ask("", [picture(100)]);
  assert.deepEqual(page.statuses, [200]);
  assert.match(words(page.sent[0]), /proportions/);
});

test("a picture in a message that nobody answered goes away with it, and is there again with the next try", async () => {
  const { page, ask, agent } = visit([say("Never read."), say("A chair."), say("Oak.")], { accidents: [overloaded(0)] });
  await assert.rejects(ask("Like this", [picture(100)]));
  assert.equal(agent.references.length, 0);
  await ask("Like this", [picture(100)]);
  await ask("Which wood?");
  assert.deepEqual(page.sent.map(shown), [[100], [100], [100]]);
});

test("another company gets the pictures of before only together with the words", () => {
  const page = { script: MUG, selected: [] };
  const limits = { text: 1e6, images: 9, bytes: 1e7 };
  const first = new Conversation();
  first.ask("Like this", page, limits, [picture(100)]);
  const sent = (before: Before) => {
    const conversation = new Conversation(before);
    conversation.ask("Go on", page, limits);
    return conversation.messages as Message[];
  };
  assert.deepEqual(shown(sent({ said: first.said, references: first.references })), [100]);
  assert.deepEqual(shown(sent({ about: ["handle"] })), []);
  // A browser keeps the words and not the picture, and the model must not talk as if it saw it.
  assert.match(words(sent({ said: first.said })), /no longer/);
});

test("the report of the last edit says what is in the air, and again only when the model moved it and it still is", async () => {
  const table = "ground = box(9, 9, 1, z0=-1)\ntable = box(2, 2, 1, z0=0)\n";
  const move = (from: string, to: string) => edit(`at=(${from})`, `at=(${to})`);
  const { page, ask } = visit([
    { blocks: [{ tool: "write_script", input: { script: `${table}mug = cyl(0.2, 0.5, z0=1, at=(3, 0, 0))\n` } }] },
    edit("ground = ", "# Grass\nground = "),
    move("3, 0, 0", "2, 0, 0"),
    { blocks: [...move("2, 0, 0", "4, 0, 0").blocks, ...move("4, 0, 0", "0, 0, 0").blocks] },
    say("A mug on a table."),
  ]);
  await ask("A mug on a table");
  const heard = page.sent.slice(1).map((messages) => messages.at(-1)!.content.map(({ content }) => /in the air: nothing holds (.*?)\. /.exec(String(content))?.[1] ?? ""));
  // Between the two last edits the mug was in the air as well, and that is over.
  assert.deepEqual(heard, [["mug"], [""], ["mug"], ["", ""]]);
});

test("the report says what the script left in the scene until the model takes it out, and again when a follow-up changes it", async () => {
  const mug = 'body = cyl(4, 9, z0=0) | mat("ceramic")\ncavity = cyl(3.6, 9, z0=0.4)\nhandle = torus(2, 0.5, at=(5, 0, 5), rot=(90, 0, 0)) | mat("ceramic")\nmug = body | cut(cavity) | add(handle)\nspoon = box(1, 9, 0.3, z0=0, at=(9, 0, 0)) | mat("steel")\n';
  const hide = (name: string, rest: string) => [edit(`${name} = `, `_${name} = `), edit(rest, rest.replace(name, `_${name}`))].flatMap(({ blocks }) => blocks);
  const { page, ask } = visit([
    write(mug),
    edit("box(1, 9", "box(1, 10"),
    { blocks: hide("cavity", "cut(cavity)") },
    say("A mug."),
    edit("torus(2,", "torus(2.4,"),
    { blocks: [...hide("body", "mug = body"), ...hide("handle", "add(handle)")] },
    say("A larger handle."),
  ]);
  await ask("A mug with a spoon");
  await ask("Only a larger handle");
  const reports = page.sent.map((messages) => messages.at(-1)!.content.map(({ content }) => String(content ?? "")));
  const heard = reports.map((all) => all.map((report) => /left in the scene: (.*?)\. /.exec(report)?.[1]).filter(Boolean));
  const twice = "body and handle are there twice, alone and in mug";
  // Each message of the person begins with one request that answers no tool.
  assert.deepEqual(heard, [[], [`cavity only cuts mug; ${twice}`], [], [twice], [], [twice], []]);
});
