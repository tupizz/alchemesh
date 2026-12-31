import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { beforeEach, mock, test } from "node:test";
import { Counters } from "../../src/allowance.ts";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { type Pace, toEvents, toServerSentEvent } from "../../src/agent/replay.ts";
import { keepUnlessFailed } from "../../src/trial/reference.ts";
import { GOES_ON } from "../../src/trial/limits.ts";
import { INSTRUCTIONS, instructions, mostExpensive, trial, type TrialEnv } from "../../src/trial/trial.ts";
import { TOOL_DEFINITIONS } from "../../src/agent/tools.ts";
import { Session } from "../../src/engine/session.ts";
import { FakeStore } from "../fakes/store.ts";

const at = (time: string) => mock.timers.setTime(Date.parse(time));
mock.timers.enable({ apis: ["Date"] });
// The last day of a month may spend all that is left of it, so here only the limit that a test is about can stop a message.
beforeEach(() => at("2027-03-31T10:00:00Z"));

const ON: TrialEnv = { NEXT_PUBLIC_FREE_TRIAL: "on", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "store-token" };
const PACE: Pace = { characters: 5, every: 0, pause: 0 };
const USAGE = { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 3000, output_tokens: 4000 };
/** 1000 at 0.10, 2000 at 0.125, 3000 at 0.01 and 4000 at 0.50 dollars per million tokens. */
const DOLLARS = 0.00238;
/** Dollars for a new scene: the higher of the two means that were measured on Haiku, over ten scenes each. */
const SCENE = 0.0068;
/** So little that only the number of requests can be the limit. */
const CHEAP = { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 100 };

/** How the network treats a request to the store: `refused` never arrives there, and `lost` does its work and loses the answer. */
type Fate = "fine" | "refused" | "lost";
const LOST = "no connection";

/** How an answer ends: after its last event, or before it, with an event for an error, without a word, or with the connection. */
interface Ending {
  /** The events that arrive. The first one has no content yet. */
  after: number;
  by: "overloaded_error" | "api_error" | "timeout_error" | "silence" | "a cut";
}
const BROKEN: Ending["by"][] = ["overloaded_error", "api_error", "timeout_error", "silence", "a cut"];

/** The services that the trial talks to. The gateway answers each request with the same stream. */
function world({ storeWorks = true, gateway = 200 as number | typeof LOST, usage = USAGE as typeof USAGE | null, ends = null as Ending | null } = {}) {
  const store = new FakeStore();
  const asked: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const late: Promise<unknown>[] = [];
  /** The next answers of the gateway. */
  const next = { gateway, ends };
  const network = { calls: 0, fate: (_call: number): Fate => (storeWorks ? "fine" : "refused") };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://store.test")) {
      const fate = network.fate(++network.calls);
      if (fate === "refused") throw new TypeError("fetch failed");
      const answer = store.pipeline(String(init!.body));
      if (fate === "lost") throw new TypeError("fetch failed");
      return Response.json(answer);
    }
    asked.push({ url, headers: new Headers(init!.headers), body: JSON.parse(String(init!.body)) });
    const { gateway, ends } = next;
    if (gateway === LOST) throw new TypeError("fetch failed");
    if (gateway !== 200) return Response.json({ type: "error", error: { type: "quota_for_entity_exceeded", message: "Project budget exceeded. Current spend: $20.00" } }, { status: gateway });
    const events = [...toEvents({ blocks: [{ text: "Hello." }] }, "1", PACE, usage ?? undefined)].map(({ event }) => event);
    const sent: object[] = events.slice(0, ends?.after).map((event) => (usage ? event : { ...event, usage: undefined, message: undefined }));
    if (ends?.by.endsWith("_error")) sent.push({ type: "error", error: { type: ends.by, message: "My secret stool" } });
    const pieces = sent.map((event) => new TextEncoder().encode(toServerSentEvent(event as { type: string }))).values();
    return new Response(
      new ReadableStream({
        pull(controller) {
          const { value, done } = pieces.next();
          if (!done) controller.enqueue(value);
          else if (ends?.by === "a cut") controller.error(new TypeError("terminated"));
          else controller.close();
        },
      }),
    );
  };
  const services = { fetch, counters: new Counters(), token: "site-token", reference: async () => "THE REFERENCE", after: (work: Promise<unknown>) => void late.push(work) };
  const spent = () => Number([...store.values].find(([key]) => key.includes(":dollars:"))?.[1] ?? 0) / 1e6;
  const locks = () => [...store.values.keys()].filter((key) => key.includes(":busy:"));
  /** The messages that are counted: of the one person who asked, and of everyone. */
  const counted = () => [/-\d\d:[0-9a-f]{32}$/, /:trial:\d{4}-\d\d-\d\d$/].map((key) => Number([...store.values].find(([name]) => key.test(name))?.[1] ?? 0));
  return { store, asked, services, spent, locks, counted, late, next, network };
}

