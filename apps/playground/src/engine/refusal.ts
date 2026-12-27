/** What the engine says about a width that an edge cannot have, and the widths to try in its place. */
import type { WidthAnswer } from "./types.ts";

/** `null` when the words are about something else. */
export function refusalOf(says: readonly string[], width: number): WidthAnswer["refusal"] {
  for (const words of says) {
    if (!words.includes(`width=${width} `) && !words.includes(`width=${width}:`)) continue;
    // The faces end at that room, so a little less is the most that they take.
    const room = /(?:clamped to|next to this edge have) ([\d.]+)/.exec(words);
    if (room) return { words: `${width} does not fit here`, others: [1, 0.95, 0.8].map((share) => below(Number(room[1]) * share)) };
    const near = /does not close .*such as ([\d.]+)/.exec(words);
    if (near) return { words: `${width} leaves a gap here`, others: [below(Number(near[1])), below(width / 1.2)] };
  }
  return null;
}

/** With the two digits that a person would write. */
function below(value: number): number {
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Number((Math.floor(value / step + 1e-9) * step).toPrecision(2));
}
