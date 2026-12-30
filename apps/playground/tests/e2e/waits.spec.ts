/** What a person sees and hears while the model thinks. */
import type { Page } from "@playwright/test";
import type { Answer } from "../../src/agent/replay.ts";
import { allow, expect, type Playground, test } from "./playground.ts";

const BETA = "thinking-display-titles-2026-12-01";
const say = (text: string): Answer => ({ blocks: [{ thinking: "I compared both shapes, and three legs never wobble." }, { text }] });
const status = (playground: Playground) => playground.conversation.getByRole("status");
const clock = (playground: Playground) => playground.conversation.getByRole("timer");
/** It says nothing in its first second. */
const seconds = async (playground: Playground) => Number((await clock(playground).innerText()).match(/^(\d+) s$/)?.[1] ?? 0);
/** The seconds that the line of the thinking says. */
const thought = async (playground: Playground) => Number((await playground.conversation.getByText(/^Thought for \d+ s$/).innerText()).match(/\d+/)![0]);

/** What a screen reader would read aloud from here on: every change that no `aria-live="off"` keeps quiet. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    const isLoud = (node: Node) => !(node instanceof Element ? node : node.parentElement)?.closest('[aria-live="off"]');
    new MutationObserver((changes) => {
      for (const { target } of changes) if (isLoud(target)) heard.push(target.textContent ?? "");
    }).observe(document.querySelector("[role=log]")!, { childList: true, characterData: true, subtree: true });
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard);

test("a long wait says what is worked out and for how long, and then the time that the person waited", async ({ playground, page, claude }) => {
  const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  claude.willAnswer({ ...say("Three legs."), thinksMs: 4000, thinksUntil: [first.promise, second.promise], titles: ["Comparing three and four legs.", "Placing the feet."] });
  await playground.ask("How many legs?");
  await playground.giveKey();
  await expect(status(playground)).toContainText("Comparing three and four legs");
  await listen(page);
  const early = await seconds(playground);
  await expect.poll(() => seconds(playground)).toBeGreaterThan(early + 1);
  expect(await heard(page)).toEqual([]);
  first.resolve();
  await expect(status(playground)).toContainText("Placing the feet");
  await expect(status(playground)).not.toContainText("Comparing");
  second.resolve();

  await expect(playground.conversation).toContainText("Three legs.");
  expect(await thought(playground)).toBeGreaterThanOrEqual(4);
  await expect(clock(playground)).toHaveCount(0);
  await playground.conversation.getByText(/^Thought for/).click();
  await expect(page.getByText("Comparing three and four legs.")).toBeVisible();
  expect(claude.received[0]).toMatchObject({ beta: BETA, body: { thinking: { type: "adaptive", display: "titles" } } });
});

test("without titles the time alone says that the work goes on, and nothing fails", async ({ playground, page, claude }) => {
  const seen = Promise.withResolvers<void>();
  claude.willAnswer({ ...say("Three legs."), thinksMs: 4000, thinksUntil: [seen.promise] });
  await playground.ask("How many legs?");
  await allow(page);
  await expect(status(playground)).toContainText("Thinking");
  await expect.poll(() => seconds(playground)).toBeGreaterThanOrEqual(2);
  seen.resolve();
  await expect(playground.conversation).toContainText("Three legs.");
  expect(await thought(playground)).toBeGreaterThanOrEqual(4);
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  expect(claude.received).toHaveLength(1);
  expect(claude.received[0]).toMatchObject({ host: "openrouter.ai", beta: undefined, body: { thinking: { display: "summarized" } } });
});

test("an account that may not use the titles gets its answer, and is asked only once", async ({ playground, claude }) => {
  claude.willAnswer(say("Three legs."), say("Or four."));
  claude.refusesBetas = true;
  await playground.ask("How many legs?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Three legs.");
  await expect(playground.conversation.getByRole("alert")).toHaveCount(0);
  await playground.ask("Sure?");
  await expect(playground.conversation).toContainText("Or four.");
  expect(claude.received.map(({ beta, body }) => [beta, body.thinking.display])).toEqual([[BETA, "titles"], [undefined, "summarized"], [undefined, "summarized"]]);
});

test("the time also counts while a script is being written, for that step alone", async ({ playground, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: "a = box(1, 1, 1)\nb = box(2, 2, 2)\n" } }], thinksMs: 3000, holdAfter: "b = box(2" }, { blocks: [{ text: "Two boxes." }] });
  const start = performance.now();
  await playground.ask("Two boxes");
  await playground.giveKey();
  await claude.held;
  await expect(playground.conversation.locator(".step")).toContainText("Writing the script");
  // It starts again with the step, and has not the seconds of the thinking.
  const counted = await seconds(playground);
  expect(counted).toBeLessThanOrEqual((performance.now() - start) / 1000 - 3);
  await expect.poll(() => seconds(playground)).toBeGreaterThanOrEqual(2);
  claude.resume();
  await expect(playground.conversation).toContainText("Two boxes.");
});
