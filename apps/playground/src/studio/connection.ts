/** The key of the person, and who it belongs to. */
import type { ProviderId } from "../agent/providers.ts";

export interface Connection {
  provider: ProviderId;
  key: string;
  /** Tells this account from another one, and says nothing about its key. */
  id: string;
}

/** Only a key that the person typed and asked to keep. The one from OpenRouter must not be stored. */
const STORED = "alchemesh.anthropic-key";
const STORED_ID = "alchemesh.anthropic-account";

export function keptConnection(): Connection | null {
  try {
    const key = localStorage.getItem(STORED);
    // An earlier page kept the key alone.
    return key ? { provider: "anthropic", key, id: localStorage.getItem(STORED_ID) ?? "anthropic" } : null;
  } catch {
    // Storage can be blocked. A key then lives as long as the tab.
    return null;
  }
}

/** `null` forgets what was kept. */
export function keep(connection: Connection | null): void {
  try {
    if (connection) {
      localStorage.setItem(STORED, connection.key);
      localStorage.setItem(STORED_ID, connection.id);
    } else for (const name of [STORED, STORED_ID]) localStorage.removeItem(name);
  } catch {}
}
