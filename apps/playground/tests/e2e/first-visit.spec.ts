import { expect, test } from "./playground.ts";

test.use({ startsWithScript: false });

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [390, 844],
]) {
  test(`at ${width} by ${height} somebody sees every demo without a scroll, and no row of them has a hole`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const demos = page.getByRole("region", { name: "Scripted demos" });
    const cards = demos.getByRole("listitem").getByRole("button");
    await expect(cards).toHaveCount(3);
    for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 });

    const column = (await demos.boundingBox())!;
    const rows = new Map<number, { left: number; right: number }>();
    for (const card of await cards.all()) {
      const { x, y, width } = (await card.boundingBox())!;
      const row = rows.get(Math.round(y)) ?? { left: Infinity, right: -Infinity };
      rows.set(Math.round(y), { left: Math.min(row.left, x), right: Math.max(row.right, x + width) });
    }
    for (const { left, right } of rows.values()) {
      expect(left).toBeCloseTo(column.x, 0);
      expect(right).toBeCloseTo(column.x + column.width, 0);
    }
  });
}

test("the way to an own account says who will answer", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Claude or GPT" }).click();
  await expect(page.getByRole("dialog", { name: "Connect" }).getByRole("link", { name: "Continue with OpenRouter" })).toBeVisible();
});
