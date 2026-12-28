import { expect, type Page, test } from "@playwright/test";

/** The points of a picture of the site, as [red, green, blue, how solid] from 0 to 255. */
const pointsOf = (page: Page, address: string) =>
  page.evaluate(async (address) => {
    const image = await createImageBitmap(await (await fetch(address)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    return { width: image.width, points: Array.from({ length: data.length / 4 }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)]) };
  }, address);

const sizeOf = (page: Page, address: string) =>
  page.evaluate(async (address) => {
    const { width, height } = await createImageBitmap(await (await fetch(address)).blob());
    return `${width}x${height}`;
  }, address);

/** What a point has of the brightness of white, as WCAG counts it. */
const light = ([red, green, blue]: number[]) =>
  [red, green, blue].map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i], 0);

for (const [path, width] of [["/", 1280], ["/about", 1440], ["/", 390], ["/about", 390]] as const)
  test(`the knot stands beside the name on ${path} at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(path);
    const mark = page.getByText("Alchemesh", { exact: true }).first().locator("img");
    await expect(mark).toBeInViewport({ ratio: 1 });
    await expect.poll(() => mark.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
    const box = (await mark.boundingBox())!;
    expect(box.width).toBe(box.height);
    const { width: across, points } = await pointsOf(page, (await mark.getAttribute("src"))!);
    const solid = (x: number, y: number) => points[Math.round(y * across) * across + Math.round(x * across)][3];
    // The ground shows in the corners and through the triangle in the middle, and the ribbon goes around it.
    for (const [x, y] of [[0.02, 0.02], [0.96, 0.02], [0.02, 0.96], [0.5, 0.6]]) expect(solid(x, y)).toBe(0);
    for (const [x, y] of [[0.5, 0.15], [0.15, 0.8], [0.9, 0.8], [0.4, 0.78]]) expect(solid(x, y)).toBe(255);
  });

for (const path of ["/", "/about", "/privacy"])
  test(`every icon and card of ${path} is there, in the size that the page says`, async ({ page }) => {
    await page.goto(path);
    const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((all) => all.map((link) => ({ href: link.getAttribute("href")!, sizes: link.getAttribute("sizes")! })));
    const manifest = await page.evaluate(async (address) => (await fetch(address)).json(), await page.locator('link[rel="manifest"]').getAttribute("href").then((href) => href!));
    expect(manifest.name).toBe("Alchemesh");
    const said = [...icons, ...manifest.icons.map(({ src, sizes }: { src: string; sizes: string }) => ({ href: src, sizes }))];
    expect(said.map(({ sizes }) => sizes).toSorted()).toEqual(["180x180", "192x192", "192x192", "48x48", "512x512", "512x512"]);
    for (const { href, sizes } of said) expect(await sizeOf(page, href), href).toBe(sizes);
    const tag = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).getAttribute("content");
    expect(await tag("twitter:card")).toBe("summary_large_image");
    expect(await tag("og:title")).toBe(await page.title());
    for (const name of ["og:image", "twitter:image"]) {
      const address = new URL((await tag(name))!);
      // A messenger asks from outside, so it needs the whole address.
      expect(address.origin).toBe("https://alchemesh.dev");
      expect(await sizeOf(page, address.pathname)).toBe("1280x640");
    }
  });

test("the icon of the tab stands out on its own ground at 16 and 32 pixels", async ({ page }) => {
  await page.goto("/privacy");
  for (const size of [16, 32]) {
    const points = await page.evaluate(async (size) => {
      // Each picture of the file, by its own size.
      const file = new DataView(await (await fetch("/favicon.ico")).arrayBuffer());
      const at = Array.from({ length: file.getUint16(4, true) }, (_, i) => 6 + 16 * i).find((at) => file.getUint8(at) === size)!;
      const picture = await createImageBitmap(new Blob([new Uint8Array(file.buffer, file.getUint32(at + 12, true), file.getUint32(at + 8, true))]));
      const context = new OffscreenCanvas(size, size).getContext("2d")!;
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, size, size);
      return Array.from({ length: size * size }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)]);
    }, size);
    const middle = points[Math.round(size * 0.6) * size + size / 2];
    const ribbon = points.filter((point) => (light(point) + 0.05) / (light(middle) + 0.05) >= 3).length / points.length;
    expect(light(middle)).toBeLessThan(0.03);
    expect(ribbon).toBeGreaterThan(0.2);
    expect(ribbon).toBeLessThan(0.6);
  }
});

test("the address of the first icon gives the new one", async ({ page }) => {
  await page.goto("/privacy");
  expect(await sizeOf(page, "/icon.svg")).toBe("192x192");
});
