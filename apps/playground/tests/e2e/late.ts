import type { BrowserContext, Page } from "@playwright/test";

interface Held {
  isAsked: boolean;
  answer: () => void;
}

/** From the next page on, the browser opens these databases when the test says so, with `answer`. The page gives up waiting after 1.5 seconds. */
export const openLate = (context: BrowserContext, names: readonly string[] = ["alchemesh", "alchemesh.files"]) =>
  context.addInitScript((names) => {
    const open = IDBFactory.prototype.open;
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const held: Held = Object.assign(window, { isAsked: false, answer });
    IDBFactory.prototype.open = function (name, version) {
      if (!names.includes(name)) return open.call(this, name, version);
      held.isAsked = true;
      const late = {} as { -readonly [key in keyof IDBOpenDBRequest]: IDBOpenDBRequest[key] };
      void answered.then(() => {
        const request = open.call(this, name, version);
        for (const kind of ["onupgradeneeded", "onsuccess", "onerror"] as const)
          request[kind] = (event: Event) => {
            Object.assign(late, { transaction: request.transaction, error: request.error, result: request.error ? undefined : request.result });
            late[kind]?.call(request, event as IDBVersionChangeEvent);
          };
      });
      return late as IDBOpenDBRequest;
    };
  }, names);

/** The browser of this page opens them now, and whatever it is asked for later. */
export const answer = (page: Page) => page.evaluate(() => (window as unknown as Held).answer());

/** Until this page has asked for one of them, and has given up waiting. */
export async function givenUp(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as Held).isAsked);
  await page.waitForTimeout(1700);
}
