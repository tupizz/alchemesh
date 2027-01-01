import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { moduleDownloads } from "./engine-work.ts";
import { Playground } from "./playground.ts";

const engine = /\/alchemesh\.[^/]+\.wasm$/;
const person = /\/alchemesh-person\.[^/]+\.wasm$/;
const copy = /\/_next\/static\/br\//;

test("two projects share one download of each module, even without an HTTP cache", async ({ page }) => {
  await page.route("**/*.wasm", (route) => route.continue());
  const engines = moduleDownloads(page, engine);
  const people = moduleDownloads(page, person);
  const editor = new Playground(page);
  await editor.open();
  expect(people).toEqual([]);
  await editor.replaceScript("ana = person()");
  await expect(editor.partNames).toHaveText(["ana"]);
  await page.getByRole("button", { name: /^Projects: / }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await expect(editor.script).toHaveText("");
  await editor.replaceScript('sam = person(pose="sit")');
  await expect(editor.partNames).toHaveText(["sam"]);
  expect(engines).toEqual([expect.stringMatching(copy)]);
  expect(people).toEqual([expect.stringMatching(copy)]);
});

test("the workshop waits for the first edit and gets the smaller engine once", async ({ page }) => {
  const engines = moduleDownloads(page, engine);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  const machine = page.locator("section[data-live]");
  await machine.waitFor();
  expect(engines).toEqual([]);
  const cylinders = page.getByRole("slider", { name: "cylinders" });
  await cylinders.press("End");
  await expect(machine).toHaveAttribute("data-made", /^cylinders = 7$/m);
  await cylinders.press("ArrowLeft");
  await expect(machine).toHaveAttribute("data-made", /^cylinders = 6$/m);
  expect(engines).toEqual([expect.stringMatching(copy)]);
});

for (const [name, file, fault] of [
  ["engine", engine, "a cached 404 with a false Brotli header"],
  ["engine", engine, "a truncated stream"],
  ["engine", engine, "a rollback without Brotli files"],
  ["engine", engine, "a missing encoding"],
  ["engine", engine, "a different module"],
  ["person", person, "a refused request"],
  ["person", person, "a different MIME type"],
] as const) {
  test(`the ${name} uses the original after ${fault}`, async ({ page, baseURL }) => {
    const paths = moduleDownloads(page, file);
    await page.route((url) => copy.test(url.pathname) && file.test(url.pathname), async (route) => {
      if (fault === "a rollback without Brotli files") {
        return route.continue({ url: route.request().url().replace(/alchemesh\.[^.]+\.wasm/, "alchemesh.missing.wasm") });
      }
      if (fault === "a refused request") return route.abort("failed");
      const headers = { "Content-Encoding": "br", "Content-Type": "application/wasm" };
      if (fault === "a cached 404 with a false Brotli header") {
        return route.fulfill({ status: 404, body: "Not Found", headers: { ...headers, "Cache-Control": "public, max-age=31536000, immutable" } });
      }
      if (fault === "a different module" || fault === "a different MIME type") {
        const body = await readFile(new URL("../../../../wasm/alchemesh-person.wasm", import.meta.url));
        return route.fulfill({ body, contentType: fault === "a different module" ? "application/wasm" : "text/plain" });
      }
      const path = new URL(route.request().url()).pathname.replace("/_next/", "../../.next/");
      const body = await readFile(new URL(path, import.meta.url));
      if (fault === "a truncated stream") return route.fulfill({ headers, body: body.subarray(0, 2000) });
      return route.fulfill({ body, contentType: "application/wasm" });
    });
    if (fault === "a missing encoding") {
      await page.route((url) => !copy.test(url.pathname) && file.test(url.pathname), async (route) => {
        const body = await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url));
        return route.fulfill({ body, contentType: "application/octet-stream" });
      });
    }
    await page.goto(await toLink("ana = person()", baseURL!));
    await expect(new Playground(page).partNames).toHaveText(["ana"]);
    expect(paths).toEqual([expect.stringMatching(copy), paths[0]?.replace("/static/br/", "/static/")]);
  });
}

test("Try again after an outage asks for the copy once", async ({ page }) => {
  await page.route(engine, (route) => route.abort("internetdisconnected"));
  await page.goto("/");
  const editor = new Playground(page);
  const retry = editor.waiting.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await page.unroute(engine);
  const engines = moduleDownloads(page, engine);
  await retry.click();
  await expect(editor.parts).toHaveCount(5);
  expect(engines).toEqual([expect.stringMatching(copy)]);
});

test("after Stop, a person whose download hangs is asked for again", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
  let asked = 0;
  // The first answer never comes.
  await page.route(person, (route) => (asked++ ? route.continue() : undefined));
  await editor.replaceScript("ana = person()");
  await expect.poll(() => asked).toBe(1);
  await editor.stopCalculating.click();
  await editor.replaceScript("bo = person()");
  await expect(editor.partNames).toHaveText(["bo"]);
  expect(asked).toBe(2);
});
