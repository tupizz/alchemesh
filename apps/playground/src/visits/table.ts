/** The numbers for whoever runs the site. */
import { visitsOn } from "../store-plan.ts";
import { NAMES } from "./names.ts";

export interface Day {
  day: string;
  counts: Record<string, number>;
}

export function table(days: Day[]): string {
  const line = (first: string, cells: (string | number)[]) => first.padEnd(10) + cells.map((cell) => String(cell).padStart(12)).join("");
  return [
    line("day", [...NAMES]),
    ...days.map(({ day, counts }) => line(day, NAMES.map((name) => counts[name] ?? 0)) + (Object.values(counts).some((count) => count >= visitsOn(day)) ? "  full, so there were more" : "")),
  ].join("\n");
}
