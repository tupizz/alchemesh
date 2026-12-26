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
    if (!key) return null;
    const known = localStorage.getItem(STORED_ID);
    if (known) return { provider: "anthropic", key, id: known };
    // An earlier page kept the key alone, or the page went away between the two. It is no account that anybody knows.
    const id = crypto.randomUUID();
    try {
      localStorage.setItem(STORED_ID, id);
    } catch {}
    return { provider: "anthropic", key, id };
  } catch {
    // Storage can be blocked. A key then lives as long as the tab.
    return null;
  }
}

/** `null` forgets what was kept. The name goes first and comes last, so it never stands beside another key. */
export function keep(connection: Connection | null): void {
  try {
    localStorage.removeItem(STORED_ID);
    if (!connection) return localStorage.removeItem(STORED);
    localStorage.setItem(STORED, connection.key);
    localStorage.setItem(STORED_ID, connection.id);
  } catch {}
}
