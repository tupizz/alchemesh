/**
 * One line in the log for each connection that ends: how long it was open, and how many shared its server. A
 * server is paid for as long as one is open on it, so this says what a connection costs. It names nobody.
 */
interface Server {
  id: string;
  since: number;
  open: number;
  most: number;
}
/** Next.js loads each route by itself, and all of them can be on one server. */
const shared = globalThis as { alchemeshHeld?: Server };
const server = (shared.alchemeshHeld ??= { id: crypto.randomUUID().slice(0, 8), since: Date.now(), open: 0, most: 0 });

const secondsFrom = (start: number) => Math.round((Date.now() - start) / 1000);

/** Resolves as `work` does, which lasts as long as the connection. */
export async function held(kind: "pairing" | "scene", work: Promise<void>): Promise<void> {
  const start = Date.now();
  server.most = Math.max(server.most, ++server.open);
  try {
    await work;
  } finally {
    server.open--;
    console.log(`held: ${kind} for ${secondsFrom(start)} s, server ${server.id} is ${secondsFrom(server.since)} s old with ${server.open} more, at most ${server.most} at once`);
  }
}
