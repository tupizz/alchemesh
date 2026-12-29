import { expect, type Locator } from "@playwright/test";

/**
 * A person can read every word of this line of the panel: it has the whole width, nothing cuts it, and it
 * is on no other line. Text that is cut is still in the page, so its words alone do not tell.
 */
export async function isReadable(line: Locator): Promise<void> {
  await line.evaluate((line) => line.scrollIntoView({ block: "center" }));
  const seen = await line.evaluate((line) => {
    const [own, row, field] = [line, line.parentElement!, line.parentElement!.querySelector("input")!].map((one) => one.getBoundingClientRect());
    const range = document.createRange();
    range.selectNodeContents(line);
    const lines = [...range.getClientRects()];
    const isOnTop = (x: number, y: number) => line.contains(document.elementFromPoint(x, y));
    return {
      isWide: own.width === row.width,
      isCut: line.scrollWidth > line.clientWidth || line.scrollHeight > line.clientHeight,
      hidden: lines.filter(({ left, right, top, bottom }) => ![left + 1, (left + right) / 2, right - 1].every((x) => isOnTop(x, (top + bottom) / 2))).length,
      isUnderField: lines.every(({ top }) => top >= field.bottom),
      isInRow: own.bottom <= row.bottom + 0.5,
    };
  });
  expect(seen).toEqual({ isWide: true, isCut: false, hidden: 0, isUnderField: true, isInRow: true });
}
