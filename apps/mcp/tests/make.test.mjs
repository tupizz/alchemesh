/**
 * The service as an assistant meets it, over HTTP. The scripts come from strangers, so most of this is about
 * what they must not be able to do.
 */
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { inflateRawSync } from "node:zlib";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { start } from "./server.mjs";

const MUG = 'units("mm")\nmug = cyl(40, 90) | shell(4, open_top=true)';
/** More than 20 s of work on a fast computer, and little memory. */
const ENDLESS =
  "a = sphere(1, segs=300, rings=150)\n" +
  Array.from({ length: 14 }, (_, k) => `n = len([a | cut(a, at=(0.31, 0.2${k}, 0.001*i)) for i in range(64)])`).join("\n");
/** A list that doubles until it needs more than 1.5 GB. */
const GREEDY = "a = [1, 2, 3, 4]\n" + "a = a + a\n".repeat(26) + "b = box(1, 1, 1)";

let service;
before(async () => (service = await start()));
after(() => service.stop());

const post = (body, headers = {}) =>
  fetch(service.url, { method: "POST", body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } });

/** An older program: one request, no handshake kept, and the answer as JSON or as a stream of one event. */
async function ask(method, params) {
  const response = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), { "mcp-protocol-version": "2025-06-18" });
  const text = await response.text();
  return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
}

async function make(args) {
  const { result } = await ask("tools/call", { name: "make", arguments: args });
  const text = result.content.map((part) => part.text).join("\n");
  const link = /^editor: (https:\S+)/m.exec(text)?.[1];
  return { failed: Boolean(result.isError), text, link, button: result._meta?.["alchemesh/editor"] };
}

/** What the editor unpacks from the address. */
const scriptIn = (link) => inflateRawSync(Buffer.from(new URL(link).hash.slice("#s=".length), "base64url")).toString();

test("a mug comes back with its size, and with a link and a button that open the same script", async () => {
  const mug = await make({ script: MUG });

  assert.equal(mug.failed, false, mug.text);
  assert.match(mug.text, /mug:.*WT=ok/);
  assert.match(mug.text, /size=\[80\.0+,80\.0+,90\.0+\]/);
  assert.ok(mug.link.startsWith("https://editor.alchemesh.dev/#s="));
  assert.equal(scriptIn(mug.link), MUG);
  assert.equal(mug.button, mug.link);
});

test("a mistake comes back as an error with its line and the name that was meant, and with no link", async () => {
  const wrong = await make({ script: 'units("mm")\nmug = cyl(40, 90)\nlid = cylinder_(41, 4)' });

  assert.equal(wrong.failed, true);
  assert.match(wrong.text, /line 3/);
  assert.match(wrong.text, /cylinder_/);
  assert.equal(wrong.link, undefined);
  assert.equal(wrong.button, undefined);
});

test("the scene of one request is not there in the next one", async () => {
  await make({ script: "first = box(1, 1, 1)" });
  const second = await make({ script: "second = first | move(1, 0, 0)" });

  assert.equal(second.failed, true);
  assert.match(second.text, /first/);
});

test("people stand in a scene, although their body is not in the engine", async () => {
  const scene = await make({ script: "ana = person(height=1.7)" });

  assert.equal(scene.failed, false, scene.text);
  const height = Number(/size=\[[\d.]+,[\d.]+,([\d.]+)\]/.exec(scene.text)[1]);
  assert.ok(Math.abs(height - 1.7) < 0.05, `the person is ${height} m high`);
});

test("letters of both fonts stand in a scene, and one that a font does not have is named", async () => {
  for (const font of ["round", "plain"]) {
    const scene = await make({ script: `sign = text3d("H", 2, 0.5, font="${font}")` });

    assert.equal(scene.failed, false, scene.text);
    const [, height, depth] = /size=\[[\d.]+,([\d.]+),([\d.]+)\]/.exec(scene.text).map(Number);
    assert.deepEqual([height, depth], [2, 0.5]);
  }

  const wrong = await make({ script: 'sign = text3d("\u015ei", 2, 0.5, font="round")' });
  assert.equal(wrong.failed, true);
  assert.match(wrong.text, /'\u015e'/);
});

