/**
 * Makes every size of the mark from docs/assets/alchemesh-icon.png: `npm run build && npm run brand-pictures`.
 * The name on the banner and on the card is in the typeface of the built page.
 */
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const PORT = 4179;
/** The ground of the page, so that the silver has the same contrast in a light and in a dark browser. */
const GROUND = "#161616";
const KNOT = new URL("../../../docs/assets/alchemesh-icon.png", import.meta.url).pathname;
const file = (path: string) => new URL(`../${path}`, import.meta.url).pathname;

/** The knot on its ground. `share` is its part of the width, and `round` the radius of the corners. */
async function tile(size: number, share: number, round: number): Promise<Buffer> {
  const ground = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" rx="${size * round}" fill="${GROUND}"/></svg>`);
  const knot = await sharp(KNOT).resize(Math.round(size * share)).toBuffer();
  return sharp(ground).composite([{ input: knot }]).png({ compressionLevel: 9 }).toBuffer();
}

/** An .ico is a list of pictures: https://learn.microsoft.com/en-us/previous-versions/ms997538(v=msdn.10) */
function ico(pictures: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let start = head.length;
  pictures.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(start, at + 12);
    start += png.length;
  });
  return Buffer.concat([head, ...pictures.map(({ png }) => png)]);
}

await sharp(KNOT).resize(80).webp({ quality: 90 }).toFile(file("src/brand/mark.webp"));
await writeFile(file("app/favicon.ico"), ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, png: await tile(size, 0.94, 0.22) })))));
await writeFile(file("app/icon.png"), await tile(192, 0.88, 0.22));
// These systems cut the corners themselves, and Android cuts up to a circle.
await writeFile(file("app/apple-icon.png"), await tile(180, 0.76, 0));
await writeFile(file("public/icon-512.png"), await tile(512, 0.66, 0));

const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", String(PORT)], { cwd: file(""), stdio: "ignore" });
const browser = await chromium.launch({ channel: "chromium" });
try {
  for (let i = 0; i < 100 && !(await fetch(`http://localhost:${PORT}`).catch(() => null)); i++) await new Promise((later) => setTimeout(later, 200));
  const knot = `data:image/png;base64,${(await readFile(KNOT)).toString("base64")}`;
  const PICTURES = [
    { path: "app/opengraph-image.png", width: 1280, height: 640, knot: 300, name: 112 },
    { path: "../../docs/assets/alchemesh-banner.png", width: 1840, height: 560, knot: 300, name: 144 },
  ];
  for (const { path, width, height, knot: size, name } of PICTURES) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(`http://localhost:${PORT}/privacy`);
    await page.evaluate(async ({ knot, size, name, ground }) => {
      document.body.innerHTML = `<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;gap:${size * 0.16}px;background:${ground};color:#f2f0ec;font:600 ${name}px var(--font-sans);letter-spacing:-0.035em"><img src="${knot}" width="${size}" height="${size}">Alchemesh</div>`;
      await Promise.all([document.fonts.ready, document.querySelector("img")!.decode()]);
    }, { knot, size, name, ground: GROUND });
    await writeFile(file(path), await sharp(await page.screenshot()).png({ compressionLevel: 9 }).toBuffer());
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
