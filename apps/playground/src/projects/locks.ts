/** Which page has a project. The browser gives a lock to one page at a time, and takes it back when the page is gone. */

/** The page that reloads gives its project back first, and that takes a moment. */
const HOLD_MS = 500;

export const lockOf = (id: string) => `alchemesh.project.${id}`;

/** Resolves with what gives the project back, or with `null` when another page has it. */
export function hold(id: string): Promise<(() => void) | null> {
  // An old browser has no locks. Its pages find out when they write.
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    const keep = () => new Promise<void>((release) => resolve(release));
    navigator.locks.request(lockOf(id), { signal: AbortSignal.timeout(HOLD_MS) }, keep).catch(() => resolve(null));
  });
}

/** Does the work only when no page has the project, and none can open it until the work is done. */
export async function whenFree(id: string, work: () => Promise<void>): Promise<void> {
  await navigator.locks?.request(lockOf(id), { ifAvailable: true }, async (lock) => {
    if (lock) await work();
  });
}
