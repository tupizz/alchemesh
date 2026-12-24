/** Joins the script, the engine, the 3D view and Claude. The panels read its state. */
import { Agent, type AgentEvent, type Workspace } from "../agent/agent.ts";
import { connect, connectToTrial } from "../agent/client.ts";
import type { ModelId } from "../agent/models.ts";
import { type Answer, replay } from "../agent/replay.ts";
import type { ToolName } from "../agent/tools.ts";
import { Engine } from "../engine/engine.ts";
import type { Format, Material, Part, RunResult, ScriptError } from "../engine/types.ts";
import { type Change, edit, type Field, fields, signatures } from "../language/change.ts";
import { replaceOnce } from "../language/replace.ts";
import { runnablePrefix, type Statement, statements } from "../language/statements.ts";
import { HAS_TRIAL, TRIAL_MODEL } from "../trial/model.ts";
import { type Shading, type Tool, Viewer } from "../viewer/viewer.ts";
import { ScriptDocument } from "./document.ts";
import { forgetKey, readKey, saveKey } from "./key.ts";
import { explain, type Problem } from "./problems.ts";
import { toLink } from "./share.ts";

export type Entry =
  | { id: string; kind: "person"; text: string }
  | { id: string; kind: "claude"; text: string }
  | { id: string; kind: "thinking"; text: string }
  | { id: string; kind: "step"; tool: ToolName; input: unknown; state: "running" | "done" | "failed"; image: string | null }
  | ({ id: string; kind: "problem" } & Problem);

export interface State {
  /** False until the first scene is on the screen. */
  ready: boolean;
  parts: Part[];
  unit: string;
  warnings: string[];
  error: ScriptError | null;
  selected: string | null;
  /** The numbers of the selected part. `null` when no statement makes it, so it cannot be changed. */
  fields: Field[] | null;
  hidden: ReadonlySet<string>;
  shading: Shading;
  tool: Tool;
  /** What the hand is doing in the 3D view, in words. */
  gesture: string | null;
  canUndo: boolean;
  canRedo: boolean;
  log: Entry[];
  /** The conversation is the demo, which was written in advance. */
  scripted: boolean;
  /** Claude is working. */
  busy: boolean;
  dollars: number;
  model: ModelId;
  hasKey: boolean;
  /** The message that waits for a key. */
  asksForKey: boolean;
}

export const INITIAL: State = {
  ready: false,
  parts: [],
  unit: "m",
  warnings: [],
  error: null,
  selected: null,
  fields: null,
  hidden: new Set(),
  shading: "material",
  tool: "move",
  gesture: null,
  canUndo: false,
  canRedo: false,
  log: [],
  scripted: false,
  busy: false,
  dollars: 0,
  model: "claude-opus-5-6",
  hasKey: false,
  asksForKey: false,
};

const TYPING_MS = 90;
/** An error that disappears while the person is still typing is noise. */
const ERROR_MS = 450;
const DEMO_PACE = { characters: 7, every: 22, pause: 420 };

export class Studio {
  readonly document: ScriptDocument;
  /** The materials of each geometry on the screen, by its id. */
  materials = new Map<string, Material[]>();
  #state: State = INITIAL;
  #listeners = new Set<() => void>();
  #engine = new Engine();
  #viewer: Viewer | null = null;
  #agent: Agent;
  #abort: AbortController | null = null;
  #pendingMessage: string | null = null;
  #turn = 0;
  /** The script before the change that the person is making now. */
  #before: string | null = null;
  #signatures: Map<string, string[]> | null = null;
  /** The text before the tool call that is arriving now, and which kind of call it is. */
  #arriving: { before: string; writes: boolean } | null = null;
  #typing = 0;
  #lateError = 0;
  #entry = 0;
  #disposed = false;

  constructor(script: string, problem: string | null = null) {
    this.document = new ScriptDocument(script, {
      typed: () => this.#editedByHand(),
      restored: () => this.#editedByHand(),
      cursor: (at) => this.#selectAt(at),
    });
    this.#agent = this.#newAgent();
    const hasKey = readKey() !== null;
    this.#set({ hasKey, model: HAS_TRIAL && !hasKey ? TRIAL_MODEL : INITIAL.model });
    if (problem) this.#log({ kind: "problem", text: problem, fix: null });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  get state(): State {
    return this.#state;
  }

