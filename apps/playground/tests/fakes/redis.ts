/** A real Redis for the tests: the one in `REDIS_URL`, or one that starts here and ends with them. */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection } from "node:net";

export interface LocalRedis {
  url: string;
  stop: () => Promise<void>;
}

/** `null` when this machine has no Redis. */
export async function startRedis(port: number): Promise<LocalRedis | null> {
  if (process.env.REDIS_URL) return { url: process.env.REDIS_URL, stop: async () => {} };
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
