import { expect, test } from "@playwright/test";
import { drop, LOGO } from "../dropping.ts";
import { Playground } from "../playground.ts";

// Ask Firefox itself for private browsing, in addition to Playwright's isolated context.
test.use({ browserName: "firefox", channel: "firefox", launchOptions: { args: ["-private"] } });

test("a private window keeps a named project and its imported part through a reload", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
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
