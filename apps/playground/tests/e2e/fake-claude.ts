import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Answer, type Timed, toEvents, toServerSentEvent } from "../../src/agent/replay.ts";

const PACE = { characters: 5, every: 3, pause: 5 };

interface Streamed extends Answer {
  /** Stops sending once this text went out, until `resume` or `hangUp`. */
  holdAfter?: string;
  /** How long it thinks before its first block. */
  thinksMs?: number;
  /** It thinks at least until each of these, one for each title, or one alone. So a test sees what is there only while it thinks, on a slow computer too. */
  thinksUntil?: Promise<void>[];
  /** What a request that asks for titles gets while it thinks, instead of the summary. */
  titles?: string[];
}
interface Refused {
  status: number;
  type: string;
  message: string;
  headers?: Record<string, string>;
}

export interface Received {
  host: string;
  path: string;
  key: string | undefined;
  /** The betas that it asked for. */
  beta: string | undefined;
  body: { model: string; thinking: { display: string }; system: { text: string }[]; messages: { role: string; content: Block[] }[] };
}
export type Block = { type: string; text?: string; is_error?: boolean; content?: unknown };

/** As https://platform.claude.com/docs/en/build-with-claude/thinking/titles had it on 2026-12-29. */
const TITLES = "thinking-display-titles-2026-12-01";

/** What openrouter.ai answered to a browser on 2026-12-24. Requests with other headers never leave the page. */
const OPENROUTER_HEADERS =
  "Authorization,User-Agent,X-Api-Key,X-CSRF-Token,X-Requested-With,Accept,Accept-Version,Content-Length,Content-Encoding,Content-MD5,Content-Type,Date,If-Range,Range,X-Api-Version,HTTP-Referer,X-Windowai-Title,X-Openrouter-Title,X-Title,X-Openrouter-Categories,X-Openrouter-App-Visibility,X-Session-Id,X-Openrouter-Trace,X-Stainless-Lang,X-Stainless-Package-Version,X-Stainless-OS,X-Stainless-Arch,X-Stainless-Runtime,X-Stainless-Runtime-Version,X-Stainless-Retry-Count,X-Stainless-Timeout,X-Stainless-Helper-Method,Protection-Key,Idempotency-Key,Payment-Authorization,PAYMENT-SIGNATURE,traceparent,tracestate,b3";
export const OPENROUTER_KEY = "sk-or-v1-from-the-exchange";

/** Stands in for api.anthropic.com and openrouter.ai. It sends the answers in order and keeps what it received. */
export class FakeClaude {
  readonly received: Received[] = [];
  /** What the person saw at OpenRouter, for each time they were there. */
  readonly signIns: Record<string, string>[] = [];
  /** OpenRouter does not give a key while this is true. */
  refusesKeys = false;
  /** The account may not use a beta, as one for health data. */
  refusesBetas = false;
  #answers: (Streamed | Refused)[] = [];
  #server: Server;
  #held: { reached: Promise<void>; reach: () => void; resume: (hangUp: boolean) => void; released: Promise<boolean> } = hold();

  private constructor(server: Server) {
    this.#server = server;
  }

