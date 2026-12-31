import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isForToday, whyEnded } from "../../src/pairing/words.ts";
import { letTimePass } from "../fakes/clock.ts";

const { TZ } = process.env;
afterEach(() => void (TZ === undefined ? delete process.env.TZ : (process.env.TZ = TZ)));

for (const [zone, now, locale, when] of [
  ["America/Sao_Paulo", "2027-01-05T15:00:00Z", "en-US", "after 9:00 PM"],
  ["America/Sao_Paulo", "2027-01-05T15:00:00Z", "pt-BR", "after 21:00"],
  // The new day has begun there, and this one is over in 21 hours.
  ["America/Sao_Paulo", "2027-01-06T01:00:00Z", "en-US", "tomorrow after 9:00 PM"],
  ["Europe/Berlin", "2027-01-05T15:00:00Z", "en-US", "tomorrow after 1:00 AM"],
  ["Europe/Berlin", "2027-01-05T23:30:00Z", "en-US", "after 1:00 AM"],
  ["Asia/Kolkata", "2027-01-05T10:00:00Z", "en-US", "tomorrow after 5:30 AM"],
] as const)
  test(`in ${zone} at ${now} the limit of the day ends ${when} (${locale})`, (t) => {
    process.env.TZ = zone;
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
    assert.equal(whyEnded("spent", locale).replace(/\u202f/g, " "), `Agents have reached the limit of this site for today. Try again ${when}.`);
    assert.equal(whyEnded("share", locale).replace(/\u202f/g, " "), `Agents from your network have reached their limit for today. Try again ${when}.`);
  });

for (const [zone, now, when] of [
  ["America/Sao_Paulo", "2027-01-05T15:00:00Z", "after 9:00 PM"],
  // One millisecond before that hour the day would still be the one of the person.
  ["Europe/London", "2027-01-05T15:00:00Z", "tomorrow after 12:00 AM"],
  ["America/Sao_Paulo", "2027-01-05T23:59:59.999Z", "after 9:00 PM"],
] as const)
  test(`the hour is the full one when time passes while the page works it out (${zone} at ${now})`, (t) => {
    process.env.TZ = zone;
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
    letTimePass(t);
    assert.match(whyEnded("spent", "en-US").replace(/\u202f/g, " "), new RegExp(` Try again ${when}\\.$`));
  });

test("only a limit of the day makes another try useless", () => {
  for (const why of ["spent", "share"] as const) assert.equal(isForToday(whyEnded(why)), true);
  for (const why of ["door", "full", "enough", "lost"] as const) assert.equal(isForToday(whyEnded(why)), false);
});
