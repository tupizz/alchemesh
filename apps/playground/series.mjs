// The light of the opening, picture by picture, at 48 ms of page time each. $1 port, $2 every n-th
import { chromium } from "@playwright/test";
const b = await chromium.launch({ channel: "chromium" }); const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.addInitScript(() => {
  const ask = requestAnimationFrame; let last = 0, n = 0; globalThis.requestAnimationFrame = (d) => ask((t) => { if (t !== last) { last = t; n++; } d(n * 48); });
  const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, o) { return get.call(this, k, k === "webgl2" ? { ...o, preserveDrawingBuffer: true } : o); };
  const seen = (globalThis.seen = []); const s = new OffscreenCanvas(32, 20).getContext("2d", { willReadFrequently: true }); let start = 0;
  const look = (t) => { const c = document.querySelector("section[data-live] canvas"); if (c) { start ||= t; s.drawImage(c, 0, 0, 32, 20); const { data } = s.getImageData(0, 0, 32, 20); seen.push([t - start, Math.round(data.reduce((a, v, i) => a + (i % 4 === 3 ? 0 : v), 0) / (data.length * 0.75) * 10) / 10]); } requestAnimationFrame(look); };
  requestAnimationFrame(look);
});
await p.goto(`http://localhost:${process.argv[2]}/about`); await p.waitForFunction(() => seen.at(-1)?.[0] > 4200, null, { timeout: 240000 }); console.log(JSON.stringify(await p.evaluate(() => seen.filter(([t]) => t < 4200).map(([, b]) => b)))); await b.close(); process.exit();
