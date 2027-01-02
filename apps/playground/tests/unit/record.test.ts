/**
 * The file of a conversation, made the way the page makes it: the real agent, the real clients of each
 * way to connect, and the real engine. Only the network is a script.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Agent, type AgentEvent } from "../../src/agent/agent.ts";
import type { Usage } from "../../src/agent/models.ts";
import { type Line, PROVIDERS, trialLine } from "../../src/agent/providers.ts";
import { Recorder, toFile } from "../../src/agent/record.ts";
import { type Answer, replay, toEvents, toServerSentEvent } from "../../src/agent/replay.ts";
import { Session } from "../../src/engine/session.ts";
import { replaceOnce } from "../../src/language/replace.ts";

const COMMAND = fileURLToPath(new URL("../../../../scripts/conversation.mjs", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "conversation-"));
after(() => rmSync(folder, { recursive: true }));

let session: Session;
before(async () => {
  session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
});
Object.assign(globalThis, { location: new URL("https://alchemesh.dev/") });

type Refused = { status: number; type: string; message: string };
const PACE = { characters: 40, every: 0, pause: 0 };

/** An answer with its tokens. A replay costs nothing, so it has none. */
const counted = (answer: Answer, usage: Usage) =>
  new Response([...toEvents(answer, "counted", PACE, usage as never)].map(({ event }) => toServerSentEvent(event)).join(""), { headers: { "content-type": "text/event-stream" } });

/** A person at the page. The network gives the answers in order. */
function visit(line: () => Promise<Line>, answers: ((Answer & { usage?: Usage }) | Refused)[], keys: string[] = []) {
  const page = { script: "", requests: 0 };
  globalThis.fetch = async (url, init) => {
    page.requests++;
    const answer = answers.shift()!;
    if (!("status" in answer)) return answer.usage ? counted(answer, answer.usage) : replay([answer], PACE)(url, init);
    return Response.json({ type: "error", error: answer }, { status: answer.status, headers: { "x-should-retry": "false" } });
  };
  const run = async (text: string) => {
    page.script = text;
    const result = session.run(text);
    return result.ok ? { ok: true, report: result.report } : { ok: false, report: result.message };
  };
  let abort = new AbortController();
  let stopsAt = "never";
  const recorder = new Recorder(() => page.script);
  const agent = new Agent(
    {
      script: () => page.script,
      selected: () => [],
      reference: async () => "",
      writing: (script) => script.includes(stopsAt) && abort.abort(),
      editing: () => {},
      interrupted: () => {},
      write: run,
      edit: async (from, to) => {
        const edited = replaceOnce(page.script, from, to);
        return "error" in edited ? { ok: false, report: edited.error } : run(edited.script);
      },
      look: async () => ({ picture: { type: "image/webp", bytes: new Uint8Array([1, 2, 3]) }, words: "" }),
      check: async (part) => session.check(part),
      effects: async () => ["", "", ""],
    },
    (event) => recorder.hear(event),
  );
  const ask = async (text: string, until = "never") => {
    abort = new AbortController();
    stopsAt = until;
    recorder.begin({ text, about: [], startsAnew: false, model: "claude-opus-5-6", through: "anthropic" });
    let error: unknown = null;
    try {
      await agent.send(await line(), "claude-opus-5-6", text, abort.signal);
    } catch (thrown) {
      error = thrown;
    }
    recorder.end({ how: abort.signal.aborted ? "stopped" : error ? "failed" : "done", error, words: error ? "What the person read." : null });
  };
  const file = () => toFile({ page: { version: "abc", engine: "1.2.3", browser: "Test" }, earlier: [], turns: recorder.turns }, keys);
  return { page, ask, file, read: () => JSON.parse(file()) };
}

const mine = () => PROVIDERS.anthropic.connect("sk-ant-test");
const write = (script: string): Answer => ({ blocks: [{ thinking: "A plan." }, { tool: "write_script", input: { script } }] });
const edit = (old_text: string, new_text: string): Answer => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });
const LOOK: Answer = { blocks: [{ tool: "look", input: { view: "iso" } }] };
const say = (text: string): Answer => ({ blocks: [{ text }] });
const STOOL = 'units("mm")\nseat = cyl(150, 20)\n';