const say = (content: unknown) => [{ role: "user", content }];
function ask(person = "203.0.113.1", { site = "same-origin", body = { messages: say("A stool") } as unknown, goesOn = false } = {}) {
  return new Request("https://alchemesh.dev/api/trial/v1/messages", {
    method: "POST",
    headers: { "sec-fetch-site": site, "x-real-ip": person, ...(goesOn && { [GOES_ON]: "true" }) },
    body: JSON.stringify(body),
  });
}
const typeOf = async (response: Response) => (await response.json()).error.type;
/** What the page shows for this answer of the server. */
const sentence = async (response: Response) => (await response.json()).error.message;
/** Sends a message, or goes on with one, and reads the answer to its end, as the page does. */
async function talk(services: Parameters<typeof trial>[2], env = ON, person?: string, messages?: unknown, goesOn = messages !== undefined) {
  const response = await trial(ask(person, messages ? { body: { messages }, goesOn } : {}), env, services);
  await response.clone().text().catch(() => {});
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
    const response = await trial(ask("203.0.113.9", { body: { messages: goOn() }, goesOn: true }), ON, { ...services, fetch });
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

test("a person who always says that they go on has no more than one who asks", async () => {
  const { services } = world({ usage: CHEAP });
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "2" };
  // The page makes at most 24 requests for a message.
  assert.deepEqual(await until(100, () => talk(services, env, undefined, goOn())), [48, "trial_person_used_up"]);
});

