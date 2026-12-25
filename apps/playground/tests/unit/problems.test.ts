/** What the page says when the free messages end, on the clock of whoever reads it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { APIError } from "@anthropic-ai/sdk";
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

test("a visitor who gets no answer can try again, and one who finds it closed can connect", async () => {
  const refused = (type: string) => explain(APIError.generate(503, { type: "error", error: { type, message: "no" } }, "no", new Headers()), false, TRIAL);
  assert.deepEqual(await refused("trial_unavailable"), { text: "Claude cannot answer right now.", fix: "retry" });
  assert.deepEqual(await refused("trial_busy"), { text: "Another message from this network is being answered. Try again in a moment.", fix: "retry" });
  assert.deepEqual(await refused("trial_closed"), { text: "The free trial is closed right now.", fix: "connect" });
});
