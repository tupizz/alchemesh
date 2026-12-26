/**
 * Runs the page on one machine, with shared scenes. `next start` has no way to open a WebSocket, so
 * this gives the route the same context that Vercel gives it, and the route does not know where it
 * runs.
 *
 * Without a Redis the rooms live in the memory of this server, which is right as long as it is the
 * only one. `REDIS_URL` keeps them elsewhere, and `ROOMS=off` turns them off.
 */
import { localMcp } from "./local-mcp.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { createServer, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { mcp: { type: "boolean" }, dev: { type: "boolean" }, port: { type: "string", short: "p", default: process.env.PORT ?? "3000" } } });
process.env.NODE_ENV = values.dev ? "development" : "production";
process.env.ROOMS ??= "memory";

const context = new AsyncLocalStorage();
globalThis[Symbol.for("@vercel/request-context")] = { get: () => context.getStore() };

const { default: next } = await import("next");
/** Next ends every WebSocket that it does not know, so it only hears about its own. */
const forNext = new EventEmitter();
const app = next({ dev: values.dev, dir: fileURLToPath(new URL("..", import.meta.url)), port: Number(values.port), httpServer: forNext });
await app.prepare();
const handle = app.getRequestHandler();

const server = createServer((request, response) => {
  if (values.mcp) response.setHeader("Server-Timing", "local-mcp");
  return handle(request, response);
});
server.on("upgrade", (request, socket, head) => {
  if (values.mcp && request.url === "/api/local-mcp") return;
  if (!request.url.startsWith("/api/")) return forNext.emit("upgrade", request, socket, head);
  // A refusal is written like any other answer.
  const response = new ServerResponse(request);
  response.shouldKeepAlive = false;
  response.assignSocket(socket);
  response.on("finish", () => socket.end());
  const upgradeWebSocket = () => {
    // From here on the socket is not for HTTP.
    response.detachSocket(socket);
    return { req: request, socket, head };
  };
  context.run({ upgradeWebSocket }, () => handle(request, response)).catch(() => socket.destroy());
});
if (values.mcp) localMcp(server, values.port);
server.listen(Number(values.port), values.mcp ? "127.0.0.1" : undefined, () => console.log(`Alchemesh is at http://localhost:${values.port}`));
