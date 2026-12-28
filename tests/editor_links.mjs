#!/usr/bin/env node
/**
 * The link to the online editor that both MCP servers offer after a change, and that `eval --editor-link` prints,
 * as the person who opens it gets it.
 *
 * node tests/editor_links.mjs             the npm programs
 * node tests/editor_links.mjs target/ci   also the native ones in that folder
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { loadAlchemesh } from "../lib/index.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const NATIVE = process.argv[2] && resolve(process.argv[2]);
const SERVERS = {
  "npm alchemesh-mcp": [process.execPath, join(REPO, "bin/alchemesh-mcp.mjs")],
  ...(NATIVE && { "alchemesh-mcp": [join(NATIVE, "alchemesh-mcp")] }),
};
const COMMANDS = {
  "npm alchemesh": [process.execPath, join(REPO, "bin/alchemesh.mjs")],
  ...(NATIVE && { alchemesh: [join(NATIVE, "alchemesh")] }),
};
const EDITOR = "https://editor.alchemesh.dev/#s=";
const MUG = 'units("mm")\nmug = cyl(40, 90) | shell(4, open_top=true)';
const TALLER = MUG.replace("90", "120");
const CUBE = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n";

/** The same server for every test, wherever this runs. */
const HERE = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(ALCHEMESH|SCULTA)_|^SSH_|^CODESPACES$|^REMOTE_CONTAINERS$/.test(name))
);

async function open([command, ...first], { args = ["--editor-link=local"], env = {} } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "alchemesh-editor-link-"));
  const child = spawn(command, [...first, "--root", cwd, ...args], { cwd, env: { ...HERE, ...env } });
  const closed = new Promise((done) => child.on("close", done));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stderr.resume();
  const ask = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
    return JSON.parse((await lines.next()).value).result;
  };
  return {
    cwd,
    ask,
    /** The answer of a tool: its own text, and what it says about the editor. */
    async call(name, args) {
      const { content, isError } = await ask("tools/call", { name, arguments: args });
      const about = content.filter(({ text }) => text?.startsWith("editor:"));
      assert.ok(about.length <= 1 && content.indexOf(about[0]) === (about.length ? content.length - 1 : -1), "the link is the last thing of the answer, once");
      return { isError, text: content[0].text, editor: about[0]?.text, address: /^editor: (\S+:\/\/\S+)/.exec(about[0]?.text)?.[1] };
    },
    async close() {
      child.stdin.end();
      await closed;
      rmSync(cwd, { recursive: true, force: true });
    },
  };
}

function get(address, { host, method = "GET", path } = {}) {
  const url = new URL(address);
  return new Promise((done, fail) => {
    const asked = request({ host: url.hostname, port: url.port, path: path ?? url.pathname, method, headers: host ? { host } : {} }, (answer) => {
      let body = "";
      answer.on("data", (piece) => (body += piece));
      answer.on("end", () => done({ status: answer.statusCode, headers: answer.headers, body }));
    });
    asked.on("error", fail).end();
  });
}

const unpack = (link) => {
  assert.ok(link?.startsWith(EDITOR), `not a link of the editor: ${link}`);
  return inflateRawSync(Buffer.from(link.slice(EDITOR.length), "base64url")).toString();
};
const linkIn = ({ body }) => /location\.replace\("([^"]*)"\)/.exec(body)?.[1];
/** The script that the editor gets when the person opens the address. */
const opened = async (address) => unpack(linkIn(await get(address)));

const engine = await loadAlchemesh();
/** The parts and the volumes that a script makes with nothing else around it, as in the editor. */
function volumes(script, files = {}) {
  const session = engine.createSession();
  for (const [name, text] of Object.entries(files)) session.insertAsset(name, Buffer.from(text));
  const { parts } = session.eval(script, { strict: false });
  session.free();
  return Object.fromEntries(Object.entries(parts).map(([name, { volume }]) => [name, Number(volume.toFixed(3))]));
}

