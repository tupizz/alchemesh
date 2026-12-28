/**
 * Takes the pictures of the demo cards of /about: `npm run build && node scripts/about-cards.ts`.
 * Each is what the editor shows at the end of its demo, from the same side, with one lamp more, so that it is evening as on that page.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { CARDS } from "../src/about/cards.ts";
import { cardScript } from "../src/demo/steps.ts";
import { toLink } from "../src/studio/share.ts";

const PORT = 4178;
/** In candela, so a scene in metres needs far more than one in millimetres. */
const LAMPS: Record<string, string> = {
  "fifteen-people": 'light("spot", at=(1.2, 3.4, 5.2), target=(3.7, 8.2, 0.7), color=(1, 0.72, 0.42), intensity=1500, inner_cone=14, outer_cone=38)',
  crossing: 'light("spot", at=(-0.6, -1.6, 5), target=(0.2, 0.2, 0), color=(1, 0.72, 0.42), intensity=900, inner_cone=20, outer_cone=42)',
  "planetary-gear": 'light("spot", at=(-60, -80, 190), target=(0, 0, 10), color=(1, 0.72, 0.42), intensity=1.6, inner_cone=16, outer_cone=36)',
};

/** Which script each picture shows, for the test that says when one is old. */
const taken: Record<string, string> = {};
const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", String(PORT)], { cwd: new URL("..", import.meta.url), stdio: "ignore" });
const browser = await chromium.launch({ channel: "chromium" });
try {
  for (let i = 0; i < 100 && !(await fetch(`http://localhost:${PORT}`).catch(() => null)); i++) await new Promise((later) => setTimeout(later, 200));
  for (const { id, load } of CARDS) {
    const { demo } = await load();
    const page = await browser.newPage({ viewport: { width: 1800, height: 940 }, deviceScaleFactor: 1.5 });
    await page.goto(await toLink(`${cardScript(demo)}\n${LAMPS[id]}\n`, `http://localhost:${PORT}/`));
    await page.getByRole("region", { name: "Parts" }).getByRole("listitem").first().waitFor({ timeout: 90_000 });
    const film = page.locator(".film");
    if (typeof demo.card === "object") {
      await page.getByRole("button", { name: "Look through the camera" }).click();
      await film.waitFor();
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await page.getByRole("slider", { name: "Time" }).fill(String(demo.card.second));
    } else {
      await page.getByRole("region", { name: "3D view" }).focus();
      await page.keyboard.press("Home");
    }
    await page.waitForTimeout(1500);
    const clip = (await (typeof demo.card === "object" ? film : page.locator("canvas").first()).boundingBox())!;
    const shot = await page.screenshot({ clip, style: ".canvas ~ *, .film { visibility: hidden }" });
    const { size } = await sharp(shot).resize(960, 720).webp({ quality: 82 }).toFile(new URL(`../public/about/${id}.webp`, import.meta.url).pathname);
    taken[id] = createHash("sha256").update(cardScript(demo)).digest("hex").slice(0, 12);
    console.log(id, size);
    await page.close();
  }
  await writeFile(new URL("../public/about/cards.json", import.meta.url), `${JSON.stringify(taken, null, 2)}\n`);
} finally {
  await browser.close();
  server.kill();
}
