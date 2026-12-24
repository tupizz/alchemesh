const PAIR = /"((?:[^"\\]|\\u[\da-f]{4}|\\[^u])*)"\s*:\s*"((?:[^"\\]|\\u[\da-f]{4}|\\[^u])*)/gi;

/**
 * Reads the text values of a tool input before its JSON is complete. The client library waits for
 * the end of each value, and a script has to appear while it is being written.
 */
export function arrivingText(json: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [, name, value] of json.matchAll(PAIR)) {
    try {
      values[name] = JSON.parse(`"${value}"`);
    } catch {
      // Not JSON. The complete input is checked when it ends.
    }
  }
  return values;
}
