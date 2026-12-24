/** Who can answer, and who pays. All of them speak the Messages API of Anthropic. */
import type Anthropic from "@anthropic-ai/sdk";
import { MODELS, type ModelId, modelOf } from "./models.ts";

/** A way to ask one of the models. */
export interface Line {
  client: Anthropic;
  /** What this provider calls the model. */
  name: (model: ModelId) => string;
}

export interface Provider {
  name: string;
  models: readonly ModelId[];
  connect: (key: string) => Promise<Line>;
}

export type ProviderId = "anthropic" | "openrouter";

const ALL = MODELS.map(({ id }) => id);

export const PROVIDERS: Record<ProviderId, Provider> = {
  anthropic: {
    name: "Anthropic",
    models: ALL.filter((id) => modelOf(id).maker === "Claude"),
    connect: async (apiKey) => ({ client: await open({ apiKey }), name: (model) => model }),
  },
  openrouter: {
    name: "OpenRouter",
    models: ALL,
    connect: async (authToken) => ({
      client: await open({ apiKey: null, authToken, baseURL: "https://openrouter.ai/api", fetch: withoutAnthropicHeaders }),
      name: (model) => modelOf(model).routed,
    }),
  },
};

/** The free trial answers from this site, which chooses the model itself. */
export const trialLine = async (): Promise<Line> => ({ client: await open({ apiKey: "free-trial", baseURL: `${location.origin}/api/trial`, maxRetries: 0 }), name: (model) => model });

/** The demo answers from this page. */
export const demoLine = async (fetch: typeof globalThis.fetch): Promise<Line> => ({ client: await open({ apiKey: "demo", fetch, maxRetries: 0 }), name: (model) => model });

/** The first scene does not wait for the client. The page gets it afterwards, so that no click waits for it either. */
export const loadClient = () => import("@anthropic-ai/sdk");

async function open(options: NonNullable<ConstructorParameters<typeof Anthropic>[0]>): Promise<Anthropic> {
  const { default: Client } = await loadClient();
  // The key belongs to the person, and goes from their browser to the provider they chose.
  return new Client({ ...options, dangerouslyAllowBrowser: true });
}

/** OpenRouter refuses requests from a browser that carry these. */
const REFUSED = ["anthropic-version", "anthropic-beta", "anthropic-dangerous-direct-browser-access"];
const withoutAnthropicHeaders: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  for (const name of REFUSED) headers.delete(name);
  return fetch(input, { ...init, headers });
};