  get viewer(): Viewer | null {
    return this.#viewer;
  }

  open(container: HTMLElement, turned: (rotation: number[]) => void): void {
    this.#viewer = new Viewer(container, {
      picked: (part) => this.select(part, true),
      turned,
      grabbed: (motion, words) => {
        this.#set({ gesture: words });
        if (motion) this.change(motion, "preview");
      },
      dropped: (motion) => {
        this.#set({ gesture: null });
        if (motion) this.change(motion, "keep");
        else this.cancelChange();
      },
    });
    void this.#run(this.document.text);
    void this.#engine.reference().then((reference) => {
      this.#signatures = signatures(reference);
    });
  }

  dispose(): void {
    this.#disposed = true;
    this.#abort?.abort();
    clearTimeout(this.#typing);
    clearTimeout(this.#lateError);
    this.#engine.dispose();
    this.#viewer?.dispose();
    this.document.view.destroy();
  }

  // The scene

  select(part: string | null, reveal: boolean): void {
    const statement = part ? this.#statementOf(part) : null;
    const canChange = part !== null && statement !== null;
    this.#set({ selected: part, fields: canChange ? fields(this.document.text, part, this.#signatures ?? new Map()) : null });
    this.#viewer?.select(part, canChange && !this.#state.busy);
    this.document.markPart(statement, reveal);
  }

  use(tool: Tool): void {
    this.#set({ tool });
    this.#viewer?.use(tool);
  }

  /**
   * Writes a change of the selected part into the script. A preview can come many times, and the
   * whole gesture is one step to undo.
   */
  change(change: Change, moment: "preview" | "keep"): void {
    const { selected, busy } = this.#state;
    if (!selected || busy) return;
    this.#viewer?.follow("nothing");
    const before = (this.#before ??= this.document.text);
    const script = edit(before, selected, change);
    if (script === null) return this.cancelChange();
    if (moment === "preview") this.document.preview(script);
    else {
      this.#before = null;
      this.document.preview(before);
      this.document.write(script, ++this.#turn);
      this.#noteHistory();
    }
    // The view already shows where a part goes. The engine is only asked for a new shape.
    if (moment === "keep" || change.kind === "number" || change.kind === "color") void this.#run(script);
  }

  cancelChange(): void {
    if (this.#before === null) return;
    this.document.preview(this.#before);
    this.#before = null;
    void this.#run(this.document.text);
  }

  // Files

  /** Puts a link to this scene in the address bar and in the clipboard. */
  async share(): Promise<void> {
    const link = await toLink(this.document.text, location.href);
    history.replaceState(null, "", link);
    await navigator.clipboard.writeText(link);
  }

  async download(format: Format): Promise<void> {
    const bytes = await this.#engine.export(format);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes]));
    link.download = `alchemesh.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }

  toggleHidden(part: string): void {
    const hidden = new Set(this.#state.hidden);
    if (!hidden.delete(part)) hidden.add(part);
    this.#set({ hidden });
    this.#viewer?.hide(hidden);
  }

  shade(shading: Shading): void {
    this.#set({ shading });
    this.#viewer?.shade(shading);
  }

  // Claude

  chooseModel(model: ModelId): void {
    this.#set({ model });
  }

  /** Sends a message, or asks for a key first and sends it after. */
  async ask(text: string): Promise<void> {
    if (this.#state.busy) return;
    const key = readKey();
    const trial = !key && HAS_TRIAL && this.#state.model === TRIAL_MODEL;
    if (!key && !trial) {
      this.#pendingMessage = text;
      this.#set({ asksForKey: true });
      return;
    }
    // Claude does not know what the demo said.
    if (this.#state.scripted) this.#set({ scripted: false, log: [] });
    await this.#converse(text, key ? () => connect(key) : connectToTrial, this.#agent);
  }

  useKey(key: string, keep: boolean): void {
    // Claude's thinking belongs to the account that paid for it, so another key starts a new conversation.
    if (key !== readKey()) this.#agent = this.#newAgent();
    saveKey(key, keep);
    this.#set({ hasKey: true, asksForKey: false });
    const text = this.#pendingMessage;
    this.#pendingMessage = null;
    if (text) void this.ask(text);
  }

  askForKey(): void {
    this.#set({ asksForKey: true });
  }

  cancelKey(): string | null {
    const text = this.#pendingMessage;
    this.#pendingMessage = null;
    this.#set({ asksForKey: false });
    return text;
  }

  removeKey(): void {
    forgetKey();
    this.#set({ hasKey: false, asksForKey: false });
  }

  stop(): void {
    this.#abort?.abort();
  }

  /** Sends the last message again, first with another key if the problem was the key. */
  retry(withNewKey = false): void {
    const { log } = this.#state;
    const at = log.findLastIndex((entry) => entry.kind === "person");
    const last = log[at];
    if (last?.kind !== "person") return;
    this.#set({ log: log.slice(0, at) });
    if (withNewKey) {
      this.#pendingMessage = last.text;
      this.#set({ asksForKey: true });
    } else void this.ask(last.text);
  }

  /** Plays the demo. It has its own conversation, so a later message starts clean. */
  async play(request: string, answers: Answer[]): Promise<void> {
    if (this.#state.busy) return;
    this.#set({ scripted: true });
    await this.#converse(request, () => connect("demo", replay(answers, DEMO_PACE)), this.#newAgent());
  }

  #newAgent(): Agent {
    return new Agent(this.#workspace(), (event) => this.#hear(event));
  }

  async #converse(text: string, client: () => ReturnType<typeof connect>, agent: Agent): Promise<void> {
    const abort = (this.#abort = new AbortController());
    this.#turn++;
    clearTimeout(this.#typing);
    this.document.lock(true);
    this.#set({ busy: true });
    this.select(this.#state.selected, false);
    this.#log({ kind: "person", text });
    try {
      await agent.send(await client(), this.#state.model, text, abort.signal);
    } catch (error) {
      const problem = await explain(error, abort.signal.aborted);
      if (problem) this.#log({ kind: "problem", ...problem });
    }
    if (this.#disposed) return;
    this.#set({
      busy: false,
      log: this.#state.log.map((entry) => (entry.kind === "step" && entry.state === "running" ? { ...entry, state: "failed" } : entry)),
    });
    this.document.lock(false);
    this.#noteHistory();
    this.select(this.#state.selected, false);
  }

  #hear(event: AgentEvent): void {
    const { log } = this.#state;
    const last = log.at(-1);
    switch (event.kind) {
      case "text":
        if (last?.kind === "claude") this.#set({ log: [...log.slice(0, -1), { ...last, text: last.text + event.delta }] });
        else this.#log({ kind: "claude", text: event.delta });
        break;
      case "thinking":
        if (last?.kind === "thinking") this.#set({ log: [...log.slice(0, -1), { ...last, text: event.text }] });
        else this.#log({ kind: "thinking", text: event.text });
        break;
      case "tool": {
        const known = log.some((entry) => entry.id === event.id);
        if (known) this.#set({ log: log.map((entry) => (entry.id === event.id ? { ...entry, input: event.input } : entry)) });
        else this.#set({ log: [...log, { id: event.id, kind: "step", tool: event.name, input: event.input, state: "running", image: null }] });
        break;
      }
      case "result": {
        const image = event.image ? URL.createObjectURL(new Blob([event.image], { type: "image/png" })) : null;
        this.#set({ log: log.map((entry) => (entry.id === event.id ? { ...entry, state: event.ok ? "done" : "failed", image } : entry)) });
        break;
      }
      case "cost":
        this.#set({ dollars: this.#state.dollars + event.dollars });
    }
  }

  #workspace(): Workspace {
    const document = () => this.document;
    const settle = async (script: string) => {
      this.#arriving = null;
      document().write(script, this.#turn, true);
      const result = await this.#run(script);
      if (!result) return { ok: false, report: "Another change took its place." };
      return result.ok ? { ok: true, report: result.report } : { ok: false, report: `${result.line ? `line ${result.line}: ` : ""}${result.message}` };
    };
    return {
      script: () => document().text,
      selected: () => this.#state.selected,
      reference: () => this.#engine.reference(),
      writing: (script) => {
        if (!this.#arriving) this.#viewer?.follow("scene");
        this.#arriving ??= { before: document().text, writes: true };
        document().write(script, this.#turn, true);
        this.#runLive(runnablePrefix(script));
      },
      editing: (oldText, newText) => {
        if (!this.#arriving) this.#viewer?.follow("changes");
        const { before } = (this.#arriving ??= { before: document().text, writes: false });
        const shown = replaceOnce(before, oldText, newText);
        if ("error" in shown) return;
        document().write(shown.script, this.#turn, true);
        const runnable = replaceOnce(before, oldText, runnablePrefix(newText));
        if ("script" in runnable && runnable.script !== before) this.#runLive(runnable.script);
      },
      write: settle,
      edit: async (oldText, newText) => {
        const before = this.#arriving?.before ?? document().text;
        const edited = replaceOnce(before, oldText, newText);
        if ("script" in edited) return settle(edited.script);
        await settle(before);
        return { ok: false, report: edited.error };
      },
      interrupted: () => {
        const arriving = this.#arriving;
        if (arriving) void settle(arriving.writes ? runnablePrefix(document().text) : arriving.before);
      },
      look: (view) => this.#engine.look(view),
      check: (part) => this.#engine.check(part),
    };
  }

  // The script

  #editedByHand(): void {
    this.#viewer?.follow("nothing");
    this.#noteHistory();
    clearTimeout(this.#typing);
    this.#typing = window.setTimeout(() => void this.#run(this.document.text), TYPING_MS);
  }

  /** Runs text that is still arriving. It may not make sense yet, so its errors are not shown. */
  #lastLive = "";
  #runLive(script: string): void {
    if (script === this.#lastLive) return;
    this.#lastLive = script;
    const start = performance.now();
    void this.#engine.run(script).then((result) => {
      if (!result?.ok || this.#disposed) return;
      this.#show(result);
      performance.measure("alchemesh:line-to-scene", { start });
    });
  }

  async #run(script: string): Promise<RunResult | null> {
    this.#lastLive = "";
    const result = await this.#engine.run(script);
    if (!result || this.#disposed) return result;
    clearTimeout(this.#lateError);
    if (result.ok) {
      this.#show(result);
      this.document.markError(null);
      this.#set({ error: null, warnings: result.warnings });
      return result;
    }
    this.#lateError = window.setTimeout(
      () => {
        this.document.markError(result.line);
        this.#set({ error: result });
      },
      this.#state.busy ? 0 : ERROR_MS,
    );
    if (!this.#state.ready) this.#set({ ready: true });
    return result;
  }

  #show(scene: Extract<RunResult, { ok: true }>): void {
    this.#viewer?.show(scene.parts, scene.geometries, scene.unit);
    const materials = new Map(scene.geometries.map((geometry) => [geometry.id, geometry.materials]));
    for (const { geometry } of scene.parts) if (!materials.has(geometry)) materials.set(geometry, this.materials.get(geometry) ?? []);
    this.materials = materials;
    if (!this.#state.ready) performance.mark("alchemesh:first-scene");
    const { selected } = this.#state;
    this.#set({ ready: true, parts: scene.parts, unit: scene.unit });
    if (selected) this.select(scene.parts.some(({ name }) => name === selected) ? selected : null, false);
  }

  #selectAt(at: number): void {
    const statement = statements(this.document.text).find(({ from, to }) => at >= from && at <= to);
    const part = statement?.name && this.#state.parts.some(({ name }) => name === statement.name) ? statement.name : null;
    if (part !== this.#state.selected) this.select(part, false);
  }

  /** The last statement that assigns the part. */
  #statementOf(part: string): Statement | null {
    return statements(this.document.text).findLast(({ name }) => name === part) ?? null;
  }

  #log(entry: Entry extends infer E ? (E extends Entry ? Omit<E, "id"> : never) : never): void {
    this.#set({ log: [...this.#state.log, { id: `entry-${++this.#entry}`, ...entry } as Entry] });
  }

  #noteHistory(): void {
    this.#set({ canUndo: this.document.canUndo, canRedo: this.document.canRedo });
  }

  #set(change: Partial<State>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}
