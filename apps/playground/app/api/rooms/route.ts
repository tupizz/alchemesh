import { createRoom, hub } from "../../../src/room/server/rooms.ts";

export const dynamic = "force-dynamic";

/** Whether this site has shared scenes. */
export const GET = () => Response.json({ open: hub() !== null }, { headers: { "cache-control": "public, max-age=0, s-maxage=300" } });

export const POST = (request: Request) => createRoom(request, hub()?.store ?? null);
