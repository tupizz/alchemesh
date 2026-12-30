/**
 * What the versions cost: the start of the page with one project and with many, a letter typed in the script, and the
 * list with 4 and with 100 versions. It takes folders of other builds, to measure them in the same minute.
 *
 *   npm run build && node tests/versions-speed.ts [folder of another build]...
 */
import { spawn } from "node:child_process";
import { loadavg } from "node:os";
import { type Browser, chromium, type Page } from "@playwright/test";

const RUNS = 15;
const LETTERS = 60;
/** Somebody who has worked here for long. */
const [PROJECTS, VERSIONS, SCRIPT] = [50, 100, 5000];
/** 60 parts, so that a letter costs something. */
const SCENE = Array.from({ length: 60 }, (_, i) => `part_${i} = box(${10 + i}, 20, 5, at=(${(i % 10) * 90}, ${Math.floor(i / 10) * 40}, 0)) | bevel(vertical, 2)`).join("\n");
const parts = (page: Page) => page.getByRole("region", { name: "Parts" }).getByRole("listitem");
const middle = (all: number[]) => all.toSorted((a, b) => a - b)[all.length >> 1];
const spread = (all: number[]) => `${middle(all).toFixed(1)} (${Math.min(...all).toFixed(1)} to ${Math.max(...all).toFixed(1)})`;

async function serve(folder: string, port: number) {
  const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", String(port)], { cwd: folder, stdio: "ignore" });
  while (!(await fetch(`http://localhost:${port}/`).catch(() => null))) await new Promise((later) => setTimeout(later, 200));
  return server;
}

/** Someone who comes back to a project with that many versions. */
async function visitor(browser: Browser, port: number, versions: number) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => localStorage.setItem("alchemesh.script", "open"));
  const page = await context.newPage();
  await page.goto(`http://localhost:${port}/`);
  await parts(page).first().waitFor();
  await page.getByRole("region", { name: "Script", exact: true }).getByRole("textbox").click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(`${SCENE}\n`);
  await parts(page).nth(59).waitFor();
  await page.waitForTimeout(4000);
  await page.evaluate(async (count) => {
    if (!(await indexedDB.databases()).some(({ name }) => name === "alchemesh.versions")) return;
    await new Promise<void>((resolve) => {
      const opening = indexedDB.open("alchemesh.versions");
      opening.onsuccess = () => {
        const change = opening.result.transaction(["versions", "pictures"], "readwrite");
        const [all, pictures] = [change.objectStore("versions"), change.objectStore("pictures")];
        all.getAll().onsuccess = ({ target }) => {
          const [{ id, ...first }] = (target as IDBRequest).result;
          pictures.get(id).onsuccess = ({ target }) => {
            const picture = (target as IDBRequest).result;
            for (let i = 1; i < count; i++) all.put({ ...first, script: `${first.script}# ${i}` }).onsuccess = ({ target }) => pictures.put(picture, (target as IDBRequest).result);
          };
        };
        change.oncomplete = () => (opening.result.close(), resolve());
      };
    });
  }, versions);
  return { context, page };
}

/** Gives them more projects, each with its versions where the build has them. The pictures are left out, because no start reads them. */
async function addProjects(page: Page): Promise<void> {
  await page.evaluate(
    async ([projects, versions, length]) => {
      const names = (await indexedDB.databases()).map(({ name }) => name);
      const write = (name: string, store: string, more: (one: Record<string, unknown>) => Record<string, unknown>[]) =>
        new Promise<void>((resolve, reject) => {
          const opening = indexedDB.open(name);
          opening.onsuccess = () => {
            const change = opening.result.transaction(store, "readwrite");
            const all = change.objectStore(store);
            all.getAll().onsuccess = ({ target }) => more((target as IDBRequest).result[0]).forEach((one) => all.put(one));
            change.oncomplete = () => (opening.result.close(), resolve());
            change.onabort = () => reject(change.error);
          };
        });
      const script = (at: number) => `a = box(1, 1, 1) # ${at} `.padEnd(length, "x");
      const each = Array.from({ length: projects - 1 }, (_, at) => at);
      await write("alchemesh", "projects", (first) => each.map((at) => ({ ...first, id: `other-${at}`, script: script(at), changed: at })));
      if (!names.includes("alchemesh.versions")) return;
      await write("alchemesh.versions", "versions", ({ id, ...first }) => each.flatMap((at) => Array.from({ length: versions }, (_, i) => ({ ...first, project: `other-${at}`, script: script(i) }))));
    },
    [PROJECTS, VERSIONS, SCRIPT],
  );
}

