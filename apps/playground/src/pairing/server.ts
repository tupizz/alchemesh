/**
 * Passes sealed messages between a page and the agent of its person. It keeps none, cannot read them, and
 * says nothing about them in the log. The page holds a connection, and the agent only asks.
 *
 * A pairing starts at a door (`d`), which takes one message ever, and goes on under a name (`s`) that only
 * the two know.
 */
import { report } from "../room/server/report.ts";
import { budgetOf } from "./budget.ts";
import { MemoryStore, type RoomStore } from "../room/server/store.ts";
import type { Socket } from "../room/server/connection.ts";
import { visitor } from "../visitor.ts";
import { Closed, LARGEST, NAME, PLACES, PLACES_EACH } from "./limits.ts";

const PLACE = /^[ds][\w-]{22}$/;
/** A place lasts a little longer than a connection can. */
const LEASE_SECONDS = 330;
const CODE_SECONDS = 1200;
const SILENCE_MS = 150_000;
const ANSWER_MS = 55_000;
/** What a socket says of a connection that ended without a word. */
const BROKEN = 1006;
const OVERLAP_MS = 2_000;
const HOUR = 3600;
/** A page connects about 13 times in an hour. */
const CONNECTIONS_PER_HOUR = 60;
const ASKS = { minute: 60, hour: 600 };
/** Questions for places that do not exist, or codes that were used. Then an address has to wait. */
const MISSES = 10;
const WAIT_MS = 5 * 60_000;
/** The door and the name after it. */
const NAMES_PER_CONNECTION = 2;
const STRAYS = 4;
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

/** What only this server counts, so that somebody who asks without end does not reach the store. */
const here = new MemoryStore();

export interface Who {
  /** A code for the address, for one hour. */
  person: string;
  /** A code for the address that stays the same. It is stored while a page of this address has a place. */
  owner: string;
}

