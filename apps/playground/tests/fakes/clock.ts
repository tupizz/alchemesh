import type { TestContext } from "node:test";

/** From now on the clock goes on by a millisecond after each time that somebody reads it, as a real one can at any moment. */
export function letTimePass(t: TestContext): void {
  const Still = globalThis.Date;
  let passed = 0;
  const read = () => Still.now() + passed++;
  globalThis.Date = class extends Still {
    constructor(...of: [] | [number | string | Date]) {
      super(of.length ? of[0] : read());
    }
    static now = read;
  } as DateConstructor;
  t.after(() => void (globalThis.Date = Still));
}
