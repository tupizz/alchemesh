import type Anthropic from "@anthropic-ai/sdk";

/** Dollars per million tokens: https://platform.claude.com/docs/en/about-claude/pricing, 2026-12-24. */
interface Price {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

interface Model {
  id: string;
  name: string;
  price: Price;
  /** Applies to a whole request when its prompt is longer than `over` tokens. */
  long?: { over: number; price: Price };
}

export const MODELS = [
  { id: "claude-opus-5-6", name: "Opus 5.6", price: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 } },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 } },
  {
    id: "claude-haiku-5-5",
    name: "Haiku 5.5",
    price: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
    long: { over: 100_000, price: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 } },
  },
] as const satisfies readonly Model[];

export type ModelId = (typeof MODELS)[number]["id"];

export function cost(id: ModelId, usage: Anthropic.Usage): number {
  const model: Model = MODELS.find((candidate) => candidate.id === id)!;
  const write = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const price = model.long && usage.input_tokens + write + read > model.long.over ? model.long.price : model.price;
  return (usage.input_tokens * price.input + write * price.cacheWrite + read * price.cacheRead + usage.output_tokens * price.output) / 1e6;
}
