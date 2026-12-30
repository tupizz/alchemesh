/** Finds the lines beside the page. */
import type { Lined, Question } from "./work.ts";
import { linesOf } from "./lines.ts";

self.onmessage = ({ data: { id, solid } }: MessageEvent<Question>) => {
  const lines = linesOf(solid);
  self.postMessage({ id, lines } satisfies Lined, { transfer: [lines.buffer] });
};
