/** The page of the button in a real browser, inside a host of MCP Apps. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "@playwright/test";

/** What a host says to the page, from https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx */
const HOST = `<!doctype html>
<iframe src="/button.html" sandbox="allow-scripts" style="border:0"></iframe>
<script>
  const frame = document.querySelector("iframe");
  const say = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
  window.opened = [];
  addEventListener("message", ({ data }) => {
    const { id, method, params } = data;
    // The official host refuses a notification that has an id, also an undefined one.
    if (method.includes("/notifications/") && "id" in data) return;
    if (method === "ui/initialize") say({ id, result: { protocolVersion: params.protocolVersion, hostInfo: { name: "test", version: "1" }, hostCapabilities: { openLinks: {} }, hostContext: { theme: "dark" } } });
    if (method === "ui/notifications/initialized") window.ready = true;
    if (method === "ui/notifications/size-changed") frame.style.height = params.height + "px";
    if (method === "ui/open-link") { opened.push(params.url); say({ id, result: {} }); }
  });
  window.give = (params) => { say({ method: "ui/notifications/tool-input", params: { arguments: {} } }); say({ method: "ui/notifications/tool-result", params }); };
</script>`;
const LINK = "https://editor.alchemesh.dev/#s=q1YqSS0uUbJSKkktLlGqBQA";

let site;
let browser;
before(async () => {
  const button = await readFile(new URL("../src/button.html", import.meta.url));
  site = createServer(({ url }, response) => response.setHeader("content-type", "text/html").end(url === "/" ? HOST : button)).listen(0, "127.0.0.1");
  browser = await chromium.launch({ channel: "chromium" });
});
after(async () => {
  await browser.close();
  site.close();
});

async function open(result) {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${site.address().port}/`);
  await page.waitForFunction("window.ready", null, { timeout: 10_000 });
  await page.evaluate((given) => window.give(given), result);
  return { page, button: page.frameLocator("iframe").getByRole("link", { name: "Open in the editor" }) };
}

const text = (words) => [{ type: "text", text: words }];

for (const [name, result] of [
  ["that only the page gets", { content: text("mug: V=8"), _meta: { "alchemesh/editor": LINK } }],
  ["in the text, from a client that keeps the rest", { content: text(`mug: V=8\neditor: ${LINK} (offer it)`) }],
]) {
  test(`the button asks the host to open the link ${name}`, async () => {
    const { page, button } = await open(result);
    await button.click();
    await page.waitForFunction("window.opened.length");
    assert.deepEqual(await page.evaluate("window.opened"), [LINK]);

    const frame = await page.locator("iframe").boundingBox();
    const box = await button.boundingBox();
    assert.ok(box.y + box.height <= frame.y + frame.height, "the whole button fits in the place that the host gives");
    await page.close();
  });
}

for (const [name, result] of [
  ["a mistake in the script", { content: text("ERR: line 3: unknown function"), isError: true }],
  ["an address that is not the editor", { content: text("editor: https://example.com/#s=abc"), _meta: { "alchemesh/editor": "javascript:alert(1)//https://editor.alchemesh.dev/#s=" } }],
]) {
  test(`there is no button for ${name}`, async () => {
    const { page, button } = await open(result);
    await page.waitForFunction("document.querySelector('iframe').style.height");
    assert.equal(await button.count(), 0);
    await page.close();
  });
}
