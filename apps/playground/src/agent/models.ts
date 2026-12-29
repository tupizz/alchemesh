import type Anthropic from "@anthropic-ai/sdk";

/** Dollars per million tokens. */
interface Price {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

interface Model {
  id: string;
  name: string;
  /** Who answers, as the person knows them. */
  maker: "Claude" | "GPT";
  /** What the services that resell many models call it. */
  routed: string;
  price: Price;
  /** Applies to a whole request when its prompt is longer than `over` tokens. */
  long?: { over: number; price: Price };
}

/**
 * Prices read on 2026-12-24 from https://platform.claude.com/docs/en/about-claude/pricing and
 * https://openrouter.ai/api/v1/models, which agree on Claude.
 * All of them take pictures, by the same list on 2026-12-28. The chat offers them for every model, so one that does not needs a word there.
 */
export const MODELS = [
  { id: "claude-opus-5-6", name: "Opus 5.6", maker: "Claude", routed: "anthropic/claude-opus-5.6", price: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 } },
  { id: "claude-sonnet-5-6", name: "Sonnet 5.6", maker: "Claude", routed: "anthropic/claude-sonnet-5.6", price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 } },
  {
    id: "claude-haiku-5-5",
    name: "Haiku 5.5",
    maker: "Claude",
    routed: "anthropic/claude-haiku-5.5",
    price: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
    long: { over: 100_000, price: { input: 0.5, cacheWrite: 0.625, cacheRead: 0.05, output: 2.5 } },
  },
  {
    id: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    maker: "GPT",
    routed: "openai/gpt-6.3-astra",
    price: { input: 8, cacheWrite: 10, cacheRead: 0.4, output: 40 },
    long: { over: 272_000, price: { input: 16, cacheWrite: 20, cacheRead: 0.8, output: 60 } },
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    maker: "GPT",
    routed: "openai/gpt-6.2-sol",
    price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
    long: { over: 272_000, price: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 15 } },
  },
] as const satisfies readonly Model[];

export type ModelId = (typeof MODELS)[number]["id"];

export const modelOf = (id: ModelId): Model => MODELS.find((model) => model.id === id)!;

export type Usage = Pick<Anthropic.Usage, "input_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens" | "output_tokens">;

export function cost(id: ModelId, usage: Usage): number {
  const model = modelOf(id);
  const write = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const price = model.long && usage.input_tokens + write + read > model.long.over ? model.long.price : model.price;
  return (usage.input_tokens * price.input + write * price.cacheWrite + read * price.cacheRead + usage.output_tokens * price.output) / 1e6;
}
