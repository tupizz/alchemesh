import { expect, type Page } from "@playwright/test";
import { Playground } from "./playground.ts";

/** The first scene after following the link from the presentation. */
export async function firstVisit({ page, browserName }: { page: Page; browserName: string }): Promise<void> {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // Android uses this viewport key to resize the editor when its keyboard opens.
    if (browserName === "webkit" && message.text() === 'Viewport argument key "interactive-widget" not recognized and ignored.') return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/about");
  await expect(page).toHaveTitle(/3D models from short scripts/);
  await page.locator("section[data-live]").waitFor();
  await page.getByRole("link", { name: "Open the editor", exact: true }).first().click();
  await expect(page).toHaveTitle("Alchemesh");
  await expect(new Playground(page).partNames).toHaveText(["bulb", "foot", "shade", "stem", "switch"]);
  await expect(page.getByRole("button", { name: "Top view" })).toBeVisible();
  expect(errors).toEqual([]);
}
