/** The server side of the count of visits, and what app/privacy/page.tsx says about it. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { Counters } from "../../src/allowance.ts";
import { visitsOn } from "../../src/store-plan.ts";
import { NAMES } from "../../src/visits/names.ts";
import { table } from "../../src/visits/table.ts";
import { Visits, type VisitsEnv } from "../../src/visits/visits.ts";
import { FakeStore } from "../fakes/store.ts";

const ENV = { VERCEL_ENV: "production", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "store-token" };
const NOON = Date.parse("2027-03-01T12:00:00Z");
const A_DAY = 86_400_000;

/** The site on a day in March, with a store that can be out of reach. */
function site(t: TestContext, env: VisitsEnv = ENV) {
  let now = NOON;
  t.mock.method(Date, "now", () => now);
  const store = new FakeStore();
  const said = (["log", "info", "warn", "error"] as const).map((level) => t.mock.method(console, level, () => {}));
  const state = { isLost: false, isSilent: false, isTooLate: false };
  const reach: typeof fetch = async (url, init) => {
    if (state.isLost) throw new TypeError("fetch failed");
    if (state.isSilent) {
      // An open connection keeps the process alive. The time limit alone does not.
      const connection = setInterval(() => {}, 1000);
      t.after(() => clearInterval(connection));
      await new Promise((_, reject) => init!.signal?.addEventListener("abort", () => reject(init!.signal!.reason)));
    }
    assert.equal(String(url), "https://store.test/pipeline");
    assert.equal(new Headers(init!.headers).get("authorization"), "Bearer store-token");
    if (state.isTooLate) {
      store.pipeline(String(init!.body));
      throw new DOMException("The operation timed out.", "TimeoutError");
    }
    await new Promise(setImmediate);
    return Response.json(store.pipeline(String(init!.body)));
  };
  const start = () => new Visits(env, reach, new Counters());
  let visits = start();
  let sent = 0;
  /** Every hundred come from another address. */
  const address = () => `203.0.${Math.floor(sent / 25_000)}.${Math.floor((sent++ % 25_000) / 100)}`;
  const send = (body: string | ReadableStream, headers: Record<string, string> = {}) =>
    visits.count(new Request("https://alchemesh.test/api/visits", { method: "POST", body, duplex: "half", headers: { "sec-fetch-site": "same-origin", "x-real-ip": address(), "user-agent": "A browser", ...headers } } as RequestInit));
  return {
    store,
    state,
    send,
    later: (ms: number) => void (now += ms),
    /** Another server of the same site, which knows nothing of the day. */
    newServer: () => void (visits = start()),
    words: () => said.flatMap(({ mock }) => mock.calls),
  };
}

test("the store gets a day, a name and a number, and nothing of who it was", async (t) => {
  const { store, send, words } = site(t);
  for (const name of ["visit", "visit", "moved"]) assert.equal((await send(name)).status, 204);
  assert.deepEqual([...store.values], [["production:visits:2027-03-01", JSON.stringify({ visit: 2, moved: 1 })]]);
  assert.doesNotMatch(JSON.stringify(store.commands), /203|browser/i);
  assert.equal(store.commands.filter(([name]) => name === "HINCRBY").length, 3);
  assert.deepEqual(words(), []);
});

test("a day is gone 400 days after it ends, and its end does not tell when somebody came", async (t) => {
  const { store, send, later, newServer } = site(t);
  const ends = () => store.commands.filter(([name]) => name === "EXPIREAT").map(([, key, end]) => [key, new Date(Number(end) * 1000).toISOString()]);
  await send("visit");
  later(4321);
  newServer();
  await send("visit");
  const first = ["production:visits:2027-03-01", "2028-04-05T00:00:00.000Z"];
  assert.deepEqual(ends(), [first, first]);
  later(A_DAY);
  await send("visit");
  assert.deepEqual(ends().at(-1), ["production:visits:2027-03-02", "2028-04-06T00:00:00.000Z"]);
});

test("a browser that asks not to be followed only in its headers is not counted", async (t) => {
  const { store, send } = site(t);
  for (const header of ["sec-gpc", "dnt"]) assert.equal((await send("visit", { [header]: "1" })).status, 204, header);
  assert.deepEqual(store.commands, []);
  await send("visit", { dnt: "0" });
  assert.equal(store.values.get("production:visits:2027-03-01"), JSON.stringify({ visit: 1 }));
});

