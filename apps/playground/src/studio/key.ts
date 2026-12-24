/** The visitor's API key. It stays in this tab unless the person asks to keep it. */
const STORED = "alchemesh.anthropic-key";

let current: string | null = null;

export function readKey(): string | null {
  try {
    current ??= localStorage.getItem(STORED);
  } catch {
    // Storage can be blocked. The key then lives as long as the tab.
  }
  return current;
}

export function saveKey(key: string, keep: boolean): void {
  current = key;
  try {
    if (keep) localStorage.setItem(STORED, key);
    else localStorage.removeItem(STORED);
  } catch {}
}

export function forgetKey(): void {
  current = null;
  try {
    localStorage.removeItem(STORED);
  } catch {}
}
