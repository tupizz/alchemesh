/** The server between a page and an agent, as the route runs it, with what a bad one could do. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { hold, pass } from "../../src/pairing/server.ts";
import type { RoomStore } from "../../src/room/server/store.ts";

export async function startRelay(inner: RoomStore) {
  /** Every byte that this server passed on. */
  const seen: Uint8Array[] = [];
  const tricks = { dropped: 0, repeated: 0, changed: 0, old: 0 };
  let isHostile = false;
  let voice = Promise.withResolvers<void>();
  voice.resolve();
  let connections = 0;
  let before: Uint8Array | null = null;
  // The same tricks in every run.
  let seed = 7;
  const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

  const tell = async (room: string, message: Uint8Array): Promise<number> => {
    seen.push(message.slice());
    await voice.promise;
    if (!isHostile) return inner.tell(room, message);
    const old = before;
    before = message.slice();
    const what = chance();
    if (what < 0.2) return tricks.dropped++, 1;
    if (what < 0.4) return tricks.repeated++, await inner.tell(room, message), inner.tell(room, message);
    if (what < 0.6) {
      tricks.changed++;
      const other = message.slice();
      other[other.length - 1] ^= 1;
      return inner.tell(room, other);
    }
    if (what < 0.7 && old) return tricks.old++, await inner.tell(room, old), inner.tell(room, message);
    return inner.tell(room, message);
  };
  const store: RoomStore = new Proxy(inner, {
    get: (_, name) => {
      const value = name === "tell" ? tell : (inner[name as keyof RoomStore] as (...args: never[]) => unknown).bind(inner);
      return (...args: never[]) => (relay.asked.push(String(name)), value(...(args as [never, never])));
    },
  });

  const server = createServer(async (request, response) => {
    const body = new ReadableStream({
      async start(to) {
        try {
          for await (const part of request) to.enqueue(new Uint8Array(part));
          to.close();
        } catch { /* The server had enough. */ }
      },
    });
    const answer = await pass(new Request(`http://x${request.url}`, { method: "POST", body, headers: { ...(request.headers as Record<string, string>), ...(relay.address && { "x-real-ip": relay.address }) }, duplex: "half" } as RequestInit), store);
    response.writeHead(answer.status).end(Buffer.from(await answer.arrayBuffer()));
  });
  const sockets = new WebSocketServer({ server });
  // The server counts people for an hour, and the next test is somebody else.
  const somebody = crypto.randomUUID();
  const relay = {
    home: "",
    live: "",
    seen,
    tricks,
    person: () => somebody,
    /** Where every request comes from. Without one nobody counts them. */
    address: "",
    /** No page can connect. */
    isShut: false,
    /** What this server asked of the store. */
    asked: [] as string[],
    behave: (how: "hostile" | "honest") => void (isHostile = how === "hostile"),
    silence: () => void (voice = Promise.withResolvers()),
    speak: () => voice.resolve(),
    /** Ends the connections of every page, as a server that stops. */
    cut: () => sockets.clients.forEach((socket) => socket.terminate()),
    connections: () => connections,
    open: () => sockets.clients.size,
    stop: async () => {
      voice.resolve();
      sockets.clients.forEach((socket) => socket.terminate());
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  sockets.on("connection", (socket) => {
    if (relay.isShut) return socket.terminate();
    connections++;
    const person = relay.person();
    void hold(socket as never, store, { person, owner: person });
  });
  const port = await new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  relay.home = `http://127.0.0.1:${port}`;
  relay.live = `ws://127.0.0.1:${port}/`;
  return relay;
}
