/** What a link carries, and what a link that somebody else made cannot do. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHash, type Seen, toLink } from "../../src/studio/share.ts";

const PAGE = "https://editor.alchemesh.dev/?from=somewhere#edit=AAAAAAAAAAAAAAAAAAAAAA";
const SCRIPT = 'units("mm")\nstem = cyl(5, 300)  # Luminária 💡\n';
const SEEN: Seen = { pose: { yaw: -0.95, pitch: 0.3, distance: 512.25, target: [0, -12.5, 150], isOrthographic: true }, shading: "wire", hidden: ["stem"] };
const hashOf = (link: string) => link.slice(link.indexOf("#"));
/** A view that somebody else wrote, after a script of ours. */
const withView = async (text: string) => {
  const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
  return `${hashOf(await toLink(SCRIPT, PAGE))}&view=${Buffer.from(packed).toString("base64url")}`;
};

test("a link brings the scene as somebody saw it, and nothing of the address that it was made at", async () => {
  const link = await toLink(SCRIPT, PAGE, SEEN);
  assert.deepEqual(await fromHash(hashOf(link)), { script: SCRIPT, seen: SEEN });
  assert.ok(link.startsWith("https://editor.alchemesh.dev/?from=somewhere#s="));
  assert.ok(!link.includes("edit="));
});

test("a link of before has a script and no view, and an address without a scene has neither", async () => {
  assert.deepEqual(await fromHash(hashOf(await toLink(SCRIPT, PAGE))), { script: SCRIPT, seen: null });
  for (const hash of ["", "#", "#edit=AAAAAAAAAAAAAAAAAAAAAA"]) assert.equal(await fromHash(hash), null);
});

test("the view makes a link less than 200 letters longer", async () => {
  const pose = { yaw: 1 / 3, pitch: -1 / 7, distance: 1000 / 3, target: [100 / 3, -200 / 7, 1e-17] as [number, number, number], isOrthographic: false };
  const longer = (await toLink(SCRIPT, PAGE, { pose, shading: "material", hidden: [] })).length - (await toLink(SCRIPT, PAGE)).length;
  assert.ok(longer < 200, `${longer}`);
});

test("a link from straight above or below opens there", async () => {
  const from = async (pitch: number) => (await fromHash(await withView(JSON.stringify({ ...SEEN, pose: { ...SEEN.pose, pitch } }))))!.seen!.pose;
  for (const pitch of [Math.PI / 2, -Math.PI / 2]) {
    const seen = { ...SEEN, pose: { ...SEEN.pose!, pitch } };
    assert.deepEqual(await fromHash(hashOf(await toLink(SCRIPT, PAGE, seen))), { script: SCRIPT, seen });
    // As it is in the links that people already have.
    assert.deepEqual(await from(Math.sign(pitch) * 1.5708), seen.pose);
    assert.equal(await from(Math.sign(pitch) * 1.58), null);
  }
});

test("a view that lost its end or makes no sense is left out, and the scene still opens", async () => {
  const whole = hashOf(await toLink(SCRIPT, PAGE, SEEN));
  const { pose } = SEEN;
  const bad = [null, 7, {}, { ...pose, distance: 0 }, { ...pose, distance: -1 }, { ...pose, yaw: "1" }, { ...pose, yaw: null }, { ...pose, target: [0, 0] }, { ...pose, target: [0, 0, null] }, { ...pose, pitch: 9 }];

  assert.deepEqual(await fromHash(whole.slice(0, -9)), { script: SCRIPT, seen: null });
  assert.deepEqual(await fromHash(`${hashOf(await toLink(SCRIPT, PAGE))}&view=%%%`), { script: SCRIPT, seen: null });
  assert.deepEqual(await fromHash(await withView("null")), { script: SCRIPT, seen: null });
  assert.deepEqual(await fromHash(await withView(" ".repeat(5_000_000))), { script: SCRIPT, seen: null });
  for (const pose of bad) assert.deepEqual(await fromHash(await withView(JSON.stringify({ ...SEEN, pose }))), { script: SCRIPT, seen: { ...SEEN, pose: null } });
  assert.deepEqual(await fromHash(await withView(JSON.stringify({ shading: "glow", hidden: ["a", 4, null] }))), { script: SCRIPT, seen: { pose: null, shading: "material", hidden: ["a"] } });
});

test("a script that lost its end is damaged", async () => {
  await assert.rejects(fromHash(hashOf(await toLink(SCRIPT, PAGE)).slice(0, -9)));
});
