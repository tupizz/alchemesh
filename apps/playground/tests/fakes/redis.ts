/** A real Redis for the tests: the one in `REDIS_URL`, or one that starts here and ends with them. */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AddressInfo, createConnection, createServer, type Server, type Socket } from "node:net";
import { Redis } from "ioredis";

export interface LocalRedis {
  url: string;
  stop: () => Promise<void>;
}

/** `null` when this machine has no Redis. Each one has a port of its own, so that two people can test on one computer. */
export async function startRedis(): Promise<LocalRedis | null> {
  if (process.env.REDIS_URL) return { url: process.env.REDIS_URL, stop: async () => {} };
  const port = await freePort();
  const folder = await mkdtemp(join(tmpdir(), "alchemesh-redis-"));
  // The shell reads until this process is gone, also when somebody kills it, and then ends the Redis.
  const script = 'command -v redis-server >/dev/null || exit 1; redis-server "$@" >/dev/null 2>&1 & read -r _; kill $!; wait $!';
  const server = spawn("sh", ["-c", script, "sh", "--port", String(port), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no", "--dir", folder], { stdio: ["pipe", "ignore", "ignore"] });
  const ended = new Promise<false>((resolve) => server.once("exit", () => resolve(false)));
  const stop = async () => {
    server.stdin!.end();
    await ended;
    await rm(folder, { recursive: true, force: true });
  };
  if (await Promise.race([ended, answers(port)])) return { url: `redis://127.0.0.1:${port}`, stop };
  await stop();
  return null;
}

/** What Upstash does not bill: https://upstash.com/docs/redis/overall/billing */
const FREE = ["auth", "hello", "reset", "ping", "select", "quit", "info", "config", "command"];

/**
 * Every command that a Redis gets from now on, by the rule of the bill of Upstash: a script is one and each call
 * inside it another, and a transaction is its commands and two more. MONITOR shows all of these as lines.
 *
 * Only what goes through the `url` of the bill counts. That is a part of this Redis for this bill alone, because
 * on GitHub the other test files use the same Redis at the same time.
 */
export async function startBill(redis: string) {
  const ears = new Redis(redis);
  // Redis has 16 of these, and the first one is for whoever counts nothing.
  const part = String(1 + ((await ears.incr("bills")) % 15));
  const monitor = await ears.monitor();
  const bill = { url: Object.assign(new URL(redis), { pathname: part }).href, commands: 0, by: {} as Record<string, number>, stop: () => (monitor.disconnect(), ears.disconnect()) };
  monitor.on("monitor", (_time: string, [word]: string[], _source: string, database: string) => {
    const name = word.toLowerCase();
    if (database !== part || FREE.includes(name)) return;
    bill.commands++;
    bill.by[name] = (bill.by[name] ?? 0) + 1;
  });
  return bill;
}

/** The way between one server and its Redis, and what can go wrong on it. */
export interface Line extends LocalRedis {
  /** Takes every connection and passes nothing on, until `speak`. Then everything that waited arrives, like after a Redis that stood still. */
  hush: () => void;
  speak: () => void;
  /** The connections that are open now never pass anything again, and nobody is told. New ones work. */
  strand: () => void;
  /** Ends every connection and refuses new ones, until `mend`. */
  cut: () => Promise<void>;
  mend: () => Promise<void>;
  /** How many connections there were so far. */
  connections: () => number;
}

export async function startLine(url: string): Promise<Line> {
  const { hostname, port: redis } = new URL(url);
  const pairs = new Set<{ sockets: Socket[]; isStranded: boolean }>();
  let voice = Promise.withResolvers<void>();
  voice.resolve();
  let connections = 0;
  const server = createServer((near) => {
    connections++;
    const far = createConnection(Number(redis), hostname);
    const pair = { sockets: [near, far], isStranded: false };
    pairs.add(pair);
    for (const [from, to] of [[near, far], [far, near]]) {
      let last = Promise.resolve();
      const pass = (work: () => void) => (last = last.then(() => voice.promise).then(() => void (pair.isStranded || work())));
      from.on("data", (data) => pass(() => to.write(data)));
      from.on("close", () => pass(() => to.end()));
      from.on("error", () => {});
    }
  });
  const port = await listen(server);
  const end = async () => {
    for (const { sockets } of pairs) for (const socket of sockets) socket.destroy();
    pairs.clear();
    await new Promise((resolve) => server.close(resolve));
  };
  return {
    url: Object.assign(new URL(url), { hostname: "127.0.0.1", port }).href,
    hush: () => (voice = Promise.withResolvers()),
    speak: () => voice.resolve(),
    strand: () => pairs.forEach((pair) => (pair.isStranded = true)),
    cut: end,
    mend: () => listen(server, port).then(() => {}),
    connections: () => connections,
    stop: end,
  };
}

const listen = (server: Server, port = 0) => new Promise<number>((resolve) => server.listen(port, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));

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