test("the language and its topics are in the tool, and an unknown topic names the ones that exist", async () => {
  const { result } = await ask("tools/list", {});
  assert.deepEqual(result.tools.map((tool) => tool.name), ["make"]);
  assert.match(result.tools[0].inputSchema.properties.script.description, /cyl\(r,h/);

  const topic = await make({ topic: "curves" });
  assert.equal(topic.failed, false);
  assert.match(topic.text, /circle2d/);

  const unknown = await make({ topic: "bananas" });
  assert.equal(unknown.failed, true);
  assert.match(unknown.text, /curves/);
});

test("a call without a script says what to send", async () => {
  const nothing = await make({});
  assert.equal(nothing.failed, true);
  assert.match(nothing.text, /script/);
});

test("a script that does not end is stopped, others work meanwhile, and the next one works too", async () => {
  const endless = make({ script: ENDLESS });
  const beside = await make({ script: MUG });
  assert.equal(beside.failed, false, beside.text);

  const stopped = await endless;
  assert.equal(stopped.failed, true);
  assert.match(stopped.text, /10 s/);

  const next = await make({ script: MUG });
  assert.equal(next.failed, false, next.text);
  assert.equal(scriptIn(next.link), MUG);
});

test("the work stops when the assistant leaves", async () => {
  const leave = new AbortController();
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "make", arguments: { script: ENDLESS } } });
  const call = fetch(service.url, { method: "POST", body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, signal: leave.signal });
  setTimeout(() => leave.abort(), 500);
  await assert.rejects(call);

  while (!service.log().includes('"outcome":"left"')) await new Promise((done) => setTimeout(done, 50));
  assert.equal((await make({ script: MUG })).failed, false);
});

test("a script that asks for too much memory is refused, and the next one works", async () => {
  const greedy = await make({ script: GREEDY });
  assert.equal(greedy.failed, true);
  assert.match(greedy.text, /memory/);

  const next = await make({ script: MUG });
  assert.equal(next.failed, false, next.text);
});

test("twenty requests at the same time each get their own scene", async () => {
  const sizes = Array.from({ length: 20 }, (_, i) => i + 1);
  const scenes = await Promise.all(sizes.map((size) => make({ script: `part${size} = box(${size}, 1, 1)` })));

  scenes.forEach((scene, i) => {
    assert.equal(scene.failed, false, scene.text);
    assert.deepEqual([...scene.text.matchAll(/part(\d+):/g)].map((found) => Number(found[1])), [sizes[i]]);
    assert.ok(scene.text.includes(`size=[${sizes[i].toFixed(2)},`), scene.text);
    assert.equal(scriptIn(scene.link), `part${sizes[i]} = box(${sizes[i]}, 1, 1)`);
  });
});

test("a script reads no file and no address, and does not learn which files exist", async () => {
  const folder = mkdtempSync(join(tmpdir(), "alchemesh-remote-"));
  const there = join(folder, "there.obj");
  writeFileSync(there, "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  let visits = 0;
  const site = createServer((_, response) => (visits++, response.end("v 0 0 0"))).listen(0, "127.0.0.1");
  await new Promise((done) => site.on("listening", done));

  const about = async (script, name) => {
    const { failed, text } = await make({ script });
    assert.equal(failed, true, `${script} worked`);
    return text.replaceAll(name, "NAME");
  };
  const missing = join(folder, "missing.obj");
  assert.equal(await about(`a = load("${there}")`, there), await about(`a = load("${missing}")`, missing));
  assert.equal(await about(`include("${there}")`, there), await about(`include("${missing}")`, missing));
  await about('a = load("../../../assets/person/person.bin")', "");
  await about(`a = load("http://127.0.0.1:${site.address().port}/a.obj")`, "");
  assert.equal(visits, 0);
  site.close();
});

test("a request over 100 KB is refused before anything reads it", async () => {
  const call = (length) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "make", arguments: { script: `a = box(1, 1, 1) #${"x".repeat(length)}` } } });

  const over = await post(call(100_000));
  assert.equal(over.status, 413);

  const under = await post(call(90_000));
  assert.equal(under.status, 200);
  assert.match(await under.text(), /size=\[1/);
});

test("a body that is no JSON, or no request, is refused with an error that a program can read", async () => {
  for (const body of ["this is not JSON", "", '{"half":', "[]", "7"]) {
    const response = await post(body);
    assert.equal(response.status, 400, `${body} got ${response.status}`);
    assert.equal(typeof (await response.json()).error.message, "string");
  }
});

