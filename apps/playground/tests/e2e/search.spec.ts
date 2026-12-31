/** Any action by the words that a person has for it. */
import type { Page } from "@playwright/test";
import { expect, test } from "./playground.ts";

/** The panel of a part has lists with options too. */
const actions = (page: Page) => page.getByRole("listbox", { name: "Actions" });
const say = (text: string) => ({ blocks: [{ text }] });

test("words find an action, and it runs", async ({ playground, page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox", { name: "Search actions" });
  await expect(search).toBeFocused();
  await page.keyboard.type("print");
  await expect(actions(page).getByRole("option").first()).toHaveText(/Download for 3D printing, laid flat/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(download.suggestedFilename()).toBe("alchemesh-laid-flat.3mf");
  await expect(search).toBeHidden();

  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  await page.getByRole("button", { name: "Search actions" }).click();
  await page.keyboard.type("make it bigger");
  await expect(actions(page).getByRole("option").first()).toHaveText(/Scale\s*S/);
  await actions(page).getByRole("option").first().click();
  await expect(page.getByRole("radio", { name: "Scale" })).toBeChecked();
});

test("an action that cannot be done now says why, and does nothing", async ({ playground, page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(actions(page).getByRole("option", { name: "Scale" })).toHaveCount(0);
  await page.keyboard.type("scale");
  const scale = actions(page).getByRole("option", { name: /Scale/ });
  await expect(scale).toHaveAttribute("aria-disabled", "true");
  await expect(scale).toContainText("Select a part first");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Search actions" })).toBeVisible();
  await expect(playground.properties).toHaveCount(0);
});

test("words that no action has go to the model", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Here is a chimney."));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("add a chimney");
  await expect(actions(page).getByRole("option")).toHaveText([/Ask the model\s*add a chimney/]);
  await page.keyboard.press("Enter");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Here is a chimney.");
  await expect(playground.conversation.locator(".person")).toHaveText("add a chimney");
});

test("it opens while the person writes, moves with the arrows, and gives the cursor back", async ({ playground, page }) => {
  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox", { name: "Search actions" });
  const options = actions(page).getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(search).toHaveAttribute("aria-activedescendant", (await options.nth(1).getAttribute("id"))!);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect(options.last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await expect(playground.script).toBeFocused();
});

test("an action that becomes possible while the list is open does not take the place of the chosen one", async ({ playground, page }) => {
  const answer = Promise.withResolvers<void>();
  await page.route("**/api/rooms", async (route) => {
    await answer.promise;
    await route.continue();
  });
  await page.reload();
  await playground.parts.first().waitFor();
  await page.keyboard.press("ControlOrMeta+k");
  const chosen = actions(page).getByRole("option", { selected: true });
  await expect(chosen).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await expect(chosen).toHaveText("Privacy");
  const invite = actions(page).getByRole("option", { name: /^Invite/ });
  await expect(invite).toHaveCount(0);
  answer.resolve();
  await expect(invite).toHaveCount(1);
  await expect(chosen).toHaveText("Privacy");
  await expect(chosen).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowUp");
  await expect(chosen).toHaveText("Alchemesh on GitHub");
});

test("a control under a resting pointer does not open its tip when the search closes", async ({ playground, page }) => {
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  await page.getByRole("radio", { name: "Rotate" }).click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("top view");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Search actions" })).toBeHidden();
  await page.waitForTimeout(900);
  await expect(page.getByRole("tooltip")).toBeHidden();
});

test("a control that gets the focus back does not open its tip", async ({ playground: _, page }) => {
  await page.getByRole("button", { name: "Frame all" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Search actions" })).toBeHidden();
  await page.waitForTimeout(300);
  await expect(page.getByRole("tooltip")).toBeHidden();
});

test("a phone has the search too, and its bar still fits", async ({ playground: _, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const bar = page.getByRole("banner");
  expect(await bar.evaluate((header) => header.scrollWidth <= header.clientWidth && document.documentElement.scrollWidth === 390)).toBe(true);
  for (const button of await bar.getByRole("button").all()) await expect(button).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Search actions" }).click();
  await page.keyboard.type("top");
  const option = actions(page).getByRole("option").first();
  await expect(option).toHaveText(/Top view/);
  expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await option.click();
  await expect(option).toBeHidden();
});
