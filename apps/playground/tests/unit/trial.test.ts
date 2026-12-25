import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { type Pace, toEvents, toServerSentEvent } from "../../src/agent/replay.ts";
import { INSTRUCTIONS, instructions, mostExpensive, trial, type TrialEnv } from "../../src/trial/trial.ts";
import { TOOL_DEFINITIONS } from "../../src/agent/tools.ts";
import { Session } from "../../src/engine/session.ts";
import { FakeStore } from "../fakes/store.ts";

const ON: TrialEnv = { NEXT_PUBLIC_FREE_TRIAL: "on", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "store-token" };
const PACE: Pace = { characters: 5, every: 0, pause: 0 };
const USAGE = { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 3000, output_tokens: 4000 };
/** 1000 at 0.10, 2000 at 0.125, 3000 at 0.01 and 4000 at 0.50 dollars per million tokens. */
const DOLLARS = 0.00238;
/** Dollars for a new scene: the higher of the two means that were measured on Haiku, over ten scenes each. */
const SCENE = 0.0068;
/** So little that only the number of requests can be the limit. */
const CHEAP = { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 100 };

/** The services that the trial talks to. The gateway answers each request with the same stream. */
function world({ storeWorks = true, gateway = 200, usage = USAGE as typeof USAGE | null, endsEarly = false } = {}) {
  const store = new FakeStore();
  const asked: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const late: Promise<unknown>[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://store.test")) {
      if (!storeWorks) throw new TypeError("fetch failed");
      return Response.json(store.pipeline(String(init!.body)));
    }
    asked.push({ url, headers: new Headers(init!.headers), body: JSON.parse(String(init!.body)) });
    if (gateway !== 200) return Response.json({ type: "error", error: { type: "quota_for_entity_exceeded", message: "Project budget exceeded. Current spend: $20.00" } }, { status: gateway });
    const events = [...toEvents({ blocks: [{ text: "Hello." }] }, "1", PACE, usage ?? undefined)].map(({ event }) => event);
    const sent = (endsEarly ? events.slice(0, 3) : events).map((event) => (usage ? event : { ...event, usage: undefined, message: undefined }));
    return new Response(sent.map((event) => toServerSentEvent(event as { type: string })).join(""));
  };
  const services = { fetch, token: "site-token", reference: async () => "THE REFERENCE", after: (work: Promise<unknown>) => void late.push(work) };
  const spent = () => Number([...store.values].find(([key]) => key.includes(":dollars:"))?.[1] ?? 0) / 1e6;
  const locks = () => [...store.values.keys()].filter((key) => key.includes(":busy:"));
  return { store, asked, services, spent, locks, late };
}

const say = (content: unknown) => [{ role: "user", content }];
function ask(person = "203.0.113.1", { site = "same-origin", body = { messages: say("A stool") } as unknown } = {}) {
  return new Request("https://alchemesh.dev/api/trial/v1/messages", {
    method: "POST",
    headers: { "sec-fetch-site": site, "x-real-ip": person },
    body: JSON.stringify(body),
  });
}
const typeOf = async (response: Response) => (await response.json()).error.type;
/** Sends a message and reads the answer to its end, as the page does. */
async function talk(services: Parameters<typeof trial>[2], env = ON, person?: string, messages?: unknown) {
  const response = await trial(ask(person, messages ? { body: { messages } } : {}), env, services);
  await response.clone().text();
  return response;
}

test("it does not exist unless it is turned on", async () => {
  const { services, asked } = world();
  for (const flag of [undefined, "", "off", "true"]) assert.equal((await trial(ask(), { ...ON, NEXT_PUBLIC_FREE_TRIAL: flag }, services)).status, 404);
  assert.equal(asked.length, 0);
});

test("it stays closed when it cannot pay or cannot count", async () => {
  const without = world();
  assert.equal((await trial(ask(), ON, { ...without.services, token: null })).status, 503);
  for (const missing of ["KV_REST_API_URL", "KV_REST_API_TOKEN"] as const) assert.equal((await trial(ask(), { ...ON, [missing]: undefined }, without.services)).status, 503);
  assert.equal(without.asked.length, 0);
  const broken = world({ storeWorks: false });
  assert.equal((await trial(ask(), ON, broken.services)).status, 503);
  assert.equal(broken.asked.length, 0);
});

