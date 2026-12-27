/** Whether the script is open beside the chat. This browser keeps that for whoever opened it. */
const STORED = "alchemesh.script";

export function isScriptKeptOpen(): boolean {
  try {
    return localStorage.getItem(STORED) === "open";
  } catch {
    return false;
  }
}

export function keepScriptOpen(isOpen: boolean): void {
  try {
    if (isOpen) localStorage.setItem(STORED, "open");
    else localStorage.removeItem(STORED);
  } catch {
    // Without storage it lasts as long as the page.
  }
}
