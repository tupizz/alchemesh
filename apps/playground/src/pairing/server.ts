/**
 * Passes sealed messages between a page and the agent of its person. It keeps none, cannot read them, and
 * says nothing about them in the log. The page holds a connection, and the agent only asks.
 *
 * A pairing starts at a door (`d`), which takes one message ever, and goes on under a name (`s`) that only
 * the two know.
 */
import { Counters, here } from "../allowance.ts";
import { report } from "../room/server/report.ts";
import { budgetOf } from "./budget.ts";
import type { RoomStore } from "../room/server/store.ts";
import type { Socket } from "../room/server/connection.ts";
import { Closed, LARGEST_QUESTION, LIMITS, NAME, PLACES, PLACES_EACH } from "./limits.ts";

const PLACE = /^[ds][\w-]{22}$/;
/** A place lasts a little longer than a connection can. */
const LEASE_SECONDS = 330;
const CODE_SECONDS = 1200;
const SILENCE_MS = 150_000;
/** A connection asks for its place at once. */
const PLACELESS_MS = 10_000;
/** And quicker when its address opened too many. */
const HURRY_MS = 2_000;
const ANSWER_MS = 55_000;
/** A page connects when the person takes its code, and a fast agent can be here before it. */
const COMES_MS = 5_000;
/** What a socket says of a connection that ended without a word. */
const BROKEN = 1006;
const OVERLAP_MS = 2_000;
const HOUR = 3600;
const DAY = 86_400;
/** A page that is away for longer ends its pairing by itself. */
const OVER_SECONDS = LIMITS.idle / 1000;
/** A page connects about 13 times in an hour. This is for an address, and for each name of a place. */
const CONNECTIONS_PER_HOUR = 60;
const ASKS = { minute: 60, hour: 600 };
/** For everything that works at one address: three places that ask as much as they may. */
const TOGETHER = { calls: 1_800, bytes: 200_000_000 };
/** Questions for places that do not exist, or codes that were used. Then an address has to wait. */
const MISSES = 10;
const WAIT_MS = 5 * 60_000;
/** The door and the name after it. */
const NAMES_PER_CONNECTION = 2;
/** The answer to an agent that just came, when its page changed the server meanwhile. A larger one is asked for again. */
const STRAY_BYTES = 1_000;
const MESSAGES_PER_SECOND = 30;

const READY = new Uint8Array();
/** In the place of the number of an answer: another connection has this name now, or its agent reached a limit. */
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
const overAt = (place: string) => `over:${place}`;

interface Asking {
  heard: (said: Uint8Array | null) => void;
  /** From here on also takes an answer that comes by another server. */
  listen: () => Promise<void>;
}
/** A place on this server. The page changes its connection, and the place stays with what is still open. */
interface Seat {
  me: string;
  /** The agents that wait for this page. */
  waiting: Set<string>;
  holder: Holder;
  isOver: boolean;
  /** It went to a connection on another server. */
  isMoved: boolean;
  /** Resolves when other servers reach it, to the way to end that. */
  listening: Promise<() => Promise<void>>;
}
interface Holder {
  send: (message: Uint8Array) => void;
  end: (why: number) => void;
}
/** What is connected to this server. A question and its page mostly meet here, and then they need no store. */
interface Near {
  pages: Map<string, Seat>;
  asking: Map<string, Asking>;
  /** The places whose pairing a limit ended, and how many of them this server never saw at work. */
  over: Counters;
}
const servers = new WeakMap<RoomStore, Near>();
function nearOf(store: RoomStore): Near {
  const near = servers.get(store) ?? { pages: new Map(), asking: new Map(), over: new Counters() };
  servers.set(store, near);
  return near;
}

/** Places that answered lately. A stranger at the same address does not make them wait. */
const working = new Map<string, number>();
const WORKING_MS = 30 * 60_000;
const BACK_MS = 2 * 60_000;

const isWorking = (place: string): boolean => {
  const now = Date.now();
  for (const [other, until] of working) if (until <= now) working.delete(other);
  return working.has(place);
};

/**
 * One connection of a page. Resolves when it is over and its place is free. `who` is a code for its address on
 * this day, or `null` when nobody knows the address.
 */
