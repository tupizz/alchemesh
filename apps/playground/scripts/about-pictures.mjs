/** Makes the still pictures of /about from its own 3D scenes: `node scripts/about-pictures.mjs http://localhost:3000`. */
import { chromium } from "@playwright/test";
import sharp from "sharp";

const [base = "http://localhost:3000", chrome] = process.argv.slice(2);
const folder = new URL("../public/about/", import.meta.url).pathname;
// As wide as the styles of the picture expect: 2.4 and 1.2 times the height.
const PICTURES = [
  { file: "table.webp", viewport: { width: 2160, height: 900 }, deviceScaleFactor: 1.5 },
  { file: "table-narrow.webp", viewport: { width: 750, height: 625 }, deviceScaleFactor: 2.4 },
];

const browser = chrome ? await chromium.connectOverCDP(chrome) : await chromium.launch();
for (const { file, ...screen } of PICTURES) {
  // With less motion every machine stands at the moment that a picture shows.
  const context = await browser.newContext({ ...screen, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(`${base}/about`);
  await page.locator("section[data-live]").waitFor();
  await page.addStyleTag({ content: "section > :not(canvas), nextjs-portal { display: none !important } canvas { transition: none !important }" });
  await keep(page.locator("section canvas").first(), file);
  await context.close();
}

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const page = await context.newPage();
await page.goto(`${base}/about`);
for (const station of await page.locator("[data-station]").all()) {
  await station.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const id = await station.getAttribute("data-object-id");
  await page.locator(`[data-shows="${id}"]`).waitFor();
  await page.waitForTimeout(300);
  await keep(page.locator(`[data-shows="${id}"] canvas`), `${id}.webp`);
}

async function keep(canvas, file) {
  const { size } = await sharp(await canvas.screenshot()).webp({ quality: 82 }).toFile(folder + file);
  console.log(`${file}: ${size} bytes`);
}
if (!chrome) await browser.close();
process.exit();
