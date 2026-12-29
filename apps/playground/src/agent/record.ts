/**
 * What happened in a conversation, for whoever looks for a problem in it: each request, what came
 * back, how long it took and how it ended. The messages for a model start again and the log on the page
 * loses a try that failed, so neither has all of it. It lives in the page, and leaves it only as a
 * file that the person asks for.
 */
import type { Picture } from "../engine/types.ts";
import type { AgentEvent } from "./agent.ts";
import { base64 } from "./base64.ts";
import type { ModelId, Usage } from "./models.ts";
import type { Said } from "./prompt.ts";
import type { ProviderId } from "./providers.ts";
import type { Size } from "./size.ts";
import type { ToolName } from "./tools.ts";

/** Another shape of the file gets another number. `scripts/conversation.mjs` reads it. */
export const FORMAT = "alchemesh-conversation";
export const VERSION = 1;

interface Change {
  before: string;
  after: string;
}

/** The blocks of an `Answer` in `replay.ts`, with what came of them. Times are in milliseconds. */
type Block =
  | { at: string; thinking: string; ms: number | null }
  | { at: string; text: string }
  | {
      at: string;
      id: string;
      tool: ToolName;
      /** `raw` has what arrived of one that is no JSON. */
      input: unknown;
      /** `null` for one that never ran. */
      ok: boolean | null;
      /** What the model read about it. */
      result: string | null;
      image: Picture | null;
      script: Change;
      writingMs: number | null;
      ranAt: string | null;
      runMs: number | null;
    };

interface Request {
  at: string;
  sent: Size & { messages: number };
  /** Until the first word, thought or step. */
  firstMs: number | null;
  ms: number | null;
  stop: string | null;
  usage: Usage | null;
  dollars: number | null;
  error: Failure | null;
  blocks: Block[];
}

interface Failure {
  status?: number;
  type?: string;
  message: string;
}

export interface Asked {
  text: string;
  about: readonly string[];
  /** The model got nothing of what is before it. */
  startsAnew: boolean;
  model: ModelId;
  through: ProviderId | "free" | "demo";
  /** What the person sent along, as the page made it ready. */
  pictures?: readonly Picture[];
}

export interface Ended {
  how: "done" | "stopped" | "failed";
  error: unknown;
  /** What the person read about it. */
  words: string | null;
}

interface Turn {
  at: string;
  asked: string;
  about: readonly string[];
  startsAnew: boolean;
  model: ModelId;
  through: Asked["through"];
  pictures?: readonly Picture[];
  ms: number | null;
  script: Change;
  requests: Request[];
  /** `null` while the answer goes on. */
  end: { how: Ended["how"]; error: Failure | null; words: string | null } | null;
}

export class Recorder {
  readonly turns: Turn[] = [];
  #script: () => string;

  constructor(script: () => string) {
    this.#script = script;
  }

  begin({ text, ...asked }: Asked): void {
    const script = this.#script();
    this.turns.push({ at: now(), asked: text, ...asked, ms: null, script: { before: script, after: script }, requests: [], end: null });
  }

  end({ how, error, words }: Ended): void {
    const turn = this.turns.at(-1)!;
    turn.ms = since(turn.at);
    turn.script.after = this.#script();
    turn.end = { how, error: error ? failure(error) : null, words };
  }

  /** Takes back the last message, which went to nobody and is asked again once there is somebody. */
  takeBack(): void {
    this.turns.pop();
  }

  hear(event: AgentEvent): void {
    const turn = this.turns.at(-1);
    // An answer that was stopped can still say something, and that is about no other turn.
    if (!turn || turn.end) return;
    const { requests } = turn;
    if (event.kind === "asks") return void requests.push({ at: now(), sent: event.sent, firstMs: null, ms: null, stop: null, usage: null, dollars: null, error: null, blocks: [] });
    const request = requests.at(-1);
    if (!request) return;
    if (event.kind === "answered") return void Object.assign(request, { ms: since(request.at), stop: event.stop, usage: event.usage, dollars: event.dollars });
    if (event.kind === "lost") return void Object.assign(request, { ms: since(request.at), error: failure(event.error) });
    request.firstMs ??= since(request.at);
    this.#add(request.blocks, event);
  }

  #add(blocks: Block[], event: Exclude<AgentEvent, { kind: "asks" | "answered" | "lost" }>): void {
    const last = blocks.at(-1);
    if (event.kind === "text") {
      if (last && "text" in last) last.text += event.delta;
      else blocks.push({ at: now(), text: event.delta });
      return;
    }
    if (event.kind === "thinking") {
      const thought = last && "thinking" in last && last.ms === null ? last : { at: now(), thinking: "", ms: null };
      if (thought !== last) blocks.push(thought);
      Object.assign(thought, { thinking: event.text, ms: event.done ? since(thought.at) : null });
      return;
    }
    const step = blocks.find((block) => "tool" in block && block.id === event.id) as Extract<Block, { tool: ToolName }> | undefined;
    const script = this.#script();
    if (event.kind === "written") {
      if (step) Object.assign(step, { input: read(event.json), writingMs: since(step.at) });
    } else if (event.kind === "result") {
      if (step) Object.assign(step, { ok: event.ok, result: event.words, image: event.image ?? null, runMs: step.ranAt && since(step.ranAt), script: { ...step.script, after: script } });
    } else if (step) Object.assign(step, { input: event.input, ranAt: now(), script: { before: script, after: script } });
    else blocks.push({ at: now(), id: event.id, tool: event.name, input: event.input, ok: null, result: null, image: null, script: { before: script, after: script }, writingMs: null, ranAt: null, runMs: null });
  }
}

const now = () => new Date().toISOString();
const since = (at: string) => Date.now() - Date.parse(at);

function read(json: string): unknown {
  try {
    return JSON.parse(json || "{}");
  } catch {
    return { raw: json };
  }
}

/** Only these: an error of the client also has the headers of the answer. */
function failure(error: unknown): Failure {
  const { status, type, message } = Object(error) as Partial<Failure>;
  return { ...(status && { status }), ...(type && { type }), message: message ?? String(error) };
}

/** Keys as the services write them, the codes that open a shared scene, and the ticket of an assistant. */
const SECRETS = [/\bsk-[\w-]{8,}/g, /\b(?:gh[a-z]_|github_pat_|xox[a-z]-|AKIA|AIza)[\w-]{16,}/g, /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, /(?<=\bBearer )\S+/g, /(?<=#(?:edit|view)=)[\w-]{22}/g, /(?<=\balchemesh:)[a-f0-9-]{36}/g];

export interface Contents {
  /** Where it happened. */
  page: Record<string, string>;
  /** What this browser had kept of an earlier visit. */
  earlier: readonly Said[];
  turns: readonly Turn[];
}

/** The text of the file. None of the `keys` is in it, wherever somebody wrote one. */
export function toFile(contents: Contents, keys: Iterable<string>): string {
  const clean = (text: string) => SECRETS.reduce((text, secret) => text.replace(secret, "[removed]"), [...keys].filter(Boolean).reduce((text, key) => text.replaceAll(key, "[removed]"), text));
  const write = (_: string, value: unknown) => {
    if (typeof value === "string") return clean(value);
    return isPicture(value) ? { type: value.type, data: base64(value.bytes) } : value;
  };
  return JSON.stringify({ format: FORMAT, version: VERSION, saved: now(), ...contents }, write, 1);
}

const isPicture = (value: unknown): value is Picture => (value as Partial<Picture> | null)?.bytes instanceof Uint8Array;
