/**
 * Takes the picture of each shape that the page can add, from the page itself:
 * `npm run build && npm run shape-pictures`. With names, only those: `npm run shape-pictures -- ring`.
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { add, type Shape, SHAPES } from "../src/language/parts.ts";

const PORT = 4178;
const FOLDER = new URL("../public/shapes/", import.meta.url);
const only = process.argv.slice(2);

const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", String(PORT)], { cwd: new URL("..", import.meta.url), stdio: "ignore" });
const browser = await chromium.launch({ channel: "chromium" });
try {
  await mkdir(FOLDER, { recursive: true });
  for (let i = 0; i < 100 && !(await fetch(`http://localhost:${PORT}`).catch(() => null)); i++) await new Promise((later) => setTimeout(later, 200));
  for (const shape of (Object.keys(SHAPES) as Shape[]).filter((shape) => !only.length || only.includes(shape))) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    await page.goto(`http://localhost:${PORT}`);
    await page.getByRole("region", { name: "Parts" }).getByRole("listitem").first().waitFor();
    await page.getByRole("button", { name: "Script", exact: true }).click();
    await page.getByRole("region", { name: "Script" }).getByRole("textbox").click();
    await page.keyboard.press("ControlOrMeta+A");
    const { script, name } = add("", shape, { size: 1, at: [0, 0, 0] });
    await page.keyboard.insertText(script);
    await page.locator(".outliner .name").getByText(name, { exact: true }).waitFor();
    await page.getByRole("region", { name: "3D view" }).focus();
    // Letters lie on the ground, and are only read from above.
    if (shape === "text") await page.keyboard.press("7");
    await page.keyboard.press("Home");
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+K");
    await page.keyboard.type("without background");
    const saving = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    const png = await readFile(await (await saving).path());
    // The browser that draws the page also cuts the empty border off and makes the small file.
    const small = await page.evaluate(async (png) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0))]));
      const all = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const pen = all.getContext("2d")!;
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, all.width, all.height);
      let [left, top, right, bottom] = [all.width, all.height, 0, 0];
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 8) continue;
        const [x, y] = [((i - 3) / 4) % all.width, Math.floor((i - 3) / 4 / all.width)];
        [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
      }
      // Something tall and thin would be a line, so it is shown from the waist up.
      const isTall = bottom - top > 2 * (right - left);
      if (isTall) bottom = Math.round(top + (bottom - top) * 0.44);
      const [side, room] = [192, 164];
      let [width, height] = [right - left, bottom - top];
      const goal = room / Math.max(width, height);
      let piece = new OffscreenCanvas(width, height);
      piece.getContext("2d")!.drawImage(all, -left, -top);
      // Half the size again and again, because one large step leaves out pixels, and the edges show it.
      while (width > (right - left) * goal * 2) {
        [width, height] = [Math.ceil(width / 2), Math.ceil(height / 2)];
        const half = new OffscreenCanvas(width, height);
        half.getContext("2d")!.drawImage(piece, 0, 0, width, height);
        piece = half;
      }
      [width, height] = [(right - left) * goal, (bottom - top) * goal];
      const canvas = Object.assign(document.createElement("canvas"), { width: side, height: side });
      const paper = canvas.getContext("2d")!;
      paper.imageSmoothingQuality = "high";
      paper.drawImage(piece, (side - width) / 2, isTall ? side - height : (side - height) / 2, width, height);
      return canvas.toDataURL("image/webp", 0.9).split(",")[1];
    }, png.toString("base64"));
    await writeFile(new URL(`${shape}.webp`, FOLDER), Buffer.from(small, "base64"));
    console.log(`${shape}: ${((small.length * 0.75) / 1024).toFixed(1)} KB`);
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
