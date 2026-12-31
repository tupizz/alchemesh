/** Two sides that share a code once, and everybody who is not one of them. The relay in the middle is this file. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { greet, nameOf, newCode, offer } from "../lib/pairing.mjs";

const text = (bytes) => new TextDecoder().decode(bytes);
const bytes = (value) => new TextEncoder().encode(value);
async function paired(code = newCode()) {
  const page = await offer(code);
  const agent = await greet(code);
  const { answer, session } = await page.accept(agent.hello);
  return { code, page, agent, hello: agent.hello, answer, inPage: session, inAgent: await agent.finish(answer) };
}

test("what one side writes, the other one reads, in both directions", async () => {
  const { inPage, inAgent } = await paired();
  assert.equal(inPage.name, inAgent.name);
  assert.equal(text(await inPage.open(1, await inAgent.seal(1, bytes("slope = 0.05")))), "slope = 0.05");
  assert.equal(text(await inAgent.open(1, await inPage.seal(1, bytes("done")))), "done");
});

test("a code is 128 random bits, and the name that the server sees does not give it away", async () => {
  const codes = new Set(Array.from({ length: 1000 }, newCode));
  assert.equal(codes.size, 1000);
  for (const code of codes) assert.match(code, /^[\w-]{22}$/);
  const [code] = codes;
  assert.match(await nameOf(code), /^[\w-]{22}$/);
  assert.notEqual(await nameOf(code), code);
});

test("a wrong code opens nothing on either side", async () => {
  const page = await offer(newCode());
  const stranger = await greet(newCode());
  assert.equal(await page.accept(stranger.hello), null);
  for (const garbled of [{}, { key: 1, proof: {} }, { key: "%", proof: "%%%" }]) assert.equal(await page.accept(garbled), null);
  await assert.rejects(stranger.finish({ key: stranger.hello.key, proof: stranger.hello.proof }));
});

test("a stranger who comes first does not take the place of the agent", async () => {
  const code = newCode();
  const page = await offer(code);
  await page.accept((await greet(newCode())).hello);
  assert.ok(await page.accept((await greet(code)).hello));
});

test("a page takes one agent, also when two come at the same moment", async () => {
  const code = newCode();
  const page = await offer(code);
  const both = await Promise.all([greet(code), greet(code)]);
  const taken = await Promise.all(both.map(({ hello }) => page.accept(hello)));
  assert.equal(taken.filter(Boolean).length, 1);
  assert.equal(await page.accept((await greet(code)).hello), null);
});

test("whoever has the code later cannot open what passed before", async () => {
  const code = newCode();
  const { hello, answer, inPage, inAgent } = await paired(code);
  const recorded = await inAgent.seal(1, bytes("secret"));
  // All that the code and the recording give: a new pairing with each side, played back.
  const late = await offer(code);
  const again = await late.accept(hello);
  assert.notEqual(again.session.name, inPage.name);
  await assert.rejects(again.session.open(1, recorded));
  await assert.rejects((await greet(code)).finish(answer));
});

test("a message that was changed, renumbered or sent back to its writer does not open", async () => {
  const { inPage, inAgent } = await paired();
  const sealed = await inAgent.seal(1, bytes("slope = 0.05"));
  for (const at of [0, 5, sealed.length - 1]) await assert.rejects(inPage.open(1, sealed.with(at, sealed[at] ^ 1)));
  await assert.rejects(inPage.open(2, sealed));
  await assert.rejects(inAgent.open(1, sealed));
  await assert.rejects(inPage.open(1, sealed.slice(0, 10)));
});

test("no number seals two messages with one key", async () => {
  const { inAgent } = await paired();
  await inAgent.seal(1, bytes("a"));
  await assert.rejects(inAgent.seal(1, bytes("b")));
  await inAgent.seal(3, bytes("c"));
  await assert.rejects(inAgent.seal(2, bytes("d")));
});
