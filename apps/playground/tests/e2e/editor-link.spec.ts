import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Page, test } from "@playwright/test";
import { MUG } from "./mug.ts";
import { Playground } from "./playground.ts";

const CUBE = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n";

/** The MCP server as an assistant starts it. ALCHEMESH_MCP takes the native one. */
async function assistant(root: string) {
  mkdirSync(root, { recursive: true });
  const native = process.env.ALCHEMESH_MCP;
  const command = native ? [resolve(native)] : [process.execPath, resolve("../../bin/alchemesh-mcp.mjs")];
  const child = spawn(command[0], [...command.slice(1), "--root", root, "--editor-link=local"], { cwd: root, stdio: ["pipe", "pipe", "inherit"] });
  const ended = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const call = async (name: string, args = {}): Promise<string> => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) + "\n");
    const { result } = JSON.parse((await lines.next()).value!);
    const text = result.content.map((piece: { text: string }) => piece.text).join("\n");
    expect(result.isError ?? false, text).toBe(false);
    return text;
  };
  return {
    /** What the assistant gets after a change: the address that it offers, and the files to drop. */
    async change(code: string) {
      const text = await call("eval", { code });
      return { address: /^editor: (http:\S+)/m.exec(text)![1], files: /^drop in the editor: (.*)$/m.exec(text)?.[1] };
    },
    /** Each part with its size, as the assistant sees them. */
    async sizes(): Promise<Record<string, number[]>> {
      const text = await call("inspect");
      return Object.fromEntries([...text.matchAll(/^- (\w+): .*size=\[([^\]]*)\]/gm)].map(([, name, size]) => [name, size.split(",").map(Number)]));
    },
    async close() {
      child.stdin.end();
      await ended;
    },
  };
}

/** The real page answers for the address of the site. */
async function siteIsThisBuild(page: Page, baseURL: string) {
  // The editor asks the first address for projects. The tests stay on this computer.
  await page.route("https://alchemesh.dev/**", (route) => route.abort());
  await page.route("https://editor.alchemesh.dev/**", async (route) => {
    const { pathname, search } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: baseURL + pathname + search }) });
  });
}

/** The space that each part takes in the scene, which is what the assistant sees too. The fields of a turned part have its own measures. */
async function sizesOnThePage(playground: Playground): Promise<Record<string, number[]>> {
  const all: Record<string, number[]> = {};
  for (const name of await playground.partNames.allTextContents()) {
    await playground.parts.getByRole("button", { name, exact: true }).click();
    await expect(playground.properties.getByRole("heading", { name })).toBeVisible();
    const numbers = playground.properties.getByRole("button", { name: "All numbers" });
    if ((await numbers.getAttribute("aria-expanded")) === "false") await numbers.click();
    const size = /([\d.,]+) × ([\d.,]+) × ([\d.,]+)/.exec(await playground.properties.innerText())!;
    all[name] = size.slice(1).map((number) => Number(number.replaceAll(",", "")));
  }
  return all;
}

async function expectFields(playground: Playground, part: string, sides: Record<string, string>) {
  await playground.parts.getByRole("button", { name: part, exact: true }).click();
  for (const [side, value] of Object.entries(sides)) {
    const field = playground.properties.getByRole("textbox", { name: side, exact: true });
    await expect(field).toBeEnabled();
    await expect(field).toHaveValue(value);
  }
}

test("the address of an assistant opens the mug, and after a change the changed mug", async ({ page, baseURL }, info) => {
  const mcp = await assistant(info.outputPath("project"));
  const playground = new Playground(page);
  try {
    await siteIsThisBuild(page, baseURL!);
    const first = await mcp.change(MUG);
    await playground.appear(first.address);
    await expect(page).toHaveURL(/^https:\/\/editor\.alchemesh\.dev\//);
    await expect(playground.partNames).toHaveText(["body", "handle", "spoon"]);
    const before = await sizesOnThePage(playground);
    expect(before).toEqual(await mcp.sizes());
    expect(before.body).toEqual([80, 80, 95]);
    await expectFields(playground, "body", { Width: "80", Depth: "80", Height: "95" });
    await page.screenshot({ path: info.outputPath("mug.png") });

    // An edit of what is there, and not the whole script again.
    const second = await mcp.change('body = cyl(40, 120, z0=0) | cut(cyl(36, 120, z0=4)) | mat("clay", color=(0.2, 0.45, 0.7))\ndel("spoon")');
    expect(second.address).toBe(first.address);
    await playground.appear(second.address);
    await expect(playground.partNames).toHaveText(["body", "handle"]);
    const after = await sizesOnThePage(playground);
    expect(after).toEqual(await mcp.sizes());
    expect(after.body).toEqual([80, 80, 120]);
    await expectFields(playground, "body", { Width: "80", Depth: "80", Height: "120" });
    await page.screenshot({ path: info.outputPath("changed-mug.png") });
  } finally {
    await mcp.close();
  }
});

test("a scene with a file opens after the person drops the file that the answer names", async ({ page, baseURL }, info) => {
  const root = info.outputPath("project");
  const mcp = await assistant(root);
  const playground = new Playground(page);
  try {
    mkdirSync(join(root, "private"));
    writeFileSync(join(root, "private", "cube.obj"), CUBE);
    await siteIsThisBuild(page, baseURL!);
    const { address, files } = await mcp.change('units("mm")\npost = load("private/cube.obj") | scale(20)');
    expect(files).toBe("cube.obj");
    await playground.appear(address);
    const missing = page.getByRole("region", { name: "3D view" }).getByRole("alert");
    await expect(missing).toContainText("This page does not have cube.obj.");
    expect(page.url()).not.toContain("private");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), missing.getByRole("button", { name: "Choose file" }).click()]);
    await chooser.setFiles(join(root, "private", "cube.obj"));
    await expect(playground.partNames).toHaveText(["post"]);
    expect(await sizesOnThePage(playground)).toEqual(await mcp.sizes());
  } finally {
    await mcp.close();
  }
});