test("a message that never ends becomes another message after 24 requests", async () => {
  const { services } = world({ usage: CHEAP });
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "1" };
  assert.deepEqual(await until(100, (i) => talk(services, env, undefined, i ? goOn() : undefined)), [24, "trial_person_used_up"]);
  // A request that does not say that it goes on is a message, whatever is in it.
  const { services: others } = world({ usage: CHEAP });
  assert.deepEqual(await until(100, () => talk(others, env, undefined, goOn(), false)), [1, "trial_person_used_up"]);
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

/** The dollars that are counted in a month and in one day of it, from before. */
const spend = (store: FakeStore, day: string, month: number, today = 0) => {
  store.values.set(`local:trial:dollars:${day.slice(0, 7)}`, String(Math.round((month + today) * 1e6)));
  store.values.set(`local:trial:${day}:dollars`, String(Math.round(today * 1e6)));
};
/** Asks as somebody new each time, for the most expensive answer, until somebody is refused. */
async function spendDay(services: ReturnType<typeof world>["services"]): Promise<{ dollars: number; refusal: string }> {
  for (let i = 0; ; i++) {
    const answer = await talk(services, ON, `198.51.${Math.floor(i / 200)}.${i % 200}`);
    if (answer.status !== 200) return { dollars: i * mostExpensive.dollars, refusal: await typeOf(answer) };
  }
}

test("a day of the most expensive answers leaves the rest of the month to the others", async (t) => {
  at("2027-03-01T10:00:00Z");
  // Nobody says what these cost, so each counts as the most expensive one.
  const { services, spent } = world({ usage: null });
  const days: number[] = [];
  for (let day = 1; day <= 10; day++) {
    at(`2027-03-${String(day).padStart(2, "0")}T10:00:00Z`);
    const { dollars, refusal } = await spendDay(services);
    assert.equal(refusal, "trial_day_used_up");
    days.push(dollars);
  }
  t.diagnostic(days.map((dollars) => dollars.toFixed(2)).join(" "));
  // One and a half times 18 / 31, and one answer more at most.
  assert.ok(days[0] >= 0.85 && days[0] <= 0.9, String(days[0]));
  assert.ok(spent() < 9, String(spent()));
  // On the day after those, everybody has a day as people have them.
  at("2027-03-11T10:00:00Z");
  const { dollars } = await spendDay(services);
  assert.ok(dollars >= 80 * SCENE, String(dollars));
});

test("the last day of a month may take all that is left, and not more", async () => {
  at("2027-02-28T10:00:00Z");
  const { services, store } = world({ usage: null });
  spend(store, "2027-02-28", 17.5);
  const { dollars, refusal } = await spendDay(services);
  assert.equal(refusal, "trial_month_used_up");
  assert.ok(dollars > 0.47 && dollars <= 0.5, String(dollars));
});

test("a month with nothing left says so, and not that tomorrow is another day", async () => {
  at("2027-03-20T10:00:00Z");
  const { services, store, asked } = world();
  spend(store, "2027-03-20", 17.99);
  assert.deepEqual(await spendDay(services), { dollars: 0, refusal: "trial_month_used_up" });
  assert.equal(asked.length, 0);
});

test("a full day of people fits on any day of a month of full days", async () => {
  at("2027-03-01T10:00:00Z");
  for (const day of [1, 15, 31]) {
    const { services, store } = world();
    const today = `2027-03-${String(day).padStart(2, "0")}`;
    at(`${today}T10:00:00Z`);
    spend(store, today, (day - 1) * 80 * SCENE);
    for (let i = 0; i < 80; i++) assert.equal((await talk(services, ON, `198.51.100.${i}`)).status, 200, `${today}, message ${i}`);
  }
});

/** Messages of new people until somebody is refused, with answers that cost what a new scene does. */
async function fillDay(services: ReturnType<typeof world>["services"], env = ON): Promise<{ messages: number; refusal: string }> {
  for (let i = 0; ; i++) {
    const answer = await talk(services, env, `198.51.${Math.floor(i / 200)}.${i % 200}`);
    if (answer.status !== 200) return { messages: i, refusal: await typeOf(answer) };
  }
}
/** 12,000 tokens at 0.50 dollars per million are the 0.6 cents that a new scene costs. */
const A_SCENE = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 12_000 };

test("two busy days have 5 dollars of messages more, from midnight to midnight in UTC", async () => {
  at("2027-01-04T23:59:00Z");
  const { services } = world({ usage: A_SCENE });
  assert.deepEqual(await fillDay(services), { messages: 80, refusal: "trial_day_used_up" });

  // The 80 of any day, and the 833 that 5 dollars pay.
  for (const [now, messages] of [["2027-01-05T00:00:00Z", 913], ["2027-01-06T23:00:00Z", 913], ["2027-01-07T00:00:00Z", 80]] as const) {
    at(now);
    assert.deepEqual(await fillDay(services), { messages, refusal: "trial_day_used_up" }, now);
  }
});

test("what the busy days have more does not come out of the other days, however expensive the answers are", async () => {
  at("2027-01-05T10:00:00Z");
  const { services, store } = world({ usage: null });
  spend(store, "2027-01-04", 2.2);
  // A day may take one and a half times its even share of what is left of 18, and one answer more at most.
  const days: [string, number][] = [["05", 0.878 + 5], ["06", 0.861 + 5], ["07", 0.844]];
  for (const [day, most] of days) {
    at(`2027-01-${day}T10:00:00Z`);
    const { dollars, refusal } = await spendDay(services);
    assert.equal(refusal, "trial_day_used_up", day);
    assert.ok(dollars > most - 0.05 && dollars < most + 0.05, `${day}: ${dollars}`);
  }
});

