/** The server side of the count of visits, and what app/privacy/page.tsx says about it. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { NAMES } from "../../src/visits/names.ts";
import { table } from "../../src/visits/table.ts";
import { MOST_PER_DAY, Visits, type VisitsEnv } from "../../src/visits/visits.ts";
import { FakeStore } from "../fakes/store.ts";

const ENV = { VERCEL_ENV: "production", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "store-token" };
const NOON = Date.parse("2027-03-01T12:00:00Z");

/** The site on a day in March, with a store that can be out of reach. */
function site(t: TestContext, env: VisitsEnv = ENV) {
  t.mock.timers.enable({ apis: ["Date"], now: NOON });
  const store = new FakeStore();
  const said = (["log", "info", "warn", "error"] as const).map((level) => t.mock.method(console, level, () => {}));
  const state = { isLost: false, isSilent: false };
  const visits = new Visits(env, async (url, init) => {
    if (state.isLost) throw new TypeError("fetch failed");
    if (state.isSilent) {
      // An open connection keeps the process alive. The time limit alone does not.
      const connection = setInterval(() => {}, 1000);
      t.after(() => clearInterval(connection));
      await new Promise((_, reject) => init!.signal?.addEventListener("abort", () => reject(init!.signal!.reason)));
    }
    assert.equal(String(url), "https://store.test/pipeline");
    assert.equal(new Headers(init!.headers).get("authorization"), "Bearer store-token");
    return Response.json(store.pipeline(String(init!.body)));
  });
  const send = (body: string, headers: Record<string, string> = {}) =>
    visits.count(new Request("https://alchemesh.test/api/visits", { method: "POST", body, headers: { "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.7", "user-agent": "A browser", ...headers } }));
  return { store, state, send, words: () => said.flatMap(({ mock }) => mock.calls) };
}

test("the store gets a day, a name and a number, and nothing of who it was", async (t) => {
  const { store, send, words } = site(t);
  for (const name of ["visit", "visit", "moved"]) assert.equal((await send(name)).status, 204);
  assert.deepEqual([...store.values], [["production:visits:2027-03-01", JSON.stringify({ all: 3, visit: 2, moved: 1 })]]);
  assert.doesNotMatch(JSON.stringify(store.commands), /203|browser/i);
  assert.deepEqual(words(), []);
});

test("a day is gone after 400 days", async (t) => {
  const { store, send } = site(t);
  await send("visit");
  assert.deepEqual(store.commands.find(([name]) => name === "EXPIRE"), ["EXPIRE", "production:visits:2027-03-01", String(400 * 86_400)]);
  t.mock.timers.tick(86_400_000);
  await send("visit");
  assert.deepEqual(store.commands.findLast(([name]) => name === "EXPIRE")![1], "production:visits:2027-03-02");
});

test("a name that is not in the list, or that comes from another site, costs no command", async (t) => {
  const { store, send } = site(t);
  for (const body of ["", "all", "Visit", "visit ", "visit\nmoved", '{"name":"visit"}', "x".repeat(100_000), "constructor"]) assert.equal((await send(body)).status, 400, body.slice(0, 20));
  for (const from of ["cross-site", "same-site", "none", ""]) assert.equal((await send("visit", { "sec-fetch-site": from })).status, 403, from);
  assert.deepEqual(store.commands, []);
});

test("only the real site counts, and nobody can tell from the answer", async (t) => {
  const { VERCEL_ENV, ...local } = ENV;
  for (const env of [local, { ...ENV, VERCEL_ENV: "preview" }, { ...ENV, VERCEL_ENV: "development" }, { VERCEL_ENV }]) {
    await t.test(JSON.stringify(env), async (t) => {
      const { store, send } = site(t, env);
      assert.equal((await send("visit")).status, 204);
      assert.deepEqual(store.commands, []);
    });
  }
});

test("a script that never stops costs the store at most the number of a day", async (t) => {
  const { store, send } = site(t);
  for (let i = 0; i < MOST_PER_DAY + 500; i++) assert.equal((await send("shared")).status, 204);
  // One for each that counts, one more for the sum, and the end of the day once.
  assert.ok(store.commands.length <= MOST_PER_DAY * 2 + 1, String(store.commands.length));
  assert.equal(JSON.parse(store.values.get("production:visits:2027-03-01")!).all, MOST_PER_DAY);
  t.mock.timers.tick(86_400_000);
  await send("visit");
  assert.equal(store.values.get("production:visits:2027-03-02"), JSON.stringify({ all: 1, visit: 1 }));
});

test("a store that is out of reach is no trouble for the page, and it counts again when it is back", { timeout: 20_000 }, async (t) => {
  const { store, state, send, words } = site(t);
  state.isLost = true;
  assert.equal((await send("visit")).status, 204);
  state.isLost = false;
  state.isSilent = true;
  assert.equal((await send("visit")).status, 204);
  state.isSilent = false;
  await send("visit");
  assert.equal(store.commands.filter(([name]) => name === "EXPIRE").length, 1);
  assert.deepEqual(words(), []);
});

test("the table has a line for each day, the last one first, also for a day without visits", () => {
  const lines = table([
    { day: "2027-03-03", counts: { all: 14, visit: 9, moved: 3, asked: 2 } },
    { day: "2027-03-02", counts: {} },
    { day: "2027-03-01", counts: { all: MOST_PER_DAY, visit: 2900, moved: 100 } },
  ]).split("\n");
  assert.deepEqual(lines[0].trim().split(/\s{2,}/), ["day", ...NAMES]);
  assert.deepEqual(lines[1].trim().split(/\s+/), ["2027-03-03", "9", "3", "2", "0", "0"]);
  assert.deepEqual(lines[2].trim().split(/\s+/), ["2027-03-02", "0", "0", "0", "0", "0"]);
  // From here on nobody knows how many there were.
  assert.match(lines[3], /2900 +100 .*full/);
});
