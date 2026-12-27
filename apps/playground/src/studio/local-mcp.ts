import type { Field } from "../language/change.ts";
import type { State } from "./state.ts";

const BACK = "alchemesh.mcp.reload";

export interface Request {
  name: "inspect" | "eval" | "tx" | "export";
  args: { revision?: string; field?: string; value?: number; action?: string };
}

export function describeProject(state: State, project: string, version: number) {
  const fields = new Map<string, Field | null>();
  for (const field of state.fields ?? []) {
    if (typeof field.value !== "number" || field.file) continue;
    const name = (field.step + " " + field.label).trim();
    fields.set(name, fields.has(name) ? null : field);
  }
  const { selected, unit } = state;
  const revision = JSON.stringify([project, version, selected]);
  const parts = state.parts.map(({ name, measures }) => ({ name, size: measures?.size }));
  const values = Object.fromEntries([...fields].flatMap(([key, field]) => field ? [[key, field.value]] : []));
  return { fields, scene: { project, version, revision, selected, unit, parts, fields: values } };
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
