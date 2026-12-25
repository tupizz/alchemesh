/** Passes the answer on as it arrives, and reads from it what it cost. */
import { cost, type ModelId, type Usage } from "../agent/models.ts";
import { Refused, report } from "./report.ts";

/**
 * `settle` runs once, before the last event goes out, so the next request of the same person finds
 * the door open. It gets `null` when the answer ended without saying what it cost, or when the
 * person left, which `left` says also when nobody asks for the rest. Nobody answered when the answer
 * ends by itself before its content, as when Claude says only then that it is overloaded.
 */
export function metered(answer: ReadableStream<Uint8Array>, model: ModelId, left: AbortSignal, settle: (dollars: number | null, isAnswered: boolean) => Promise<void>): ReadableStream<Uint8Array> {
  const reader = answer.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let event = "";
  let hasBegun = false;
  let usage: Partial<Usage> = {};
  let settled: Promise<void> | null = null;
  const once = (dollars: number | null, isAnswered = true) => (settled ??= settle(dollars, isAnswered));
  left.addEventListener("abort", () => void once(null), { once: true });

  /** The answer ended by itself, too early. */
  const broke = async (error: unknown, isCharged = true) => {
    if (!settled) report("gateway", error, "did not finish");
    await once(isCharged || hasBegun ? null : 0, hasBegun);
  };

  const read = async (chunk: Uint8Array) => {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (event.startsWith("content_block")) hasBegun = true;
      if (!line.startsWith("data:") || !/^(message_|error$)/.test(event)) continue;
      const data = JSON.parse(line.slice(5));
      const type = data.error?.type ?? "with an error";
      // As with the status of an answer, only a request that took too long may have been charged.
      if (event === "error") await broke(new Refused(type), type === "timeout_error");
      usage = { ...usage, ...known(data.message?.usage), ...known(data.usage) };
      if (event === "message_delta") await once(isWhole(usage) ? cost(model, usage) : null);
    }
  };

  const source: UnderlyingDefaultSource<Uint8Array> = {
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (value) {
          await read(value);
          controller.enqueue(value);
        }
        if (!done) return;
        await broke(new Refused("without an end"));
        controller.close();
      } catch (error) {
        await broke(error);
        controller.error(error);
      }
    },
    async cancel(reason) {
      await Promise.allSettled([reader.cancel(reason), once(null)]);
    },
  };
  // Nothing is read before someone asks for it, so an answer that nobody reads is not finished.
  return new ReadableStream(source, { highWaterMark: 0 });
}

const known = (usage: object | undefined) => Object.fromEntries(Object.entries(usage ?? {}).filter(([, tokens]) => typeof tokens === "number"));
const isWhole = (usage: Partial<Usage>): usage is Usage => usage.input_tokens !== undefined && usage.output_tokens !== undefined;
