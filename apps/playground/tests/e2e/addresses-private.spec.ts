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