test("a month with nothing left still has the 5 dollars of a busy day, and not one answer more", async () => {
  at("2027-01-04T10:00:00Z");
  const { services, store } = world({ usage: null });
  spend(store, "2027-01-03", 17.99);
  for (const [day, most] of [["04", 0], ["05", 5], ["06", 5], ["07", 0]] as const) {
    at(`2027-01-${day}T10:00:00Z`);
    const { dollars, refusal } = await spendDay(services);
    assert.equal(refusal, "trial_month_used_up", day);
    assert.ok(dollars <= most && dollars > most - 0.05, `${day}: ${dollars}`);
  }
});

test("all of January costs at most 28 dollars, when every day takes all that it can get", async () => {
  at("2027-01-01T10:00:00Z");
  const { services } = world({ usage: null });
  let sum = 0;
  for (let day = 1; day <= 31; day++) {
    at(`2027-01-${String(day).padStart(2, "0")}T10:00:00Z`);
    sum += (await spendDay(services)).dollars;
  }
  assert.ok(sum <= 28 && sum > 27, String(sum));
});

test("many requests at the same moment of a busy day cannot pass its 5 dollars together", async () => {
  at("2027-01-05T10:00:00Z");
  const { services, store, asked } = world({ usage: null });
  spend(store, "2027-01-04", 18);
  await Promise.all(Array.from({ length: 300 }, (_, i) => talk(services, ON, `198.51.${Math.floor(i / 200)}.${i % 200}`)));
  assert.ok(asked.length * mostExpensive.dollars <= 5, String(asked.length));
});

test("one address has 30 messages on a busy day, and 10 on any other", async () => {
  at("2027-01-04T23:59:00Z");
  // Without a price every answer counts as the most expensive one, so the dollars of the person have to reach as well.
  const { services } = world({ usage: null });
  for (const [now, messages] of [["2027-01-04T23:59:00Z", 10], ["2027-01-05T00:00:00Z", 30], ["2027-01-06T23:59:00Z", 30], ["2027-01-07T00:00:00Z", 10]] as const) {
    at(now);
    for (let i = 1; i <= messages; i++) assert.equal((await talk(services)).status, 200, `${now}: ${i}`);
    assert.equal(await typeOf(await talk(services)), "trial_person_used_up", now);
  }
});

test("a limit that is set holds on a busy day too, and a trial that is closed stays closed", async () => {
  at("2027-01-05T10:00:00Z");
  const { services } = world();
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "2" };
  for (let i = 0; i < 2; i++) assert.equal((await talk(services, env)).status, 200);
  assert.equal(await typeOf(await talk(services, env)), "trial_person_used_up");
  for (const closed of [{ FREE_TRIAL_PER_PERSON: "0" }, { FREE_TRIAL_PER_PERSON: "" }, { FREE_TRIAL_PER_DAY: "0" }, { FREE_TRIAL_DOLLARS_PER_MONTH: "0" }]) assert.equal((await fillDay(services, { ...ON, ...closed })).messages, 0, JSON.stringify(closed));
});

test("many requests at the same moment cannot pass the ceiling together", async () => {
  const { services, asked } = world();
  const env = { ...ON, FREE_TRIAL_DOLLARS_PER_MONTH: String(mostExpensive.dollars * 2) };
  await Promise.all(Array.from({ length: 8 }, (_, i) => trial(ask(`203.0.113.${i}`), env, services)));
  assert.equal(asked.length, 2);
});

test("an answer that does not say what it cost counts as the most expensive one", async () => {
  for (const options of [{ usage: null }, ...BROKEN.map((by) => ({ ends: { after: 3, by } }))]) {
    const { services, spent, locks, counted } = world(options);
    await talk(services);
    assert.ok(spent() >= mostExpensive.dollars, `${JSON.stringify(options)}: ${spent()}`);
    assert.deepEqual(locks(), []);
    assert.deepEqual(counted(), [1, 1]);
  }
});

