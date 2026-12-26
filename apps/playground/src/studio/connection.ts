/** The key of the person, and who it belongs to. */
import type { ProviderId } from "../agent/providers.ts";

export interface Connection {
  provider: ProviderId;
  key: string;
  /** Tells this account from another one, and says nothing about its key. */
  id: string;
}

/**
 * Only a key that the person typed and asked to keep. The one from OpenRouter must not be stored.
 * It stands in one value with its account, because another tab can write between two of them.
 */
const STORED = "alchemesh.anthropic-key";

export function keptConnection(): Connection | null {
  try {
    const stored = localStorage.getItem(STORED);
    if (!stored) return null;
    // An earlier page kept the key alone, so nobody knows whose it is. To write a name here could bring back
    // a key that another tab has just taken out, so it only gets one when the person keeps a key again.
    return parse(stored) ?? { provider: "anthropic", key: stored, id: crypto.randomUUID() };
  } catch {
    // Storage can be blocked. A key then lives as long as the tab.
    return null;
  }
}

/** `null` forgets what was kept. */
export function keep(connection: Connection | null): void {
  try {
    if (connection) localStorage.setItem(STORED, JSON.stringify({ key: connection.key, id: connection.id }));
    else localStorage.removeItem(STORED);
  } catch {}
}

function parse(stored: string): Connection | null {
  try {
    const { key, id } = JSON.parse(stored) as Partial<Connection>;
    return key && id ? { provider: "anthropic", key, id } : null;
  } catch {
    return null;
  }
}
