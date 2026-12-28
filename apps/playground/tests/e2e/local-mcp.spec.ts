import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import { MUG as mug } from "./mug.ts";
import { Playground } from "./playground.ts";

function client(root: string, port?: string, log?: string) {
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
    const reply = JSON.parse((await lines.next()).value!);
    expect(reply.id).toBe(seq);
    expect(reply.error).toBeUndefined();
    if (process.env.MCP_PROOF) console.log(JSON.stringify({ request, reply, ms: performance.now() - start }));
    return reply.result;
  }
  return {
    async start() {
      await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "editor-test", version: "1" } });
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
    async close() {
      child.stdin.end();
      await ended;
    },
  };
}

test("the paired journal records observed editor versions without guessing sync state", async ({ page, baseURL }, info) => {
  const root = info.outputPath("journal");
  const log = join(root, "session.jsonl");
  const mcp = client(root, new URL(baseURL!).port, log);
  const playground = new Playground(page);
  try {
    await mcp.start();
    await mcp.call("inspect", {}, true);
    await playground.open();
    await playground.work(mug, "handle");
    await playground.properties.getByRole("button", { name: "All numbers" }).click();
    await page.getByRole("button", { name: "Connect Claude or GPT" }).click();
    const file = join(root, readdirSync(root).find(name => name.endsWith(".alchemesh-link"))!);
    const ticket = readFileSync(file, "utf8").split(":")[1];
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "Connect project to MCP" }).click(),
    ]);
    await chooser.setFiles(file);
    await page.getByRole("button", { name: "Disconnect MCP" }).waitFor();
    const radius = playground.properties.getByRole("textbox", { name: "torus major" });
    await radius.fill("29");
    await radius.press("Enter");
    await expect(playground.properties).toContainText("68 × 10 × 68 mm");
    const first = JSON.parse(await mcp.call("inspect"));
    const edit = { field: "torus major", value: 31.5, revision: first.revision };
    const second = JSON.parse(await mcp.call("eval", edit));
    await expect(playground.properties).toContainText("73 × 10 × 73 mm");
    await mcp.call("eval", edit, true);
    await mcp.call("export", { paths: ["mug.glb"] });
    const last = JSON.parse(await mcp.call("tx", { action: "undo", revision: second.revision }));
    await expect(playground.properties).toContainText("68 × 10 × 68 mm");
    expect([first.version, second.version, last.version]).toEqual([2, 3, 4]);
    const journal = readFileSync(log, "utf8");
    expect(journal.includes(ticket)).toBe(false);
    const rows = journal.trim().split("\n").map(line => JSON.parse(line));
    // Errors and the GLB response carry no version. Never reuse a previous call's version.
    expect(rows.map(row => row.rev)).toEqual([null, 2, 3, null, null, 4]);
    for (const row of rows) expect(row).toMatchObject({ stale_render: null, stale_export: null });
  } finally {
    await mcp.close();
  }
});

