/** One person's connection: lets them into a room, and passes on what they say while they keep to the limits. */
import * as decoding from "lib0/decoding";
import { z } from "zod";
import { roomOf } from "../key.ts";
import { Closed, DAY, type Join, Kind, LEFT, LIMITS, pack, unpack } from "../protocol.ts";
import { allowanceOf } from "../../allowance.ts";
import { hoursOf } from "./hours.ts";
import type { Hub } from "./hub.ts";
import { report } from "./report.ts";
import type { Member, Room } from "./room.ts";

/** The part of a WebSocket of the `ws` package that this needs. */
export interface Socket {
  on(event: "message", listener: (data: Uint8Array, isBinary: boolean) => void): unknown;
  on(event: "close", listener: (code: number) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  send(data: Uint8Array): void;
  close(code: number, reason?: string): void;
}

const join: z.ZodType<Join> = z.object({
  access: z.enum(["edit", "view"]),
  code: z.string().regex(/^[\w-]{22}$/),
  person: z.int().min(0).max(0xffffffff),
  secret: z.string().min(16).max(64),
  keeps: z.boolean().optional(),
  was: z.boolean().optional(),
});

const JOIN_MS = 10_000;
/** The page asks for what it missed every few seconds, and says something if only for that. */
const SILENCE_MS = 45_000;
/** A connection that drops is usually back in a moment, and nobody should see the person blink. */
const BLINK_MS = 5_000;
const LARGEST_PRESENCE = 2_000;

/**
 * Resolves when the person is gone and what they wrote is safe. Until then the server has to stay awake. `who` is a
 * code for the address on this day.
 */
export function connect(socket: Socket, hub: Hub, address: string | null, who: string | null = null): Promise<void> {
  const hours = hoursOf(hub.store);
  const closes = hours.opens(who);
  const allowance = allowanceOf(address);
  const done = Promise.withResolvers<void>();
  let room: Room | null = null;
  let isOver = false;
  let entering: Promise<void> | null = null;
  let tokens = LIMITS.messagesPerSecond;
  let refilled = performance.now();
  let silence = setTimeout(() => end(Closed.Garbled), JOIN_MS);

  const end = (why: Closed, reason?: string) => {
    socket.close(why, reason);
    leave(false);
  };
  const member: Member = { person: -1, secret: "", canEdit: false, keeps: false, hear: (message) => isOver || socket.send(message), pay: (commands, bytes) => allowance?.pay(commands, bytes) ?? true, keep: (bytes) => allowance?.keep(bytes), end };

  const enter = async (message: Uint8Array) => {
    const wanted = join.parse(JSON.parse(new TextDecoder().decode(message)));
    Object.assign(member, { person: wanted.person, secret: wanted.secret, canEdit: wanted.access === "edit", keeps: !!wanted.keeps });
    // Whoever is in stays for as long as the connection lasts, so that nobody is thrown out in the middle of a word.
    const stopped = await hours.begin(who).catch((error) => (report(error), "nothing" as const));
    if (stopped === "share") return end(Closed.Busy);
    if (stopped === "all" || (stopped === "new" && !wanted.was)) return end(Closed.Busy, DAY);
    const opened = await hub.open(await roomOf(wanted), member);
    if (!opened) return end(Closed.Missing);
    if (isOver) return hub.release(opened);
    const refused = opened.enter(member);
    if (refused) {
      end(refused);
      return hub.release(opened);
    }
    room = opened;
  };

  const leave = (blinks: boolean) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(silence);
    done.resolve(Promise.all([entering, room && goOut(room, blinks)]).then(() => {}, report).then(closes));
  };

  const goOut = (room: Room, blinks: boolean) => {
    room.exit(member);
    const forget = () => room.forget(member);
    if (blinks) setTimeout(forget, BLINK_MS).unref();
    else forget();
    return hub.release(room);
  };

  // Counted before the page says anything, and refused before anybody asks the store.
  if (allowance && (!allowance.connects() || allowance.isUsedUp)) end(Closed.Busy);

  const say = (message: Uint8Array): Closed | null => {
    const { kind, body } = unpack(message);
    if (kind === Kind.Change) return room!.change(member, body);
    if (kind === Kind.Ask) {
      member.hear(pack(Kind.Change, room!.since(body)));
      return null;
    }
    if (kind === Kind.Delete) {
      if (!member.canEdit) return Closed.ReadOnly;
      void room!.delete().catch(report);
      return null;
    }
    if (kind !== Kind.Presence || body.length > LARGEST_PRESENCE) return Closed.Garbled;
    // Everyone speaks for themselves.
    if (only(body) !== member.person) return Closed.Garbled;
    room!.move(member, body);
    return null;
  };

  socket.on("message", (data, isBinary) => {
    if (isOver) return;
    clearTimeout(silence);
    silence = setTimeout(() => end(Closed.Lost), SILENCE_MS);
    const now = performance.now();
    tokens = Math.min(LIMITS.messagesPerSecond, tokens + ((now - refilled) / 1000) * LIMITS.messagesPerSecond) - 1;
    refilled = now;
    if (tokens < 0) return end(Closed.TooFast);
    if (!entering) {
      entering = enter(data).catch((error) => {
        if (error instanceof z.ZodError || error instanceof SyntaxError) return end(Closed.Garbled);
        report(error);
        end(Closed.Lost);
      });
      return;
    }
    if (!room || !isBinary) return end(Closed.Garbled);
    let wrong: Closed | null;
    try {
      wrong = say(data);
    } catch {
      wrong = Closed.Garbled;
    }
    if (wrong) end(wrong);
  });
  socket.on("close", (code) => leave(code !== LEFT));
  socket.on("error", () => {});
  return done.promise;
}

/** The one person that a presence message is about. */
function only(update: Uint8Array): number | null {
  const decoder = decoding.createDecoder(update);
  if (decoding.readVarUint(decoder) !== 1) return null;
  const person = decoding.readVarUint(decoder);
  decoding.readVarUint(decoder);
  const state = JSON.parse(decoding.readVarString(decoder));
  return typeof state === "object" ? person : null;
}