/** Each one gets a server of its own. */
const TESTS = {
  "a mug and a change of it: the same address opens each one": async ({ call }) => {
    const first = await call("eval", { code: MUG });
    assert.equal(await opened(first.address), MUG);
    const second = await call("eval", { code: TALLER });
    assert.equal(second.address, first.address);
    assert.equal(await opened(second.address), TALLER);
    assert.ok(first.editor.length < 200, "the answer stays short");
  },
  "small edits open as one script that makes the whole scene": async ({ call }) => {
    await call("eval", { code: "side = 2\nplate = box(side, side, 1)\nspare = box(1, 1, 1, at=(9, 0, 0))" });
    await call("eval", { code: "plate = plate | cut(box(1, 1, 3))" });
    await call("eval", { code: "side = 3" });
    const { address } = await call("eval", { code: 'del("spare")\npost = box(side, 1, 1, at=(0, 9, 0))' });
    assert.deepEqual(volumes(await opened(address)), { plate: 3, post: 3 });
  },
  "undo and rollback open the scene that they went back to": async ({ call }) => {
    await call("eval", { code: "a = box(1, 1, 1)" });
    assert.equal((await call("tx", { action: "checkpoint", tag: "one" })).editor, undefined);
    await call("eval", { code: "b = box(2, 2, 2, at=(5, 0, 0))" });
    await call("eval", { code: "a = box(3, 1, 1)" });
    const undone = await call("tx", { action: "undo" });
    assert.deepEqual(volumes(await opened(undone.address)), { a: 1, b: 8 });
    const back = await call("tx", { action: "rollback", tag: "one" });
    assert.deepEqual(volumes(await opened(back.address)), { a: 1 });
    const again = await call("tx", { action: "undo" });
    assert.deepEqual(volumes(await opened(again.address)), { a: 1, b: 8 });
  },
  "a new start forgets the scripts before it": async ({ call }) => {
    await call("eval", { code: "a = box(1, 1, 1)" });
    assert.equal((await call("tx", { action: "reset" })).editor, undefined);
    const { address } = await call("eval", { code: "b = box(2, 2, 2)" });
    assert.equal(await opened(address), "b = box(2, 2, 2)");
  },
  "an answer that changes nothing has no link": async ({ call }) => {
    await call("eval", { code: MUG });
    const answers = [
      await call("inspect", {}),
      await call("inspect", { topic: "deform" }),
      await call("eval", { code: "section(mug, 0)" }),
      await call("eval", { code: "mug = nothing(1)" }),
      await call("tx", { action: "checkpoint" }),
      await call("tx", { action: "rollback", tag: "never" }),
      await call("export", { paths: ["mug.glb"] }),
    ];
    assert.deepEqual(answers.map(({ editor }) => editor), answers.map(() => undefined));
  },
  "the link makes no render or export look fresh": async ({ call }) => {
    const { address } = await call("eval", { code: MUG });
    await opened(address);
    await call("eval", { code: "lid = cyl(40, 4)" });
    await opened(address);
    assert.match((await call("inspect", {})).text, /sync: rev=r2 render=none export=none/);
  },
  "a scene whose export failed is still offered": async ({ call }) => {
    const { isError, address } = await call("eval", { code: MUG, out: ["mug.xyz"] });
    assert.ok(isError);
    assert.equal(await opened(address), MUG);
  },
  "a script in other letters arrives as it is": async ({ call }) => {
    const code = '# canção, 立方体, 🧊 and "quotes\np = box(1, 1, 1)';
    assert.equal(await opened((await call("eval", { code })).address), code);
  },
  "a file goes by its name, and no folder is in the link": async ({ call, cwd }) => {
    mkdirSync(join(cwd, "secret folder"));
    writeFileSync(join(cwd, "secret folder/cube.obj"), CUBE);
    const path = join(cwd, "secret folder/cube.obj");
    const code = `# from ${path}\na = load("secret folder/cube.obj")\nb = load('${path}') | move(3, 0, 0)\nc = box(1, 1, 1, at=(9, 0, 0)) | mat("no/file.here")`;
    const { editor, address } = await call("eval", { code });
    assert.match(editor, /\ndrop in the editor: cube\.obj$/);
    const script = await opened(address);
    assert.equal(script, `# from cube.obj\na = load("cube.obj")\nb = load('cube.obj') | move(3, 0, 0)\nc = box(1, 1, 1, at=(9, 0, 0)) | mat("no/file.here")`);
    assert.deepEqual(volumes(script, { "cube.obj": CUBE }), { a: 1, b: 1, c: 1 });
    const { editor: later } = await call("eval", { code: "a = box(1, 1, 1)\nb = box(1, 1, 1)\nc = box(1, 1, 1)" });
    assert.doesNotMatch(later, /drop in the editor/);
  },
  "a scene that no link can carry says why": async ({ call, cwd }) => {
    writeFileSync(join(cwd, "lib.alchemesh"), "def cube(s) = box(s, s, s)\n");
    const included = await call("eval", { code: 'include("lib.alchemesh")\np = cube(2)' });
    assert.ok(!included.isError, included.text);
    assert.match(included.editor, /^editor: no link .*includes another script/);
    await call("tx", { action: "reset" });
    for (const folder of ["one", "two"]) mkdirSync(join(cwd, folder));
    writeFileSync(join(cwd, "one/cube.obj"), CUBE);
    writeFileSync(join(cwd, "two/cube.obj"), CUBE.replaceAll("1", "2").replace(/^f.*$/gm, "") + CUBE.match(/^f.*$/gm).join("\n"));
    assert.match((await call("eval", { code: 'a = load("one/cube.obj")\nb = load("two/cube.obj")' })).editor, /two files with the name cube\.obj/);
  },
  "the page of the address says why, when only the opening finds out": async ({ call, cwd }) => {
    writeFileSync(join(cwd, "cube.obj"), CUBE);
    const { address } = await call("eval", { code: 'a = load("cube.obj")' });
    writeFileSync(join(cwd, "cube.obj"), "<img src=x>");
    const page = await get(address);
    assert.equal(page.status, 200);
    assert.equal(linkIn(page), undefined);
    assert.match(page.body, /cannot open in the editor[\s\S]*The reason: /);
    assert.doesNotMatch(page.body, /<img/);
    await call("tx", { action: "reset" });
    await call("eval", { code: `p = box(1, 1, 1)\n#${"x".repeat(400_000)}` });
    assert.match((await get(address)).body, /has 400018 bytes, and a link takes 400000/);
  },
  "nobody else reaches the scene": async ({ call }) => {
    const { address } = await call("eval", { code: MUG });
    const { port, pathname } = new URL(address);
    assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{22,}$/);
    const strangers = [
      { path: "/" }, { path: `${pathname}x` }, { path: `${pathname}/` }, { path: pathname.slice(0, -1) }, { path: `${pathname}?a=1` },
      { host: `evil.example:${port}` }, { host: `localhost:${port}` }, { host: "127.0.0.1" }, { method: "POST" }, { method: "OPTIONS" },
    ];
    for (const stranger of strangers) {
      const { status, body } = await get(address, stranger);
      assert.deepEqual({ status, body }, { status: 404, body: "" }, JSON.stringify(stranger));
    }
    const { headers } = await get(address);
    assert.equal(headers["access-control-allow-origin"], undefined);
    assert.equal(headers["cache-control"], "no-store");
    for (const { address: other } of Object.values(networkInterfaces()).flat().filter(({ internal, family }) => !internal && family === "IPv4")) {
      const answers = await new Promise((done) => connect({ host: other, port, timeout: 2000 }, () => done(true)).on("error", () => done(false)).on("timeout", () => done(false)));
      assert.equal(answers, false, `it listens on ${other}`);
    }
  },
  "somebody who connects and says nothing holds nobody for long": async ({ call }) => {
    const { address } = await call("eval", { code: MUG });
    const silent = connect({ host: "127.0.0.1", port: new URL(address).port }).on("error", () => {});
    assert.equal(await opened(address), MUG);
    silent.destroy();
  },
  "the port closes with the server": async ({ call, close }) => {
    const { address } = await call("eval", { code: MUG });
    const idle = connect({ host: "127.0.0.1", port: new URL(address).port }).on("error", () => {});
    await close();
    await assert.rejects(get(address), { code: "ECONNREFUSED" });
    idle.destroy();
  },
};