export function hold(socket: Socket, kept: RoomStore, who: string | null): Promise<void> {
  const budget = budgetOf(kept);
  const store = budget.for(who);
  const closes = budget.opens(who);
  const { pages, asking } = nearOf(kept);
  const owner = who ?? "unknown";
  const done = Promise.withResolvers<void>();
  let place: string | null = null;
  let seat: Seat | null = null;
  let isOver = false;
  let isMoved = false;
  /** Resolves when an agent that asks another server hears why a limit ended this. */
  let noted: Promise<unknown> = Promise.resolve();
  let saidGoodbye = false;
  let names = 0;
  /** Until when it may bring one small answer to a question that came to another server. */
  let strayUntil = 0;
  let work = Promise.resolve();
  let tokens = MESSAGES_PER_SECOND;
  let refilled = performance.now();
  let silence = setTimeout(() => end(Closed.Lost), SILENCE_MS);
  // Counted when it opens. After too many, only a place that works gets in.
  const isMany = who !== null && here.add(`${who} pages`, HOUR) > CONNECTIONS_PER_HOUR;
  const placeless = setTimeout(() => place || end(isMany ? Closed.Full : Closed.Lost), isMany ? HURRY_MS : PLACELESS_MS);

  const reply = async (id: string, said: Uint8Array): Promise<void> => {
    const near = asking.get(id);
    if (near) near.heard(said);
    else await store.tell(answerTo(id), said);
  };
  const heard = (at: Seat, message: Uint8Array) => {
    const id = text(message.subarray(0, NAME));
    // After a move the next connection has heard it too.
    if (at.isOver) return void (id !== MOVED && !at.isMoved && reply(id, READY).catch(report));
    if (id !== MOVED) {
      at.waiting.add(id);
      at.holder.send(message);
      return;
    }
    const said = text(message.subarray(NAME));
    if (isLimit(said)) {
      at.holder.end(ENDS[said]);
      // Then this server knows it too, and ends all that it has.
      if (said === "all") budget.hear(who).catch(report);
    } else if (said !== at.me) at.holder.end(Closed.Moved);
  };
  /** Nobody finds this place here any more. */
  const close = async (at: Seat, name: string, isMoved = false) => {
    if (at.isOver) return;
    [at.isOver, at.isMoved] = [true, isMoved];
    if (pages.get(name) === at) pages.delete(name);
    await at.listening.then((stop) => stop(), () => {});
  };

  const leave = () => {
    if (isOver) return;
    isOver = true;
    clearTimeout(silence);
    clearTimeout(placeless);
    forget();
    // The next connection on this server has all of it.
    const isMine = () => seat?.holder === me;
    if (isMine()) void close(seat!, place!, isMoved);
    const tidy = async () => {
      await noted;
      if (!isMine()) return;
      const { waiting, listening } = seat!;
      await close(seat!, place!, isMoved);
      await listening.catch(() => {});
      // The next connection of the page brings the answers that are missing, maybe to another server.
      if (isMoved && waiting.size) {
        await Promise.all([...waiting].map((id) => asking.get(id)?.listen()));
        await new Promise((resolve) => setTimeout(resolve, OVERLAP_MS));
      }
      // Nobody waits for an answer that this connection may have lost. An empty one makes the agent ask again.
      await Promise.all([...waiting].map((id) => reply(id, READY)));
      // A page that did not say goodbye is mostly back in a moment, and its place ends by itself.
      if (saidGoodbye) await store.release(place!, owner);
    };
    done.resolve(work.then(tidy).catch(report).then(closes));
  };
  const end = (why: number) => {
    if (isOver) return;
    isMoved = why === Closed.Moved;
    socket.close(why);
    leave();
  };
  /** A limit ends the pairing, and its agent hears the same when it asks. */
  const endFor = (why: Limit, at = place) => {
    if (isOver) return;
    end(ENDS[why]);
    if (at) noted = note(kept, at, why, who);
  };
  const me: Holder = { send: (message) => socket.send(message), end };

  const forget = budget.whenStopped(who, (why) => endFor(why));

  const sit = async (wanted: string) => {
    if (wanted === place) return socket.send(READY);
    const over = overOf(kept, wanted);
    if (over) return end(ENDS[over]);
    // A pairing that works goes on: it has a place, or the door that it came through.
    const stopped = place ? budget.stopped(who) : wanted[0] === "d" ? await budget.ask(who) : await budget.begin(who);
    const isSpent = !place && stopped === "new";
    if (isLimit(stopped)) return endFor(stopped, wanted);
    if (isSpent && wanted[0] === "d") return end(Closed.Spent);
    const leased = await store.lease({ name: wanted, owner, seconds: LEASE_SECONDS, most: PLACES, each: PLACES_EACH, before: place ?? undefined, isHeld: isSpent });
    if (leased === "none") return endFor("all", wanted);
    if (leased !== "kept" && leased !== "again") return end({ full: Closed.Full, enough: Closed.Enough }[leased]);
    if (isOver) return void (saidGoodbye && !pages.has(wanted) && (await store.release(wanted, owner)));
    const [before, wasAt] = [seat, place];
    const mine = pages.get(wanted);
    if (mine) {
      const last = mine.holder;
      mine.holder = me;
      last.end(Closed.Moved);
    }
    const at: Seat = mine ?? { me: newId(), waiting: new Set(), holder: me, isOver: false, isMoved: false, listening: Promise.resolve(async () => {}) };
    if (!mine) {
      at.listening = store.listen(pageAt(wanted), { heard: (message) => heard(at, message), missed: () => at.holder.end(Closed.Lost) });
      at.listening.catch(() => {});
      pages.set(wanted, at);
      strayUntil = performance.now() + OVERLAP_MS;
    }
    [seat, place] = [at, wanted];
    if (before && wasAt) {
      for (const id of before.waiting) at.waiting.add(id);
      await close(before, wasAt);
    }
    await at.listening;
    // A name has one connection, so nobody gets more places than were counted.
    const others = mine || isOver ? 1 : (await store.tell(pageAt(wanted), join(MOVED, encoder.encode(at.me)))) - 1;
    // Nobody had this name a moment ago, so the page was away, and a limit may have ended its pairing meanwhile.
    const missed = before || others > 0 ? overOf(kept, wanted) : await askOver(kept, wanted, who);
    if (missed) return end(ENDS[missed]);
    if (!isOver) socket.send(READY);
  };

  const answer = (data: Uint8Array): Promise<unknown> | undefined => {
    const id = text(data.subarray(0, NAME));
    const said = data.subarray(NAME);
    const isAsked = seat?.waiting.delete(id);
    if (isAsked && place?.[0] === "s") working.set(place, Date.now() + WORKING_MS);
    // Whoever asked is here, or this came to the page by another server a moment ago.
    if (isAsked || asking.has(id)) return reply(id, said);
    if (isOver || performance.now() > strayUntil || said.length > STRAY_BYTES || !/^[\w-]{22}$/.test(id)) return;
    strayUntil = 0;
    return reply(id, said);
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
      if (!place) return end(Closed.Lost);
      void answer(data)?.catch(failed);
      return;
    }
    const wanted = data.length === NAME + 1 ? text(data) : "";
    if (!PLACE.test(wanted) || ++names > NAMES_PER_CONNECTION) return end(Closed.Lost);
    // Also for one that works: each of its connections costs the store something.
    if (here.add(`${wanted} pages`, HOUR) > CONNECTIONS_PER_HOUR) return end(Closed.Full);
    if (isMany && !place && !isWorking(wanted) && !pages.has(wanted)) return end(Closed.Full);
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
/** The pairings reached their limit for today, or those of this address. What an agent hears, and what its page hears. */
const SPENT = { all: 423, share: 424 };
const ENDS = { all: Closed.Spent, share: Closed.Share };
type Limit = keyof typeof SPENT;
const isLimit = (word: string): word is Limit => word === "all" || word === "share";

/** The limit that ended the pairing at this place, as far as this server knows. */
const overOf = (kept: RoomStore, place: string): Limit | null => (Object.keys(SPENT) as Limit[]).find((why) => nearOf(kept).over.get(`${place} ${why}`)) ?? null;

/** The same with what the other servers noted. */
async function askOver(kept: RoomStore, place: string, who: string | null): Promise<Limit | null> {
  const known = overOf(kept, place);
  if (known || place[0] !== "s") return known;
  const word = await budgetOf(kept).for(who).noted(overAt(place));
  if (!word || !isLimit(word)) return null;
  nearOf(kept).over.add(`${place} ${word}`, OVER_SECONDS);
  return word;
}

/**
 * Remembers that a limit ended the pairing at this place, for the page or the agent that comes later, maybe to
 * another server. False when that is known, or when it may be a name that nobody has: this server never saw it
 * at work, and there were too many of those today.
 */
async function note(kept: RoomStore, place: string, why: Limit, who: string | null): Promise<boolean> {
  const { over } = nearOf(kept);
  if (place[0] !== "s" || overOf(kept, place)) return false;
  if (!isWorking(place) && (!who || over.add(who, DAY) > PLACES_EACH || over.add("everybody", DAY) > PLACES)) return false;
  over.add(`${place} ${why}`, OVER_SECONDS);
  await budgetOf(kept).for(who).note(overAt(place), why, OVER_SECONDS).catch(report);
  return true;
}

/** The page of this agent may be on a server that does not know of the limit yet, or away. It hears it once. */
async function stopFor(kept: RoomStore, place: string, why: Limit, who: string | null): Promise<Response> {
  if (await note(kept, place, why, who)) {
    const page = nearOf(kept).pages.get(place);
    if (page) page.holder.end(ENDS[why]);
    else await budgetOf(kept).for(who).tell(pageAt(place), join(MOVED, encoder.encode(why))).catch(report);
  }
  return refuse(SPENT[why]);
}

const refuse = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** One message of an agent, and what the page answers. `who` is as for `hold`. */
export async function pass(request: Request, store: RoomStore, who: string | null): Promise<Response> {
  // A browser always says one of these, and an agent is no web page.
  if (request.headers.has("origin") || request.headers.has("sec-fetch-site")) return refuse(403);
  const body = await read(request);
  if (!body) return refuse(413);
  const place = text(body.subarray(0, NAME + 1));
  if (!PLACE.test(place) || body.length === NAME + 1) return refuse(400);
  const over = overOf(store, place);
  if (over) return refuse(SPENT[over]);
  // One that works is counted by its own name, so a stranger at the same address cannot stop it.
  const works = isWorking(place) || nearOf(store).pages.has(place);
  const counted = works ? place : who;
  if (counted && (here.add(`${counted} asks 60`, 60) > ASKS.minute || here.add(`${counted} asks 3600`, HOUR) > ASKS.hour)) return refuse(429);
  const stopped = budgetOf(store).stopped(who);
  if (isLimit(stopped)) return stopFor(store, place, stopped, who);
  if (!who) return ask(store, place, body, who);
  if (works) {
    if (here.add(`${who} calls`, HOUR) > TOGETHER.calls || here.get(`${who} bytes`) >= TOGETHER.bytes) return refuse(429);
    const answer = await ask(store, place, body, who);
    here.add(`${who} bytes`, HOUR, body.length + Number(answer.headers.get("content-length") ?? 0));
    return answer;
  }
  if (!misses.begin(who)) return refuse(429);
  const answer = await ask(store, place, body, who);
  if (answer.status !== 404 && answer.status !== 410) misses.wasNone(who);
  return answer;
}

async function ask(kept: RoomStore, place: string, body: Uint8Array, who: string | null): Promise<Response> {
  const budget = budgetOf(kept);
  const store = budget.for(who);
  const closes = budget.opens(who);
  const { pages, asking } = nearOf(kept);
  const id = newId();
  const answer = Promise.withResolvers<Uint8Array | null>();
  const timer = setTimeout(() => answer.resolve(null), ANSWER_MS).unref();
  let stop: (() => Promise<void>) | undefined;
  try {
    const stopped = await budget.begin(who);
    if (isLimit(stopped)) return stopFor(kept, place, stopped, who);
    // One step in the store decides who was first.
    if (place[0] === "d" && (await store.count(`door:${place}`, CODE_SECONDS)) > 1) return refuse(410);
    const listen = async () => void (stop ??= await store.listen(answerTo(id), { heard: answer.resolve, missed: () => answer.resolve(null) }));
    asking.set(id, { heard: answer.resolve, listen });
    const question = join(id, body.subarray(NAME + 1));
    /** Whether the page got it. */
    const give = async () => {
      const page = pages.get(place);
      if (!page) return await listen(), (await store.tell(pageAt(place), question)) > 0;
      page.waiting.add(id);
      page.holder.send(question);
      return true;
    };
    /** The same for a page that comes in a moment: it says so to everybody who listens to its place. */
    const giveLate = async () => {
      const came = Promise.withResolvers<boolean>();
      const wait = setTimeout(() => came.resolve(false), COMES_MS);
      const stopWaiting = await store.listen(pageAt(place), { heard: (message) => text(message.subarray(0, NAME)) === MOVED && came.resolve(true), missed: () => came.resolve(false) });
      try {
        // It may have come just before this listened, and then it answers.
        await give();
        const isHere = await Promise.race([came.promise, answer.promise.then(() => null)]);
        return isHere ? await give() : isHere === null;
      } finally {
        clearTimeout(wait);
        void stopWaiting().catch(report);
      }
    };
    if (!(await give()) && !(place[0] === "d" && (await giveLate()))) {
      const over = await askOver(kept, place, who);
      if (over) return refuse(SPENT[over]);
      // Its page may be back in a moment, and until then this is no miss.
      const until = working.get(place);
      if (until) working.set(place, Math.min(until, Date.now() + BACK_MS));
      return refuse(404);
    }
    const said = await answer.promise;
    if (said?.length && place[0] === "s") working.set(place, Date.now() + WORKING_MS);
    return said ? new Response(said as Uint8Array<ArrayBuffer>, { headers: { "cache-control": "no-store", "content-type": "application/octet-stream", "content-length": `${said.length}` } }) : refuse(504);
  } catch (error) {
    report(error);
    return refuse(503);
  } finally {
    clearTimeout(timer);
    asking.delete(id);
    void stop?.().catch(report);
    closes();
  }
}

/** The bytes of the request, or `null` when there are too many. */
async function read(request: Request): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const part of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    length += part.length;
    if (length > LARGEST_QUESTION) return null;
    parts.push(part);
  }
  return new Uint8Array(Buffer.concat(parts));
}