test("a body that breaks off or never ends is refused, and not read to its end", async (t) => {
  const { store, send, words } = site(t);
  assert.equal((await send(new ReadableStream({ pull: (body) => body.error(new Error("aborted")) }))).status, 400);
  let read = 0;
  const endless = new ReadableStream({ pull: (body) => body.enqueue(new Uint8Array(1000).fill(97)), cancel: () => void (read = -1) });
  assert.equal((await send(endless)).status, 400);
  assert.equal(read, -1);
  // A name in two pieces is still a name.
  const pieces = ["vi", "sit"].map((piece) => new TextEncoder().encode(piece));
  assert.equal((await send(new ReadableStream({ pull: (body) => (pieces.length ? body.enqueue(pieces.shift()) : body.close()) }))).status, 204);
  assert.deepEqual(store.commands.filter(([name]) => name === "HINCRBY"), [["HINCRBY", "production:visits:2027-03-01", "visit", "1"]]);
  assert.deepEqual(words(), []);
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

const MOST_PER_DAY = visitsOn("2027-03-01");
const MANY = Array.from({ length: MOST_PER_DAY + 500 });

test("a script that never stops costs the store one command for each that counts, and the other names go on", async (t) => {
  const { store, send, later, newServer } = site(t);
  for (const _ of MANY) assert.equal((await send("shared")).status, 204);
  // The end of the day is one more.
  assert.equal(store.commands.length, MOST_PER_DAY + 1);
  await send("visit");
  assert.equal(store.values.get("production:visits:2027-03-01"), JSON.stringify({ shared: MOST_PER_DAY, visit: 1 }));
  // Another server hears it from the store at its first one.
  newServer();
  const before = store.commands.length;
  for (let i = 0; i < 10; i++) await send("shared");
  assert.equal(store.commands.length, before + 2);
  later(A_DAY);
  await send("shared");
  assert.equal(store.values.get("production:visits:2027-03-02"), JSON.stringify({ shared: 1 }));
});

test("January 2027 counts a day with thousands of visits, and the days around it stop where every other day does", async (t) => {
  const { store, send, later, newServer } = site(t);
  later(Date.parse("2026-12-31T12:00:00Z") - NOON);
  for (const [day, days] of [["2026-12-31", 1], ["2027-01-01", 4], ["2027-01-05", 26], ["2027-01-31", 1], ["2027-02-01", 0]] as const) {
    newServer();
    await Promise.all(Array.from({ length: 6000 }, () => send("visit")));
    assert.deepEqual(JSON.parse(store.values.get(`production:visits:${day}`)!), { visit: day.startsWith("2027-01") ? 6000 : 1200 }, day);
    later(days * A_DAY);
  }
});

test("the table says that a day of January is full only when it is", () => {
  const [, full, roomy] = table([{ day: "2027-02-01", counts: { visit: 1200 } }, { day: "2027-01-05", counts: { visit: 1200 } }]).split("\n");
  assert.match(full, /full/);
  assert.doesNotMatch(roomy, /full/);
});

test("one address does not use up the day of everybody, and a school of thirty counts in full", async (t) => {
  const { store, send, later } = site(t);
  const counts = () => JSON.parse(store.values.get(`production:visits:${new Date(Date.now()).toISOString().slice(0, 10)}`)!);
  const school = { "x-real-ip": "198.51.100.1" };
  for (let i = 0; i < 30 * 4; i++) await send("visit", school);
  assert.deepEqual(counts(), { visit: 120 });
  const script = { "x-real-ip": "198.51.100.2" };
  for (const _ of MANY) assert.equal((await send("visit", script)).status, 204);
  const { visit } = counts();
  assert.ok(visit < MOST_PER_DAY / 4, String(visit));
  await send("visit", { "x-real-ip": "198.51.100.3" });
  await send("moved", script);
  assert.deepEqual(counts(), { visit: visit + 1, moved: 1 });
  later(A_DAY);
  await send("visit", script);
  assert.deepEqual(counts(), { visit: 1 });
});

test("the limit holds for requests that come together, and for a store that is too slow to answer", async (t) => {
  for (const isSlow of [false, true]) {
    await t.test(isSlow ? "slow" : "together", async (t) => {
      const { store, state, send } = site(t);
      state.isTooLate = isSlow;
      for (let burst = 0; burst < 3; burst++) await Promise.all(MANY.map(() => send("shared")));
      const said = store.commands.filter(([name]) => name === "HINCRBY").length;
      assert.equal(said, MOST_PER_DAY);
      // One end for each burst at most, because the server asks again only after it failed.
      assert.ok(store.commands.length - said <= 3, String(store.commands.length - said));
    });
  }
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
  assert.equal(store.commands.filter(([name]) => name === "EXPIREAT").length, 1);
  assert.deepEqual(words(), []);
});

test("the table has a line for each day, the last one first, also for a day without visits", () => {
  const lines = table([
    { day: "2027-03-03", counts: { visit: 9, moved: 3, asked: 2 } },
    { day: "2027-03-02", counts: {} },
    { day: "2027-03-01", counts: { visit: MOST_PER_DAY, moved: 100 } },
  ]).split("\n");
  assert.deepEqual(lines[0].trim().split(/\s{2,}/), ["day", ...NAMES]);
  assert.deepEqual(lines[1].trim().split(/\s+/), ["2027-03-03", "9", "3", "2", "0", "0"]);
  assert.deepEqual(lines[2].trim().split(/\s+/), ["2027-03-02", "0", "0", "0", "0", "0"]);
  // From here on nobody knows how many there were.
  assert.match(lines[3], new RegExp(`${MOST_PER_DAY} +100 .*full`));
  assert.doesNotMatch(lines[1], /full/);
});

test("the table says what is wrong with DAYS, and does not blame the store", () => {
  const script = fileURLToPath(new URL("../../scripts/visits.ts", import.meta.url));
  for (const DAYS of ["abc", "0", "-3", "2.5"]) {
    const { status, stderr } = spawnSync(process.execPath, [script], { env: { ...process.env, KV_REST_API_URL: "http://127.0.0.1:9", KV_REST_API_TOKEN: "store-token", DAYS }, encoding: "utf8" });
    assert.equal(status, 1, DAYS);
    assert.match(stderr, /^DAYS is /m, DAYS);
  }
});