test("a person who leaves while nobody reads the answer gives back the lock at once", async () => {
  // Vercel only tells the request, and may never ask for the rest of the answer.
  const { services, spent, locks, late } = world();
  const leaves = new AbortController();
  await trial(new Request(ask(), { signal: leaves.signal }), ON, services);
  assert.equal(locks().length, 1);
  leaves.abort();
  await Promise.all(late);
  assert.deepEqual(locks(), []);
  assert.ok(spent() >= mostExpensive.dollars);
  assert.equal((await talk(services)).status, 200);
});

test("a person who leaves in the middle is no failure of the gateway", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { services, late } = world({ ends: { after: 3, by: "a cut" } });
  const leaves = new AbortController();
  const response = await trial(new Request(ask(), { signal: leaves.signal }), ON, services);
  leaves.abort();
  // The connection to the gateway ends with the person.
  await response.text().catch(() => {});
  await (await trial(ask(), ON, services)).body!.cancel();
  await Promise.all(late);
  assert.equal(logged.mock.callCount(), 0);
});

test("a person who leaves in the middle is counted and can come back", async () => {
  const { services, spent, locks, late } = world();
  const response = await trial(ask(), ON, services);
  await response.body!.cancel();
  await Promise.all(late);
  assert.ok(spent() >= 0.008, String(spent()));
  assert.deepEqual(locks(), []);
});

for (const gateway of [429, 500, 529]) {
  test(`ten messages that nobody answers (${gateway}) leave a person their day`, async () => {
    const { services, next, counted, locks, spent } = world({ gateway });
    for (let i = 0; i < 10; i++) {
      const response = await trial(ask(), ON, services);
      assert.equal(response.status, 503);
      assert.equal(await typeOf(response), "trial_unavailable");
    }
    assert.deepEqual(counted(), [0, 0]);
    assert.deepEqual(locks(), []);
    assert.equal(spent(), 0);
    next.gateway = 200;
    assert.deepEqual(await until(20, () => talk(services)), [10, "trial_person_used_up"]);
    assert.deepEqual(counted(), [10, 10]);
  });
}

for (const by of BROKEN) {
  test(`an answer that ends before its content (${by}) gives the message back, and costs what it may have cost`, async () => {
    for (const after of [0, 1]) {
      const { services, next, counted, locks, spent } = world({ ends: { after, by } });
      for (let i = 0; i < 10; i++) await talk(services);
      assert.deepEqual(counted(), [0, 0]);
      assert.deepEqual(locks(), []);
      assert.equal(spent().toFixed(4), (by === "overloaded_error" || by === "api_error" ? 0 : 10 * mostExpensive.dollars).toFixed(4));
      next.ends = null;
      assert.equal((await talk(services)).status, 200);
      assert.deepEqual(counted(), [1, 1]);
    }
  });
}

// The gateway stops waiting with a 504, and Claude may have answered it.
for (const gateway of [504, LOST] as const) {
  test(`messages that get lost (${gateway}) are given back, and one person cannot spend the month with them`, async () => {
    const { services, next, counted, locks, spent, asked } = world({ gateway });
    const says = [];
    for (let i = 0; i < 50; i++) says.push(await typeOf(await trial(ask(), ON, services)));
    assert.deepEqual([...new Set(says)], ["trial_unavailable", "trial_person_used_up"]);
    assert.equal(asked.length, 11);
    assert.deepEqual(counted(), [0, 0]);
    assert.deepEqual(locks(), []);
    assert.equal(spent().toFixed(4), (11 * mostExpensive.dollars).toFixed(4));
    next.gateway = 200;
    assert.equal((await talk(services, ON, "203.0.113.2")).status, 200);
  });

  test(`the lost messages (${gateway}) of everyone cost at most what a day may cost`, async () => {
    const { services, spent } = world({ gateway });
    const says = [];
    for (let i = 0; i < 200; i++) says.push(await typeOf(await trial(ask(`198.51.100.${i}`), ON, services)));
    assert.equal(says.at(-1), "trial_day_used_up");
    assert.ok(spent() > 1.6 && spent() <= 1.65, String(spent()));
  });
}

