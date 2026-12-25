import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Session } from "../../src/engine/session.ts";
import { expect, test } from "./playground.ts";

const FACES = [["top", "7"], ["front", "1"], ["right", "3"]] as const;
const MATERIALS = [
  { name: "walnut", color: [0.4, 0.25, 0.15], roughness: 0.55 },
  { name: "enamel", color: [0.76, 0.2, 0.12], roughness: 0.35 },
  { name: "cork", color: [0.76, 0.57, 0.39], roughness: 0.95 },
  // Black reflects the room too. In this light Cycles draws it as 44 of 255.
  { name: "black", color: [0, 0, 0], roughness: 0.5, above: 16 },
  { name: "navy", color: [0.05, 0.1, 0.3], roughness: 0.5 },
  { name: "red", color: [0.8, 0.05, 0.05], roughness: 0.5 },
];

/** The mean colour of a small square in the middle of an image. */
const middle = (page: Page, png: Uint8Array) =>
  page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const context = new OffscreenCanvas(40, 40).getContext("2d")!;
    context.drawImage(image, 20 - image.width / 2, 20 - image.height / 2);
    const { data } = context.getImageData(0, 0, 40, 40);
    return [0, 1, 2].map((channel) => data.reduce((sum, value, i) => (i % 4 === channel ? sum + value : sum), 0) / 1600);
  }, Buffer.from(png).toString("base64"));

const mean = (colors: number[][]) => [0, 1, 2].map((channel) => colors.reduce((sum, color) => sum + color[channel], 0) / colors.length);

for (const { name, color, roughness, above = 12 } of MATERIALS) {
  test(`${name} has the colour of the script, between the swatch and the engine's own render`, async ({ playground, page }) => {
    const script = `units("mm")\nblock = box(60, 60, 60) | mat("${name}", color=(${color}), roughness=${roughness})\n`;
    const engine = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
    engine.run(script);
    await playground.replaceScript(script);
    await expect(playground.partNames).toHaveText(["block"]);
    await playground.parts.getByRole("button", { name: "block", exact: true }).click();
    await page.keyboard.press("Escape");

    const [drawn, rendered]: number[][][] = [[], []];
    for (const [face, key] of FACES) {
      await playground.fit(key);
      const { x, y } = await playground.middle();
      drawn.push(await middle(page, await page.screenshot({ clip: { x: x - 30, y: y - 30, width: 60, height: 60 } })));
      rendered.push(await middle(page, engine.look(face, "", 512)));
    }
    const swatch = color.map((value) => value * 255);
    const [view, render] = [mean(drawn), mean(rendered)];
    for (const channel of [0, 1, 2]) {
      expect(view[channel], `channel ${channel} against the swatch`).toBeLessThan(swatch[channel] + above);
      expect(view[channel], `channel ${channel} against the render`).toBeGreaterThan(render[channel] - 12);
    }
  });
}
