/** The key of the person, and who it belongs to. */
import type { ProviderId } from "../agent/providers.ts";

export interface Connection {
  provider: ProviderId;
  key: string;
}

/** Only a key that the person typed and asked to keep. The one from OpenRouter must not be stored. */
const STORED = "alchemesh.anthropic-key";

export function keptConnection(): Connection | null {
  try {
    const key = localStorage.getItem(STORED);
    return key ? { provider: "anthropic", key } : null;
  } catch {
    // Storage can be blocked. A key then lives as long as the tab.
    return null;
  }
}

/** `null` forgets what was kept. */
export function keep(key: string | null): void {
  try {
    if (key) localStorage.setItem(STORED, key);
    else localStorage.removeItem(STORED);
  } catch {}
}
