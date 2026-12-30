/** Who can answer, and who pays. All of them speak the Messages API of Anthropic. */
import type Anthropic from "@anthropic-ai/sdk";
import { persist } from "../arrival.ts";
import { GOES_ON, LIMITS as TRIAL } from "../trial/limits.ts";
import { MODELS, type ModelId, modelOf } from "./models.ts";
import { ALL_REFERENCES, type Taken, TRIAL_REFERENCES } from "./reference.ts";
import type { Size } from "./size.ts";

/** A way to ask one of the models. */
export interface Line {
  client: Anthropic;
  /** What this provider calls the model. */
  name: (model: ModelId) => string;
  /** The longest conversation that is worth sending. */
  limits: Size;
  references: Taken;
  /** What tells a server that counts messages that a request goes on with one. The others do not know it, and could refuse it. */
  goesOn?: Record<string, string>;
  /** It can say what the model works out while it thinks. */
  hasTitles?: boolean;
}

/** Under the 100,000 tokens where some prices go up, and far from what the models can read. */
const WIDE: Size = { text: 240_000, images: 20, bytes: 5_000_000 };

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
    connect: async (apiKey) => ({ client: await open({ apiKey }), name: (model) => model, limits: WIDE, references: ALL_REFERENCES, hasTitles: true }),
  },
  openrouter: {
    name: "OpenRouter",
    models: ALL,
    connect: async (authToken) => ({
      client: await open({ apiKey: null, authToken, baseURL: "https://openrouter.ai/api", fetch: withoutAnthropicHeaders }),
      name: (model) => modelOf(model).routed,
      limits: WIDE,
      references: ALL_REFERENCES,
    }),
  },
};

/** The free trial answers from this site, which chooses the model itself. */
export const trialLine = async (): Promise<Line> => ({ client: await open({ apiKey: "free-trial", baseURL: `${location.origin}/api/trial`, maxRetries: 0 }), name: (model) => model, limits: TRIAL, references: TRIAL_REFERENCES, goesOn: { [GOES_ON]: "true" } });

/** The demo answers from this page. */
export const demoLine = async (fetch: typeof globalThis.fetch): Promise<Line> => ({ client: await open({ apiKey: "demo", fetch, maxRetries: 0 }), name: (model) => model, limits: WIDE, references: ALL_REFERENCES });

/** The first scene does not wait for the client. The page gets it afterwards, so that no click waits for it either. */
export const loadClient = () => persist(() => import("@anthropic-ai/sdk"));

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
