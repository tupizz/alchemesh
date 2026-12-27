import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";

// Only the local launcher can opt in. No new listener and no messages go to Next or to a room.
export function localMcp(server, port) {
  const hosts = new Set(["localhost:" + port, "127.0.0.1:" + port]);
  const pairs = new Map();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  server.prependListener("upgrade", (request, socket, head) => {
    if (request.url !== "/api/local-mcp") return;
    const { host, origin } = request.headers;
    if (socket.remoteAddress !== "127.0.0.1" || !hosts.has(host) ||
        (origin !== undefined && origin !== "http://" + host) || sockets.clients.size >= 32) return socket.destroy();
    sockets.handleUpgrade(request, socket, head, (peer) => {
      peer.on("error", () => peer.terminate());
      if (origin !== undefined) return welcome(peer);
      // Only a non-browser process can register a ticket.
      const timer = setTimeout(() => peer.terminate(), 5000);
      peer.once("close", () => clearTimeout(timer));
      peer.once("message", (data) => {
        clearTimeout(timer);
        const key = data.toString();
        if (!/^[a-f0-9-]{36}$/.test(key) || pairs.has(key)) return peer.close();
        const pair = { agent: peer, page: null, key };
        pairs.set(key, pair);
        peer.on("message", (msg) => {
          if (pair.page) pair.page.send(msg.toString());
          else peer.send(JSON.stringify({ error: "No editor connected" }));
        });
        peer.once("close", () => {
          pairs.delete(pair.key);
          pair.page?.close();
        });
        peer.send("registered");
      });
    });
  });

  // The ticket comes in the handshake, so a page that is busy drawing does not lose its turn. It works once.
  function welcome(peer) {
    const pair = pairs.get(peer.protocol);
    if (!pair || pair.page) return peer.close();
    pairs.delete(pair.key);
    pair.key = randomUUID();
    pairs.set(pair.key, pair);
    pair.page = peer;
    peer.send(pair.key);
    pair.agent.send("paired");
    peer.on("message", msg => pair.agent.send(msg.toString()));
    peer.once("close", (code) => {
      pair.page = null;
      if (code !== 4000) return pair.agent.close();
      // Only a reload gets a short window to resume with the new ticket.
      const next = pair.key;
      setTimeout(() => {
        if (pairs.has(next) && !pair.page) pair.agent.close();
      }, 15000).unref();
    });
  }
}
