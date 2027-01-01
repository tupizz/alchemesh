/** What the page asks of the engine, and what comes back. */
import type { Page } from "@playwright/test";

export function moduleDownloads(page: Page, file = /\.wasm$/) {
  const paths: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (file.test(path)) paths.push(path);
  });
  return paths;
}

interface Work {
  /** How many requests of each kind went out. */
  asked: Record<string, number>;
  /** How many of them have their answer. */
  answered: Record<string, number>;
  /** The size of the meshes that came. */
  bytes: number;
}

/** From the next page on, every request and every answer counts. */
export const withCount = (page: Page) =>
  page.addInitScript(() => {
    const work: Work = Object.assign(window, { work: { asked: {}, answered: {}, bytes: 0 } }).work;
    const kinds = new Map<number, string>();
    window.Worker = class extends Worker {
      constructor(address: string | URL, options?: WorkerOptions) {
        super(address, options);
        this.addEventListener("message", ({ data }) => {
          const kind = data?.isFetching === undefined && kinds.get(data?.id);
          if (!kind) return;
          kinds.delete(data.id);
          work.answered[kind] = (work.answered[kind] ?? 0) + 1;
          for (const geometry of data.value?.geometries ?? []) for (const array of Object.values(geometry)) if (ArrayBuffer.isView(array)) work.bytes += array.byteLength;
        });
      }
      override postMessage(message: { id: number; request?: { kind: string } }, ...rest: never[]) {
        if (message.request) {
          const { kind } = message.request;
          kinds.set(message.id, kind);
          work.asked[kind] = (work.asked[kind] ?? 0) + 1;
        }
        super.postMessage(message, ...rest);
      }
    };
  });

/** From the next page on, a part that is far away keeps all its triangles. The ones with fewer come when a worker has them, which is no matter of colour and moves an outline by a point. */
export const withWholeShapes = (page: Page) =>
  page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if ("request" in message || "gift" in message || "module" in message) Reflect.apply(post, this, [message, ...rest]);
    };
  });

const read = (page: Page) => page.evaluate(() => structuredClone((window as unknown as { work: Work }).work));

/** Until the engine has nothing to do. */
export async function engineRests(page: Page): Promise<void> {
  const rests = () => {
    const { asked, answered } = (window as unknown as { work: Work }).work;
    return Object.keys(asked).every((kind) => asked[kind] === (answered[kind] ?? 0));
  };
  // An answer can bring the next question.
  for (let time = 0; time < 3; time++) {
    await page.waitForFunction(rests);
    await page.waitForTimeout(120);
  }
}

/** The runs, the questions about a colour and the bytes of meshes that this takes. */
export async function workOf(page: Page, act: () => Promise<unknown>): Promise<{ runs: number; tints: number; bytes: number }> {
  await engineRests(page);
  const before = await read(page);
  await act();
  await engineRests(page);
  const after = await read(page);
  const more = (kind: string) => (after.asked[kind] ?? 0) - (before.asked[kind] ?? 0);
  return { runs: more("run"), tints: more("tint"), bytes: after.bytes - before.bytes };
}
