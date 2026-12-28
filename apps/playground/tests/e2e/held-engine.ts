import type { Page } from "@playwright/test";

interface Gate {
  kinds: string[];
  waiting: (() => void)[];
}

/** From the next page on, the test can keep requests from the engine, as a heavy scene or a busy computer does. */
export const withGate = (page: Page) =>
  page.addInitScript(() => {
    const gate: Gate = Object.assign(window, { kinds: [], waiting: [] });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      const go = () => Reflect.apply(post, this, [message, ...rest]);
      if (gate.kinds.includes(message?.request?.kind)) gate.waiting.push(go);
      else go();
    };
  });

/** Requests of these kinds wait from now on. */
export const hold = (page: Page, ...kinds: string[]) => page.evaluate((kinds) => void Object.assign(window, { kinds }), kinds);

/** Until one of them waits. */
export const isHeld = (page: Page) => page.waitForFunction(() => (window as unknown as Gate).waiting.length > 0);

/** The engine gets all of them, and has the time to answer. */
export async function letGo(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gate = window as unknown as Gate;
    gate.kinds = [];
    for (const go of gate.waiting.splice(0)) go();
  });
  await page.waitForTimeout(700);
}
