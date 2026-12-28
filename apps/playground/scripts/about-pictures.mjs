/** Makes the still pictures of /about from its own 3D scenes: `node scripts/about-pictures.mjs http://localhost:3000`. */
import { chromium } from "@playwright/test";
import sharp from "sharp";

const [base = "http://localhost:3000", chrome] = process.argv.slice(2);
const folder = new URL("../public/about/", import.meta.url).pathname;
// As wide as the styles of the picture expect: 2.4 and 1.2 times the height.
const WIDE = { viewport: { width: 2160, height: 900 }, deviceScaleFactor: 1.5 };
const NARROW = { viewport: { width: 750, height: 625 }, deviceScaleFactor: 2.4 };
const PICTURES = [
  { file: "table.webp", ...WIDE },
  { file: "table-narrow.webp", ...NARROW },
  { file: "dark.webp", isDark: true, ...WIDE },
  { file: "dark-narrow.webp", isDark: true, ...NARROW },
];
const ONLY_THE_SCENE = "main > :not(:has(canvas)), section > :not(:has(canvas)), nextjs-portal { display: none !important } canvas { transition: none !important } div::after { content: none !important }";

const browser = chrome ? await chromium.connectOverCDP(chrome) : await chromium.launch();
for (const { file, isDark, ...screen } of PICTURES) {
  // With less motion every machine stands at the moment that a picture shows, and the lamp is on.
  const context = await browser.newContext({ ...screen, reducedMotion: isDark ? "no-preference" : "reduce" });
  const page = await context.newPage();
  // The scene draws its first picture, in the dark, and no other.
  if (isDark) await page.addInitScript(() => (globalThis.requestAnimationFrame = () => 0));
  await page.goto(`${base}/about`);
  await page.locator("section[data-live]").waitFor();
  await page.addStyleTag({ content: ONLY_THE_SCENE });
  await keep(page, file);
  await context.close();
}

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const page = await context.newPage();
await page.goto(`${base}/about`);
await page.locator("section[data-live]").waitFor();
for (const station of await page.locator("[data-station]").all()) {
  await station.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const id = await station.getAttribute("id");
  await page.locator(`[data-shows="${id}"]`).waitFor();
  await page.waitForTimeout(300);
  await keep(page, `${id}.webp`, { x: 605, y: 100, width: 835, height: 700 });
}

async function keep(page, file, clip) {
  const { size } = await sharp(await page.screenshot({ clip })).webp({ quality: 82 }).toFile(folder + file);
  console.log(`${file}: ${size} bytes`);
}
if (!chrome) await browser.close();
process.exit();