for (const first of ["editor", "MCP"]) {
  test(first + " starts a change, the other finishes it and the first undoes only the last step", async ({ page, baseURL }, info) => {
    const playground = new Playground(page);
    await playground.open();
    const root = info.outputPath("local");
    const mcp = client(root, new URL(baseURL!).port);
    const other = client(root);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const radius = playground.properties.getByRole("textbox", { name: "torus major" });
    const edit = async (value: number) => {
      await radius.fill(String(value));
      await radius.press("Enter");
    };
    try {
      await mcp.start();
      await other.start();
      await playground.work(mug, "handle");
      await playground.properties.getByRole("button", { name: "All numbers" }).click();
      await page.getByRole("button", { name: /^Projects: / }).click();
      const title = page.getByRole("textbox", { name: "Name", exact: true });
      await title.fill("Mug and spoon");
      await title.press("Enter");
      await expect(page.getByRole("listitem", { name: "Mug and spoon" })).toBeVisible();
      await page.keyboard.press("Escape");
      await button("Connect Claude or GPT").click();
      const connect = button("Connect project to MCP");
      await expect(connect).toBeVisible({ timeout: 3000 });
      await mcp.call("inspect", {}, true);
      const link = readdirSync(root).find(name => name.endsWith(".alchemesh-link"))!;
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), connect.click()]);
      if (process.env.MCP_PROOF) await page.screenshot({ path: join(root, "connect.png") });
      await chooser.setFiles(join(root, link));
      const disconnect = button("Disconnect MCP");
      await expect(disconnect).toBeVisible();
      expect(readdirSync(root)).not.toContain(link);
      const project = await page.evaluate(() => sessionStorage.getItem("alchemesh.project"));
      expect(project).toBeTruthy();
      const check = async (diameter: number, version: number, tag: string) => {
        const major = (diameter - 10) / 2;
        await expect(radius).toHaveValue(String(major));
        await expect(playground.properties).toContainText(diameter + " × 10 × " + diameter + " mm");
        await expect(playground.properties.locator('[aria-label="Color"]')).toHaveValue("#e6e0d1");
        const expected = mug.replace("torus(24,", "torus(" + major + ",");
        expect((await playground.script.innerText()).trim()).toBe(expected.trim());
        const scene = JSON.parse(await mcp.call("inspect"));
        const saved = await page.evaluate((id) => new Promise((resolve, reject) => {
          const request = indexedDB.open("alchemesh");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const get = request.result.transaction("projects").objectStore("projects").get(id!);
            get.onerror = () => reject(get.error);
            get.onsuccess = () => {
              request.result.close();
              const { id, version, script } = get.result;
              resolve({ id, version, script });
            };
          };
        }), project);
        expect(saved).toEqual({ id: project, version, script: expected });
        if (process.env.MCP_PROOF) console.log(JSON.stringify({ tag, saved }));
        expect(scene).toMatchObject({ project, version, selected: "handle", unit: "mm" });
        expect(scene.parts.map((p: { name: string }) => p.name)).toEqual(["body", "handle", "spoon"]);
        expect(scene.parts[1].size).toEqual([expect.closeTo(diameter, 5), expect.closeTo(10, 5), expect.closeTo(diameter, 5)]);
        expect(scene.fields["torus major"]).toBe(major);
        expect(await other.call("inspect")).toContain("parts=0");
        if (process.env.MCP_PROOF) {
          await page.screenshot({ path: join(root, tag + ".png") });
          await page.keyboard.press("ControlOrMeta+K");
          await page.keyboard.type("Download for games and the web");
          const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("option", { name: "Download for games and the web", exact: true }).click()]);
          await download.saveAs(join(root, "web-" + tag + "-" + (diameter - 58) + ".glb"));
        }
        const path = "mcp-" + tag + "-" + (diameter - 58) + ".glb";
        await mcp.call("export", { paths: [path] });
        expect(readFileSync(join(root, path)).toString("ascii", 0, 4)).toBe("glTF");
        return scene.revision;
      };
      const change = (revision: string, value: number, refused = false) => mcp.call("eval", { field: "torus major", value, revision }, refused);
      const start = await check(58, 1, "start");
      expect(await change(start, -2, true)).toContain("rejected");
      expect(JSON.parse(await mcp.call("inspect")).revision).toBe(start);
      if (first === "editor") await edit(29);
      else await change(start, 29);
      const next = await check(68, 2, "ten");
      expect(await change(start, 36, true)).toContain("stale");
      expect(await mcp.call("tx", { action: "undo", revision: start }, true)).toContain("stale");
      expect(JSON.parse(await mcp.call("inspect")).revision).toBe(next);
      if (first === "editor") await change(next, 31.5);
      else await edit(31.5);
      const last = await check(73, 3, "both");
      if (first === "editor") await page.getByRole("button", { name: /^Undo/ }).click();
      else await mcp.call("tx", { action: "undo", revision: last });
      await check(68, 4, "undo");
      // The first drawing can block the main thread past the five-second socket handshake, before the page
      // opens the channel or right after. Keep the real page and server clocks running.
      let delayed = false;
      await page.route("**/slow-view", async route => {
        await new Promise(resolve => setTimeout(resolve, 5500));
        delayed = true;
        await route.fulfill({ status: 204 });
      });
      await page.addInitScript((isBefore) => {
        const block = () => {
          const wait = new XMLHttpRequest();
          wait.open("GET", "/slow-view", false);
          wait.send();
        };
        const canvas = HTMLCanvasElement.prototype;
        const { getContext } = canvas;
        const Socket = window.WebSocket;
        if (isBefore) canvas.getContext = new Proxy(getContext, {
          apply(target, element, args) {
            if (args[0] === "webgl2") {
              canvas.getContext = getContext;
              block();
            }
            return Reflect.apply(target, element, args);
          },
        });
        else window.WebSocket = new Proxy(Socket, {
          construct(target, args) {
            window.WebSocket = Socket;
            const socket = Reflect.construct(target, args);
            block();
            return socket;
          },
        });
      }, first === "editor");
      await page.reload();
      await expect(disconnect).toBeVisible();
      expect(delayed).toBe(true);
      const reopened = await check(68, 4, "reopened");
      await mcp.call("export", { paths: ["../escape.glb"] }, true);
      if (first === "editor") {
        // Hold the validation request, revoke the connection, then release the real worker.
        await page.evaluate(() => {
          const original = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function (this: Worker, message: unknown) {
            Worker.prototype.postMessage = original;
            const worker = this as Worker;
            const end = worker.terminate.bind(worker);
            worker.terminate = () => { end(); Object.assign(window, { finished: true }); };
            Object.assign(window, { release: () => original.call(worker, message, {}) });
          };
        });
        const late = change(reopened, 39, true);
        await page.waitForFunction(() => "release" in window);
        await disconnect.click();
        await expect(disconnect).toBeHidden();
        await page.evaluate(() => (window as unknown as { release(): void }).release());
        await late;
        await page.waitForFunction(() => "finished" in window);
        await expect(radius).toHaveValue("29");
        await edit(30);
        await expect(playground.properties).toContainText("70 × 10 × 70 mm");
      } else {
        await page.getByRole("button", { name: /^Projects: / }).click();
        const list = page.getByRole("dialog", { name: "Projects" });
        await list.getByRole("button", { name: "Duplicate" }).click();
        await list.getByRole("listitem", { name: /copy/ }).getByRole("button", { name: "Open" }).click();
        await expect(disconnect).toBeHidden();
        // Disconnect happens before the new project has loaded.
        await expect(button("Projects: Mug and spoon copy")).toBeVisible();
        expect(await page.evaluate(() => sessionStorage.getItem("alchemesh.project"))).not.toBe(project);
        await mcp.call("inspect", {}, true);
        await playground.parts.getByRole("button", { name: "handle", exact: true }).click();
        await edit(30);
        await expect(playground.properties).toContainText("70 × 10 × 70 mm");
        await page.getByRole("button", { name: /^Projects: / }).click();
        await list.getByRole("button", { name: "New project" }).click();
        await expect(playground.script).toHaveText("");
        await playground.work(mug.replace("torus(24,", "torus(35,"), "handle");
        await expect(playground.properties).toContainText("80 × 10 × 80 mm");
        await change(reopened, 42, true);
        await expect(radius).toHaveValue("35");
        await page.getByRole("button", { name: /^Projects: / }).click();
        await list.getByRole("listitem", { name: "Mug and spoon", exact: true }).getByRole("button", { name: "Open" }).click();
        await expect(playground.script).toHaveText(mug.replace("torus(24,", "torus(29,"), { useInnerText: true });
      }
      await change(reopened, 39, true);
      await mcp.call("inspect", {}, true);
      expect(await other.call("inspect")).toContain("parts=0");
    } finally {
      await mcp.close();
      await other.close();
    }
  });
}
