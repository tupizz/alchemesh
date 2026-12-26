/** What a visit tells the site, seen from the network and from the store. */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Page, Request } from "@playwright/test";
import { SERVICES_PORT, TRIAL_PORT } from "../../playwright.config.ts";
import { expect, test } from "./playground.ts";

/** What the next page counts, in the order that it says it. The one that is open may still have to say its visit, so it goes first. */
async function listen(page: Page): Promise<{ names: string[]; requests: Request[] }> {
  await page.goto("about:blank");
  const heard = { names: [] as string[], requests: [] as Request[] };
  page.on("request", (request) => {
    if (new URL(request.url()).pathname !== "/api/visits") return;
    heard.requests.push(request);
    heard.names.push(request.postData() ?? "nothing");
  });
  return heard;
}

/** The numbers of today, by the line that the owner of the site reads them with. */
async function today(): Promise<Record<string, number>> {
  const script = fileURLToPath(new URL("../../scripts/visits.ts", import.meta.url));
  const env = { ...process.env, KV_REST_API_URL: `http://127.0.0.1:${SERVICES_PORT}/store`, KV_REST_API_TOKEN: "store-token", DAYS: "1" };
  const { stdout } = await promisify(execFile)(process.execPath, [script], { env });
  expect(stdout).not.toContain(String(SERVICES_PORT));
  const [head, line] = stdout.trim().split("\n").map((line) => line.split(/\s+/));
  return Object.fromEntries(head.slice(1).map((name, i) => [name, Number(line[i + 1])]));
}

test.describe("on the real site", () => {
  test.use({ baseURL: `http://localhost:${TRIAL_PORT}`, extraHTTPHeaders: { "x-real-ip": "198.51.100.77" } });

  test("a visit says what happened in it, once, and nothing about who it was", async ({ playground, page }) => {
    const before = await today();
    const { names, requests } = await listen(page);
    await playground.open();
    await expect.poll(() => names).toEqual(["visit"]);

    await playground.work('units("mm")\ncube = box(20, 20, 20)\n', "cube");
    for (let i = 0; i < 2; i++) {
      for (const key of ["g", "x", "5", "Enter"]) await page.keyboard.press(key);
      await expect(playground.script).toContainText(`move(${5 * (i + 1)}, 0, 0)`);
    }
    await expect.poll(() => names).toEqual(["visit", "moved"]);
    await page.getByRole("button", { name: "Download" }).click();
    await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
    await page.getByRole("button", { name: "Copy link" }).click();
    await playground.ask("A stool");
    await expect(playground.conversation).toContainText("A stool from");
    const all = ["asked", "downloaded", "moved", "shared", "visit"];
    await expect.poll(() => [...names].sort()).toEqual(all);

    for (const request of requests) {
      const headers = await request.allHeaders();
      expect(headers.cookie).toBeUndefined();
      expect(headers.referer).toBeUndefined();
      expect(new URL(request.url()).search).toBe("");
    }
    // Other tests visit this site at the same time, so there can be more.
    const after = await today();
    for (const name of all) expect(after[name], name).toBeGreaterThan(before[name]);
  });
});

for (const [setting, value] of [["doNotTrack", "1"], ["globalPrivacyControl", true]] as const) {
  test(`a browser with ${setting} says nothing`, async ({ playground, page }) => {
    await page.addInitScript(([setting, value]) => Object.defineProperty(Navigator.prototype, setting, { get: () => value }), [setting, value] as const);
    const { names } = await listen(page);
    await playground.open();
    await page.getByRole("button", { name: "Copy link" }).click();
    // The rooms are asked for at the same moment as the visit is counted, or later.
    await expect(page.getByRole("button", { name: "Invite" })).toBeVisible();
    await playground.cameraStops();
    expect(names).toEqual([]);
  });
}

test("a visit is counted after the first scene is on the screen, and someone who blocks it notices nothing", async ({ playground, page }) => {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await page.route("**/api/visits", (route) => route.abort());
  await page.addInitScript(() => {
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (...input) => {
      Object.assign(window, { hadScene: performance.getEntriesByName("alchemesh:first-scene").length });
      send(...input);
      throw new Error("Taken away by an extension");
    };
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as unknown as { hadScene?: number }).hadScene)).toBe(1);
  await playground.replaceScript("mine = box(1, 2, 3)");
  await expect(playground.partNames).toHaveText(["mine"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => page.url()).toContain("#");
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
