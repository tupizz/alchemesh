import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { expect } from "@playwright/test";

/** An agent on this computer: the npm server over its standard input and output. */
export function client(root: string, port?: string, log?: string, agent = "editor-<b>test</b>\u202e\u2066") {
  mkdirSync(root, { recursive: true });
  const child = spawn(process.execPath, [resolve("../../bin/alchemesh-mcp.mjs"), "--root", root, ...(log ? ["--log", log] : []), ...(port ? ["--editor=" + port] : [])], {
    cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "test" }, stdio: ["pipe", "pipe", "inherit"],
  });
  const ended = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function rpc(method: string, params: object, notify = false) {
    const request = { jsonrpc: "2.0", method, params, ...(!notify && { id: ++seq }) };
    const start = performance.now();
    child.stdin.write(JSON.stringify(request) + "\n");
    if (notify) return;
    let reply = JSON.parse((await lines.next()).value!);
    while (reply.method) reply = JSON.parse((await lines.next()).value!);
    expect(reply.id).toBe(seq);
    expect(reply.error).toBeUndefined();
    if (process.env.MCP_PROOF) console.log(JSON.stringify({ request, reply, ms: performance.now() - start }));
    return reply.result;
  }
  return {
    async start() {
      await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: agent, version: "1" } });
      await rpc("notifications/initialized", {}, true);
      const { tools } = await rpc("tools/list", {});
      expect(tools.map((tool: { name: string }) => tool.name).sort()).toEqual(["eval", "export", "inspect", "tx"]);
      expect(Buffer.byteLength(JSON.stringify(tools))).toBeLessThanOrEqual(4200);
    },
    async call(name: string, args = {}, refused = false): Promise<string> {
      const result = await rpc("tools/call", { name, arguments: args });
      const text = result.content[0].text;
      expect(result.isError, text).toBe(refused);
      return text;
    },
    /** The picture of a view, as an address that a page can show. */
    async see(args: object): Promise<string> {
      const { content } = await rpc("tools/call", { name: "inspect", arguments: args });
      const image = content.find(({ type }: { type: string }) => type === "image");
      expect(image, content[0].text).toBeDefined();
      return `data:${image.mimeType};base64,${image.data}`;
    },
    async close() {
      child.stdin.end();
      await ended;
    },
  };
}