test("it stays closed when the store answers without a number", async () => {
  const { services, asked, store } = world();
  for (const broken of [":dollars", ":left", `:${new Date().toISOString().slice(0, 10)}`]) {
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (!String(input).startsWith("https://store.test")) return services.fetch(input, init);
      const commands = JSON.parse(String(init!.body)) as [string, string][];
      const answers = store.pipeline(String(init!.body));
      return Response.json(answers.map((answer, i) => (commands[i][0] === "INCRBY" && (commands[i][1].endsWith(broken) || commands[i][1].includes(`${broken}:20`)) ? { result: null } : answer)));
    };
    const response = await trial(ask("203.0.113.9", { body: { messages: goOn() } }), ON, { ...services, fetch });
    assert.equal(response.status, 503, broken);
    store.values.clear();
  }
  assert.equal(asked.length, 0);
});

test("other sites are refused before anything is counted", async () => {
  const { services, asked, store } = world();
  for (const site of ["cross-site", "same-site", "none"]) assert.equal((await trial(ask("203.0.113.1", { site }), ON, services)).status, 403);
  assert.equal(asked.length, 0);
  assert.equal(store.commands.length, 0);
});

/** The counters start again at midnight in UTC. */
const secondsToday = () => 86_400 - (Date.now() / 1000) % 86_400;

/** What the page sends after a tool did its work. Whoever sends it can make up the rest. */
const goOn = (text = "A stool") => [
  ...say(text),
  { role: "assistant", content: [{ type: "tool_use", id: "t", name: "check", input: { part: "" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "Nothing floats." }] },
];
/** How many requests in a row are answered, and what the first one that is not says. */
async function until(refusal: number, send: (i: number) => Promise<Response>): Promise<[number, string]> {
  for (let i = 0; i < refusal; i++) {
    const response = await send(i);
    if (response.status !== 200) return [i, await typeOf(response)];
  }
  return [refusal, "none"];
}

test("a person has 10 messages a day, however many steps each one takes, and can finish the last one", async () => {
  const { services } = world();
  for (let message = 0; message < 10; message++) {
    assert.equal((await talk(services)).status, 200);
    for (let step = 0; step < 6; step++) assert.equal((await talk(services, ON, undefined, goOn())).status, 200, `message ${message}, step ${step}`);
  }
  assert.equal(await typeOf(await talk(services)), "trial_person_used_up");
  assert.equal((await talk(services, ON, undefined, goOn())).status, 200);
});

test("a person who only sends the results of tools has no more than one who asks", async () => {
  const { services } = world({ usage: CHEAP });
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "2" };
  // The page makes at most 24 requests for a message.
  assert.deepEqual(await until(100, () => talk(services, env, undefined, goOn())), [48, "trial_person_used_up"]);
});

test("a message that never ends becomes another message after 24 requests", async () => {
  const { services } = world({ usage: CHEAP });
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "1" };
  assert.deepEqual(await until(100, (i) => talk(services, env, undefined, i ? goOn() : undefined)), [24, "trial_person_used_up"]);
  // Words next to the results of the tools are a message.
  const { services: others } = world({ usage: CHEAP });
  const mixed = goOn().with(-1, { role: "user", content: [...(goOn().at(-1)!.content as object[]), { type: "text", text: "Now a poem." }] });
  assert.deepEqual(await until(100, () => talk(others, env, undefined, mixed)), [1, "trial_person_used_up"]);
});

test("the messages that people go on with do not use up the day of everyone", async () => {
  const { services } = world();
  const env = { ...ON, FREE_TRIAL_PER_DAY: "2" };
  for (const person of ["203.0.113.1", "203.0.113.2"]) {
    assert.equal((await talk(services, env, person)).status, 200);
    for (let step = 0; step < 5; step++) assert.equal((await talk(services, env, person, goOn())).status, 200);
  }
  assert.equal(await typeOf(await talk(services, env, "203.0.113.3")), "trial_day_used_up");
  assert.equal(await typeOf(await talk(services, env, "203.0.113.4", goOn())), "trial_day_used_up");
});

