/** The rooms of this site: what the routes in `app/api/rooms` answer. */
import { z } from "zod";
import { allowanceOf, everyone } from "../../allowance.ts";
import { visitor, visitorToday } from "../../visitor.ts";
import { newKey, roomOf } from "../key.ts";
import { FULL_DAY, LIMITS } from "../protocol.ts";
import { firstState } from "../script.ts";
import { hoursOf } from "./hours.ts";
import { Hub } from "./hub.ts";
import { RedisStore } from "./redis-store.ts";
import { report } from "./report.ts";
import { MemoryStore, type RoomStore } from "./store.ts";

export interface RoomsEnv {
  /** Any Redis. Vercel calls it `KV_URL`. */
  REDIS_URL?: string;
  KV_URL?: string;
  /** Production and previews share the store, and never a room. */
  VERCEL_ENV?: string;
  /** `memory` keeps the rooms in this server. Only right when there is one. */
  ROOMS?: string;
}

const HOUR = 3600;
const NEW_ROOMS = { perPerson: 30, all: 600 };
/** Redis commands of a new room, by the bill of Upstash: two counters and the room. */
const MAKE = 19;

const addressOf = (env: RoomsEnv) => env.REDIS_URL ?? env.KV_URL;

/** `null` when this site has nowhere to keep rooms. */
export function storeFor(env: RoomsEnv): RoomStore | null {
  const url = addressOf(env);
  if (url) return new RedisStore(url, env.VERCEL_ENV ?? "local");
  return env.ROOMS === "memory" ? new MemoryStore() : null;
}

/** Next.js loads each route by itself, and all of them must meet in the same rooms. */
const shared = globalThis as { alchemeshRooms?: Hub | null };

export function hub(): Hub | null {
  if (shared.alchemeshRooms === undefined) {
    const store = storeFor(process.env as RoomsEnv);
    shared.alchemeshRooms = store && new Hub(store);
  }
  return shared.alchemeshRooms;
}

const wanted = z.object({ script: z.string().max(LIMITS.script) });

/** Makes a room that starts with this script, and answers with the code to edit it. */
export async function createRoom(request: Request, store: RoomStore | null, env = process.env as RoomsEnv): Promise<Response> {
  if (!store) return refuse(404, "This site has no shared scenes.");
  if (request.headers.get("sec-fetch-site") !== "same-origin") return refuse(403, "This only answers its own page.");
  const allowance = allowanceOf(request.headers.get("x-real-ip"));
  if (allowance?.isFull) return refuse(429, FULL_DAY);
  if (allowance?.isUsedUp || allowance?.isRefused("rooms") || everyone.isRefused("rooms")) return tooMany();
  const body = wanted.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse(413, `A shared scene has at most ${LIMITS.script / 1000} KB of script.`);
  try {
    // Nobody could go into it today.
    if ((await hoursOf(store).begin(visitorToday(request.headers.get("x-real-ip"), env)).catch((error) => (report(error), "nothing"))) !== "nothing") return refuse(429, FULL_DAY);
    // The hour can end while the store counts.
    const now = Date.now();
    const hour = new Date(now).toISOString().slice(0, 13);
    // The address of the store has its password, so only the server knows it.
    const person = visitor(request.headers.get("x-real-ip"), hour, addressOf(env) ?? "");
    const mine = await store.count(`${hour}:${person}`, HOUR);
    allowance?.pay(MAKE, 2 * body.data.script.length);
    const isMine = mine > NEW_ROOMS.perPerson;
    if (isMine || (await store.count(hour, HOUR)) > NEW_ROOMS.all) {
      (isMine ? allowance : everyone)?.refuse("rooms", HOUR - ((now / 1000) % HOUR));
      return tooMany();
    }
    const key = newKey();
    const state = firstState(body.data.script);
    allowance?.keep(state.length);
    if (!(await store.create(await roomOf(key), state))) return refuse(507, "There is no space for new shared scenes right now. “Copy link” still sends a copy of yours.");
    return Response.json(key, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    report(error);
    return refuse(503, "Shared scenes are out of reach right now. Try again.");
  }
}

const tooMany = () => refuse(429, "Too many new scenes. Try again in an hour.");
const refuse = (status: number, message: string) => Response.json({ message }, { status });
