/** What a person opens and wants open the next time: the script beside the chat, or all the numbers of a part. */
type Kept = "script" | "numbers";
const nameOf = (what: Kept) => `alchemesh.${what}`;

export function isKeptOpen(what: Kept): boolean {
  try {
    return localStorage.getItem(nameOf(what)) === "open";
  } catch {
    return false;
  }
}

export function keepOpen(what: Kept, isOpen: boolean): void {
  try {
    if (isOpen) localStorage.setItem(nameOf(what), "open");
    else localStorage.removeItem(nameOf(what));
  } catch {
    // Without storage it lasts as long as the page.
  }
}