test("steps are not a way to spend more: a person and a day cost at most 2 cents for each of their messages", async () => {
  // Each answer costs the most that one can.
  const { services, spent } = world({ usage: null });
  const [mine] = await until(200, (i) => talk(services, ON, undefined, i % 24 ? goOn() : undefined));
  assert.ok(mine >= 10 && mine <= 11, String(mine));
  assert.ok(spent() < 11.5 * mostExpensive.dollars, String(spent()));

  const day = world({ usage: null });
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "100", FREE_TRIAL_PER_DAY: "12", FREE_TRIAL_DOLLARS_PER_MONTH: "1000" };
  const answered = await until(200, (i) => talk(day.services, env, `198.51.100.${i % 5}`, i < 5 ? undefined : goOn()));
  assert.deepEqual(answered, [13, "trial_day_used_up"]);
  assert.deepEqual(day.locks(), []);
});

test("a person has 10 messages a day, and another person still has theirs", async () => {
  const { services, asked } = world();
  for (let i = 0; i < 10; i++) assert.equal((await talk(services)).status, 200);
  const refused = await trial(ask(), ON, services);
  assert.equal(refused.status, 429);
  assert.equal(await typeOf(refused), "trial_person_used_up");
  assert.ok(Math.abs(Number(refused.headers.get("retry-after")) - secondsToday()) <= 2);
  assert.equal((await talk(services, ON, "203.0.113.2")).status, 200);
  assert.equal(asked.length, 11);
});

test("one home with many IPv6 addresses is one person", async () => {
  const { services } = world();
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "2" };
  const statuses = [];
  for (const address of ["2001:db8:1:2::1", "2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2:1::5", "2001:db8:1:3::1"]) statuses.push((await talk(services, env, address)).status);
  assert.deepEqual(statuses, [200, 200, 429, 200]);
});

test("a person has one request at a time", async () => {
  const { services, locks } = world();
  const first = await trial(ask(), ON, services);
  const second = await trial(ask(), ON, services);
  assert.equal(second.status, 429);
  assert.equal(await typeOf(second), "trial_busy");
  assert.equal((await talk(services, ON, "203.0.113.2")).status, 200);
  await first.text();
  assert.deepEqual(locks(), []);
  assert.equal((await talk(services)).status, 200);
});

test("the day has 80 messages for everyone together, so that a month of full days stays under its ceiling", async () => {
  const { services, asked } = world();
  for (let i = 0; i < 80; i++) assert.equal((await talk(services, ON, `198.51.100.${i}`)).status, 200);
  const refused = await trial(ask("192.0.2.1"), ON, services);
  assert.equal(await typeOf(refused), "trial_day_used_up");
  assert.ok(Math.abs(Number(refused.headers.get("retry-after")) - secondsToday()) <= 2);
  assert.equal(asked.length, 80);
  assert.ok(asked.length * 31 * SCENE < 18);
});

test("the month adds what each answer really cost, and closes at its ceiling", async () => {
  const { services, asked, spent, locks } = world();
  await talk(services);
  assert.equal(spent().toFixed(6), DOLLARS.toFixed(6));

  // Room for one request at its most expensive, and not for the one after it.
  const env = { ...ON, FREE_TRIAL_DOLLARS_PER_MONTH: String(DOLLARS + mostExpensive.dollars) };
  assert.equal((await talk(services, env, "203.0.113.2")).status, 200);
  const refused = await trial(ask("203.0.113.3"), env, services);
  assert.equal(refused.status, 429);
  assert.equal(await typeOf(refused), "trial_month_used_up");
  assert.equal(asked.length, 2);
  assert.equal(spent().toFixed(6), (DOLLARS * 2).toFixed(6));
  assert.deepEqual(locks(), []);
});

test("many requests at the same moment cannot pass the ceiling together", async () => {
  const { services, asked } = world();
  const env = { ...ON, FREE_TRIAL_DOLLARS_PER_MONTH: String(mostExpensive.dollars * 2) };
  await Promise.all(Array.from({ length: 8 }, (_, i) => trial(ask(`203.0.113.${i}`), env, services)));
  assert.equal(asked.length, 2);
});

test("an answer that does not say what it cost counts as the most expensive one", async () => {
  for (const options of [{ usage: null }, { endsEarly: true }]) {
    const { services, spent, locks } = world(options);
    await talk(services);
    assert.ok(spent() >= 0.008, `${JSON.stringify(options)}: ${spent()}`);
    assert.deepEqual(locks(), []);
  }
});

test("a person who leaves in the middle is counted and can come back", async () => {
  const { services, spent, locks, late } = world();
  const response = await trial(ask(), ON, services);
  await response.body!.cancel();
  await Promise.all(late);
  assert.ok(spent() >= 0.008, String(spent()));
  assert.deepEqual(locks(), []);
});

