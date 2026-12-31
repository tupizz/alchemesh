import { upgradeWebSocket } from "@vercel/functions";
import { after } from "next/server";
import { held } from "../../../src/held.ts";
import { isOffered, LARGEST } from "../../../src/pairing/limits.ts";
import { hold, pass } from "../../../src/pairing/server.ts";
import type { Socket } from "../../../src/room/server/connection.ts";
import { hub } from "../../../src/room/server/rooms.ts";
import { visitor } from "../../../src/visitor.ts";

export const dynamic = "force-dynamic";
/** The page has its next connection before this. */
export const maxDuration = 300;

const storeOf = (request: Request) => (isOffered(request.headers.get("host") ?? "") ? hub()?.store : null);

/** A code for the address on this day. The store has it for two days at most. */
function whoOf(request: Request): string | null {
  const address = request.headers.get("x-real-ip");
  return address && visitor(address, new Date().toISOString().slice(0, 10), process.env.REDIS_URL ?? process.env.KV_URL ?? "");
}

export function GET(request: Request): Response | Promise<Response> {
  const store = storeOf(request);
  if (!store) return new Response(null, { status: 404 });
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
  // Any site can open a socket to any other one, so the server has to look.
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host")) return new Response(null, { status: 403 });
  return upgradeWebSocket((socket) => after(held("pairing", hold(socket as unknown as Socket, store, whoOf(request)))), { maxPayload: LARGEST + 100 });
}

export function POST(request: Request): Response | Promise<Response> {
  const store = storeOf(request);
  return store ? pass(request, store, whoOf(request)) : new Response(null, { status: 404 });
}
