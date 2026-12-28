// How long the page holds the browser, picture by picture, for 25 seconds.
import { chromium, firefox } from "@playwright/test";
for (const [name, kind, options] of [["firefox", firefox, {}], ["chromium", chromium, { channel: "chromium" }]]) {
  const b = await kind.launch(options); const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => {
    const held = (globalThis.held = []); const ask = requestAnimationFrame;
    globalThis.requestAnimationFrame = (draw) => ask((time) => { const t = performance.now(); draw(time); const d = performance.now() - t; if (d > 30) held.push([Math.round(t), Math.round(d)]); });
    let last = performance.now(); globalThis.gaps = []; setInterval(() => { const n = performance.now(); if (n - last > 150) gaps.push([Math.round(last), Math.round(n - last)]); last = n; }, 20);
  });
  const t = Date.now(); await p.goto("http://localhost:4397/about"); await p.locator("section[data-live]").first().waitFor({ timeout: 90000 }); console.log(name, "live", Date.now() - t);
  console.log(name, JSON.stringify(await p.evaluate(() => { const of = (o) => { const g = new OffscreenCanvas(9, 9).getContext("webgl2", o); if (!g) return null; const i = g.getExtension("WEBGL_debug_renderer_info"); return [g.getParameter(g.RENDERER), i && g.getParameter(i.UNMASKED_RENDERER_WEBGL)]; }; return { caveat: of({ failIfMajorPerformanceCaveat: true }), any: of({}) }; })));
  await p.waitForTimeout(25000);
  console.log(name, "held", JSON.stringify(await p.evaluate(() => held))); console.log(name, "gaps", JSON.stringify(await p.evaluate(() => gaps))); await b.close();
}
process.exit();