/** What the person chooses, or where the server runs, and what the answer has then. */
const MODES = {
  "--no-editor-link turns it off": { args: ["--no-editor-link"], link: "none" },
  "--editor-link=off turns it off": { args: ["--editor-link=off"], link: "none" },
  "--editor-link=full gives the whole link": { args: ["--editor-link=full"], link: "full" },
  "over SSH the browser is elsewhere": { args: [], env: { SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22" }, link: "full" },
  "what the person chose wins over SSH": { args: ["--editor-link=local"], env: { SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22" }, link: "local" },
};
for (const [name, { args, env, link }] of Object.entries(MODES)) {
  TESTS[name] = Object.assign(
    async ({ ask, call }) => {
      const { instructions } = await ask("initialize", {});
      await call("eval", { code: MUG });
      const { editor, address } = await call("eval", { code: TALLER });
      assert.equal(Boolean(instructions), link !== "none");
      if (link === "none") assert.equal(editor, undefined);
      if (link === "local") assert.equal(await opened(address), TALLER);
      if (link === "full") assert.equal(unpack(address), TALLER);
    },
    { start: { args, env } }
  );
}

let failures = 0;
const check = async (name, who, run) => {
  try {
    await run();
  } catch (error) {
    failures++;
    console.error(`FAIL ${who}: ${name}\n  ${error.message.replaceAll("\n", "\n  ")}`);
  }
};

const all = Object.entries(TESTS).flatMap(([name, test]) =>
  Object.entries(SERVERS).map(([who, program]) => () =>
    check(name, who, async () => {
      const server = await open(program, test.start);
      let isClosed = false;
      const close = async () => {
        if (!isClosed) await server.close();
        isClosed = true;
      };
      try {
        await test({ ...server, close });
      } finally {
        await close();
      }
    })
  )
);
// Four at a time: each one is a server with an engine.
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let run = all.shift(); run; run = all.shift()) await run();
}));

