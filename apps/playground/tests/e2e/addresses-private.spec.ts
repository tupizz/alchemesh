/** WebKit's temporary profile can save a script but refuses Blobs in IndexedDB. */
import { expect, type Locator, test } from "@playwright/test";
import { drop, LOGO } from "./dropping.ts";
import { Playground } from "./playground.ts";

test.use({ browserName: "webkit", channel: "webkit" });

async function expectPicture(item: Locator): Promise<void> {
  const picture = item.locator("img").first();
  await expect(picture).toBeVisible();
  await expect(picture).not.toHaveJSProperty("naturalWidth", 0);
}

test("a private window keeps a dropped part and its pictures across reload, duplicate and undo", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
  await editor.replaceScript("stool = cyl(150, 20)\n");
  await expect(editor.partNames).toHaveText(["stool"]);
  await drop(page, { name: "logo.svg", body: LOGO });
  const parts = ["logo", "stool"];
  await expect(editor.partNames).toHaveText(parts);
  const list = page.getByRole("dialog", { name: "Projects" });
  const open = () => page.getByRole("button", { name: /^Projects: / }).click();
  await open();
  await expectPicture(list);
  await list.getByRole("tab", { name: "Versions" }).click();
  await expectPicture(list.getByRole("listitem").first());
  await page.reload();
  await expect(editor.partNames).toHaveText(parts);

  await open();
  await list.getByRole("button", { name: "Duplicate" }).click();
  const copy = list.getByRole("listitem", { name: / copy$/ });
  await expectPicture(copy);
  await copy.getByRole("button", { name: "Delete" }).click();
  await list.getByRole("button", { name: "Undo" }).click();
  await expectPicture(copy);
  await copy.getByRole("button", { name: "Open" }).click();
  await expect(list).toBeHidden();
  await expect(editor.partNames).toHaveText(parts);
  await page.reload();
  await expect(editor.partNames).toHaveText(parts);
  await expect(editor.scriptError).toBeHidden();
});

for (const [engine, noDirectory] of [["webkit", false], ["chromium", false], ["chromium", true]] as const)
  test(`a normal ${engine} window${noDirectory ? " without getDirectory" : ""} reports one failed write and keeps the next file as a Blob`, async ({ playwright, baseURL }) => {
    // A profile on disk, even in WebKit. Only the first file write fails.
    const context = await playwright[engine].launchPersistentContext("", { baseURL, channel: engine });
    try {
      const page = context.pages()[0];
      const editor = new Playground(page);
      await editor.open();
      await editor.replaceScript("base = box(30, 20, 4)\n");
      await expect(editor.partNames).toHaveText(["base"]);
      await page.evaluate((noDirectory) => {
        if (noDirectory) Object.defineProperty(navigator.storage, "getDirectory", { value: undefined });
        const put = IDBObjectStore.prototype.put;
        let failed = false;
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
          if (this.name === "files" && !failed) {
            failed = true;
            throw new DOMException("Error preparing Blob/File data to be stored in object store", "UnknownError");
          }
          return put.apply(this, args);
        };
      }, noDirectory);
      await drop(page, { name: "first.svg", body: LOGO });
      await expect(editor.partNames).toHaveText(["base", "first"]);
      await expect.soft(editor.conversation.getByRole("alert")).toContainText("This browser did not keep first.svg.");
      await drop(page, { name: "next.svg", body: LOGO });
      await expect(editor.partNames).toHaveText(["base", "first", "next"]);
      const saved = () => page.evaluate(() => new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("alchemesh.files");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const files = open.result.transaction("files").objectStore("files").getAll();
          open.result.close();
          files.onerror = () => reject(files.error);
          files.onsuccess = () => resolve(files.result.map(({ name, bytes }) => `${name} ${bytes.constructor.name}`));
        };
      }));
      await expect.poll(saved).toEqual(["next.svg Blob"]);
    } finally {
      await context.close();
    }
  });
