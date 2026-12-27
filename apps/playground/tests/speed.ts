/**
 * From the text to the pixels: a scene of 300 parts and 500,000 triangles, and one number that changes.
 *
 *   npm run build -w apps/playground && npm run speed -w apps/playground
 *
 * It listens to the messages between the page and its engine, so it also measures an older page.
 * The page waits 90 ms after a key before it runs the script. That is not counted.
 */
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";

const PORT = "4284";
const EDITS = 9;
/** Longer than a run, so that one edit does not wait for another. */
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 1500);

/** The first and the last number are on short lines, because the End key stops where a long line wraps. */
function script(): string {
  const parts = Array.from({ length: 300 }, (_, i) => {
    const r = (1 + i * 0.001).toFixed(3);
    const shape = [
      `box(3, 2, ${r}) | cut(cyl(0.4, 4, segs=64), at=[(-1, 0, 0), (1, 0, 0)]) | bevel(vertical, 0.2, segs=6) | mat("steel", color=(0.6, 0.6, 0.7), metallic=1)`,
      `sphere(${r}, segs=48) | cut(box(4, 4, 2, at=(0, 0, -1.2))) | mat("clay", color=(0.7, 0.3, 0.2))`,
      `cyl(${r}, 2, segs=96) | cut(cyl(0.6, 3, segs=96)) | bevel(top_rim, 0.08, segs=4)`,
      `box(2, 2, ${r}) | subsurf(4) | mat("rubber", color=(0.1, 0.1, 0.1))`,
    ][i % 4];
    return `p${i} = ${shape} | move(${(i % 20) * 5}, ${Math.floor(i / 20) * 5}, ${i ? 0 : "z"})`;
  });
  return ["z = 0", ...parts].join("\n").replace(/ \| (move\([^|]*)$/, "\n  | $1");
}

interface Run {
  engine: number;
  answer: number;
  pixels: number;
  meshes: number;
  ok: boolean;
}

/** Runs in the page, before its own code. */
function listen(): void {
  const runs: Run[] = ((globalThis as unknown as { runs: Run[] }).runs = []);
  const started = new Map<number, number>();
  const Original = Worker;
  globalThis.Worker = class extends Original {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener("message", ({ data }) => {
        const start = started.get(data.id);
        if (start === undefined) return;
        const answered = performance.now();
        // The page puts the scene in the view and asks for a frame. This one comes right after it.
        setTimeout(() =>
          requestAnimationFrame(() => {
            const gl = document.querySelector("canvas")!.getContext("webgl2")!;
            // Waits for the graphics card.
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
            const { ok, ms = 0, geometries = [] } = data.value;
            runs.push({ ok, engine: ms, answer: answered - start, pixels: performance.now() - start, meshes: geometries.length });
          }),
        );
      });
    }
    override postMessage(message: { id: number; request?: { kind: string } }, ...rest: []): void {
      if (message.request?.kind === "run") started.set(message.id, performance.now());
      super.postMessage(message, ...rest);
    }
  };
}

const server = spawn(process.execPath, ["scripts/serve.mjs", "-p", PORT], { stdio: "ignore" });
const browser = await chromium.launch({ channel: "chromium" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(listen);
  while (!(await fetch(`http://localhost:${PORT}/`).catch(() => null))) await page.waitForTimeout(200);
  await page.goto(`http://localhost:${PORT}/`);
  await page.getByRole("region", { name: "Parts" }).getByRole("listitem").first().waitFor();
  const runs = () => page.evaluate(() => (globalThis as unknown as { runs: Run[] }).runs);
  const next = async (act: () => Promise<void>): Promise<Run> => {
    const { length } = await runs();
    await act();
    await page.waitForFunction((n) => (globalThis as unknown as { runs: Run[] }).runs.length > n, length, { timeout: 60_000 });
    await page.waitForTimeout(PAUSE_MS);
    return (await runs())[length];
  };
  await page.getByRole("button", { name: "Script", exact: true }).click();
  const text = page.getByRole("region", { name: "Script", exact: true }).getByRole("textbox");
  await text.click();
  await page.keyboard.press("ControlOrMeta+A");
  const first = await next(() => page.keyboard.insertText(script()));
  console.log(`first run: ${first.pixels.toFixed(0)} ms, of which the engine ${first.engine.toFixed(0)} ms, ${first.meshes} new meshes`);

  for (const [name, start] of [["first part", "Home"], ["last part", "End"]] as const) {
    await text.click();
    await page.keyboard.press(`ControlOrMeta+${start}`);
    await page.keyboard.press("End");
    if (name === "last part") await page.keyboard.press("ArrowLeft");
    await next(() => page.keyboard.type("."));
    const edits: Run[] = [];
    for (let i = 1; i <= EDITS; i++) edits.push(await next(() => page.keyboard.type(String(i))));
    const middle = (pick: (run: Run) => number) => edits.map(pick).sort((a, b) => a - b)[EDITS >> 1].toFixed(0);
    if (edits.some(({ ok }) => !ok)) throw new Error("a script with an error was measured");
    console.log(
      `${name}: ${middle((run) => run.pixels)} ms to the pixels, the slowest ${Math.max(...edits.map((run) => run.pixels)).toFixed(0)} ms. ` +
        `The engine: ${middle((run) => run.engine)} ms, ${middle((run) => run.meshes)} new mesh`,
    );
  }
} finally {
  await browser.close();
  server.kill();
}
