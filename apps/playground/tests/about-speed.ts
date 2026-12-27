/**
 * How soon the about page can be read on a slow phone, and how smoothly its lamp follows the pointer.
 *
 *   npm run build -w apps/playground && node apps/playground/tests/about-speed.ts
 *
 * The phone is this computer with a processor 4 times slower, and a network of 1.6 Mbit/s that
 * answers after 150 ms. `--editor` measures only what the editor downloads.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { loadavg } from "node:os";
import { type Browser, chromium, type Page } from "@playwright/test";

const PORT = "4285";
const RUNS = 7;
const base = `http://localhost:${PORT}`;
const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];
const spread = (numbers: number[]) => `${Math.round(median(numbers))} (${Math.round(Math.min(...numbers))} to ${Math.round(Math.max(...numbers))})`;

async function onPhone(browser: Browser): Promise<{ words: number; largest: number; what: string }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`${base}/about`);
  await page.locator("section[data-live]").waitFor({ timeout: 60_000 });
  const seen = await page.evaluate(
    () =>
      new Promise<{ words: number; largest: number; what: string }>((resolve) =>
        new PerformanceObserver((list) => {
          const last = list.getEntries().at(-1) as PerformanceEntry & { element?: Element };
          resolve({ words: performance.getEntriesByName("first-contentful-paint")[0].startTime, largest: last.startTime, what: last.element?.tagName ?? "?" });
        }).observe({ type: "largest-contentful-paint", buffered: true }),
      ),
  );
  await context.close();
  return seen;
}

/** The time between two pictures while the pointer goes over the table for two seconds. */
async function follow(browser: Browser): Promise<number[]> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${base}/about`);
  await page.locator("section[data-live]").waitFor();
  const times = await page.evaluate(async () => {
    const screen = document.querySelector("section")!;
    const gaps: number[] = [];
    let last = 0;
    const start = performance.now();
    while (performance.now() - start < 2000) {
      const now = await new Promise<number>(requestAnimationFrame);
      if (last) gaps.push(now - last);
      last = now;
      const at = (now - start) / 400;
      screen.dispatchEvent(new PointerEvent("pointermove", { clientX: 900 + 400 * Math.cos(at), clientY: 720 + 90 * Math.sin(at) }));
    }
    return gaps;
  });
  await page.close();
  return times;
}

async function editor(page: Page, address: string): Promise<number> {
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  let bytes = 0;
  session.on("Network.loadingFinished", ({ encodedDataLength }) => (bytes += encodedDataLength));
  await page.goto(address);
  await page.getByRole("region", { name: "Parts" }).getByRole("listitem").first().waitFor();
  await page.waitForLoadState("networkidle");
  return bytes;
}

const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", PORT], { cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "inherit"] });
await once(server.stdout, "data");
const browser = await chromium.launch({ channel: "chromium" });
try {
  console.log(`Load of the computer: ${loadavg()[0].toFixed(1)}`);
  console.log(`The editor downloads ${Math.round((await editor(await browser.newPage(), base)) / 1000)} kB`);
  if (!process.argv.includes("--editor")) {
    const phones = [];
    for (let run = 0; run < RUNS; run++) phones.push(await onPhone(browser));
    console.log(`Slow phone, ${RUNS} runs, in ms: first words ${spread(phones.map(({ words }) => words))}, largest content ${spread(phones.map(({ largest }) => largest))}, which is ${phones[0].what}`);
    const gaps = await follow(browser);
    const late = gaps.filter((gap) => gap > 20).length;
    console.log(`The lamp follows with ${(1000 / (gaps.reduce((a, b) => a + b) / gaps.length)).toFixed(0)} pictures a second. ${late} of ${gaps.length} came late.`);
  }
} finally {
  await browser.close();
  server.kill();
}
