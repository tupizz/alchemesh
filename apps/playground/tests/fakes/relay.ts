/**
 * The servers between a page and an agent, as the route runs them, with what a bad one could do. The page and
 * the agent are on two servers with one store, unless `isNear`: then what they say does not go through the store.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { hold, pass } from "../../src/pairing/server.ts";
import type { RoomStore } from "../../src/room/server/store.ts";
import { until } from "./people.ts";

/** `apart` is the store as the third server has it: with a connection of its own, Redis counts it as another listener. */
export async function startRelay(inner: RoomStore, apart = inner) {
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

  /** Questions of an agent that the server keeps for later. */
  let kept: [string, Uint8Array][] | null = null;
  const tell = async (room: string, message: Uint8Array): Promise<number> => {
    seen.push(message.slice());
    if (kept && room.startsWith("page:s")) return kept.push([room, message.slice()]);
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
  /** What the servers still wait for: an answer of the store, or the end of a connection that closed. */
  const open = new Set<unknown>();
  const track = <T>(work: T): T => {
    open.add(work);
    const done = () => void open.delete(work);
    Promise.resolve(work).then(done, done);
    return work;
  };
  const server = (own = inner): RoomStore => new Proxy(own, {
    get: (_, name) => {
      const value = name === "tell" ? tell : (own[name as keyof RoomStore] as (...args: never[]) => unknown).bind(own);
      return (...args: never[]) => {
        relay.asked.push(String(name));
        const said = track(value(...(args as [never, never])));
        return name === "listen" ? (said as Promise<() => Promise<void>>).then((stop) => () => track(stop())) : said;
      };
    },
  });
  const [ofPages, ofAgents, another] = [server(), server(), server(apart)];

  const http = createServer(async (request, response) => {
    const body = new ReadableStream({
      async start(to) {
        try {
          for await (const part of request) to.enqueue(new Uint8Array(part));
          to.close();
        } catch { /* The server had enough. */ }
      },
    });
    const answer = await pass(new Request(`http://x${request.url}`, { method: "POST", body, headers: request.headers as Record<string, string>, duplex: "half" } as RequestInit), relay.isNear ? ofPages : ofAgents, relay.agent());
    response.writeHead(answer.status).end(Buffer.from(await answer.arrayBuffer()));
  });
  const sockets = new WebSocketServer({ server: http });
  // The server counts people for an hour, and the next test is somebody else.
  const somebody = crypto.randomUUID();
  const relay = {
    home: "",
    live: "",
    seen,
    tricks,
    /** Who opens a page, unless its address says it after a "?". */
    person: (): string | null => somebody,
    /** Who asks as an agent. Nobody counts `null`. */
    agent: (): string | null => null,
    /** Page and agent are on one server. */
    isNear: false,
    /** The next connections of a page come to a third server. */
    isMoving: false,
    /** No page can connect. */
    isShut: false,
    /** Of the pages, of the agents, and the one where pages come while `isMoving`. */
    servers: [ofPages, ofAgents, another],
    /** What they asked of the store. */
    asked: [] as string[],
    behave: (how: "hostile" | "honest") => void (isHostile = how === "hostile"),
    silence: () => void (voice = Promise.withResolvers()),
    speak: () => voice.resolve(),
    keep: () => void (kept = []),
    passOn: async () => {
      const all = kept ?? [];
      kept = null;
      for (const [room, message] of all) await inner.tell(room, message);
    },
    /** Ends the connections of every page, as a server that stops. */
    cut: () => sockets.clients.forEach((socket) => socket.terminate()),
    connections: () => connections,
    open: () => sockets.clients.size,
    /** Until the servers did all that they had to do. What they do next needs a new message, or a timer. */
    rest: async () => {
      let quiet = 0;
      await until(() => (quiet = open.size ? 0 : quiet + 1) > 2, "the servers to have nothing left to do", 30);
    },
    stop: async () => {
      voice.resolve();
      sockets.clients.forEach((socket) => socket.terminate());
      http.closeAllConnections();
      await new Promise((resolve) => http.close(resolve));
    },
  };
  sockets.on("connection", (socket, { url }) => {
    if (relay.isShut) return socket.terminate();
    connections++;
    const held = hold(socket as never, relay.isMoving ? another : ofPages, url?.split("?")[1] ?? relay.person());
    socket.on("close", () => track(held));
  });
  const port = await new Promise<number>((resolve) => http.listen(0, "127.0.0.1", () => resolve((http.address() as AddressInfo).port)));
  relay.home = `http://127.0.0.1:${port}`;
  relay.live = `ws://127.0.0.1:${port}/`;
  return relay;
}
