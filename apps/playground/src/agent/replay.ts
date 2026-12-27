/**
 * Plays written answers through the real client, as the event stream that the API sends. The
 * demo and the end-to-end tests use it, so both go through the same code as a live conversation.
 */
export type Block = { thinking: string; signature?: string } | { text: string } | { tool: string; input: Record<string, unknown> | { raw: string } };

export interface Answer {
  blocks: Block[];
  stop?: "end_turn" | "tool_use" | "max_tokens" | "refusal";
}

export interface Timed {
  wait: number;
  event: { type: string };
}

export interface Pace {
  /** Characters in one piece of text, and the milliseconds between two pieces. */
  characters: number;
  every: number;
  /** Before a block starts. */
  pause: number;
  /** After the last words of a turn, for whoever reads them. */
  rest?: number;
}

const USAGE = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };

export function* toEvents(answer: Answer, id: string, pace: Pace, usage = USAGE): Generator<Timed> {
  const message = { id: `msg_${id}`, type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, stop_sequence: null, usage };
  yield { wait: pace.pause, event: { type: "message_start", message } as Timed["event"] };
  for (const [index, block] of answer.blocks.entries()) {
    const start = (content_block: object): Timed => ({ wait: pace.pause, event: { type: "content_block_start", index, content_block } as Timed["event"] });
    const delta = (value: object, wait = pace.every): Timed => ({ wait, event: { type: "content_block_delta", index, delta: value } as Timed["event"] });
    if ("thinking" in block) {
      yield start({ type: "thinking", thinking: "", signature: "" });
      yield delta({ type: "thinking_delta", thinking: block.thinking });
      yield delta({ type: "signature_delta", signature: block.signature ?? "replayed" });
    } else if ("text" in block) {
      yield start({ type: "text", text: "" });
      for (const text of pieces(block.text, pace.characters)) yield delta({ type: "text_delta", text });
    } else {
      yield start({ type: "tool_use", id: `toolu_${id}_${index}`, name: block.tool, input: {} });
      const json = "raw" in block.input ? String(block.input.raw) : JSON.stringify(block.input);
      for (const partial_json of pieces(json, pace.characters)) yield delta({ type: "input_json_delta", partial_json });
    }
    yield { wait: 0, event: { type: "content_block_stop", index } as Timed["event"] };
  }
  const stop_reason = answer.stop ?? (answer.blocks.some((block) => "tool" in block) ? "tool_use" : "end_turn");
  yield { wait: stop_reason === "end_turn" ? (pace.rest ?? 0) : 0, event: { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage } as Timed["event"] };
  yield { wait: 0, event: { type: "message_stop" } };
}

function* pieces(text: string, size: number): Generator<string> {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}

export const toServerSentEvent = (event: { type: string }): string => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

/** The chat knows a step by its id, and one conversation can hold many replays. */
let played = 0;

/** A `fetch` that answers each request with the next answer. */
export function replay(answers: Answer[], pace: Pace): typeof fetch {
  let next = 0;
  return async (_, init) => {
    const answer = answers[next++];
    const encoder = new TextEncoder();
    const events = toEvents(answer, `replay_${++played}`, pace);
    // Pieces that a slow page did not draw in time catch up, so its answers take no longer. A pause is for the reader, and stays.
    let due = performance.now();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { value, done } = events.next();
        if (done) return controller.close();
        if (value.event.type !== "content_block_delta") due = Math.max(due, performance.now());
        due += value.wait;
        const wait = due - performance.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        if (init?.signal?.aborted) return controller.error(init.signal.reason);
        controller.enqueue(encoder.encode(toServerSentEvent(value.event)));
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
}
