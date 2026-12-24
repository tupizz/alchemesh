import { TRIAL_PORT } from "../../playwright.config.ts";
import { expect, test } from "./playground.ts";

const say = (text: string) => ({ blocks: [{ text }] });
let people = 0;

// A server with the trial on, where a person has three requests a day. Each test is another person.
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

test("when the free messages end, the message waits for a connection and then goes", async ({ playground, page, claude }) => {
  claude.willAnswer(say("Four legs now."));
  await playground.ask("A stool");
  await expect(playground.conversation).toContainText("A stool from");
  await expect(playground.send).toBeVisible();

  // The third request of the day writes the script, and there is no fourth to hear about it.
  await playground.ask("Another stool");
  await expect(playground.conversation.getByRole("alert")).toContainText(/You used your free messages for today\. They come back (tomorrow )?at 0?9:00\sPM\./);
  await expect(playground.conversation.getByRole("link", { name: "Continue with OpenRouter" })).toBeVisible();
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Four legs now.");

  const [{ host, body }] = claude.received;
  expect(host).toBe("api.anthropic.com");
  expect(body.messages).toHaveLength(1);
  expect(JSON.stringify(body.messages)).toContain("Another stool");
  expect(JSON.stringify(body.messages)).toContain("seat = cyl(150, 20)");
});