const WAYS: [name: string, key: string, line: (key: string) => Promise<Line>][] = [
  ["Anthropic", "sk-ant-api03-FAKE_fake-0123456789", (key) => PROVIDERS.anthropic.connect(key)],
  ["OpenRouter", "sk-or-v1-fake0123456789abcdef", (key) => PROVIDERS.openrouter.connect(key)],
  ["a key that looks like nothing known", "plainfakekey0123456789", (key) => PROVIDERS.anthropic.connect(key)],
  ["the free trial", "free-trial", () => trialLine()],
];
for (const [name, key, line] of WAYS) {
  test(`the file never has the key of ${name}, also when the service or the person writes it out`, async () => {
    const refusal = { status: 400, type: "invalid_request_error", message: `Wrong key: ${key}` };
    const { ask, read, file } = visit(() => line(key), [write(`# ${key}\n${STOOL}`), say(`Done with ${key}.`), refusal], [key]);
    await ask(`A stool. My key is ${key}`);
    await ask("And a table");
    assert.equal(read().turns.length, 2);
    assert.equal(read().turns[1].requests[0].error.status, 400);
    assert.ok(!file().includes(key), "the key is in the file");
  });
}

test("the file has no key that nobody told the page about, and no link to a room or to a session", async () => {
  const { ask, file } = visit(mine, [say("Fine.")]);
  const secrets = ["sk-ant-api03-other_0123456789", "sk-proj-0123456789abcdef", "#edit=abcdefghijklmnopqrstuv", "#view=ABCDEFGHIJKLMNOPQRSTUV", "alchemesh:0f8fad5b-d9cb-469f-a165-70867728950e", "Bearer abc.def-123456"];
  await ask(`See ${secrets.join(" and ")} please`);
  for (const secret of secrets) assert.ok(!file().includes(secret), secret);
  assert.match(file(), /See .* please/);
});

test("each step has what it was given, what came of it and both scripts, and each answer its tokens and its end", async () => {
  const { ask, read } = visit(mine, [write(STOOL), edit("nowhere", "x"), LOOK, say("A stool.")]);
  await ask("A stool");
  const [{ asked, end, requests, script, through, model }] = read().turns;
  assert.deepEqual([asked, end.how, through, model], ["A stool", "done", "anthropic", "claude-opus-5-6"]);
  assert.deepEqual(script, { before: "", after: STOOL });
  assert.deepEqual(requests.map(({ stop }: { stop: string }) => stop), ["tool_use", "tool_use", "tool_use", "end_turn"]);
  assert.equal(requests[0].usage.input_tokens, 0);
  const [[thought, wrote], [failed], [looked], [said]] = requests.map(({ blocks }: { blocks: unknown[] }) => blocks);
  assert.equal(thought.thinking, "A plan.");
  assert.deepEqual([wrote.tool, wrote.input, wrote.ok, wrote.script], ["write_script", { script: STOOL }, true, { before: "", after: STOOL }]);
  assert.match(wrote.result, /seat/);
  assert.equal(failed.ok, false);
  assert.ok(failed.result.length > 5);
  assert.deepEqual(looked.image, { type: "image/webp", data: "AQID" });
  assert.equal(said.text, "A stool.");
  for (const { at, ms, firstMs } of requests) assert.ok(!Number.isNaN(Date.parse(at)) && ms >= firstMs && firstMs >= 0);
});

test("a stop in the middle keeps the part of the script that had arrived, and what the person read", async () => {
  const long = STOOL + Array.from({ length: 40 }, (_, i) => `leg_${i} = box(10, 10, 100)`).join("\n");
  const { ask, read } = visit(mine, [write(long)]);
  await ask("A stool", "leg_3 =");
  const [{ end, requests }] = read().turns;
  assert.deepEqual([end.how, end.words], ["stopped", "What the person read."]);
  const step = requests[0].blocks.at(-1);
  assert.deepEqual([step.tool, step.ok, step.result], ["write_script", null, null]);
  assert.match(step.input.raw, /seat = cyl.*leg_3 =/s);
  assert.doesNotMatch(step.input.raw, /leg_39/);
  assert.equal(requests[0].stop, null);
});

