/**
 * What the plan of the store has room for in a day, in UTC. When the plan changes, this file changes, and
 * `hasLargerPlan` says on which days.
 */
import type { Use } from "./budget.ts";
import { hasLargerPlan } from "./busy-days.ts";

type Room = Pick<Use, "commands" | "bytes">;

/**
 * The free plan has 500,000 commands and 10 GB in a month for everything. The count of visits can take 190,000
 * commands, and the second line of the pairings, reached every day, 198,400 and 5 GB. The rest is for the shared
 * scenes and the free messages.
 */
const FREE: Record<"new" | "all", Room> = { new: { commands: 3_500, bytes: 80_000_000 }, all: { commands: 6_400, bytes: 160_000_000 } };
/**
 * The larger plan has no limit of commands, and 50 GB in a month. This is more than a pairing uses in an hour, on two
 * servers and with pictures, so the hours are what stops a day. In the whole of January it is less than 28 GB.
 */
const AN_HOUR: Room = { commands: 3_000, bytes: 15_000_000 };

/** What all pairings together use before no `new` one starts, and before `all` stop. They have so many `hours` that day. */
export function pairingsOn(day: string, hours: number): Record<"new" | "all", Room> {
  if (!hasLargerPlan(day)) return FREE;
  const part = (of: number): Room => ({ commands: AN_HOUR.commands * hours * of, bytes: AN_HOUR.bytes * hours * of });
  return { new: part(0.75), all: part(1) };
}

/** How often one name of `src/visits/names.ts` counts, for the whole site. A script that never stops ends here. */
export const visitsOn = (day: string): number => (hasLargerPlan(day) ? 20_000 : 1_200);
