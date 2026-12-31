/**
 * Passes sealed messages between a page and the agent of its person. It keeps none, cannot read them, and
 * says nothing about them in the log. The page holds a connection, and the agent only asks.
 *
 * A pairing starts at a door (`d`), which takes one message ever, and goes on under a name (`s`) that only
 * the two know.
 */
import { report } from "../room/server/report.ts";
import { MemoryStore, type RoomStore } from "../room/server/store.ts";
import type { Socket } from "../room/server/connection.ts";
import { visitor } from "../visitor.ts";
import { Closed, LARGEST, NAME, PLACES } from "./limits.ts";

const PLACE = /^[ds][\w-]{22}$/;
/** A place lasts a little longer than a connection can. */
const LEASE_SECONDS = 330;
const CODE_SECONDS = 1200;
const SILENCE_MS = 150_000;
const ANSWER_MS = 55_000;
const HOUR = 3600;
/** A page connects about 13 times in an hour. */
const CONNECTIONS_PER_HOUR = 60;
const ASKS_PER_MINUTE = 240;
const MESSAGES_PER_SECOND = 30;

const READY = new Uint8Array();
/** In the place of the number of an answer: another connection has this name now. */
const MOVED = "-".repeat(NAME);

const encoder = new TextEncoder();
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const join = (head: string, body: Uint8Array) => {
  const all = new Uint8Array(head.length + body.length);
  all.set(encoder.encode(head));
  all.set(body, head.length);
  return all;
};
const newId = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
const answerTo = (id: string) => `answer:${id}`;
const pageAt = (place: string) => `page:${place}`;

/** One connection of a page. Resolves when it is over and its place is free. */
export function hold(socket: Socket, store: RoomStore, person: string): Promise<void> {
  const done = Promise.withResolvers<void>();
  const me = newId();
  let place: string | null = null;
  let stop: (() => Promise<void>) | null = null;
  let isOver = false;
  /** The agents that wait for this page. */
  const waiting = new Set<string>();
  let work = Promise.resolve();
  let tokens = MESSAGES_PER_SECOND;
  let refilled = performance.now();
  let silence = setTimeout(() => end(Closed.Lost), SILENCE_MS);

  const leave = (keepsPlace: boolean) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(silence);
    const tidy = async () => {
      await stop?.();
      // Nobody waits for an answer that this connection may have lost. An empty one makes the agent ask again.
      await Promise.all([...waiting].map((id) => store.tell(answerTo(id), READY)));
      if (place && !keepsPlace) await store.release(place);
    };
    done.resolve(work.then(tidy).catch(report));
  };
  const end = (why: number) => {
    socket.close(why);
    leave(why === Closed.Moved);
  };

  const sit = async (wanted: string) => {
    if (!place && (await store.count(`${new Date().toISOString().slice(0, 13)}:pairing:${person}`, HOUR)) > CONNECTIONS_PER_HOUR) return end(Closed.Full);
    if (!(await store.lease(wanted, LEASE_SECONDS, PLACES, place ?? undefined))) return end(Closed.Full);
    const before = stop;
    place = wanted;
    stop = await store.listen(pageAt(wanted), {
      heard: (message) => {
        const id = text(message.subarray(0, NAME));
        if (isOver) return void (id !== MOVED && store.tell(answerTo(id), READY).catch(report));
        if (id !== MOVED) {
          waiting.add(id);
          socket.send(message);
        } else if (text(message.subarray(NAME)) !== me) end(Closed.Moved);
      },
      missed: () => end(Closed.Lost),
    });
    await before?.();
    // A name has one connection, so nobody gets more places than were counted.
    await store.tell(pageAt(wanted), join(MOVED, encoder.encode(me)));
    if (!isOver) socket.send(READY);
  };

  socket.on("message", (data, isBinary) => {
    if (isOver) return;
    clearTimeout(silence);
    silence = setTimeout(() => end(Closed.Lost), SILENCE_MS);
    const now = performance.now();
    tokens = Math.min(MESSAGES_PER_SECOND, tokens + ((now - refilled) / 1000) * MESSAGES_PER_SECOND) - 1;
    refilled = now;
    if (tokens < 0) return end(Closed.Lost);
    if (!data.length) return socket.send(READY);
    const failed = (error: unknown) => {
      report(error);
      end(Closed.Lost);
    };
    if (isBinary) {
      const id = text(data.subarray(0, NAME));
      waiting.delete(id);
      if (/^[\w-]{22}$/.test(id)) void store.tell(answerTo(id), data.subarray(NAME)).catch(failed);
      return;
    }
    const wanted = data.length === NAME + 1 ? text(data) : "";
    if (!PLACE.test(wanted)) return end(Closed.Lost);
    work = work.then(() => (isOver ? undefined : sit(wanted))).catch(failed);
  });
  socket.on("close", () => leave(false));
  socket.on("error", () => {});
  return done.promise;
}

/** This server alone counts here: it only has to hold back somebody who asks without end. */
const asked = new MemoryStore();

const refuse = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** One message of an agent, and what the page answers. */
export async function pass(request: Request, store: RoomStore): Promise<Response> {
  // A browser always says one of these, and an agent is no web page.
  if (request.headers.has("origin") || request.headers.has("sec-fetch-site")) return refuse(403);
  const address = request.headers.get("x-real-ip");
  if (address && (await asked.count(visitor(address, "", ""), 60)) > ASKS_PER_MINUTE) return refuse(429);
  const body = await read(request);
  if (!body) return refuse(413);
  const place = text(body.subarray(0, NAME + 1));
  if (!PLACE.test(place) || body.length === NAME + 1) return refuse(400);
  const id = newId();
  const answer = Promise.withResolvers<Uint8Array | null>();
  const timer = setTimeout(() => answer.resolve(null), ANSWER_MS).unref();
  let stop: (() => Promise<void>) | undefined;
  try {
    // One step in the store decides who was first.
    if (place[0] === "d" && (await store.count(`door:${place}`, CODE_SECONDS)) > 1) return refuse(410);
    stop = await store.listen(answerTo(id), { heard: answer.resolve, missed: () => answer.resolve(null) });
    if (!(await store.tell(pageAt(place), join(id, body.subarray(NAME + 1))))) return refuse(404);
    const said = await answer.promise;
    return said ? new Response(said as Uint8Array<ArrayBuffer>, { headers: { "cache-control": "no-store", "content-type": "application/octet-stream" } }) : refuse(504);
  } catch (error) {
    report(error);
    return refuse(503);
  } finally {
    clearTimeout(timer);
    void stop?.().catch(report);
  }
}

/** The bytes of the request, or `null` when there are too many. */
async function read(request: Request): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const part of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    length += part.length;
    if (length > LARGEST) return null;
    parts.push(part);
  }
  return new Uint8Array(Buffer.concat(parts));
}
