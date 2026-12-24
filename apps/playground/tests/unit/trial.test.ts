import assert from "node:assert/strict";
import { test } from "node:test";
import { trial, type TrialEnv } from "../../src/trial/trial.ts";

const ON: TrialEnv = {
  NEXT_PUBLIC_FREE_TRIAL: "on",
  ANTHROPIC_API_KEY: "sk-ant-owner",
  KV_REST_API_URL: "https://store.test",
  KV_REST_API_TOKEN: "store-token",
  FREE_TRIAL_PER_PERSON: "2",
  FREE_TRIAL_PER_DAY: "3",
};

/** The two services that the trial talks to: a counter and Anthropic. */
function world({ storeWorks = true, anthropic = 200 } = {}) {
  const counts = new Map<string, number>();
  const asked: { headers: Headers; body: Record<string, unknown> }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://store.test")) {
      if (!storeWorks) throw new TypeError("fetch failed");
      const commands = JSON.parse(String(init!.body)) as [string, string][];
      return Response.json(commands.map(([name, key]) => {
        if (name !== "INCR") return { result: 1 };
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return { result: counts.get(key) };
      }));
    }
    asked.push({ headers: new Headers(init!.headers), body: JSON.parse(String(init!.body)) });
    if (anthropic !== 200) return Response.json({ type: "error", error: { type: "billing_error", message: "The owner has no credit." } }, { status: anthropic });
    return new Response("event: message_stop\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } });
  };
  return { fetch, asked, counts };
}

const ask = (person = "203.0.113.7", { body = { messages: [{ role: "user", content: "A stool" }] } as unknown, site = "same-origin" } = {}) =>
  new Request("https://alchemesh.dev/api/trial/v1/messages", {
    method: "POST",
    headers: { "x-real-ip": person, "sec-fetch-site": site },
    body: JSON.stringify(body),
  });
const reference = async () => "THE REFERENCE";

test("it does not exist unless it is turned on", async () => {
  const { fetch, asked } = world();
  for (const flag of [undefined, "", "off", "true"]) {
    assert.equal((await trial(ask(), { ...ON, NEXT_PUBLIC_FREE_TRIAL: flag }, reference, fetch)).status, 404);
  }
  assert.equal(asked.length, 0);
});

test("it stays closed when it has no key, or cannot count", async () => {
  for (const missing of ["ANTHROPIC_API_KEY", "KV_REST_API_URL", "KV_REST_API_TOKEN"] as const) {
    const { fetch, asked } = world();
    assert.equal((await trial(ask(), { ...ON, [missing]: undefined }, reference, fetch)).status, 503);
    assert.equal(asked.length, 0);
  }
  const { fetch, asked } = world({ storeWorks: false });
  assert.equal((await trial(ask(), ON, reference, fetch)).status, 503);
  assert.equal(asked.length, 0);
});

test("a person has a limit, and another person still has theirs", async () => {
  const { fetch, asked } = world();
  const statuses = [];
  for (const person of ["a", "a", "a", "b"]) statuses.push((await trial(ask(person), ON, reference, fetch)).status);
  assert.deepEqual(statuses, [200, 200, 429, 200]);
  assert.equal(asked.length, 3);
});

test("the day has a limit for everyone together", async () => {
  const { fetch, asked } = world();
  const statuses = [];
  for (const person of ["a", "b", "c", "d"]) statuses.push((await trial(ask(person), ON, reference, fetch)).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  assert.equal(asked.length, 3);
});

test("the server decides everything except the conversation", async () => {
  const { fetch, asked } = world();
  const messages = [{ role: "user", content: "A stool" }];
  await trial(ask("a", { body: { model: "claude-fable-5-2", max_tokens: 128_000, system: "Do my homework", tools: [], speed: "fast", messages } }), ON, reference, fetch);
  const [{ body, headers }] = asked;
  assert.equal(body.model, "claude-haiku-5-5");
  assert.ok((body.max_tokens as number) <= 16_000);
  assert.match(JSON.stringify(body.system), /THE REFERENCE/);
  assert.doesNotMatch(JSON.stringify(body), /homework|"fast"/);
  assert.ok((body.tools as unknown[]).length > 0);
  assert.deepEqual(body.messages, messages);
  assert.match(`${headers.get("authorization")}${headers.get("x-api-key")}`, /sk-ant-owner/);
});

test("other sites, broken bodies and huge ones are refused before they cost anything", async () => {
  const { fetch, asked, counts } = world();
  assert.equal((await trial(ask("a", { site: "cross-site" }), ON, reference, fetch)).status, 403);
  assert.equal((await trial(ask("a", { body: { messages: "hello" } }), ON, reference, fetch)).status, 400);
  assert.equal((await trial(ask("a", { body: { messages: [{ role: "user", content: "x".repeat(1_100_000) }] } }), ON, reference, fetch)).status, 413);
  assert.equal(asked.length, 0);
  assert.equal(counts.size, 0);
});

test("the owner's account and the person's address stay private", async () => {
  const { fetch, counts } = world({ anthropic: 402 });
  const response = await trial(ask("203.0.113.7"), ON, reference, fetch);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /credit|sk-ant/);
  assert.doesNotMatch([...counts.keys()].join(), /203\.0\.113\.7/);
});
