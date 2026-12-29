/** What the page says when the free messages end, on the clock of whoever reads it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import Anthropic, { AnthropicError, APIError } from "@anthropic-ai/sdk";
import { AgentError } from "../../src/agent/agent.ts";
import { explain } from "../../src/studio/problems.ts";

const refused = (type: string, seconds: number) => APIError.generate(429, { type: "error", error: { type, message: "no" } }, "no", new Headers({ "retry-after": String(seconds) }));
const TRIAL = { maker: "Claude", provider: null };

const CASES: [zone: string, now: string, type: string, says: string][] = [
  ["America/Sao_Paulo", "2026-12-24T18:29:30Z", "trial_person_used_up", "The free messages of this network are used up for today. They come back at 21:00."],
  ["America/Sao_Paulo", "2026-12-24T18:29:30Z", "trial_day_used_up", "The free messages for everyone are used up for today. They come back at 21:00."],
  ["Asia/Tokyo", "2026-12-24T14:00:00Z", "trial_person_used_up", "The free messages of this network are used up for today. They come back tomorrow at 09:00."],
  ["Asia/Tokyo", "2026-12-24T16:00:00Z", "trial_person_used_up", "The free messages of this network are used up for today. They come back at 09:00."],
  ["Asia/Kolkata", "2026-12-24T12:00:00Z", "trial_day_used_up", "The free messages for everyone are used up for today. They come back tomorrow at 05:30."],
];
for (const [zone, now, type, says] of CASES) {
  test(`${type} in ${zone} at ${now}`, async (t) => {
    const before = process.env.TZ;
    process.env.TZ = zone;
    t.after(() => (before === undefined ? delete process.env.TZ : (process.env.TZ = before)));
    t.mock.timers.enable({ apis: ["Date"], now: new Date(now) });
    // The answer took a moment to arrive, so the seconds of the server are not exact.
    const seconds = Math.round((Date.parse("2026-12-25T00:00:00Z") - Date.parse(now)) / 1000) - 2;
    const problem = await explain(refused(type, seconds), false, TRIAL, "en-GB");
    assert.deepEqual(problem, { text: says, fix: "connect" });
  });
}

test("a server that does not say when leaves the hour out", async () => {
  const error = APIError.generate(429, { type: "error", error: { type: "trial_person_used_up", message: "no" } }, "no", new Headers());
  assert.equal((await explain(error, false, TRIAL))!.text, "The free messages of this network are used up for today.");
});

test("Claude can be overloaded before its answer or inside it, and a person with a key reads the same words", async () => {
  const body = '{"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}';
  for (const answer of [new Response(body, { status: 529 }), new Response(`event: error\ndata: ${body}\n\n`)]) {
    const client = new Anthropic({ apiKey: "key", maxRetries: 0, fetch: async () => answer });
    const error = await client.messages.stream({ model: "claude-haiku-5-5", max_tokens: 1, messages: [{ role: "user", content: "A stool" }] }).finalMessage().catch((error) => error);
    assert.deepEqual(await explain(error, false, { maker: "Claude", provider: "Anthropic" }), { text: "Claude is overloaded right now.", fix: "retry" });
  }
});

test("a visitor who gets no answer can try again, and one who finds it closed can connect", async () => {
  const refused = (type: string) => explain(APIError.generate(503, { type: "error", error: { type, message: "no" } }, "no", new Headers()), false, TRIAL);
  assert.deepEqual(await refused("trial_unavailable"), { text: "Claude cannot answer right now.", fix: "retry" });
  assert.deepEqual(await refused("trial_busy"), { text: "Another message from this network is being answered. Try again in a moment.", fix: "retry" });
  assert.deepEqual(await refused("trial_closed"), { text: "The free trial is closed right now.", fix: "connect" });
  assert.deepEqual(await refused("trial_refused"), { text: "Claude cannot go on with this conversation.", fix: "connect" });
});

test("a mistake of the page does not pass for the network, and is in the console", async (t) => {
  const console = t.mock.method(globalThis.console, "error", () => {});
  const mistake = new TypeError("x is not a function");
  assert.deepEqual(await explain(mistake, false, TRIAL), { text: "Something went wrong in Alchemesh.", fix: "retry" });
  assert.equal(console.mock.calls[0].arguments[0], mistake);
});

test("a file of the page that got lost is no lost connection, unless there is none", async (t) => {
  const error = Object.assign(new Error("Failed to load chunk"), { name: "ChunkLoadError" });
  const words = async () => (await explain(error, false, { maker: "Claude", provider: "Anthropic" }))!.text;
  assert.equal(await words(), "Part of this page did not arrive. Copy the link to your scene to keep it, then reload the page.");
  Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
  t.after(() => Reflect.deleteProperty(navigator, "onLine"));
  // A page that is loaded again without a network is gone.
  assert.equal(await words(), "The connection to Alchemesh was lost.");
});

test("an answer that ends before its time is a lost connection, and no mistake of the page", async (t) => {
  const console = t.mock.method(globalThis.console, "error", () => {});
  // The words of the client when the answer has no end, and when the network falls in the middle of it.
  for (const error of [new AnthropicError("request ended without sending any chunks"), Object.assign(new AnthropicError("network error"), { cause: new TypeError("network error") })]) {
    assert.deepEqual(await explain(error, false, TRIAL), { text: "The connection to Alchemesh was lost.", fix: "retry" });
  }
  assert.equal(console.mock.callCount(), 0);
});

test("one sentence says why the answer ended and what is on the page now", async () => {
  const says = async (error: unknown, stays: "version" | "lines" | "before" | null, stopped = false) => (await explain(error, stopped, { maker: "Claude", provider: "Anthropic", stays }))?.text ?? null;
  assert.equal(await says(new AgentError("length"), "lines"), "The answer was too long and was cut, but the parts that were finished stay. Ask for it in smaller steps.");
  assert.equal(await says(new AgentError("steps"), "version"), "Claude stopped after 24 steps, but the last version that worked stays. Send a message to go on.");
  assert.equal(await says(new AgentError("script"), "before"), "The last script did not run, so the scene is as it was before your message.");
  assert.equal(await says(new AgentError("refusal"), "version"), "Claude declined this request, but the last version that worked stays.");
  assert.equal(await says(null, "lines", true), "You stopped the answer, but the parts that were finished stay.");
});

test("an answer that wrote nothing leaves the scene out of the sentence", async () => {
  const asked = { maker: "Claude", provider: "Anthropic", stays: null };
  assert.equal((await explain(new AgentError("length"), false, asked))!.text, "The answer was too long and was cut. Ask for it in smaller steps.");
  assert.equal(await explain(null, true, asked), null);
});

test("the sentence about the scene comes before the hour when the free messages come back", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  const { text } = (await explain(refused("trial_day_used_up", 43_200), false, { ...TRIAL, stays: "version" }, "en-GB"))!;
  assert.match(text, /^The free messages for everyone are used up for today, but the last version that worked stays\. They come back .*\.$/);
});