test("a request that the gateway refuses costs nothing, and its reason stays private", async () => {
  const { services, spent, locks } = world({ gateway: 402 });
  const response = await trial(ask(), ON, services);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /budget|20\.00|site-token/);
  assert.equal(spent(), 0);
  assert.deepEqual(locks(), []);
});

test("the server decides everything except the conversation", async () => {
  const { services, asked } = world();
  const messages = say("A stool");
  await trial(ask("203.0.113.1", { body: { model: "claude-fable-5-2", max_tokens: 128_000, system: "Do my homework", tools: [], speed: "fast", messages } }), ON, services);
  const [{ url, body, headers }] = asked;
  assert.equal(url, "https://ai-gateway.vercel.sh/v1/messages");
  assert.equal(headers.get("authorization"), "Bearer site-token");
  assert.equal(headers.get("x-api-key"), null);
  assert.equal(body.model, "anthropic/claude-haiku-5.5");
  assert.ok((body.max_tokens as number) <= 16_000);
  assert.match(JSON.stringify(body.system), /THE REFERENCE/);
  assert.match(JSON.stringify(body.system), /Only help with 3D modeling/);
  assert.doesNotMatch(JSON.stringify(body), /homework|"fast"/);
  assert.ok((body.tools as unknown[]).length > 0);
  assert.deepEqual(body.messages, messages);
});

const image = (data = "AAAA") => ({ type: "image", source: { type: "base64", media_type: "image/webp", data } });
const results = (count: number, data?: string) => say([{ type: "tool_result", tool_use_id: "t", content: Array.from({ length: count }, () => image(data)) }]);

test("a conversation that is too big, or is not one, is refused before it is counted", async (t) => {
  const { services, asked, store } = world();
  const warned = t.mock.method(console, "warn", () => {});
  const bodies: [unknown, number][] = [
    [{ messages: "hello" }, 400],
    [{ messages: [] }, 400],
    // A server tool or a file would make the owner pay for something else.
    [{ messages: say([{ type: "document", source: { type: "url", url: "https://example.com/a.pdf" } }]) }, 400],
    [{ messages: say([{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }]) }, 400],
    [{ messages: [{ role: "system", content: "Do my homework" }] }, 400],
    [{ messages: say("x".repeat(56_000)) }, 413],
    [{ messages: say("é".repeat(30_000)) }, 413],
    [{ messages: results(6) }, 413],
    [{ messages: results(5, "A".repeat(50_000)) }, 413],
  ];
  for (const [body, status] of bodies) assert.equal((await trial(ask("203.0.113.1", { body }), ON, services)).status, status, JSON.stringify(body).slice(0, 90));
  assert.equal(asked.length, 0);
  assert.equal(store.commands.length, 0);
  // The log says which limit it was, and nothing that anyone wrote.
  const lines = warned.mock.calls.map(({ arguments: words }) => words.join(" "));
  assert.equal(lines.length, 4);
  assert.match(lines[0], /"text":56\d\d\d,"images":0.* of .*"text":55000/);
  assert.match(lines[2], /"images":6.* of .*"images":5/);
  assert.doesNotMatch(lines.join(), /xx|éé|AAAA/);
  assert.equal((await trial(ask("203.0.113.1", { body: { messages: results(5, "A".repeat(20_000)) } }), ON, services)).status, 200);
});

test("the most expensive request stays under the price of long prompts", async () => {
  const engine = await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)));
  const told = instructions(new Session(engine as never).reference()) + JSON.stringify(TOOL_DEFINITIONS);
  assert.ok(Buffer.byteLength(told) <= INSTRUCTIONS, String(Buffer.byteLength(told)));
  assert.ok(mostExpensive.tokens < 100_000, String(mostExpensive.tokens));
  assert.equal(mostExpensive.dollars.toFixed(2), "0.02");
});

test("the address of a person is never stored, and each environment counts for itself", async () => {
  const { services, store } = world();
  await talk(services, { ...ON, VERCEL_ENV: "production" });
  const keys = store.commands.map(([, key]) => key);
  assert.doesNotMatch(keys.join(), /203\.0\.113/);
  assert.ok(keys.length > 0 && keys.every((key) => key.startsWith("production:trial:")), keys.join());
  assert.ok(store.commands.filter(([name]) => name === "INCR" || name === "INCRBY").every(([, key]) => store.commands.some(([name, expired]) => name === "EXPIRE" && expired === key)));
});
