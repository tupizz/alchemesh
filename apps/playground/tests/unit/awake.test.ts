import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { keepAwake } from "../../src/studio/awake.ts";

function world(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const asked: number[] = [];
  const stop = keepAwake(page as unknown as Document, async () => void asked.push(Date.now() / 1000));
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds; i++) t.mock.timers.tick(1000);
  };
  return { page, asked, stop, wait, touch: () => page.dispatchEvent(new Event("pointerdown")) };
}

test("while someone is there, the connection is never quiet for ten seconds", (t) => {
  const { asked, wait, touch } = world(t);
  for (let i = 0; i < 5; i++) {
    wait(60);
    touch();
  }
  const times = [0, ...asked, 300];
  assert.ok(times.every((at, i) => i === 0 || at - times[i - 1] < 10), times.join());
});

test("a page that nobody touches asks one last time after a long pause, and then nothing", (t) => {
  const { asked, wait } = world(t);
  wait(3600);
  assert.ok(asked.length < 20, `${asked.length} requests`);
  // Long enough for a broken connection to show that it is.
  assert.ok(asked.at(-1)! - asked.at(-2)! > 10);
});

test("a hidden page rests, and starts again when someone is back", (t) => {
  const { page, asked, wait, touch } = world(t);
  page.hidden = true;
  wait(600);
  // The one that was due, and the last one.
  assert.equal(asked.length, 2);
  page.hidden = false;
  touch();
  wait(20);
  assert.equal(asked.length, 4);
});

test("nothing is asked after the page is gone", (t) => {
  const { asked, stop, wait, touch } = world(t);
  stop();
  touch();
  wait(600);
  assert.equal(asked.length, 0);
});
