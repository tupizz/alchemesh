/** A real Redis for the tests: the one in `REDIS_URL`, or one that starts here and ends with them. */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AddressInfo, createConnection, createServer, type Server, type Socket } from "node:net";

export interface LocalRedis {
  url: string;
  stop: () => Promise<void>;
}

/** `null` when this machine has no Redis. Each one has a port of its own, so that two people can test on one computer. */
export async function startRedis(): Promise<LocalRedis | null> {
  if (process.env.REDIS_URL) return { url: process.env.REDIS_URL, stop: async () => {} };
  const port = await freePort();
  const folder = await mkdtemp(join(tmpdir(), "alchemesh-redis-"));
  const server = spawn("redis-server", ["--port", String(port), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no", "--dir", folder], { stdio: "ignore" });
  const failed = new Promise<false>((resolve) => server.once("error", () => resolve(false)));
  const stop = async () => {
    server.kill();
    await rm(folder, { recursive: true, force: true });
  };
  if (await Promise.race([failed, answers(port)])) return { url: `redis://127.0.0.1:${port}`, stop };
  await stop();
  return null;
}

/** A Redis that takes every connection and says nothing. */
export async function startSilentRedis(): Promise<LocalRedis> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => sockets.add(socket.on("error", () => {})));
  const port = await listen(server);
  return {
    url: `redis://127.0.0.1:${port}`,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function answers(port: number): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = createConnection(port, "127.0.0.1", () => (socket.destroy(), resolve(true)));
      socket.on("error", () => resolve(false));
    });
    if (open) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}
