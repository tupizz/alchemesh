/** Tells the site that something happened in this visit. See app/privacy/page.tsx for what that is. */
import type { Name } from "./names.ts";

/** Lives as long as the page, and nowhere else. */
const said = new Set<Name>();
let isCounting = false;

export function count(name: Name): void {
  if (said.has(name)) return;
  said.add(name);
  if (isCounting) send(name);
}

/** The first scene is on the screen. What happened until now had to wait for it. */
export function startCounting(): void {
  if (isCounting) return;
  isCounting = true;
  send("visit");
  said.forEach(send);
}

function send(name: Name): void {
  // The second one is not in every browser, nor in the types.
  if (navigator.doNotTrack === "1" || (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl) return;
  try {
    navigator.sendBeacon("/api/visits", name);
  } catch {
    // Some extensions take it away.
  }
}