  static async start(): Promise<FakeClaude> {
    const claude: FakeClaude = new FakeClaude(createServer(certificate(), (request, response) => {
      response.setHeader("access-control-allow-origin", "*");
      const host = request.headers.host!;
      const { pathname: path, searchParams } = new URL(request.url!, `https://${host}`);
      response.setHeader("access-control-allow-headers", host === "openrouter.ai" ? OPENROUTER_HEADERS : (request.headers["access-control-request-headers"] ?? "*"));
      response.setHeader("access-control-expose-headers", "*");
      if (request.method === "OPTIONS") return void response.end();
      if (path === "/auth") return claude.#authorize(Object.fromEntries(searchParams), response);
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        if (path === "/api/v1/auth/keys") return claude.#exchange(JSON.parse(body), response);
        if (!path.endsWith("/v1/messages")) return void response.writeHead(404).end();
        const key = request.headers.authorization?.replace("Bearer ", "") ?? (request.headers["x-api-key"] as string | undefined);
        const asked: Received = { host, path, key, beta: request.headers["anthropic-beta"] as string | undefined, body: JSON.parse(body) };
        claude.received.push(asked);
        void claude.#answer(asked, response);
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
    this.signIns.length = 0;
    this.refusesKeys = this.refusesBetas = false;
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

  /** The page where the person allows the key. The real one sends them back with a code. */
  #authorize(asked: Record<string, string>, response: ServerResponse): void {
    this.signIns.push(asked);
    const back = new URL(asked.callback_url);
    back.searchParams.set("code", `code-${this.signIns.length}`);
    back.searchParams.set("state", asked.state);
    response.setHeader("content-type", "text/html");
    response.end(`<a href="${back}">Authorize</a>`);
  }

  #exchange({ code, code_verifier, code_challenge_method }: Record<string, string>, response: ServerResponse): void {
    const asked = this.signIns[Number(code.replace("code-", "")) - 1];
    const proof = createHash("sha256").update(code_verifier).digest("base64url");
    const right = !this.refusesKeys && code_challenge_method === "S256" && asked?.code_challenge === proof;
    response.writeHead(right ? 200 : 403, { "content-type": "application/json" });
    response.end(JSON.stringify(right ? { key: OPENROUTER_KEY, user_id: "user_1" } : { error: { code: 403, message: "Invalid code or code_verifier" } }));
  }

  async #answer({ beta, body }: Received, response: ServerResponse): Promise<void> {
    const wantsTitles = body.thinking?.display === "titles";
    const isRefused = beta ? this.refusesBetas : wantsTitles;
    const refusal: Refused = { status: 400, type: "invalid_request_error", message: beta ? `anthropic-beta: ${beta} is not available for this organization.` : "thinking.display: titles needs a beta header." };
    const answer = isRefused ? refusal : this.#answers.shift();
    if (!answer || "status" in answer) {
      const { status, type, message, headers } = answer ?? { status: 500, type: "api_error", message: "The test has no more answers.", headers: undefined };
      response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false", ...headers });
      return void response.end(JSON.stringify({ type: "error", error: { type, message } }));
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    let sent = "";
    let held = false;
    const usage = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1000 };
    const events = toEvents(answer, String(this.received.length), PACE, usage);
    for await (const { wait, event } of thinking(events, answer, wantsTitles && beta === TITLES)) {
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

/** Opus and Sonnet send the summary of their thinking when it ends, all at once. Titles arrive one by one, and empty pieces fill the time between them. */
async function* thinking(events: Iterable<Timed>, { thinksMs = 0, thinksUntil = [], titles }: Streamed, hasTitles: boolean): AsyncGenerator<Timed> {
  let left = thinksMs;
  let isOver = false;
  for (const timed of events) {
    const { index, content_block, delta } = timed.event as { index?: number; content_block?: { type: string }; delta?: { type: string; thinking?: string } };
    if (content_block && !(hasTitles && content_block.type === "thinking")) {
      if (!isOver) await Promise.all(thinksUntil);
      yield { ...timed, wait: timed.wait + left };
      isOver = true;
      left = 0;
    } else if (hasTitles && delta?.type === "thinking_delta") {
      const all = titles ?? [delta.thinking!];
      const piece = (thinking: string, wait: number) => ({ wait, event: { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking } } });
      for (const [i, title] of all.entries()) {
        let isSeen = !thinksUntil[i];
        void thinksUntil[i]?.then(() => (isSeen = true));
        yield piece(`${title}\n`, 5);
        for (let rest = left / all.length; rest > 0 || !isSeen; rest -= 100) yield piece("", rest > 0 ? Math.min(rest, 100) : 100);
      }
      isOver = true;
      left = 0;
    } else yield timed;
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
