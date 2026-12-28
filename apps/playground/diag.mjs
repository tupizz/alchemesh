// Pictures and the time between them, second by second, and what the processor does.
import { firefox } from "@playwright/test"; import { cpus } from "node:os";
const busy = () => cpus().reduce(([b, a], { times }) => { const all = Object.values(times).reduce((x, y) => x + y); return [b + all - times.idle, a + all]; }, [0, 0]);
const b = await firefox.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.addInitScript(() => {
  globalThis.sec = []; const { drawElements } = WebGL2RenderingContext.prototype; let drew = false;
  WebGL2RenderingContext.prototype.drawElements = function (...a) { drew = true; return drawElements.apply(this, a); };
  let last = 0; const look = (t) => { const s = Math.floor(performance.now() / 1000); const now = (sec[s] ??= { raf: 0, drawn: 0, worst: 0 }); now.raf++; if (drew) now.drawn++; drew = false; now.worst = Math.max(now.worst, Math.round(t - last)); last = t; requestAnimationFrame(look); }; requestAnimationFrame(look);
});
await p.goto("http://localhost:4397/about"); await p.locator("section[data-live]").first().waitFor({ timeout: 90000 });
for (let i = 0; i < 6; i++) { const a = busy(); await p.waitForTimeout(5000); const c = busy(); console.log("cpu", Math.round(((c[0] - a[0]) / (c[1] - a[1])) * 100) + "%"); }
console.log("sec", JSON.stringify(await p.evaluate(() => sec.map((s) => (s ? `${s.raf}/${s.drawn}/${s.worst}` : "-"))))); await b.close(); process.exit();
