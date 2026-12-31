import { statements } from "../language/statements.ts";
import { LONGEST_NAME } from "../room/person.ts";
import type { State } from "./state.ts";

const BACK = "alchemesh.mcp.reload";
/** Characters of a script that one answer has. A motion can have millions, and nobody can read that. */
export const LONGEST = 100_000;
/** Pixels of the longer side of what the person has on the screen. */
export const SEEN = 1280;
/** An agent goes on from what it read lately. */
const MOST = 20;

export interface Request {
  name: "inspect" | "eval" | "tx" | "export";
  /** What the agent calls itself. */
  by?: string;
  args: { revision?: string; code?: string; replace?: string; part?: string; view?: string; action?: string };
}

/** A script that the agent knows, by its revision. */
export type Told = Map<string, string>;
/** What the agent changed, by the revision that it got for that. */
export type Made = Map<string, { before: string; after: string }>;

export function keepLast<T>(all: Map<string, T>, revision: string, value: T): void {
  all.delete(revision);
  all.set(revision, value);
  if (all.size > MOST) all.delete(all.keys().next().value!);
}

/** The page shows it beside each change, so it is short and has no signs of its own. */
export const callerOf = (by: unknown): string => String(by ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, LONGEST_NAME) || "Agent";

/** What an agent reads of the open project. All of it is data that people wrote. */
export function describeProject({ selected, unit, parts, error, warnings }: State, project: string, version: number, script: string) {
  return {
    project,
    version,
    revision: `${project}:${version}`,
    selected,
    unit,
    parts: parts.map(({ name, measures }) => ({ name, size: measures?.size })),
    ...(error && { error: `${error.line ? `line ${error.line}: ` : ""}${error.message}` }),
    ...(warnings.length && { warnings }),
    ...shown(script),
  };
}

export function shown(script: string): { script: string } | { note: string } {
  return script.length > LONGEST ? { note: `The script has ${script.length} characters. Inspect one part.` } : { script };
}

/** The statements that make one part, or one number. */
export function stepsOf(script: string, part: string): string {
  const steps = statements(script).filter(({ name }) => name === part);
  if (!steps.length) throw Error(`No statement has the name ${part}.`);
  return steps.map(({ from, to }) => script.slice(from, to)).join("\n");
}

export function localEditor(): boolean {
  const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
  return location.protocol === "http:" && ["127.0.0.1", "localhost"].includes(location.hostname)
    && !!entry?.serverTiming?.some(timing => timing.name === "local-mcp");
}

/** A ticket works once. Only the same tab reloading the same project can use its successor. */
export function returning(project: string): { ticket: string; selected: string | null } | null {
  try {
    const saved = sessionStorage.getItem(BACK);
    sessionStorage.removeItem(BACK);
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    if (!saved || !localEditor() || entry?.type !== "reload" || location.hash) return null;
    const data = JSON.parse(saved);
    return data.project === project ? data : null;
  } catch { return null; }
}

export function linkProject(ticket: string, project: string, selected: () => string | null,
  respond: (request: Request) => Promise<object>, status: (connected: boolean) => void) {
  if (!localEditor() || !/^[a-f0-9-]{36}$/.test(ticket)) throw Error("Choose the .alchemesh-link file created by this MCP session.");
  // The browser delivers the ticket with the handshake, even while this page is busy drawing.
  const socket = new WebSocket("ws://" + location.host + "/api/local-mcp", ticket);
  let resume = "";
  const leave = () => {
    if (resume && socket.readyState === WebSocket.OPEN) {
      try { sessionStorage.setItem(BACK, JSON.stringify({ project, ticket: resume, selected: selected() })); }
      catch { /* Reload without the connection. */ }
    }
    socket.close(4000);
    status(false);
  };
  addEventListener("pagehide", leave);
  socket.onclose = () => {
    removeEventListener("pagehide", leave);
    status(false);
  };
  socket.onmessage = async ({ data }) => {
    if (!resume) {
      if (!/^[a-f0-9-]{36}$/.test(data)) return socket.close();
      resume = data;
      status(true);
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(await respond(JSON.parse(data))));
    } catch (error) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ error: (error as Error).message }));
    }
  };
  return () => {
    removeEventListener("pagehide", leave);
    socket.onmessage = socket.onclose = null;
    socket.close();
  };
}
