import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { CARDS } from "../../src/about/cards.ts";
import { STATIONS, withNumbers } from "../../src/about/stations.ts";
import { cardScript } from "../../src/demo/steps.ts";

const engine = await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)));
const people = await loadPeople();

/** The names of the parts. Strict refuses a script with a part that is open or empty. An example of ours opens in the editor without a warning. */
function parts(script: string): string[] {
  const session = engine.createSession();
  try {
    const { diff, warnings } = people.during(session, () => session.eval(script, { strict: true })) as { diff: string; warnings: string[] };
    assert.deepEqual(warnings, []);
    return [...diff.matchAll(/\+(\w+)/g)].map(([, name]) => name).sort();
  } finally {
    session.free();
  }
}

for (const { id, numbers } of STATIONS) {
  test(`the ${id} on the about page keeps every part at both ends of every number, without a warning`, async () => {
    const script = await readFile(new URL(`../../src/about/objects/${id}.alchemesh`, import.meta.url), "utf8");
    const whole = parts(script);
    assert.ok(whole.length > 0);
    const names = Object.keys(numbers);
    for (let ends = 0; ends < 2 ** names.length; ends++) {
      const chosen = Object.fromEntries(names.map((name, i) => [name, (ends >> i) & 1 ? numbers[name].max : numbers[name].min]));
      const changed = withNumbers(script, chosen);
      for (const [name, value] of Object.entries(chosen)) assert.match(changed, new RegExp(`^${name} = ${value}$`, "m"));
      const now = parts(changed);
      assert.deepEqual(whole.filter((name) => !now.includes(name)), [], JSON.stringify(chosen));
    }
  });
}

test("the cards of the about page show their demos as they are now", async () => {
  const taken = JSON.parse(await readFile(new URL("../../public/about/cards.json", import.meta.url), "utf8"));
  const now = await Promise.all(CARDS.map(async ({ id, load }) => [id, createHash("sha256").update(cardScript((await load()).demo)).digest("hex").slice(0, 12)]));
  assert.deepEqual(taken, Object.fromEntries(now), "run scripts/about-cards.ts again");
});
