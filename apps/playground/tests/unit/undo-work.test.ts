/**
 * How much work the steps to undo are. In a file of its own, because the counter only sees the blocks of code
 * that nothing ran before it started.
 */
import assert from "node:assert/strict";
import { Session } from "node:inspector/promises";
import { test } from "node:test";
import { EditorState, Transaction } from "@codemirror/state";
import { differences } from "../../src/language/diff.ts";
import { steps, travel, turn } from "../../src/studio/steps.ts";

const lines = (count: number, up: number) => `${Array.from({ length: count }, (_, i) => `p${i} = box(${i + up}, 10, 10) | move(${i}, 0, ${up})`).join("\n")}\n`;

test("undo and what a friend writes over eight times as many places take no more than in proportion", async (t) => {
  // How often each block of code runs, in the page and in the editor. Unlike the time, it does not depend on how busy the machine is.
  const inspector = new Session();
  inspector.connect();
  t.after(() => inspector.disconnect());
  await inspector.post("Profiler.enable");
  await inspector.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  const ran = async () => {
    const { result } = await inspector.post("Profiler.takePreciseCoverage");
    const code = result.filter(({ url }) => /\/src\/|@codemirror/.test(url));
    return code.flatMap(({ functions }) => functions.flatMap(({ ranges }) => ranges)).reduce((sum, { count }) => sum + count, 0);
  };
  const work = async (count: number) => {
    const original = lines(count, 1);
    const mine = lines(count, 2);
    let state = EditorState.create({ doc: original, extensions: steps(() => false) });
    const write = (next: string, isMine: boolean) => {
      state = state.update({ changes: differences(state.doc.toString(), next), annotations: isMine ? turn.of(1) : Transaction.addToHistory.of(false) }).state;
    };
    const theirs = lines(count, 3).replaceAll("box", "ball");
    write(mine, true);
    await ran();
    state = travel(state, "undo").at(-1)!.state;
    const [undone, redone] = [state, travel(state, "redo").at(-1)!.state];
    state = redone;
    write(theirs, false);
    state = travel(state, "undo").at(-1)!.state;
    const blocks = await ran();
    assert.equal(undone.doc.toString(), original);
    assert.equal(redone.doc.toString(), mine);
    assert.equal(state.doc.toString(), theirs);
    return blocks;
  };
  const [small, large] = [await work(250), await work(2_000)];
  const measured = `${small} and ${large} blocks of code`;
  t.diagnostic(measured);
  assert.ok(small > 0 && large < small * 24, measured);
});
