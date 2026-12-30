import { TRIAL_PORT } from "../../playwright.config.ts";
import { squares } from "./dropping.ts";
import { expect, test } from "./playground.ts";

const say = (text: string) => ({ blocks: [{ text }] });
let people = 0;

// A server with the trial on, where a person has one message a day. Each test is another person.
test.use({
  baseURL: `http://localhost:${TRIAL_PORT}`,
  timezoneId: "America/Sao_Paulo",
  extraHTTPHeaders: async ({}, use, info) => use({ "x-real-ip": `198.51.${info.workerIndex % 256}.${++people % 256}` }),
});

test("someone who never connected anything asks for a stool and gets one", async ({ playground, page, claude }) => {
  await playground.ask("A stool");
  await expect(playground.conversation).toContainText("A stool from anthropic/claude-haiku-5.5.");
  await expect(playground.partNames).toHaveText(["leg", "seat"]);
  await expect(playground.connect).toBeHidden();
  await expect(page.getByText("≈ $")).toBeHidden();
  expect(claude.received).toHaveLength(0);
});

test("a demo from its address leaves the only message of the day to the visitor", async ({ playground, page }) => {
  await page.goto("/?demo=bearing-holder");
  await expect(playground.conversation).toContainText("Wrote the script", { timeout: 40_000 });
  await playground.stop.click();
  await playground.ask("A stool");
  await expect(playground.conversation).toContainText("A stool from anthropic/claude-haiku-5.5.");
});

test("when the free messages end, the message waits for a connection, and then goes with the words and the picture of before", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Four legs now."));
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Add a picture" }).click()]);
  await chooser.setFiles([{ name: "stool.png", mimeType: "image/png", buffer: squares(120, 80) }]);
  await playground.ask("A stool");
  await expect(playground.conversation).toContainText("A stool from");
  await expect(playground.send).toBeVisible();

  // The stool took two requests, and was one message.
  await playground.ask("Another stool");
  await expect(playground.conversation.getByRole("alert")).toContainText(/The free messages of this network are used up for today\. They come back (tomorrow )?at 0?9:00\sPM\./);
  await expect(playground.conversation.getByRole("link", { name: "Continue with OpenRouter" })).toBeVisible();
  // Before anything goes out, in each place that can send it.
  await expect(playground.conversation.getByRole("checkbox", { name: "Also send the earlier messages and your picture to Claude at OpenRouter" })).toBeChecked();
  await page.getByRole("button", { name: "Anthropic API key" }).click();
  await expect(playground.connect.getByRole("checkbox", { name: "Also send the earlier messages and your picture to Anthropic" })).toBeChecked();
  await playground.connect.getByLabel("Anthropic API key", { exact: true }).fill("sk-ant-test");
  expect(claude.received).toHaveLength(0);
  await page.getByRole("button", { name: "Use key" }).click();
  await expect(playground.conversation).toContainText("Four legs now.");

  const [{ host, body }] = claude.received;
  expect(host).toBe("api.anthropic.com");
  expect(body.messages).toHaveLength(1);
  expect(JSON.stringify(body.messages)).toContain("Another stool");
  expect(JSON.stringify(body.messages)).toContain("seat = cyl(150, 20)");
  // The words of before, and the picture once.
  expect(JSON.stringify(body.messages)).toContain("A stool from");
  expect(JSON.stringify(body.messages).split('"type":"image"')).toHaveLength(2);
  await expect(playground.conversation).not.toContainText("Sent without the messages above");
});

test("a message that Claude could not take is not lost: the only one of the day is answered at the next try", async ({ playground, page }) => {
  await playground.ask("A stool for a day when Claude is overloaded");
  await expect(playground.conversation.getByRole("alert")).toHaveText(/^Claude cannot answer right now\./);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(playground.conversation).toContainText("A stool from anthropic/claude-haiku-5.5.");
  await expect(playground.partNames).toHaveText(["leg", "seat"]);
});
