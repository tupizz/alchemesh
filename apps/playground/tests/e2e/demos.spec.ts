import { DEMOS, FIRST } from "../../src/demo/demos.ts";
import { toLink } from "../../src/studio/share.ts";
import type { Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";

const LABEL = "Scripted demo, not written by Claude";
/** The words of an answer as the page shows them. */
const plain = (text: string) => text.replaceAll("`", "");

/** The unit test runs every step of every demo. The page plays this one, whose scene is the quickest to draw without a graphics card. */
const HOLDER = DEMOS.find(({ id }) => id === "bearing-holder")!;
const VAN = DEMOS.find(({ id }) => id === "camper-van")!;
const SCENE = "seat_r = 11";
const wrote = (playground: Playground) => expect(playground.conversation).toContainText("Wrote the script", { timeout: 40_000 });

const more = (page: Page) => page.getByRole("button", { name: "More demos" });
const chooseHolder = async (page: Page) => {
  await more(page).click();
  await page.getByRole("button", { name: HOLDER.ask }).click();
};

test("a demo plays to its end, needs no network once it began, and asks Anthropic for nothing", async ({ playground, page, claude }) => {
  test.setTimeout(120_000);
  const { demo } = await HOLDER.load();
  await chooseHolder(page);
  await expect(playground.script).toContainText(SCENE);
  await page.context().setOffline(true);

  for (const reply of [{ ask: HOLDER.ask, ...demo.first }, ...demo.then]) {
    await expect(playground.conversation.locator(".person").filter({ hasText: reply.ask })).toBeVisible({ timeout: 40_000 });
    const last = reply.answers.at(-1)!.blocks.at(-1)!;
    await expect(playground.conversation).toContainText(plain("text" in last ? last.text : ""), { timeout: 40_000 });
  }
  await expect(playground.send).toBeVisible();
  await expect(playground.partNames).toHaveText(["balls", "bearing", "holder", "shaft"]);
  const steps = [demo.first, ...demo.then].flatMap(({ answers }) => answers.flatMap(({ blocks }) => blocks.filter((block) => "tool" in block)));
  await expect(playground.conversation.locator(".step")).toHaveCount(steps.length);
  await expect(playground.conversation.locator('.step[data-state="failed"]')).toHaveCount(0);
  await expect(playground.scriptError).toBeHidden();
  await expect(page.getByText(LABEL)).toBeInViewport();
  expect(claude.received).toHaveLength(0);
});

test("the drawing of a demo stays in its project", async ({ playground, page }) => {
  await more(page).click();
  await page.getByRole("button", { name: "A round shop sign from corner-cafe.svg" }).click();
  await wrote(playground);
  await playground.stop.click();
  const parts = ["board", "logo", "rim"];
  await expect(playground.partNames).toHaveText(parts);
  await page.reload();
  await expect(playground.partNames).toHaveText(parts);
  await expect(playground.scriptError).toBeHidden();
});

test("a visitor who chose no demo got none of them", async ({ playground, page }) => {
  await expect(page.getByRole("button", { name: VAN.ask })).toBeVisible();
  const holds = (words: string) =>
    page.evaluate(async (words) => {
      const files = performance.getEntriesByType("resource").filter(({ name }) => name.endsWith(".js"));
      const texts = await Promise.all(files.map(async ({ name }) => (await fetch(name, { cache: "force-cache" })).text()));
      return texts.some((text) => text.includes(words));
    }, words);
  expect(await holds("Four tyres and their hubs")).toBe(false);

  await page.getByRole("button", { name: VAN.ask }).click();
  await expect(playground.script).toContainText("Four tyres and their hubs");
  expect(await holds("Four tyres and their hubs")).toBe(true);
});

test("someone who stops a demo goes on by hand, and with a request of their own", async ({ playground, page, claude }) => {
  await chooseHolder(page);
  await wrote(playground);
  await expect(page.getByLabel("Model")).toBeHidden();
  await playground.stop.click();
  await expect(playground.send).toBeVisible();
  // The next answer of the demo would be here by now.
  await page.waitForTimeout(2500);
  await expect(playground.conversation).not.toContainText("The holder is 80 by 28 mm");

  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\nflag = box(2, 2, 60, z0=80)\n");
  await expect(playground.partNames.filter({ hasText: "flag" })).toBeVisible();

  claude.willAnswer({ blocks: [{ text: "It has a flag." }] });
  await playground.ask("What is on the roof?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("It has a flag.");
  await expect(page.getByText(LABEL)).toBeHidden();
  await expect(playground.conversation).not.toContainText("608 bearing");
  expect(JSON.stringify(claude.received[0].body.messages)).toContain("flag = box(2, 2, 60, z0=80)");
});

test("the cards can be read and pressed on a phone", async ({ playground, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const cards = page.getByRole("region", { name: "Scripted demos" }).getByRole("listitem").getByRole("button");
  await expect(cards).toHaveCount(FIRST.length);
  await more(page).press("Enter");
  await expect(cards).toHaveCount(DEMOS.length);
  await expect(cards.nth(FIRST.length)).toBeFocused();
  for (const [i, card] of (await cards.all()).entries()) {
    await card.scrollIntoViewIfNeeded();
    const { x, width, height } = (await card.boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(390);
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    await expect.poll(() => card.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(i ? 480 : 960);
  }
  await cards.first().press("Enter");
  await expect(playground.stop).toBeVisible();
});

test.describe("the film on the large card", () => {
  const PEOPLE = FIRST[0];
  const film = (page: Page) => page.getByRole("button", { name: PEOPLE.ask }).locator("video");
  /** Whether the page asked for the film, once everything else is there. */
  const asksFor = async (page: Page, change: () => Promise<void>) => {
    const asked: string[] = [];
    page.on("request", (request) => void (request.url().endsWith(".mp4") && asked.push(request.url())));
    await change();
    await expect(page.getByRole("button", { name: PEOPLE.ask })).toBeVisible();
    await page.waitForLoadState("networkidle");
    return asked.length > 0;
  };
  const tall = { width: 1440, height: 1000 };

  test("plays once, and gives the place back to the picture", async ({ playground, page }) => {
    await expect(playground.send).toBeVisible();
    // On a slow machine the film can end before the page is quiet, so the page itself writes down each change from the start.
    await page.addInitScript(() => {
      const seen: (string | null)[] = [];
      Object.assign(globalThis, { seen });
      new MutationObserver((changes) => seen.push(...changes.map(({ target }) => (target as Element).getAttribute("data-playing")))).observe(document, { subtree: true, attributeFilter: ["data-playing"] });
    });
    const seen = () => page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
    expect(await asksFor(page, async () => {
      await page.setViewportSize(tall);
      await page.reload();
    })).toBe(true);
    await expect.poll(seen).toEqual(["true", "false"]);
    expect(await film(page).evaluate((video: HTMLVideoElement) => [video.muted, video.duration <= 5])).toEqual([true, true]);
    await page.getByRole("button", { name: PEOPLE.ask }).hover();
    await expect.poll(seen).toEqual(["true", "false", "true"]);
  });

  for (const [name, change] of [
    ["who asks for less motion", async (page: Page) => {
      await page.setViewportSize(tall);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.reload();
    }],
    ["a phone, where the card is small", async (page: Page) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
    }],
  ] as const)
    test(`does not come for ${name}`, async ({ playground, page }) => {
      await expect(playground.send).toBeVisible();
      expect(await asksFor(page, () => change(page))).toBe(false);
    });
});

/** Whether the view moves does not depend on who stands in the scene, and without a graphics card fifteen people take minutes. Here a box stands for each of them. */
for (const [name, reducedMotion, isThrough] of [["goes with the camera that a demo brings", null, true], ["stays with who asks for less motion", "reduce", false]] as const)
  test(`the view ${name}`, async ({ playground, page }) => {
    const { demo } = await FIRST[0].load();
    let boxes = 0;
    await page.route("**/*.js", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/= person\((?:(?!\\n|[\n'`]).)*\)/g, () => (boxes++, "= box(0.4, 0.3, 1.7)"));
      await route.fulfill({ response, body });
    });
    await page.emulateMedia({ reducedMotion });
    await page.reload();
    await page.getByRole("button", { name: FIRST[0].ask }).click();
    await expect(playground.conversation.locator(".person").filter({ hasText: demo.then[1].ask })).toBeVisible({ timeout: 40_000 });
    expect(boxes).toBeGreaterThanOrEqual(15);
    await expect(page.getByRole("button", { name: "Look through the camera" })).toHaveAttribute("aria-pressed", String(isThrough));
    await expect(page.locator(".film")).toBeVisible({ visible: isThrough });
    await playground.stop.click();
  });

test.describe("a demo has a project of its own", () => {
  const projects = (page: Page) => page.getByRole("dialog", { name: "Projects" });
  const names = async (page: Page): Promise<string[]> => {
    await page.getByRole("button", { name: /^Projects: / }).click();
    await projects(page).getByRole("button", { name: "New project" }).waitFor();
    const all = await projects(page).getByRole("listitem").getByRole("textbox", { name: "Name" }).evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
    await page.keyboard.press("Escape");
    return all;
  };
  /** Until the first scene of the demo is there. */
  const playAndStop = async (playground: Playground, page: Page) => {
    await chooseHolder(page);
    await wrote(playground);
    await playground.stop.click();
    await expect(playground.send).toBeVisible();
  };
  const forgetTalk = async (page: Page) => {
    await page.getByRole("button", { name: "Conversation" }).click();
    await page.getByRole("button", { name: "Clear the conversation" }).click();
    await expect(more(page)).toBeVisible();
  };

  test("a scene that somebody built by hand is there after a demo and a reload, with its last edit", async ({ playground, page }) => {
    await playground.replaceScript("stool = cyl(150, 20)\n");
    await expect(playground.partNames).toHaveText(["stool"]);
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    // The demo starts before the page had time to draw this.
    await page.keyboard.insertText("leg = box(9, 9, 90)\n");
    await playAndStop(playground, page);
    await expect(playground.partNames.filter({ hasText: "stool" })).toHaveCount(0);

    await page.reload();
    await expect(playground.script).toContainText(SCENE);
    expect(await names(page)).toEqual(["Bearing holder", "Desk lamp"]);
    await page.getByRole("button", { name: /^Projects: / }).click();
    await projects(page).getByRole("listitem", { name: "Desk lamp", exact: true }).getByRole("button", { name: "Open" }).click();
    await expect(playground.partNames).toHaveText(["leg", "stool"]);
    await expect(playground.script).toContainText("leg = box(9, 9, 90)");
  });

  test("the same demo again plays in the same project, until somebody changed it", async ({ playground, page }) => {
    test.setTimeout(120_000);
    await playAndStop(playground, page);
    await forgetTalk(page);
    await playAndStop(playground, page);
    expect(await names(page)).toEqual(["Bearing holder"]);

    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\nflag = box(2, 2, 60, z0=80)\n");
    await expect(playground.partNames.filter({ hasText: "flag" })).toBeVisible();
    await forgetTalk(page);
    await playAndStop(playground, page);
    await expect(playground.script).not.toContainText("flag");
    expect(await names(page)).toEqual(["Bearing holder", "Bearing holder"]);
  });

  test("the address of a demo plays it once, beside the saved work of the visitor", async ({ playground, page, claude }) => {
    test.setTimeout(120_000);
    await playground.replaceScript("stool = cyl(150, 20)\n");
    await expect(playground.partNames).toHaveText(["stool"]);
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("leg = box(9, 9, 90)\n");

    await page.goto(`/?demo=${HOLDER.id}`);
    await wrote(playground);
    await expect(page.getByText(LABEL)).toBeInViewport();
    await expect(page).toHaveURL(/\/$/);
    await playground.stop.click();
    await expect(playground.send).toBeVisible();
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\nflag = box(2, 2, 60, z0=80)\n");
    await expect(playground.partNames.filter({ hasText: "flag" })).toBeVisible();

    await page.reload();
    await expect(playground.partNames.filter({ hasText: "flag" })).toBeVisible();
    await expect(playground.send).toBeVisible();
    await expect(page.getByText(LABEL)).toBeHidden();
    expect(await names(page)).toEqual(["Bearing holder", "Desk lamp"]);
    await page.getByRole("button", { name: /^Projects: / }).click();
    await projects(page).getByRole("listitem", { name: "Desk lamp", exact: true }).getByRole("button", { name: "Open" }).click();
    await expect(playground.partNames).toHaveText(["leg", "stool"]);
    await expect(playground.script).toContainText("leg = box(9, 9, 90)");
    expect(claude.received).toHaveLength(0);
  });

  test("a demo that is not there opens the work of last time", async ({ playground, page }) => {
    await playground.replaceScript("stool = cyl(150, 20)\n");
    await expect(playground.partNames).toHaveText(["stool"]);
    for (const name of ["no-such-demo", "", "constructor"]) {
      await page.goto(`/?demo=${name}`);
      await expect(playground.partNames).toHaveText(["stool"]);
      await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
      await expect(page.getByText(LABEL)).toBeHidden();
    }
    expect(await names(page)).toEqual(["Desk lamp"]);
  });

  test("a link with a scene shows that scene, whatever else its address says", async ({ playground, page }) => {
    await page.goto(await toLink("shelf = box(80, 20, 3)\n", `/?demo=${HOLDER.id}`));
    await expect(playground.partNames).toHaveText(["shelf"]);
    await expect(page.getByText(LABEL)).toBeHidden();
  });
});
