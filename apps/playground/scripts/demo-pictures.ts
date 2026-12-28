/**
 * Takes the picture of each demo from the page, as a person sees its scene:
 * `npm run build && npm run demo-pictures`. It also writes down which script each picture shows, and
 * cuts the film of a card from the video that the page makes, which needs `ffmpeg`.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { DEMOS, FIRST, type Listed } from "../src/demo/demos.ts";
import { cardScript } from "../src/demo/steps.ts";

const PORT = 4177;
const FOLDER = new URL("../public/demos/", import.meta.url);
const only = process.argv.slice(2);

/** The parts of the video of the page, one after the other, as wide as a card and without sound. */
async function cut(page: Page, id: string, parts: [number, number][]): Promise<void> {
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("menuitem", { name: "Video" }).click();
  const arrives = page.waitForEvent("download", { timeout: 300_000 });
  await page.getByRole("button", { name: "Make video" }).click();
  const video = await (await arrives).path();
  const cuts = parts.map(([from, to], i) => `[0:v]trim=${from}:${to},setpts=PTS-STARTPTS[p${i}]`);
  const joined = `${parts.map((_, i) => `[p${i}]`).join("")}concat=n=${parts.length},crop=ih*4/3:ih,scale=720:540`;
  const file = fileURLToPath(new URL(`${id}.mp4`, FOLDER));
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", video, "-filter_complex", [...cuts, joined].join(";"), "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file]);
}

const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", String(PORT)], { cwd: new URL("..", import.meta.url), stdio: "ignore" });
const browser = await chromium.launch({ channel: "chromium" });
try {
  await mkdir(FOLDER, { recursive: true });
  for (let i = 0; i < 100 && !(await fetch(`http://localhost:${PORT}`).catch(() => null)); i++) await new Promise((later) => setTimeout(later, 200));
  const taken = JSON.parse(await readFile(new URL("pictures.json", FOLDER), "utf8").catch(() => "{}"));
  const waiting = DEMOS.filter(({ id }) => !only.length || only.includes(id));
  const take = async (demo: Listed): Promise<void> => {
    const { demo: script } = await demo.load();
    const page = await browser.newPage({ viewport: { width: 1800, height: 940 } });
    await page.goto(`http://localhost:${PORT}`);
    if (!FIRST.includes(demo)) await page.getByRole("button", { name: "More demos" }).click();
    await page.getByRole("button", { name: demo.ask }).click();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    if (script.card === "first") {
      const last = script.first.answers.at(-1)!.blocks.at(-1)!;
      await page.getByText("text" in last ? last.text : "").waitFor({ timeout: 90_000 });
      await page.getByRole("button", { name: "Stop", exact: true }).click();
    }
    await page.getByRole("button", { name: "Send" }).waitFor({ timeout: 90_000 });
    const film = page.locator(".film");
    if (typeof script.card === "object") {
      await film.waitFor();
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await page.getByRole("slider", { name: "Time" }).fill(String(script.card.second));
    } else {
      await page.getByRole("region", { name: "3D view" }).focus();
      await page.keyboard.press("Home");
    }
    await page.waitForTimeout(1000);
    const clip = typeof script.card === "object" ? (await film.boundingBox())! : (await page.locator("canvas").boundingBox())!;
    const shot = await page.screenshot({ clip, style: ".canvas ~ *, .film { visibility: hidden }" });
    // The browser that draws the page also makes the small file.
    const small = await page.evaluate(async ([png, width, height]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0))]));
      const scale = Math.min(image.width / width, image.height / height);
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const paper = canvas.getContext("2d")!;
      paper.imageSmoothingQuality = "high";
      paper.drawImage(image, (image.width - width * scale) / 2, (image.height - height * scale) / 2, width * scale, height * scale, 0, 0, width, height);
      return canvas.toDataURL("image/webp", 0.86).split(",")[1];
    }, [shot.toString("base64"), ...(demo === FIRST[0] ? [960, 720] : [480, 360])] as [string, number, number]);
    await writeFile(new URL(`${demo.id}.webp`, FOLDER), Buffer.from(small, "base64"));
    taken[demo.id] = createHash("sha256").update(cardScript(script)).digest("hex").slice(0, 12);
    console.log(`${demo.id}: ${Math.round((small.length * 0.75) / 1024)} KB`);
    if (script.clip) await film.waitFor().then(() => cut(page, demo.id, script.clip!));
    await page.close();
  };
  // Three at a time: more of them would slow each other down.
  const work = async () => {
    for (let demo = waiting.shift(); demo; demo = waiting.shift()) await take(demo);
  };
  await Promise.all([work(), work(), work()]);
  const known = Object.fromEntries(DEMOS.map(({ id }) => [id, taken[id]]));
  await writeFile(new URL("pictures.json", FOLDER), `${JSON.stringify(known, null, 2)}\n`);
} finally {
  await browser.close();
  server.kill();
}
