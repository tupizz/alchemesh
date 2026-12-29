/** Files in the hand of a person, over the page. */
import { crc32, deflateSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { expect, type Playground } from "./playground.ts";

export const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill-rule="evenodd" d="M10 10H90V50H10Z M30 20V40H70V20Z"/></svg>';

interface Given {
  name: string;
  body: string | Buffer;
}

/** A PNG with the red, green, blue and alpha of each point. Without the last one the file has no alpha at all. */
export function png(width: number, height: number, colourAt: (x: number, y: number) => number[]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, check]);
  };
  const row = (y: number) => Buffer.from([0, ...Array.from({ length: width }, (_, x) => colourAt(x, y)).flat()]);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, colourAt(0, 0).length === 4 ? 6 : 2], 8);
  const lines = deflateSync(Buffer.concat(Array.from({ length: height }, (_, y) => row(y))));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", lines), chunk("IEND", Buffer.alloc(0))]);
}

/** An image of 2 by 2 squares: red and green above, blue and yellow below. */
export function squares(width = 64, height = 64): Buffer {
  const colours = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
  return png(width, height, (x, y) => colours[Number(y >= height / 2) * 2 + Number(x >= width / 2)]);
}

/** Holds files over the middle of the page, as a hand does from the desktop. Resolves with the way to let them go. */
export const hold = (page: Page, ...files: Given[]) => holdAt(page, null, ...files);

export async function holdAt(page: Page, at: { x: number; y: number } | null, ...files: Given[]): Promise<() => Promise<void>> {
  const data = await page.evaluateHandle((files) => {
    const data = new DataTransfer();
    for (const { name, body } of files) data.items.add(new File([Uint8Array.from(atob(body), (letter) => letter.charCodeAt(0))], name, { type: name.endsWith(".png") ? "image/png" : "" }));
    return data;
  }, files.map(({ name, body }) => ({ name, body: Buffer.from(body).toString("base64") })));
  const say = (type: string) =>
    page.evaluate(([type, dataTransfer, at]) => {
      const [clientX, clientY] = at ? [at.x, at.y] : [innerWidth / 2, innerHeight / 2];
      const under = document.elementFromPoint(clientX, clientY)!;
      return under.dispatchEvent(new DragEvent(type, { dataTransfer, clientX, clientY, bubbles: true, cancelable: true }));
    }, [type, data, at] as const);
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
