/**
 * The page's end of a pairing. It holds a connection to the server for as long as the pairing lasts, opens
 * what the agent sealed, and answers once: a message that comes again gets the same answer.
 */
import { dated, datedOf, offer } from "../../../../lib/pairing.mjs";
import type { Request } from "../studio/local-mcp.ts";
import { Closed, type Ended, LARGEST, type Limits, NAME } from "./limits.ts";

export interface Door {
  /** The address of the server that passes the messages on. */
  address: string;
  code: string;
  limits: Limits;
  respond: (request: Request) => Promise<object>;
  /** The code can be used from now on. */
  ready: () => void;
  /** An agent proved the code. Nobody else gets in with it. */
  met: () => void;
  /** Not called after `stop`. */
  ended: (why: Ended) => void;
}

type Session = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof offer>>["accept"]>>>["session"];

const FIRST_RETRY_MS = 250;
const LONGEST_RETRY_MS = 10_000;
/** Tries to reach the server before there is anything to lose. */
const MOST_TRIES = 4;
const NUMBER = 8;
/** A server that keeps a request can pass it on when the agent believes that nothing happened. */
const LATE_MS = 60_000;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export function openDoor({ address, code, limits, respond, ready, met, ended }: Door): { stop: () => void } {
  const started = Date.now();
  let lastSaid = started;
  let isOver = false;
  let wasReady = false;
  let isPaired = false;
  let session: Session | null = null;
  /** The connection that the server passes messages to, once it said so. */
  let seat = Promise.withResolvers<WebSocket>();
  let current: WebSocket | null = null;
  let isAlive = true;
  let tries = 0;
  let work = Promise.resolve();
  /** The last request and its answer, sealed. */
  let answered: { number: number; bytes: Uint8Array } = { number: 0, bytes: new Uint8Array() };
  const sockets = new Set<WebSocket>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const later = (name: string, ms: number, then: () => void) => {
    clearTimeout(timers.get(name));
    timers.set(name, setTimeout(then, ms));
  };

  const stop = () => {
    if (isOver) return;
    isOver = true;
    for (const timer of timers.values()) clearTimeout(timer);
    for (const socket of sockets) close(socket);
    session = null;
  };
  const end = (why: Ended) => {
    if (isOver) return;
    stop();
    ended(why);
  };
  const close = (socket: WebSocket) => {
    sockets.delete(socket);
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  };

  const door = offer(code);

  /** Where each connection asked to be. */
  const places = new WeakMap<WebSocket, string>();
  const askFor = async (socket: WebSocket) => {
    const place = session ? `s${session.name}` : `d${(await door).name}`;
    places.set(socket, place);
    socket.send(place);
  };

  const connect = async () => {
    await door;
    if (isOver) return;
    const socket = new WebSocket(address);
    socket.binaryType = "arraybuffer";
    sockets.add(socket);
    socket.onopen = () => void askFor(socket);
    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      isAlive = true;
      if (data.byteLength) work = work.then(() => hear(socket, new Uint8Array(data))).catch(() => {});
      else sits(socket);
    };
    socket.onclose = ({ code }) => {
      sockets.delete(socket);
      if (socket === current) empty();
      // Without a pairing there is nothing to wait for.
      if (code === Closed.Full && !session) return end("full");
      if (code === Closed.Spent) return end("spent");
      if (code === Closed.Share) return end("share");
      if (code === Closed.Enough && !session) return end("enough");
      if (!current && !sockets.size) again();
    };
  };
  const again = () => {
    if (!wasReady && ++tries > MOST_TRIES) return end("lost");
    const pause = Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, tries - 1), LONGEST_RETRY_MS);
    if (wasReady) tries++;
    later("again", pause * (0.5 + Math.random() / 2), connect);
  };
  const empty = () => {
    current = null;
    // The way back is a new connection already. Two at once would look like a change to the server.
    clearTimeout(timers.get("renew"));
    seat = Promise.withResolvers();
  };
  const sits = (socket: WebSocket) => {
    // The agent came while this connection was on its way to the door.
    if (session && places.get(socket) !== `s${session.name}`) return void askFor(socket);
    if (current !== socket) {
      // Whoever has an answer to send must not find the connection before.
      if (current) empty();
      current = socket;
      tries = 0;
      // The server ends the one before. A server that forgets it does not matter for long.
      later("renew", limits.renew, connect);
    }
    seat.resolve(socket);
    if (wasReady) return;
    wasReady = true;
    ready();
  };
  /** Goes back the way the question came, as long as that is there. Two connections overlap for a moment. */
  const say = async (from: WebSocket | null, id: Uint8Array, bytes: Uint8Array) => {
    const all = new Uint8Array(NAME + bytes.length);
    all.set(id);
    all.set(bytes, NAME);
    let socket = from;
    while (!isOver && socket?.readyState !== WebSocket.OPEN) {
      socket = await seat.promise;
      // It can be closing already, and its last event says so a moment later.
      if (socket.readyState !== WebSocket.OPEN) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!isOver) socket!.send(all);
  };

  const hear = async (from: WebSocket, message: Uint8Array) => {
    if (isOver) return;
    const id = message.subarray(0, NAME);
    const body = message.subarray(NAME);
    if (!session) return meet(id, body);
    if (body.length <= NUMBER) return;
    const number = Number(new DataView(body.buffer, body.byteOffset).getBigUint64(0));
    if (number === answered.number) return say(from, id, answered.bytes);
    if (!Number.isSafeInteger(number) || number < answered.number) return;
    // Fails for what the agent did not seal under this number, and then nothing happened.
    const { time, words } = datedOf(await session.open(number, body.subarray(NUMBER)));
    const request = JSON.parse(words) as Request;
    if (isOver) return;
    // The first request has no answer to take the time from, and follows the code at once.
    const isLate = Date.now() - (time || lastSaid) > LATE_MS;
    lastSaid = Date.now();
    let answer: string;
    try {
      if (isLate) throw Error("This came more than a minute late, and nothing happened. Inspect the project and try again.");
      answer = JSON.stringify(await respond(request));
      if (encoder.encode(answer).length > LARGEST - 100) throw Error("This is too large to send. Ask the person to use Download.");
    } catch (error) {
      answer = JSON.stringify({ error: (error as Error).message });
    }
    if (isOver || !session) return;
    answered = { number, bytes: await session.seal(number, dated(Date.now(), answer)) };
    return say(from, id, answered.bytes);
  };

  const meet = async (id: Uint8Array, body: Uint8Array) => {
    const accepted = await (await door).accept(JSON.parse(decoder.decode(body)));
    if (!accepted || isOver) return;
    session = accepted.session;
    isPaired = true;
    lastSaid = Date.now();
    met();
    // From here on the code is worth nothing. The agent hears so when the page is where the two go on.
    if (current) {
      const socket = current;
      empty();
      void askFor(socket);
    }
    await say(null, id, encoder.encode(JSON.stringify(accepted.answer)));
  };

  const look = () => {
    const now = Date.now();
    const [why, last] = isPaired ? (["idle", lastSaid + limits.idle] as const) : (["door", started + limits.door] as const);
    const until = Math.min(last, started + limits.longest);
    if (now >= until) return end(last <= started + limits.longest ? why : "longest");
    if (current) {
      // A dead connection does not say so.
      if (!isAlive) {
        close(current);
        empty();
        again();
      } else {
        isAlive = false;
        current.send("");
      }
    }
    later("look", Math.min(limits.ping, until - now), look);
  };
  look();
  void connect();
  return { stop };
}