test("a list of requests in one body is refused, and makes no scene", async () => {
  const scenes = Array.from({ length: 5 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "tools/call", params: { name: "make", arguments: { script: `listed${i} = box(1, 1, 1)` } } }));
  const list = JSON.stringify(scenes);
  const made = () => service.log().split('"outcome":"made"').length;
  const before = made();

  for (const body of [list, ` \r\n\t${list}`, `\uFEFF${list}`, JSON.stringify(scenes.slice(0, 1))]) {
    // The first version of the protocol over HTTP is the only one that had lists.
    const response = await post(body, { "mcp-protocol-version": "2025-03-26" });
    assert.equal(response.status, 400, JSON.stringify(body.slice(0, 20)));
    assert.match((await response.json()).error.message, /one request/);
  }
  assert.equal(made(), before);
});

test("the log has neither the script nor the link, whatever goes wrong", async () => {
  const secret = "zebra_9041";
  const scripts = [`${secret} = box(1, 1, 1)`, `${secret} = nothing(1)`, `a = load("${secret}.obj")`, `${GREEDY}\n${secret} = 1`];
  const links = [];
  for (const script of scripts) links.push((await make({ script })).link);
  await make({ topic: secret });
  await make({ [secret]: 1 });
  await post(`${secret} is not JSON`);
  await ask(secret, {});

  const log = service.log();
  assert.ok(log.includes('"outcome":"made"'), "the log says how each request ended");
  assert.ok(!log.includes(secret), log);
  assert.ok(!log.includes(links[0].slice(-20)), log);
  assert.ok(!log.includes("#s="), log);
});

test("a scene whose link is too long to repeat has the whole link in the button only", async () => {
  // Text that does not get much shorter when packed.
  let seed = 1;
  const noise = Array.from({ length: 30_000 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[(seed = (seed * 48271) % 2147483647) % 36]).join("");
  const script = `a = box(1, 1, 1) #${noise}`;
  const scene = await make({ script });

  assert.equal(scene.failed, false);
  assert.equal(scene.link, undefined);
  assert.ok(scene.text.length < 2_000);
  assert.equal(scriptIn(scene.button), script);
});

test("a scene of a thousand parts does not fill the conversation, and says how much it left out", async () => {
  const scene = await make({ script: "a = box(1, 1, 1)\n" + Array.from({ length: 1000 }, (_, i) => `part${i} = a | move(${i}, 0, 0)`).join("\n") });

  assert.equal(scene.failed, false, scene.text);
  assert.ok(scene.text.length < 45_000, `${scene.text.length} letters`);
  assert.match(scene.text, /part0:/);
  assert.match(scene.text, /\d+ more lines/);
  assert.ok(scene.link);
});

for (const [name, options] of [["today", {}], ["that asks which version the server speaks", { versionNegotiation: { mode: "auto" } }]]) {
  test(`the official client ${name} finds the tool, its page and the rule about the link`, async () => {
    const client = new Client({ name: "test", version: "1" }, options);
    await client.connect(new StreamableHTTPClientTransport(new URL(service.url)));
    assert.match(client.getInstructions(), /editor/);

    const { tools } = await client.listTools();
    const page = await client.readResource({ uri: tools[0]._meta.ui.resourceUri });
    assert.equal(page.contents[0].mimeType, "text/html;profile=mcp-app");

    const mug = await client.callTool({ name: "make", arguments: { script: MUG } });
    assert.match(mug.content[0].text, /mug:/);
    await client.close();
  });
}

test("a program that waits for news of the tools is told at once that there will be none", { timeout: 20_000 }, async () => {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL(service.url)));

  const news = await client.listen({ toolsListChanged: true, resourcesListChanged: true });

  assert.equal(await news.closed, "graceful");
  await client.close();
});

test("a part here has at most 200,000 faces, whatever the program of a person can do, and the text says so", async () => {
  // A cube divided 7 times has 6 * 4^7 = 98,304 faces, and one more time makes 393,216.
  const most = await make({ script: "a = box(1, 1, 1) | subsurf(4) | subsurf(3)" });
  assert.equal(most.failed, false, most.text);
  const more = await make({ script: "a = box(1, 1, 1) | subsurf(4) | subsurf(4)" });
  assert.equal(more.failed, true);
  assert.match(more.text, /393216 faces.*200000/);

  const { result } = await ask("tools/list", {});
  assert.match(result.tools[0].inputSchema.properties.script.description, /200k faces\/part/);
  assert.match((await make({ topic: "limits" })).text, /Faces per part \/ prototype: 200,000 max/);
  assert.match((await make({ topic: "limits" })).text, /32 MB file size, 200,000 faces/);
});