for (const [who, [command, ...first]] of Object.entries(SERVERS)) {
  await check("another word for the mode stops the server", who, async () => {
    const child = spawn(command, [...first, "--editor-link=maybe"], { cwd: tmpdir(), env: HERE });
    let stderr = "";
    child.stderr.on("data", (piece) => (stderr += piece));
    child.stdin.on("error", () => {}).end();
    assert.equal(await new Promise((done) => child.on("close", done)), 2);
    assert.match(stderr, /--editor-link must be local, full or off \(got 'maybe'\)/);
  });
}
const told = await Promise.all(Object.values(SERVERS).map(async (program) => {
  const server = await open(program);
  const { instructions } = await server.ask("initialize", {});
  await server.close();
  return instructions;
}));
await check("the instructions are the same in both servers, and an assistant that reads 512 letters gets what matters", Object.keys(SERVERS).join(" and "), () => {
  assert.equal(told[0], told.at(-1));
  assert.match(told[0].slice(0, 512), /After every change[\s\S]*Always give the person that address[\s\S]*does not come back/);
});

/** Each one gets `eval --editor-link` in a folder of its own. */
const COMMAND_TESTS = {
  "the options of the command are in the link": async (run) => {
    const { stdout } = await run('cup = cyl(40, 90)', "--unit", "mm", "--smooth", "30", "--pivot", "base");
    const script = unpack(/^editor: (\S+)$/m.exec(stdout)?.[1]);
    assert.match(script, /^units\("mm"\)$/m);
    assert.match(script, /^smooth\(30\)$/m);
    assert.match(script, /^pivot\("base"\)$/m);
    assert.deepEqual(volumes(script), volumes("cup = cyl(40, 90)"));
  },
  "the JSON has the link and the files to drop": async (run, cwd) => {
    mkdirSync(join(cwd, "private"));
    writeFileSync(join(cwd, "private", "cube.obj"), CUBE);
    const { stdout } = await run('cube = load("private/cube.obj")', "--json");
    const { editor, ok } = JSON.parse(stdout);
    assert.equal(ok, true);
    assert.deepEqual(editor.files, ["cube.obj"]);
    assert.equal(unpack(editor.link), 'cube = load("cube.obj")');
  },
  "a scene that cannot travel says why, and the command still works": async (run, cwd) => {
    writeFileSync(join(cwd, "more.alchemesh"), "side = 2");
    for (const [script, why, ...options] of [
      ['include("more.alchemesh")\nplate = box(side, 1, 1)', /includes another script/],
      ["new plate box 1 1 1", /reads only the pipe dialect/, "--dialect", "compact"],
    ]) {
      const { code, stdout, stderr } = await run(script, ...options);
      assert.equal(code, 0, stderr);
      assert.doesNotMatch(stdout, /editor/);
      assert.match(stderr, /^NOTE: no editor link for this scene: /m);
      assert.match(stderr, why);
    }
  },
};
await Promise.all(Object.entries(COMMAND_TESTS).flatMap(([name, test]) =>
  Object.entries(COMMANDS).map(([who, [command, ...first]]) =>
    check(name, who, async () => {
      const cwd = mkdtempSync(join(tmpdir(), "alchemesh-editor-link-"));
      const run = (script, ...options) => new Promise((done) => {
        const child = spawn(command, [...first, "eval", "--editor-link", ...options], { cwd, env: HERE });
        const said = { stdout: "", stderr: "" };
        for (const stream of ["stdout", "stderr"]) child[stream].on("data", (piece) => (said[stream] += piece));
        child.on("close", (code) => done({ code, ...said }));
        child.stdin.on("error", () => {}).end(script);
      });
      await test(run, cwd).finally(() => rmSync(cwd, { recursive: true, force: true }));
    })
  )
));

if (failures > 0) {
  console.error(`${failures} checks failed`);
  process.exit(1);
}
console.log(`OK ${Object.keys(TESTS).length + 2 + Object.keys(COMMAND_TESTS).length} checks on ${[...Object.keys(SERVERS), ...Object.keys(COMMANDS)].join(", ")}`);
