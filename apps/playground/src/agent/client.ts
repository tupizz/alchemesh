import type Anthropic from "@anthropic-ai/sdk";

/** Loaded on the first message, because a visitor without a key never needs it. */
export async function connect(apiKey: string, fetch?: typeof globalThis.fetch): Promise<Anthropic> {
  const { default: Client } = await import("@anthropic-ai/sdk");
  // The key belongs to the person who typed it, and goes from their browser to Anthropic.
  return new Client({ apiKey, dangerouslyAllowBrowser: true, ...(fetch && { fetch, maxRetries: 0 }) });
}

/** The free trial answers like Anthropic does, from this site. */
export async function connectToTrial(): Promise<Anthropic> {
  const { default: Client } = await import("@anthropic-ai/sdk");
  return new Client({ apiKey: "free-trial", baseURL: `${location.origin}/api/trial`, dangerouslyAllowBrowser: true, maxRetries: 0 });
}
