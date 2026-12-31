import { upgradeWebSocket } from "@vercel/functions";
import { after } from "next/server";
import { held } from "../../../../src/held.ts";
import { LIMITS } from "../../../../src/room/protocol.ts";
import { connect, type Socket } from "../../../../src/room/server/connection.ts";
import { hub } from "../../../../src/room/server/rooms.ts";
import { visitorToday } from "../../../../src/visitor.ts";

export const dynamic = "force-dynamic";
/** The page connects again by itself after this. */
export const maxDuration = 300;

export function GET(request: Request): Response | Promise<Response> {
  const rooms = hub();
  if (!rooms) return new Response(null, { status: 404 });
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
  // Any site can open a socket to any other one, so the server has to look.
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return new Response(null, { status: 403 });
  const address = request.headers.get("x-real-ip");
  return upgradeWebSocket((socket) => after(held("scene", connect(socket as unknown as Socket, rooms, address, visitorToday(address)))), { maxPayload: LIMITS.message });
}
