/** Makes the still pictures of the first screen of /about from its own 3D scene: `node scripts/about-pictures.mjs http://localhost:3000`. */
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
  const context = await browser.newContext(screen);
  const page = await context.newPage();
  await page.goto(`${base}/about`);
  await page.locator("section[data-live]").waitFor();
  await page.addStyleTag({ content: "section > :not(canvas), nextjs-portal { display: none !important } canvas { transition: none !important }" });
  const shot = await page.locator("section canvas").screenshot();
  const { size } = await sharp(shot).webp({ quality: 82 }).toFile(folder + file);
  console.log(`${file}: ${size} bytes`);
  await context.close();
}
if (!chrome) await browser.close();
process.exit();
