/** The numbers for whoever runs the site. */
import { NAMES } from "./names.ts";
import { MOST_PER_DAY } from "./visits.ts";

export interface Day {
  day: string;
  counts: Record<string, number>;
}

export function table(days: Day[]): string {
  const line = (first: string, cells: (string | number)[]) => first.padEnd(10) + cells.map((cell) => String(cell).padStart(12)).join("");
  return [
    line("day", [...NAMES]),
    ...days.map(({ day, counts }) => line(day, NAMES.map((name) => counts[name] ?? 0)) + (Object.values(counts).some((count) => count >= MOST_PER_DAY) ? "  full, so there were more" : "")),
  ].join("\n");
}
