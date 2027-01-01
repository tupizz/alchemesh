import { expect, test } from "@playwright/test";
import { Playground } from "./playground.ts";

test("a lost demo leaves Projects open and never replaces a newer script", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
  await page.waitForLoadState("networkidle");
  await page.route("**/*.js", (route) => route.abort("internetdisconnected"));
  await page.getByRole("button", { name: "A little toy camper van" }).click();
  await expect(editor.conversation.getByRole("alert")).toContainText("The connection to Alchemesh was lost.");
  await expect(editor.stop).toBeVisible();
  await page.getByRole("button", { name: /^Projects: / }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await expect(editor.conversation).toHaveCount(0);
  await page.unroute("**/*.js");
  await editor.replaceScript("mine = box(3, 2, 1)");
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(editor.partNames).toHaveText(["mine"]);
});