/** From the start of the page to its first scene, in ms. */
async function start(page: Page): Promise<number> {
  await page.reload();
  await parts(page).nth(59).waitFor();
  return page.evaluate(() => performance.getEntriesByName("alchemesh:first-scene")[0].startTime);
}

/** The longest that the page is busy with a letter, in ms, and the middle one. */
async function type(page: Page): Promise<number[]> {
  await page.getByRole("region", { name: "Script", exact: true }).getByRole("textbox").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.evaluate(() => {
    const took: number[] = ((window as unknown as { took: number[] }).took = []);
    let from = 0;
    addEventListener("keydown", () => (from = performance.now()), true);
    // After the letter, and after all that the page does at once because of it.
    addEventListener("input", () => { const start = from; const { port1, port2 } = new MessageChannel(); port1.onmessage = () => took.push(performance.now() - start); port2.postMessage(0); }, true);
  });
  for (let i = 0; i < LETTERS; i++) {
    await page.keyboard.type(i ? "x" : "#");
    await page.waitForTimeout(30);
  }
  return page.evaluate(() => (window as unknown as { took: number[] }).took);
}

/** From the click to the first picture of the list, in ms. */
async function list(page: Page): Promise<number> {
  await page.evaluate(() => {
    const open = document.querySelector<HTMLElement>("[data-command=projects]")!;
    Object.assign(window, {
      listed: new Promise((resolve) => {
        const from = performance.now();
        const look = () => {
          document.querySelector<HTMLElement>("dialog [role=tab]:nth-child(2):enabled:not([aria-selected=true])")?.click();
          const image = document.querySelector<HTMLImageElement>("dialog time") && document.querySelector<HTMLImageElement>("dialog .shelf img");
          if (image?.complete && image.naturalWidth) resolve(performance.now() - from);
          else requestAnimationFrame(look);
        };
        open.click();
        look();
      }),
    });
  });
  const took = await page.evaluate(() => (window as unknown as { listed: Promise<number> }).listed);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  return took;
}

const here = new URL("..", import.meta.url).pathname;
const builds = [["now", here], ...process.argv.slice(2).map((folder) => [folder.match(/[^/]+(?=\/apps\/)/)?.[0] ?? folder, folder])];
const servers = await Promise.all(builds.map(([, folder], i) => serve(folder, 4395 + i)));
const browser = await chromium.launch({ channel: "chromium" });
try {
  console.log(`Load of the computer: ${loadavg()[0].toFixed(1)}. The middle of ${RUNS} runs, and the fastest and the slowest, in ms.`);
  const visitors = await Promise.all(builds.map((_, i) => visitor(browser, 4395 + i, 100)));
  const measureStarts = async (what: string) => {
    const starts = builds.map((): number[] => []);
    // One after the other, so that a busy minute is busy for all.
    for (let run = 0; run < RUNS; run++) for (const [i, { page }] of visitors.entries()) starts[i].push(await start(page));
    for (const [i, [name]] of builds.entries()) console.log(`${name}: first scene, ${what} ${spread(starts[i])}`);
  };
  await measureStarts("one project");
  const letters = builds.map((): number[] => []);
  for (const [i, { page }] of visitors.entries()) letters[i].push(...(await type(page)));
  for (const [i, [name]] of builds.entries()) console.log(`${name}: a letter ${spread(letters[i])}`);
  for (const { page } of visitors) await addProjects(page);
  await measureStarts(`${PROJECTS} projects of ${VERSIONS} versions`);
  const few = await visitor(browser, 4395, 4);
  for (const [name, page] of [["4 versions", few.page], ["100 versions", visitors[0].page]] as const) {
    const took = [];
    for (let run = 0; run < RUNS; run++) took.push(await list(page));
    console.log(`the list with ${name}: ${spread(took)}`);
  }
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