test("a message that the gateway calls wrong stays counted, so nobody can send wrong ones without end", async () => {
  const { services, counted } = world({ gateway: 400 });
  assert.deepEqual(await until(20, () => talk(services)), [0, "trial_refused"]);
  assert.deepEqual(counted(), [1, 1]);
});

test("a step that nobody answers does not give back the message that it belongs to", async () => {
  const { services, next, counted } = world();
  await talk(services);
  next.gateway = 529;
  for (let step = 0; step < 3; step++) assert.equal(await typeOf(await talk(services, ON, undefined, goOn())), "trial_unavailable");
  assert.deepEqual(counted(), [1, 1]);
});

test("a message that is refused because everyone used up the day or the month stays with the person", async () => {
  for (const [name, refusal] of [["FREE_TRIAL_PER_DAY", "trial_day_used_up"], ["FREE_TRIAL_DOLLARS_PER_MONTH", "trial_month_used_up"]]) {
    const { services, counted } = world();
    for (let i = 0; i < 12; i++) assert.equal(await typeOf(await trial(ask(), { ...ON, [name]: "0.001" }, services)), refusal);
    assert.deepEqual(counted(), [0, 0]);
  }
});

test("instructions that do not load cost nobody a message", async () => {
  const { services, store, asked } = world();
  const broken = { ...services, reference: () => Promise.reject(new Error("no such file")) };
  assert.equal(await typeOf(await trial(ask(), ON, broken)), "trial_unavailable");
  assert.equal(store.commands.length + asked.length, 0);
});

test("instructions that did not load are loaded again, and the ones that did are kept", async () => {
  let loads = 0;
  const reference = keepUnlessFailed(async () => {
    if (++loads === 1) throw new Error("no such file");
    return `load ${loads}`;
  });
  await assert.rejects(reference());
  assert.deepEqual(await Promise.all([reference(), reference()]), ["load 2", "load 2"]);
  assert.equal(await reference(), "load 2");
});

/** Everything that a request can go through, by what the gateway does with it. */
const WAYS: [string, Parameters<typeof world>[0], TrialEnv][] = [
  ["is answered", {}, ON],
  ["is not answered", { gateway: 529 }, ON],
  ["gets lost", { gateway: LOST }, ON],
  ["is over the limit of the person", {}, { ...ON, FREE_TRIAL_PER_PERSON: "0" }],
  ["is over the limit of the day", {}, { ...ON, FREE_TRIAL_PER_DAY: "0" }],
  ["is over the limit of the month", {}, { ...ON, FREE_TRIAL_DOLLARS_PER_MONTH: "0.001" }],
];
for (const [way, options, env] of WAYS) {
  for (const fate of ["refused", "lost"] as const) {
    test(`a message that ${way} never locks its person out, whichever call to the counter is ${fate}`, async (t) => {
      t.mock.method(console, "error", () => {});
      const whole = world(options);
      await talk(whole.services, env);
      assert.ok(whole.network.calls >= 3);
      for (let n = 1; n <= whole.network.calls; n++) {
        const { services, network, locks, spent, counted, asked, late } = world(options);
        network.fate = (call) => (call === n ? fate : "fine");
        await talk(services, env);
        await Promise.all(late);
        assert.deepEqual(locks(), [], `call ${n}`);
        // What is not known counts as spent.
        assert.ok(spent() >= (asked.length && options!.gateway !== 529 ? DOLLARS : 0), `call ${n}: ${spent()}`);
        assert.ok(Math.min(...counted()) >= 0, `call ${n}: ${counted()}`);
      }
    });
  }
}

test("a lock that is lost gives way only to its own request", async () => {
  const { services, store, locks } = world();
  const first = await trial(ask(), ON, services);
  // Its time ended, and another message of the same network has the lock now.
  const [lock] = locks();
  store.values.set(lock, "another");
  await first.text();
  assert.equal(store.values.get(lock), "another");
});

