/** Finds the fewer triangles beside the page. The code for it comes with the first shape that is far away. */
import { persist } from "../../arrival.ts";
import type { Answer, Question } from "./far.ts";
import { fewer } from "./fewer.ts";

const simplifier = persist(() => import("meshoptimizer/simplifier")).then(async ({ MeshoptSimplifier }) => {
  await MeshoptSimplifier.ready;
  return MeshoptSimplifier;
});

self.onmessage = async ({ data: { id, shape, error } }: MessageEvent<Question>) => {
  try {
    const few = fewer(await simplifier, shape, error);
    self.postMessage({ id, few } satisfies Answer, { transfer: few ? [few.indices.buffer] : [] });
  } catch {
    // The shape stays whole, which only takes the card longer.
    self.postMessage({ id, few: null } satisfies Answer);
  }
};