/** One connection of a page. Resolves when it is over and its place is free. */
export function hold(socket: Socket, kept: RoomStore, { person, owner }: Who): Promise<void> {
  const budget = budgetOf(kept);
  const { store } = budget;
  const done = Promise.withResolvers<void>();
  const me = newId();
  let place: string | null = null;
  let stop: (() => Promise<void>) | null = null;
  let isOver = false;
  let isMoved = false;
  let saidGoodbye = false;
  let names = 0;
  let strays = 0;
  /** The agents that wait for this page. */
  const waiting = new Set<string>();
  let work = Promise.resolve();
  let tokens = MESSAGES_PER_SECOND;
  let refilled = performance.now();
  let silence = setTimeout(() => end(Closed.Lost), SILENCE_MS);

  const leave = () => {
    if (isOver) return;
    isOver = true;
    clearTimeout(silence);
    forget();
    const tidy = async () => {
      await stop?.();
      // The next connection of the page mostly has the same questions.
      if (isMoved && waiting.size) await new Promise((resolve) => setTimeout(resolve, OVERLAP_MS));
      // Nobody waits for an answer that this connection may have lost. An empty one makes the agent ask again.
      await Promise.all([...waiting].map((id) => store.tell(answerTo(id), READY)));
      // A page that did not say goodbye is mostly back in a moment, and its place ends by itself.
      if (place && saidGoodbye) await store.release(place, owner);
    };
    done.resolve(work.then(tidy).catch(report));
  };
  const end = (why: number) => {
    if (isOver) return;
    isMoved = why === Closed.Moved;
    socket.close(why);
    leave();
  };

  const forget = budget.whenAllStop(() => end(Closed.Spent));

  const sit = async (wanted: string) => {
    if (!place && (await here.count(person, HOUR)) > CONNECTIONS_PER_HOUR) return end(Closed.Full);
    // A pairing that works goes on: it has a place, or the door that it came through.
    const stopped = place ? budget.stopped : wanted[0] === "d" ? await budget.ask() : await budget.begin();
    const isSpent = !place && stopped === "new";
    if (stopped === "all" || (isSpent && wanted[0] === "d")) return end(Closed.Spent);
    if (!place && (await store.count(`${new Date().toISOString().slice(0, 13)}:pairing:${person}`, HOUR)) > CONNECTIONS_PER_HOUR) return end(Closed.Full);
    const leased = await store.lease({ name: wanted, owner, seconds: LEASE_SECONDS, most: PLACES, each: PLACES_EACH, before: place ?? undefined, isHeld: isSpent });
    if (leased !== "kept") return end({ full: Closed.Full, enough: Closed.Enough, none: Closed.Spent }[leased]);
    const before = stop;
    place = wanted;
    stop = await store.listen(pageAt(wanted), {
      heard: (message) => {
        const id = text(message.subarray(0, NAME));
        // After a move the next connection has heard it too.
        if (isOver) return void (id !== MOVED && !isMoved && store.tell(answerTo(id), READY).catch(report));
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

  const answer = (data: Uint8Array): Promise<unknown> | undefined => {
    const id = text(data.subarray(0, NAME));
    // Only to a question that came this way, or in a moment of change to a few from the connection before.
    if (waiting.delete(id) || (/^[\w-]{22}$/.test(id) && ++strays <= STRAYS)) return store.tell(answerTo(id), data.subarray(NAME));
  };

  socket.on("message", (data, isBinary) => {
    // What the page said before it heard that this connection is over.
    if (isOver) return void (isBinary && answer(data)?.catch(report));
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
      void answer(data)?.catch(failed);
      return;
    }
    const wanted = data.length === NAME + 1 ? text(data) : "";
    if (!PLACE.test(wanted) || ++names > NAMES_PER_CONNECTION) return end(Closed.Lost);
    work = work.then(() => (isOver ? undefined : sit(wanted))).catch(failed);
  });
  socket.on("close", (code) => {
    if (!isOver) saidGoodbye = code !== BROKEN;
    leave();
  });
  socket.on("error", () => {});
  return done.promise;
}

/** Counts the misses of an address. A question counts as one until its answer is there, so many at once are no way around it. */
const misses = {
  by: new Map<string, { count: number; until: number }>(),
  /** False when this address has to wait. */
  begin(who: string): boolean {
    const now = Date.now();
    for (const [other, { until }] of this.by) if (until <= now) this.by.delete(other);
    const mine = this.by.get(who) ?? { count: 0, until: now + WAIT_MS };
    if (mine.count >= MISSES) return false;
    this.by.set(who, mine);
    if (++mine.count === MISSES) mine.until = now + WAIT_MS;
    return true;
  },
  wasNone(who: string): void {
    const mine = this.by.get(who);
    if (mine) mine.count--;
  },
};
/** Places that answered lately. A stranger at the same address does not make their agents wait. */
const working = new Map<string, number>();
const WORKING_MS = 30 * 60_000;
const BACK_MS = 2 * 60_000;

const isWorking = (place: string): boolean => {
  const now = Date.now();
  for (const [other, until] of working) if (until <= now) working.delete(other);
  return working.has(place);
};

/** The pairings reached their limit for today. */
const SPENT = 423;

const refuse = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** One message of an agent, and what the page answers. */
export async function pass(request: Request, store: RoomStore): Promise<Response> {
  // A browser always says one of these, and an agent is no web page.
  if (request.headers.has("origin") || request.headers.has("sec-fetch-site")) return refuse(403);
  const address = request.headers.get("x-real-ip");
  const who = address && visitor(address, "", "");
  if (who && ((await here.count(`${who} minute`, 60)) > ASKS.minute || (await here.count(`${who} hour`, HOUR)) > ASKS.hour)) return refuse(429);
  const body = await read(request);
  if (!body) return refuse(413);
  const place = text(body.subarray(0, NAME + 1));
  if (!PLACE.test(place) || body.length === NAME + 1) return refuse(400);
  const budget = budgetOf(store);
  if (budget.stopped === "all") return refuse(SPENT);
  if (!who || isWorking(place)) return ask(store, place, body);
  if (!misses.begin(who)) return refuse(429);
  const answer = await ask(store, place, body);
  if (answer.status !== 404 && answer.status !== 410) misses.wasNone(who);
  return answer;
}

async function ask(kept: RoomStore, place: string, body: Uint8Array): Promise<Response> {
  const budget = budgetOf(kept);
  const { store } = budget;
  const id = newId();
  const answer = Promise.withResolvers<Uint8Array | null>();
  const timer = setTimeout(() => answer.resolve(null), ANSWER_MS).unref();
  let stop: (() => Promise<void>) | undefined;
  try {
    if ((await budget.begin()) === "all") return refuse(SPENT);
    // One step in the store decides who was first.
    if (place[0] === "d" && (await store.count(`door:${place}`, CODE_SECONDS)) > 1) return refuse(410);
    stop = await store.listen(answerTo(id), { heard: answer.resolve, missed: () => answer.resolve(null) });
    if (!(await store.tell(pageAt(place), join(id, body.subarray(NAME + 1))))) {
      // Its page may be back in a moment, and until then this is no miss.
      const until = working.get(place);
      if (until) working.set(place, Math.min(until, Date.now() + BACK_MS));
      return refuse(404);
    }
    const said = await answer.promise;
    if (said?.length && place[0] === "s") working.set(place, Date.now() + WORKING_MS);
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