test("a counter that accepts and never answers gets five seconds", async (t) => {
  t.mock.method(console, "error", () => {});
  const waits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => (waits.push(ms), AbortSignal.abort(new DOMException("Too late.", "TimeoutError"))));
  const { services, late, asked } = world();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith("https://store.test")) return services.fetch(input, init);
    init!.signal!.throwIfAborted();
    throw new Error("This request has no limit.");
  };
  assert.equal(await typeOf(await trial(ask(), ON, { ...services, fetch })), "trial_unavailable");
  await Promise.all(late);
  assert.ok(waits.length > 0 && waits.every((ms) => ms === 5_000), String(waits));
  assert.equal(asked.length, 0);
});

test("the server stays awake for the lock from before it takes it, also when the person leaves before Claude begins", async () => {
  const { services, locks, late, counted, spent, network } = world();
  const leaves = new AbortController();
  const wakes: number[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("https://store.test")) return services.fetch(input, init);
    leaves.abort();
    init!.signal!.throwIfAborted();
    throw new Error("The request to Claude does not end with the person.");
  };
  const request = new Request(ask(), { signal: leaves.signal });
  await trial(request, ON, { ...services, fetch, after: (work) => (wakes.push(network.calls), services.after(work)) });
  await Promise.all(late);
  assert.equal(wakes[0], 0);
  assert.deepEqual(locks(), []);
  // Claude may have begun, so it counts.
  assert.deepEqual(counted(), [1, 1]);
  assert.ok(spent() >= mostExpensive.dollars);
});

test("a refusal is true for two people behind one address", async () => {
  const { services } = world();
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "1" };
  const first = await trial(ask(), env, services);
  assert.equal(await sentence(await trial(ask(), env, services)), "Another message from this network is being answered. Try again in a moment.");
  await first.text();
  assert.equal(await sentence(await trial(ask(), env, services)), "The free messages of this network are used up for today.");
});

test("the log names the service that failed, and never what a person wrote", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const lines = () => logged.mock.calls.map(({ arguments: words }) => words.join(" "));
  const send = async (services: Parameters<typeof trial>[2], env = ON) => {
    const late: Promise<unknown>[] = [];
    const response = await trial(ask("203.0.113.1", { body: { messages: say("My secret stool") } }), env, { ...services, after: (work) => void late.push(work) });
    await response.text().catch(() => {});
    await Promise.all(late);
  };
  const cases: [RegExp, () => Promise<unknown>][] = [
    [/^free trial: the gateway answered 529$/, () => send(world({ gateway: 529 }).services)],
    [/^free trial: the gateway did not answer/, () => send(world({ gateway: LOST }).services)],
    ...[0, 1, 3].flatMap((after): [RegExp, () => Promise<unknown>][] => [
      [/^free trial: the gateway answered overloaded_error$/, () => send(world({ ends: { after, by: "overloaded_error" } }).services)],
      [/^free trial: the gateway did not finish \(TypeError\)$/, () => send(world({ ends: { after, by: "a cut" } }).services)],
      [/^free trial: the gateway answered without an end$/, () => send(world({ ends: { after, by: "silence" } }).services)],
    ]),
    [/^free trial: the counter did not answer/, () => send(world({ storeWorks: false }).services)],
    [/^free trial: the counter answered 401$/, () => send({ ...world().services, fetch: async () => Response.json({ error: "WRONGPASS" }, { status: 401 }) })],
    [/^free trial: the counter answered with an error$/, () => send({ ...world().services, fetch: async () => Response.json([{ error: "ERR max requests limit exceeded" }]) })],
    [/^free trial: the counter answered without a number$/, () => send({ ...world().services, fetch: async (_, init) => Response.json(JSON.parse(String(init!.body)).map(([name]: string[]) => ({ result: name === "SET" ? "OK" : null }))) })],
    [/^free trial: the reference did not load/, () => send({ ...world().services, reference: () => Promise.reject(new Error("My secret stool")) })],
    [/^free trial: closed without KV_REST_API_TOKEN$/, () => send(world().services, { ...ON, KV_REST_API_TOKEN: undefined })],
    [/^free trial: closed without VERCEL_OIDC_TOKEN$/, () => send({ ...world().services, token: null })],
  ];
  for (const [line, run] of cases) {
    logged.mock.resetCalls();
    await run();
    const written = lines();
    assert.match(written[0] ?? "nothing", line);
    if (written[0].includes("gateway")) assert.equal(written.length, 1);
    assert.doesNotMatch(written.join(), /stool|store-token|site-token|203\.0|budget/);
  }
});

