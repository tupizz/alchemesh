import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import { MUG as mug } from "./mug.ts";
import { Playground } from "./playground.ts";

/** The line of the handle with another radius. Its outside diameter is twice the radius and 10 mm of tube. */
const ring = (radius: number) => mug.split("\n")[2].replace("torus(24,", "torus(" + radius + ",");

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
      await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "editor-<b>test</b>\u202e\u2066", version: "1" } });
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
    const edit = { code: ring(31.5), revision: first.revision };
    const second = JSON.parse(await mcp.call("eval", edit));
    await expect(playground.properties).toContainText("73 × 10 × 73 mm");
    await mcp.call("eval", { ...edit, code: ring(40), revision: "none" }, true);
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
  test(first + " starts a change, the other finishes it and undo takes back a step of its own side", async ({ page, baseURL }, info) => {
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
        expect(scene.script).toBe(expected);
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
      const change = (revision: string, value: number, refused = false) => mcp.call("eval", { code: ring(value), revision }, refused);
      const start = await check(58, 1, "start");
      expect(await change(start, -2, true)).toContain("torus");
      expect(JSON.parse(await mcp.call("inspect")).revision).toBe(start);
      if (first === "editor") await edit(29);
      else await change(start, 29);
      const next = await check(68, 2, "ten");
      // The agent reads the line that the person wrote, and learns that its own is not the newest.
      if (first === "editor") expect(await change(start, 36, true)).toContain(ring(29));
      expect(await mcp.call("tx", { action: "undo", revision: start }, true)).toContain("change of yours");
      expect(JSON.parse(await mcp.call("inspect")).revision).toBe(next);
      if (first === "editor") await change(next, 31.5);
      else await edit(31.5);
      await check(73, 3, "both");
      // The person wrote over the line of the agent, so the agent has nothing there to take back.
      if (first === "MCP") expect(await mcp.call("tx", { action: "undo" }, true)).toContain(ring(31.5));
      await page.getByRole("button", { name: /^Undo/ }).click();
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

const FOREST = `units("m")
slope = 0.15 # how steep the ground is
def h(x, y) = slope*(x + 6)
land = heightfield([[h(i - 6, j - 4) for i in range(13)] for j in range(9)], cell=1, base=-0.6) | color(0.36, 0.42, 0.2)
stump = cyl(0.3, 0.5, z0=1) | color(0.5, 0.3, 0.2)
light("point", at=(0, 0, 6), intensity=200)
`;

test("an agent sees the scene as the person has it on the screen, and from a side that it names", async ({ page, baseURL }, info) => {
  const root = info.outputPath("views");
  const mcp = client(root, new URL(baseURL!).port);
  const playground = new Playground(page);
  page.setDefaultTimeout(8000);
  /** What is in the middle of a picture: the strongest of its three colours. */
  const middle = (address: string) =>
    page.evaluate(async (address) => {
      const image = new Image();
      image.src = address;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      canvas.drawImage(image, 0, 0);
      const [red, green, blue] = canvas.getImageData(image.width / 2, image.height / 2, 1, 1).data;
      return { color: red > 1.5 * Math.max(green, blue) ? "red" : blue > 1.5 * Math.max(red, green) ? "blue" : "none", width: image.width };
    }, address);
  try {
    await mcp.start();
    await playground.open();
    // The red wall stands in front of the blue one, so each side of the scene has one colour.
    await playground.work('red = box(4, 0.2, 4, at=(0, -1, 0)) | color(0.8, 0.05, 0.05)\nblue = box(4, 0.2, 4, at=(0, 1, 0)) | color(0.05, 0.05, 0.8)\n', "red");
    await page.getByRole("button", { name: "Connect Claude or GPT" }).click();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Connect project to MCP" }).click()]);
    await chooser.setFiles(join(root, readdirSync(root).find((name) => name.endsWith(".alchemesh-link"))!));
    await page.getByRole("button", { name: "Disconnect MCP" }).waitFor();
    expect((await middle(await mcp.see({ view: "front" }))).color).toBe("red");
    expect((await middle(await mcp.see({ view: "back" }))).color).toBe("blue");
    const { x, y } = await playground.middle();
    await page.mouse.move(x, y);
    await playground.fit("1");
    const seen = await middle(await mcp.see({ view: "screen" }));
    expect(seen.color).toBe("red");
    expect(seen.width).toBeLessThanOrEqual(1280);
    // The person hides the red wall, and the agent sees what they see.
    await playground.parts.filter({ hasText: "red" }).getByRole("button", { name: /hide/i }).click();
    expect((await middle(await mcp.see({ view: "screen" }))).color).toBe("blue");
    expect(await mcp.call("inspect", { view: "front", part: "nothing" }, true)).toContain("blue, red");
  } finally {
    await mcp.close();
  }
});

test("an agent works in the open scene: what the person did stays, and undo takes back one change of the agent", async ({ page, baseURL }, info) => {
  const root = info.outputPath("forest");
  const mcp = client(root, new URL(baseURL!).port);
  const playground = new Playground(page);
  const call = async (name: string, args = {}) => JSON.parse(await mcp.call(name, args));
  page.setDefaultTimeout(8000);
  const script = async () => (await playground.script.innerText()).trim();
  const heightOf = (scene: { parts: { name: string; size: number[] }[] }) => scene.parts.find(({ name }) => name === "land")!.size[2];
  let loads = 0;
  page.on("load", () => loads++);
  try {
    await mcp.start();
    await playground.open();
    await playground.work(FOREST, "stump");
    await page.getByRole("button", { name: "Connect Claude or GPT" }).click();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Connect project to MCP" }).click()]);
    await chooser.setFiles(join(root, readdirSync(root).find((name) => name.endsWith(".alchemesh-link"))!));
    await page.getByRole("button", { name: "Disconnect MCP" }).waitFor();

    const first = await call("inspect");
    expect(first.script).toBe(FOREST);
    expect((await call("inspect", { part: "stump" })).script).toBe(FOREST.split("\n")[4]);
    // The ground rises 12 m times the slope, and its base is 0.6 m under zero.
    expect(heightOf(first)).toBeCloseTo(0.15 * 12 + 0.6, 4);

    // The person paints the stump after the agent read the scene.
    await playground.properties.locator('[aria-label="Color"]').first().evaluate((field: HTMLInputElement) => {
      field.value = "#336699";
      for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
    });
    await expect.poll(script).toContain("color(0.2, 0.4, 0.6)");

    if (process.env.MCP_PROOF) await page.screenshot({ path: join(root, "person.png") });
    const flatter = await call("eval", { code: "slope = 0.05", revision: first.revision });
    expect(heightOf(flatter)).toBeCloseTo(0.05 * 12 + 0.6, 4);
    // The answer has the script again, because the person changed it too.
    expect(flatter.script).toContain("color(0.2, 0.4, 0.6)");
    const stone = await call("eval", { code: "stone = sphere(0.3, at=(2, 0, 2))", revision: flatter.revision });
    expect(stone.parts.map(({ name }: { name: string }) => name)).toEqual(["stone"]);
    expect(stone.script).toBeUndefined();
    await expect(playground.partNames.filter({ hasText: "stone" })).toBeVisible();
    await call("eval", { code: 'light("point", at=(0, 0, 6), intensity=90)', replace: 'light("point", at=(0, 0, 6), intensity=200)', revision: stone.revision });

    if (process.env.MCP_PROOF) await page.screenshot({ path: join(root, "agent.png") });

    // Both changed the same line: the agent reads the line of now, and the paint stays.
    const same = await mcp.call("eval", { code: "stump = cyl(0.4, 0.5, z0=1) | color(0.5, 0.3, 0.2)", revision: first.revision }, true);
    expect(same).toContain("stump = cyl(0.3, 0.5, z0=1) | color(0.2, 0.4, 0.6)");
    // An error stays with the agent.
    const before = await script();
    const { revision } = await call("inspect");
    expect(await mcp.call("eval", { code: "stone = sphere(oops)", revision }, true)).toContain("oops");
    expect(await script()).toBe(before);
    await expect(playground.scriptError).toHaveCount(0);

    // The first of three changes goes. The paint, the stone and the lamp stay.
    await call("tx", { action: "undo", revision: flatter.revision });
    await expect.poll(script).toBe(before.replace("slope = 0.05", "slope = 0.15"));
    // Without a name it is the newest one, and what the person did is never one of them.
    await call("tx", { action: "undo" });
    await call("tx", { action: "undo" });
    await expect.poll(script).toBe(FOREST.replace("color(0.5, 0.3, 0.2)", "color(0.2, 0.4, 0.6)").trim());
    expect(await mcp.call("tx", { action: "undo" }, true)).toContain("no change of yours");
    // The page says who did each of the six, and what. The name is only text, and what was refused is not there.
    await expect(playground.conversation.locator("summary span")).toHaveText([...Array(3).fill("editor-btestb edited the script"), ...Array(3).fill("editor-btestb took back a change")]);
    await playground.conversation.locator("summary").first().click();
    await expect(playground.conversation.locator("ins").first()).toHaveText("slope = 0.05 # how steep the ground is");
    await expect(playground.conversation.locator("del").first()).toHaveText("slope = 0.15 # how steep the ground is");
    expect(loads).toBe(1);
  } finally {
    await mcp.close();
  }
});
