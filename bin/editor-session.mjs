import { randomUUID } from "node:crypto";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const string = { type: "string" };
const shape = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
export const editorTools = [
  { name: "inspect", description: "Read the connected project, revision, selected part, numeric fields and dimensions.", inputSchema: shape({}) },
  { name: "eval", description: "Set one numeric field of the selection. Use the field name and revision from inspect.", inputSchema: shape({ revision: string, field: string, value: { type: "number" } }) },
  { name: "tx", description: "Undo the last editor step at the inspected revision.", inputSchema: shape({ action: { enum: ["undo"], type: "string" }, revision: string }) },
  { name: "export", description: "Save the connected scene to one GLB path.", inputSchema: shape({ paths: { type: "array", minItems: 1, maxItems: 1, items: string } }) },
];

/** A session has no fallback scene: losing the tab must never send an edit somewhere else. */
export async function connectEditor(port, root) {
  if (!/^\d{1,5}$/.test(port) || !Number(port) || Number(port) > 65535 || !globalThis.WebSocket) {
    throw new Error("Use --editor=PORT with Node 22 or later.");
  }
  const ticket = randomUUID();
  const file = join(root, "editor-" + randomUUID() + ".alchemesh-link");
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/api/local-mcp");
  let pending;
  let issued = false;
  const forget = () => {
    if (!issued) return;
    issued = false;
    try { unlinkSync(file); } catch { /* A redeemed ticket cannot be reused. */ }
  };
  const send = (message) => new Promise((resolve, reject) => {
    if (socket.readyState !== 1 || pending) return reject(Error("Editor disconnected"));
    const timer = setTimeout(() => {
      socket.close();
      finish({ error: "Editor timed out. Check the project before retrying." });
    }, 30000);
    function finish(reply) {
      clearTimeout(timer);
      pending = null;
      if (reply.error) reject(Error(reply.error));
      else resolve(reply);
    }
    pending = finish;
    socket.send(message);
  });
  socket.onmessage = ({ data }) => {
    if (data === "paired") return forget();
    if (data === "registered") return pending?.(data);
    try { pending?.(JSON.parse(data)); }
    catch { socket.close(); }
  };
  socket.onclose = () => {
    forget();
    pending?.({ error: "Editor disconnected. Check the project before retrying." });
  };
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () => reject(Error("Start the local playground with --mcp first."));
    });
    if (await send(ticket) !== "registered") throw Error("Cannot register the editor session");
    writeFileSync(file, "alchemesh:" + ticket, { mode: 0o600, flag: "wx" });
    issued = true;
    process.stderr.write("Connect project to MCP in the local editor and choose " + file + "\n");
  } catch (error) {
    socket.close();
    throw error;
  }
  return {
    close() { forget(); socket.close(); },
    async call(name, args, allow) {
      const tool = editorTools.find(t => t.name === name);
      if (!tool || tool.inputSchema.required.some(k => !Object.hasOwn(args, k))) throw Error("Check the editor tool arguments.");
      let path;
      if (name === "export") {
        if (!Array.isArray(args.paths) || args.paths.length !== 1 || typeof args.paths[0] !== "string" || !/\.glb$/i.test(args.paths[0])) throw Error("Choose one GLB path.");
        path = args.paths[0];
        allow(path);
      }
      const reply = await send(JSON.stringify({ name, args: path ? {} : args }));
      if (path) {
        const bytes = Buffer.from(reply.glb, "base64");
        if (bytes.toString("ascii", 0, 4) !== "glTF") throw Error("Invalid GLB");
        allow(path);
        writeFileSync(path, bytes, { flag: "wx" });
        return [false, "Saved " + bytes.length + " bytes", []];
      }
      return [false, JSON.stringify(reply), [], reply.version];
    },
  };
}
