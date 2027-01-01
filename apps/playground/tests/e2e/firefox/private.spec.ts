import { expect, test } from "@playwright/test";
import { drop, LOGO } from "../dropping.ts";
import { Playground } from "../playground.ts";

// Playwright ignores `-private`, and its own context is a normal window.
test.use({ browserName: "firefox", channel: "firefox", launchOptions: { firefoxUserPrefs: { "browser.privatebrowsing.autostart": true } } });

test("a private window keeps a named project and its imported part through a reload", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
  const directory = await page.evaluate(() => navigator.storage.getDirectory().then(() => "open", (error) => error.name));
  expect(directory, "only a private window refuses it").toBe("SecurityError");
  await editor.replaceScript("base = box(30, 20, 4)\n");
  await expect(editor.partNames).toHaveText(["base"]);
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(editor.partNames).toHaveText(["base", "logo"]);

  await page.getByRole("button", { name: /^Projects: / }).click();
  const list = page.getByRole("dialog", { name: "Projects" });
  const name = list.getByRole("textbox", { name: "Name" });
  await name.fill("Sign");
  await name.press("Enter");
  await expect(list.getByRole("listitem", { name: "Sign", exact: true })).toBeVisible();

  await page.reload();
  await expect(editor.partNames).toHaveText(["base", "logo"]);
  await expect(editor.scriptError).toBeHidden();
  await page.getByRole("button", { name: "Projects: Sign" }).click();
  await expect(name).toHaveValue("Sign");
  await expect(list.locator("img")).toBeVisible();
});
