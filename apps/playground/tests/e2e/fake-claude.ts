import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Answer, toEvents, toServerSentEvent } from "../../src/agent/replay.ts";

const PACE = { characters: 5, every: 3, pause: 5 };

interface Streamed extends Answer {
  /** Stops sending once this text went out, until `resume` or `hangUp`. */
  holdAfter?: string;
}
interface Refused {
  status: number;
  type: string;
  message: string;
  headers?: Record<string, string>;
}

export interface Received {
  key: string | undefined;
  body: { model: string; system: { text: string }[]; messages: { role: string; content: Block[] }[] };
}
export type Block = { type: string; text?: string; is_error?: boolean; content?: unknown };

/** Stands in for api.anthropic.com. It sends the answers in order and keeps what it received. */
export class FakeClaude {
  readonly received: Received[] = [];
  #answers: (Streamed | Refused)[] = [];
  #server: Server;
  #held: { reached: Promise<void>; reach: () => void; resume: (hangUp: boolean) => void; released: Promise<boolean> } = hold();

  private constructor(server: Server) {
    this.#server = server;
  }

  static async start(): Promise<FakeClaude> {
    const claude: FakeClaude = new FakeClaude(createServer(certificate(), (request, response) => {
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", request.headers["access-control-request-headers"] ?? "*");
      response.setHeader("access-control-expose-headers", "*");
      if (request.method === "OPTIONS") return void response.end();
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        const key = request.headers.authorization?.replace("Bearer ", "") ?? (request.headers["x-api-key"] as string | undefined);
        claude.received.push({ key, body: JSON.parse(body) });
        void claude.#answer(response);
      });
    }));
    await new Promise<void>((resolve) => claude.#server.listen(0, "127.0.0.1", resolve));
    return claude;
  }

  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }

  willAnswer(...answers: (Streamed | Refused)[]): void {
    this.received.length = 0;
    this.#answers = answers;
    this.#held = hold();
  }

  /** Resolves when the answer reached its `holdAfter`. */
  get held(): Promise<void> {
    return this.#held.reached;
  }

  resume(): void {
    this.#held.resume(false);
  }

  hangUp(): void {
    this.#held.resume(true);
  }

  close(): void {
    this.#server.closeAllConnections();
    this.#server.close();
  }

  async #answer(response: ServerResponse): Promise<void> {
    const answer = this.#answers.shift();
    if (!answer || "status" in answer) {
      const { status, type, message, headers } = answer ?? { status: 500, type: "api_error", message: "The test has no more answers.", headers: undefined };
      response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false", ...headers });
      return void response.end(JSON.stringify({ type: "error", error: { type, message } }));
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    let sent = "";
    let held = false;
    const usage = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1000 };
    for (const { wait, event } of toEvents(answer, String(this.received.length), PACE, usage)) {
      if (response.destroyed) return;
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      response.write(toServerSentEvent(event));
      sent += (event as { delta?: { partial_json?: string; text?: string } }).delta?.partial_json ?? "";
      if (!held && answer.holdAfter && sent.includes(JSON.stringify(answer.holdAfter).slice(1, -1))) {
        held = true;
        this.#held.reach();
        if (await this.#held.released) return void response.destroy();
      }
    }
    response.end();
  }
}

function hold() {
  let reach!: () => void;
  let resume!: (hangUp: boolean) => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const released = new Promise<boolean>((resolve) => (resume = resolve));
  return { reached, reach, released, resume };
}

function certificate(): { key: Buffer; cert: Buffer } {
  const folder = mkdtempSync(join(tmpdir(), "fake-claude-"));
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=api.anthropic.com", "-keyout", key, "-out", cert], { stdio: "pipe" });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
