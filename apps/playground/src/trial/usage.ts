/** Passes the answer on as it arrives, and reads from it what it cost. */
import { cost, type ModelId, type Usage } from "../agent/models.ts";

/**
 * `settle` runs once, before the last event goes out, so the next request of the same person finds
 * the door open. It gets `null` when the answer ended without saying what it cost, or when the
 * person left, which `left` says also when nobody asks for the rest.
 */
export function metered(answer: ReadableStream<Uint8Array>, model: ModelId, left: AbortSignal, settle: (dollars: number | null) => Promise<void>): ReadableStream<Uint8Array> {
  const reader = answer.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let usage: Partial<Usage> = {};
  let settled: Promise<void> | null = null;
  const once = (dollars: number | null) => (settled ??= settle(dollars));
  left.addEventListener("abort", () => void once(null), { once: true });

  const read = async (chunk: Uint8Array) => {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:") || !line.includes('"message_')) continue;
      const event = JSON.parse(line.slice(5));
      usage = { ...usage, ...known(event.message?.usage), ...known(event.usage) };
      if (event.type === "message_delta") await once(isWhole(usage) ? cost(model, usage) : null);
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
        await once(null);
        controller.close();
      } catch (error) {
        await once(null);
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