test("whoever is refused while a day ends does not have to wait for the one after it", async () => {
  at("2027-03-30T23:59:59.500Z");
  const { services, network } = world();
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "1" };
  assert.equal((await talk(services, env)).status, 200);
  // The answers of the store take a moment, and the day ends in it.
  network.fate = () => (at("2027-03-31T00:00:00.100Z"), "fine");
  const refused = await talk(services, env);
  assert.equal(await typeOf(refused), "trial_person_used_up");
  assert.equal(refused.headers.get("retry-after"), "1");
  assert.equal((await talk(services, env)).status, 200);
});

test("at the end of the year the day, the month and the person start again, and an answer from before stays there", async () => {
  at("2026-12-31T23:59:50Z");
  const { services, store, locks } = world();
  const env = { ...ON, FREE_TRIAL_PER_PERSON: "1", FREE_TRIAL_PER_DAY: "3" };
  const late = await trial(ask("203.0.113.9"), env, services);
  assert.equal((await talk(services, env)).status, 200);
  const refused = await talk(services, env);
  assert.equal(await typeOf(refused), "trial_person_used_up");
  assert.equal(refused.headers.get("retry-after"), "10");
  assert.equal((await talk(services, env, "203.0.113.2")).status, 200);
  assert.equal(await typeOf(await talk(services, env, "203.0.113.3")), "trial_day_used_up");
  const month = { ...env, FREE_TRIAL_DOLLARS_PER_MONTH: String(mostExpensive.dollars + DOLLARS + 0.00001) };
  assert.equal(await typeOf(await talk(services, { ...month, FREE_TRIAL_PER_DAY: "80" }, "203.0.113.3")), "trial_month_used_up");

  at("2027-01-01T00:00:00Z");
  // This month is so small that its first day has room for one message.
  for (const [limits, person] of [[month, "203.0.113.1"], [env, "203.0.113.2"]] as const) assert.equal((await talk(services, limits, person)).status, 200, person);
  await late.text();
  assert.deepEqual(locks(), []);
  const dollars = (month: string) => Number(store.values.get(`local:trial:dollars:${month}`)) / 1e6;
  assert.equal(dollars("2026-12").toFixed(5), (3 * DOLLARS).toFixed(5));
  assert.equal(dollars("2027-01").toFixed(5), (2 * DOLLARS).toFixed(5));
});

test("a request that the gateway refuses costs nothing, and its reason stays private", async () => {
  const { services, spent, locks } = world({ gateway: 402 });
  const response = await trial(ask(), ON, services);
  assert.equal(response.status, 503);
  assert.equal(await typeOf(response.clone()), "trial_closed");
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
  // The page writes this for a drawing that needs it.
  assert.doesNotMatch(told, /\bcolors=/);
  assert.ok(mostExpensive.tokens < 100_000, String(mostExpensive.tokens));
  assert.equal(mostExpensive.dollars.toFixed(2), "0.02");
});

test("the address of a person is never stored, and each environment counts for itself", async () => {
  const { services, store } = world();
  await talk(services, { ...ON, VERCEL_ENV: "production" });
  const keys = store.commands.map(([name, ...rest]) => rest[name === "EVAL" ? 2 : 0]);
  assert.doesNotMatch(keys.join(), /203\.0\.113/);
  assert.ok(keys.length > 0 && keys.every((key) => key.startsWith("production:trial:")), keys.join());
  assert.ok(store.commands.filter(([name]) => name === "INCR" || name === "INCRBY").every(([, key]) => store.commands.some(([name, expired]) => name === "EXPIRE" && expired === key)));
});
