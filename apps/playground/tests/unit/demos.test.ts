import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { DEMOS } from "../../src/demo/demos.ts";
import { Session } from "../../src/engine/session.ts";
import type { Part } from "../../src/engine/types.ts";
import { FIRST_SCRIPT } from "../../src/demo/scenes.ts";
import { cardScript, scriptsOf } from "../../src/demo/steps.ts";

const pictures = JSON.parse(await readFile(new URL("../../public/demos/pictures.json", import.meta.url), "utf8"));
const engine = await loadAlchemesh();
const people = await loadPeople();
const looks = (parts: Part[], materials: Map<string, unknown>) => new Map(parts.map(({ name, geometry, matrices }) => [name, JSON.stringify([geometry, matrices, materials.get(geometry)])]));

/** The page tells a model about each part that hangs in the air. Nothing here is a bird. */
const assertHeld = (session: Session) => assert.doesNotMatch(session.check(undefined, []), /in the air/);

test("nothing hangs in the air in the first scene", () => {
  const session = new Session(engine as never);
  assert.ok(session.run(FIRST_SCRIPT).ok);
  assertHeld(session);
});

for (const { id, ask, load } of DEMOS) {
  test(`${id}: each step builds, and each number that it says is true`, async () => {
    const { demo } = await load();
    const session = new Session(engine as never);
    session.people = people;
    for (const [name, text] of Object.entries(demo.files ?? {})) session.give(name, new TextEncoder().encode(text));
    const materials = new Map<string, unknown>();
    let script = "";
    let before = new Map<string, string>();
    for (const reply of [{ ask, ...demo.first }, ...demo.then]) {
      let after = before;
      let triangles = 0;
      for (const next of scriptsOf(reply, script)) {
        script = next;
        const scene = session.run(script);
        assert.ok(scene.ok, `${reply.ask}: ${"message" in scene && scene.message}`);
        for (const geometry of scene.geometries) materials.set(geometry.id, geometry.materials);
        after = looks(scene.parts, materials);
        triangles = scene.parts.reduce((sum, part) => sum + (part.triangles ?? 0), 0);
      }

      const claims = [...reply.proof, ...reply.answers.flatMap(({ blocks }) => blocks.flatMap((block) => ("tool" in block && block.tool === "check" ? ((block.input as { expect: string[] }).expect) : [])))];
      // One by one: a question with many of them has a limit of time, and a large scene passes it.
      const wrong = claims.filter((claim) => !session.check(undefined, [claim]).includes(`${claim}: yes`));
      assert.deepEqual(wrong, [], reply.ask);
      // A name such as "608" is in the request, and is no measure.
      const said = reply.answers.flatMap(({ blocks }) => blocks.flatMap((block) => ("text" in block ? block.text.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(\.\d+)?/g) ?? [] : [])));
      if (reply.triangles) assert.equal(triangles, reply.triangles, reply.ask);
      const proven = new Set([...reply.proof, reply.triangles].join(" ").match(/\d+(\.\d+)?/g));
      assert.deepEqual(said.filter((number) => !proven.has(number)), [], `${reply.ask}: said without a proof`);
      if (reply.changes) {
        const names = [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));
        assert.deepEqual(names.sort(), reply.changes, reply.ask);
      }
      before = after;
    }
    assertHeld(session);
  });

  test(`${id}: the picture on its card shows its scene`, async () => {
    const mark = createHash("sha256").update(cardScript((await load()).demo)).digest("hex").slice(0, 12);
    assert.equal(pictures[id], mark, "run `npm run build && npm run demo-pictures` in apps/playground");
  });
}
