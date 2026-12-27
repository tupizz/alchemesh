/** Files in the hand of a person, over the page. */
import type { Page } from "@playwright/test";
import { expect, type Playground } from "./playground.ts";

export const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill-rule="evenodd" d="M10 10H90V50H10Z M30 20V40H70V20Z"/></svg>';

interface Given {
  name: string;
  body: string | Buffer;
}

/** Holds files over the middle of the page, as a hand does from the desktop. Resolves with the way to let them go. */
export async function hold(page: Page, ...files: Given[]): Promise<() => Promise<void>> {
  const data = await page.evaluateHandle((files) => {
    const data = new DataTransfer();
    for (const { name, body } of files) data.items.add(new File([Uint8Array.from(atob(body), (letter) => letter.charCodeAt(0))], name));
    return data;
  }, files.map(({ name, body }) => ({ name, body: Buffer.from(body).toString("base64") })));
  const say = (type: string) =>
    page.evaluate(([type, dataTransfer]) => {
      const under = document.elementFromPoint(innerWidth / 2, innerHeight / 2)!;
      return under.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }, [type, data] as const);
  // The browser leaves the page to show a file that nobody took.
  expect(await say("dragover")).toBe(false);
  return async () => expect(await say("drop")).toBe(false);
}

/** Leaves only the unit in the script. The part that goes away tells that the empty scene with this unit is there. */
export async function emptyIn(playground: Playground, unit: string): Promise<void> {
  await playground.replaceScript(`units("${unit}")\ngone = box(1, 1, 1)\n`);
  await expect(playground.partNames).toHaveText(["gone"]);
  await playground.replaceScript(`units("${unit}")\n`);
  await expect(playground.parts).toHaveCount(0);
}

export const drop = async (page: Page, ...files: Given[]) => (await hold(page, ...files))();

/** What the disk has of the files of all projects. */
export const filesOnDisk = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const opening = indexedDB.open("alchemesh.files");
        opening.onsuccess = () => {
          const names = opening.result.objectStoreNames.contains("files") ? opening.result.transaction("files").objectStore("files").getAllKeys() : null;
          if (!names) return opening.result.close(), resolve([]);
          names.onsuccess = () => (opening.result.close(), resolve((names.result as [string, string][]).map(([, name]) => name)));
        };
      }),
  );