test("an answer whose change was no JSON has the text that came before the mistake", async () => {
  const broken: Answer = { blocks: [{ tool: "write_script", input: { raw: `{"script": "${"a = box(1) ".repeat(9)}", {{` } }], stop: "tool_use" };
  const { ask, read } = visit(mine, [broken, broken, broken]);
  await ask("A box");
  const [{ end, requests }] = read().turns;
  assert.equal(end.how, "failed");
  assert.equal(requests.length, 3);
  assert.match(requests[0].error.message, /JSON/);
  assert.match(requests[0].blocks[0].input.raw, /^\{"script": "a = box\(1\) a/);
});

test("a try that failed stays beside the one that worked, and a conversation that started again keeps what was before", async () => {
  const tooLong = { status: 413, type: "request_too_large", message: "Too large." };
  const { ask, read } = visit(mine, [{ status: 529, type: "overloaded_error", message: "Overloaded" }, write(STOOL), say("A stool."), tooLong, say("Taller.")]);
  await ask("A stool");
  await ask("A stool");
  await ask("Taller");
  const { turns } = read();
  assert.deepEqual(turns.map(({ end }: { end: { how: string } }) => end.how), ["failed", "done", "done"]);
  assert.equal(turns[0].requests[0].error.status, 529);
  assert.deepEqual(turns[2].requests.map(({ sent }: { sent: { messages: number } }) => sent.messages), [5, 1]);
  assert.equal(turns[1].requests[0].blocks[1].input.script, STOOL);
});

const command = (...values: string[]) => execFileSync(process.execPath, [COMMAND, ...values], { encoding: "utf8", stdio: "pipe" });

test("the command shows what failed and why, an error that comes again, and an answer that started again", async () => {
  const tooLong = { status: 413, type: "request_too_large", message: "Too large." };
  const { ask, file } = visit(mine, [write(STOOL), edit("seat = cyl(150, 20)", "seat = cylinder_of_doom(1)"), edit("cylinder_of_doom(1)", "cylinder_of_doom(2)"), say("Sorry."), tooLong, say("Yes.")]);
  await ask("A stool");
  await ask("Better?");
  const path = join(folder, "failed.json");
  writeFileSync(path, file());
  const shown = command(path);
  assert.match(shown, /A stool/);
  assert.match(shown, /2 × .*edit_script.*cylinder_of_doom/);
  assert.match(shown, /413/);
  assert.match(shown, /started again/i);
  assert.match(shown, /first word/i);
});

test("the command counts the tokens that the model read, wrote to its cache and found there", async () => {
  const usage = { input_tokens: 1_200, cache_creation_input_tokens: 3_400, cache_read_input_tokens: 20_000, output_tokens: 700 };
  const { ask, file } = visit(mine, [{ ...say("A stool."), usage }]);
  await ask("A stool");
  const path = join(folder, "counted.json");
  writeFileSync(path, file());
  const shown = command(path);
  // Opus 5.6, for a million: 4 dollars to read, 5 to keep, 0.2 to find again and 20 to write.
  assert.match(shown, /24\.6k in \(20\.0k cached\), 700 out, \$0\.0398/);
});

test("what comes after the end of a turn, or before its first request, changes nothing", async () => {
  const late: AgentEvent[] = [{ kind: "text", delta: "Late." }, { kind: "written", id: "gone", json: "{}" }, { kind: "result", id: "gone", ok: true, words: "" }, { kind: "lost", error: new Error("late") }, { kind: "answered", stop: "end_turn", usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, dollars: 9 }];
  const recorder = new Recorder(() => STOOL);
  const asked = { text: "A stool", about: [], startsAnew: false, model: "claude-opus-5-6", through: "anthropic" } as const;
  for (const event of late) recorder.hear(event);
  recorder.begin(asked);
  for (const event of late) recorder.hear(event);
  assert.deepEqual(recorder.turns[0].requests, []);
  recorder.hear({ kind: "asks", sent: { messages: 1, text: 1, images: 0, bytes: 1 } });
  recorder.end({ how: "stopped", error: new Error("stopped"), words: null });
  const before = structuredClone(recorder.turns);
  for (const event of late) recorder.hear(event);
  assert.deepEqual(recorder.turns, before);
});

test("the file played again, without a model, ends in the same script with the same failures", async () => {
  const first = visit(mine, [write(STOOL), edit("nowhere", "x"), LOOK, say("A stool."), edit("150", "180"), say("Wider.")]);
  await first.ask("A stool");
  await first.ask("Wider");
  const [path, out] = [join(folder, "whole.json"), join(folder, "answers.json")];
  writeFileSync(path, first.file());
  command(path, "--replay", out);
  const turns = JSON.parse(readFileSync(out, "utf8")) as { ask: string; answers: Answer[] }[];
  assert.deepEqual(turns.map(({ ask }) => ask), ["A stool", "Wider"]);
  const again = visit(mine, turns.flatMap(({ answers }) => answers));
  for (const { ask } of turns) await again.ask(ask);
  assert.equal(again.page.script, first.page.script);
  assert.match(again.page.script, /cyl\(180, 20\)/);
  const outcomes = ({ read }: typeof first) => read().turns.flatMap(({ requests }: any) => requests.flatMap(({ blocks }: any) => blocks.map(({ ok, result }: any) => [ok, result?.replace(/^OK \[.*?\]/, "OK")])));
  assert.deepEqual(outcomes(again), outcomes(first));
});

test("the command says in words that a file is no conversation, or from a later version", () => {
  const path = join(folder, "other.json");
  for (const [content, words] of [["not json", /not a conversation/], ['{"a": 1}', /not a conversation/], ['{"format": "alchemesh-conversation", "version": 99}', /version 99/]] as const) {
    writeFileSync(path, content);
    assert.throws(() => command(path), ({ status, stderr }: { status: number; stderr: string }) => status === 1 && words.test(stderr) && !stderr.includes("    at "));
  }
});
