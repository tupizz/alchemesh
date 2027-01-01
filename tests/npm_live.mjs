// A session that runs a script again and again, as an editor does: what it draws is what the GLB
// file of a new session draws, and only the meshes that changed are new.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { loadAlchemesh } from "../lib/index.mjs";

const engine = await loadAlchemesh();
const METRES = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254 };

/** The triangles of a GLB in the space of the script: Z up, in its unit. One entry per node with a mesh. */
function readGlb(glb, unit) {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const length = view.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)));
  const numbers = (index) => {
    const { bufferView, byteOffset = 0, componentType, count, type } = gltf.accessors[index];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const [bytes, get] = { 5123: [2, "getUint16"], 5125: [4, "getUint32"], 5126: [4, "getFloat32"] }[componentType];
    const start = 28 + length + (gltf.bufferViews[bufferView].byteOffset ?? 0) + byteOffset;
    return Array.from({ length: count * width }, (_, i) => view[get](start + i * bytes, true));
  };
  const found = [];
  const visit = (index, parents) => {
    const node = gltf.nodes[index];
    const chain = [node, ...parents];
    // Every corner of every triangle, so the order of the vertices does not matter.
    for (const { attributes, indices, material, extras } of node.mesh === undefined ? [] : gltf.meshes[node.mesh].primitives) {
      const [positions, normals, order] = [attributes.POSITION, attributes.NORMAL, indices].map(numbers);
      const colors = attributes.COLOR_0 === undefined ? null : numbers(attributes.COLOR_0).map((value) => value / 65535);
      const uvs = attributes.TEXCOORD_0 === undefined ? null : numbers(attributes.TEXCOORD_0);
      const at = (values, i, width = 3) => values.slice(i * width, i * width + width);
      found.push({
        name: node.name,
        quads: extras?.quad_tris ?? [],
        material: gltf.materials?.[material]?.pbrMetallicRoughness.baseColorFactor ?? null,
        corners: order.map((i) => {
          const [x, y, z] = chain.reduce((point, { translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }) => turn(rotation, point.map((v, k) => v * scale[k])).map((v, k) => v + translation[k]), at(positions, i));
          return { position: [x, -z, y].map((value) => value / METRES[unit]), color: colors && at(colors, i, 4), uv: uvs && at(uvs, i, 2) };
        }),
        normals: order.map((i) => {
          const [x, y, z] = chain.reduce((normal, { rotation = [0, 0, 0, 1] }) => turn(rotation, normal), at(normals, i));
          return [x, -z, y];
        }),
      });
    }
    for (const child of node.children ?? []) visit(child, chain);
  };
  gltf.scenes[0].nodes.forEach((index) => visit(index, []));
  return found;
}

function turn([x, y, z, w], v) {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const t = cross([x, y, z], v).map((value) => 2 * value);
  const u = cross([x, y, z], t);
  return v.map((value, i) => value + w * t[i] + u[i]);
}

/** The same, from the nodes and the meshes of a run. */
function readNodes(session, { nodes }) {
  return nodes.flatMap(({ name, mesh, matrix: m }) => {
    const { positions, normals, colors, uvs, indices, groups, materials } = session.mesh(mesh);
    return groups.map(({ start, count, material }) => {
      const order = [...indices.subarray(start, start + count)];
      return {
        name,
        material: materials[material].name ? [...materials[material].color, materials[material].opacity] : null,
        corners: order.map((i) => {
          const [x, y, z] = positions.subarray(i * 3, i * 3 + 3);
          return {
            position: [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]),
            color: colors && [...colors.subarray(i * 4, i * 4 + 4)],
            uv: uvs && [...uvs.subarray(i * 2, i * 2 + 2)],
          };
        }),
        normals: order.map((i) => {
          const [x, y, z] = normals.subarray(i * 3, i * 3 + 3);
          const normal = [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z);
          const long = Math.hypot(...normal);
          return normal.map((value) => value / long);
        }),
      };
    });
  });
}

// The screen turns the triangles. A GLB turns the part before picking the shorter
// diagonal, so a tie can go the other way. Only accept that for a flat quad
// declared in the file, with the same boundary, winding and corner attributes.
function matchDiagonals(screen, file, tolerance) {
  for (const [start, count] of file.quads) {
    for (let i = start * 3; i < (start + count * 2) * 3; i += 6) {
      const point = (j) => file.corners[i + j].position;
      const close = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= tolerance);
      const first = screen.corners[i].position;
      if (close(first, point(0))) continue;
      // ABC ACD can also be BCD BDA or DAB DBC.
      const order = close(first, point(1)) ? [1, 2, 5, 1, 5, 0] : [5, 0, 1, 5, 1, 2];
      const offset = (j) => point(j).map((v, k) => v - point(0)[k]);
      const [a, b, c] = [1, 2, 5].map(offset);
      const [ax, ay, az] = a;
      const [bx, by, bz] = b;
      const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      const distance = Math.abs(n.reduce((sum, v, k) => sum + v * c[k], 0)) / Math.hypot(...n);
      assert.ok(distance <= tolerance, `nonplanar quad in ${file.name}`);
      const diagonal = Math.hypot(...a.map((v, k) => v - c[k]));
      assert.ok(Math.abs(diagonal - Math.hypot(...b)) <= tolerance, `unequal diagonals in ${file.name}`);
      for (const values of [file.corners, file.normals]) {
        assert.deepEqual(values[i], values[i + 3]);
        assert.deepEqual(values[i + 2], values[i + 4]);
        values.splice(i, 6, ...order.map((j) => values[i + j]));
      }
    }
  }
}

function assertSame(drawn, file, script, rig) {
  const near = (a, b, tolerance, what) => assert.ok(a.every((value, i) => Math.abs(value - b[i]) <= tolerance), `${what}: ${a} is not ${b}\n${script}`);
  const order = (list) => list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  assert.deepEqual(order(drawn).map(({ name, corners }) => [name, corners.length]), order(file).map(({ name, corners }) => [name, corners.length]), script);
  drawn.forEach((one, i) => {
    const other = file[i];
    if (other.material) near(one.material, other.material, 1e-6, "material");
    const size = Math.max(1e-3, ...other.corners.flatMap(({ position }) => position.map(Math.abs)));
    if (rig?.nodes.some((node) => node.name === one.name)) matchDiagonals(one, other, size * 1e-5);
    one.corners.forEach(({ position, color, uv }, k) => {
      near(position, other.corners[k].position, size * 1e-5, "position");
      if (other.corners[k].color) near(color, other.corners[k].color, 1e-4, "colour");
      if (uv && other.corners[k].uv) near(uv, other.corners[k].uv, 1e-5, "place in the image");
      near(one.normals[k], other.normals[k], 1e-3, "normal");
    });
  });
}

const SCENES = [
  "a = box(1, 2, 3)",
  'units("mm")\na = box(20, 20, 5) | cut(cyl(4, 9)) | mat("steel", color=(0.6, 0.6, 0.7), metallic=1)\nb = sphere(6) | move(0, 0, 12) | color(0.8, 0.1, 0.1)',
  'pivot("base")\nsmooth(50)\na = cyl(1, 2, at=(3, 0, 1)) | group("g", pivot="center")\nb = box(1, 1, 1) | rot(0, 0, 30) | move(5, 1, 0) | group("g")',
  'units("cm")\n_peg = cyl(0.5, 2)\npeg = _peg | mat("oak", color=(0.4, 0.2, 0.1, 0.5))\ninst(peg, at=[(3, 0, 0), (6, 0, 0)], rot=(0, 45, 0), scale=2, name="more")',
  "a = sphere(1) | vcolor(low=(0, 0, 1), high=(1, 0, 0), axis=z)\nb = box(1, 1, 1, at=(3, 0, 0))",
  'a = box(2, 2, 2) | mat("wall", color=(1, 1, 1)) | mat("lid", color=(1, 0, 0), faces=top)',
  'units("mm")\nfoot = cyl(6, 1)\nbulb = sphere(1, at=(0, 0, 28)) | mat("glass", color=(1, 0.9, 0.6))\n_pin = cyl(0.2, 3)\ninst(_pin, at=[(1, 0, 27), (-1, 0, 27)])\njoint("head", ["bulb", "pin"], at=(0, 0, 30))\naim("head", (30, 10, 0), along=(0, 0, -1))',
];

// A single point, which is enough for an image.
const POINT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
SCENES.push('a = box(2, 1, 3) | box_uv(size=(2, 1)) | mat("wall", texture="point.png") | move(1, 0, 0)', 'a = box(2, 2, 2) | mat("wall") | box_uv(rect=(0, 0, 1, 1), faces="front") | mat("label", texture="point.png", faces="front")');

const live = engine.createSession();
live.insertAsset("point.png", POINT);
for (const script of [...SCENES, ...SCENES.toReversed()]) {
  const fresh = engine.createSession();
  fresh.insertAsset("point.png", POINT);
  const observation = fresh.eval(script);
  const run = live.run(script);
  assert.deepEqual(run.parts, observation.parts, script);
  assert.deepEqual(run.warnings, observation.warnings, script);
  assertSame(readNodes(live, run), readGlb(fresh.exportSceneBytes("glb"), run.unit), script, run.rig);
  assert.deepEqual(live.exportSceneBytes("glb"), fresh.exportSceneBytes("glb"), script);
  fresh.free();
}

// Only the part that moved has a new mesh, and equal parts share one.
const parts = (x) => Array.from({ length: 20 }, (_, i) => `p${i} = box(1, 1, 1) | move(${i === 7 ? x : i * 2}, 0, ${i % 2})`).join("\n");
const before = live.run(parts(0)).nodes;
const after = live.run(parts(0.5)).nodes;
const names = new Set(before.map(({ mesh }) => mesh));
assert.deepEqual(after.filter(({ mesh }) => !names.has(mesh)).map(({ name }) => name), ["p7"]);
const twins = live.run("a = box(1, 1, 1)\nb = box(1, 1, 1)").nodes;
assert.equal(twins[0].mesh, twins[1].mesh);

// A copy says which set of copies it is in: the one that `name=` gives, or the name of the part.
const copies = live.run('peg = box(1, 1, 1)\ninst(peg, at=[(2, 0, 0), (4, 0, 0)])\n_nut = box(1, 2, 1)\ninst(_nut, at=[(0, 5, 0)])\ninst(_nut, at=[(0, 9, 0)], name="spare")').nodes;
assert.deepEqual(copies.map(({ copy_of }) => copy_of), [null, "nut", "peg", "peg", "spare"]);

// An opaque image reaches the page byte for byte. The label above has a half-transparent pixel.
const opaque = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWNg+M/wHwAEAQH/U7xMcQAAAABJRU5ErkJggg==", "base64");
live.insertAsset("solid.png", opaque);
const [painted, plain] = live.run('a = box(1, 1, 1) | box_uv(size=1) | mat("wall", texture="solid.png")\nb = box(1, 1, 2)').nodes.map(({ mesh }) => live.mesh(mesh));
const { image } = painted.materials.find((material) => material.image);
assert.equal(painted.uvs.length / 2, painted.positions.length / 3);
assert.deepEqual([live.image(image.id).type, Buffer.from(live.image(image.id).bytes)], ["image/png", opaque]);
assert.equal(plain.uvs, null);
assert.throws(() => live.image("none"), /no such image/);

// A script with a mistake leaves the last scene, and a mesh that is gone is an error.
const [kept] = live.run("a = box(1, 1, 1)").nodes;
assert.throws(() => live.run("a = box(1, 1"), /line 1/);
assert.equal(live.mesh(kept.mesh).indices.length, 36);
assert.throws(() => live.mesh(copies[1].mesh + "0"), /no mesh/);

// The files and the unit of the session count in every run.
const files = engine.createSession();
files.setUnit("mm");
files.insertAsset("part.glb", live.exportSceneBytes("glb"));
assert.equal(files.run('a = load("part.glb")').unit, "mm");
assert.equal(files.run('a = load("part.glb") | move(1, 0, 0)').nodes.length, 1);
assert.equal(files.eval('b = load("part.glb")').ok, true);

// A gesture changes the script, and only the text of that part.
const script = "# the 😀 table\na = box(2, 6, 2, at=(10, 0, 0))  # top\nb = a | move(0, 0, 5)\n";
live.run(script);
const { script: turned, also } = live.edit(script, "a", { rotate: [0, 0, 90] });
assert.deepEqual(also, ["b"]);
assert.equal(turned, script.replace("  # top", " | rot(0, 0, 90) | move(10, -10, 0)  # top"));
assert.deepEqual(live.run(turned).parts.a.bbox_min, [7, -1, -1]);
const [width] = live.numbers(script, "a");
assert.deepEqual({ ...width, from: script.slice(width.from, width.to), to: 0 }, { operation: "box", argument: "sx", value: 2, variable: null, whole: false, min: null, max: null, from: "2", to: 0 });
assert.equal(live.edit(script, "a", { number: 0, value: 3 }).script, script.replace("box(2,", "box(3,"));
assert.throws(() => live.edit(script, "a", { number: 0, value: 0 }), /would stop with this change: line 2: box/);
assert.throws(() => live.edit(script, "c", { move: [1, 0, 0] }), /no statement makes 'c'/);

live.free();
files.free();
// A reset forgets the attached files, for `eval` and for `run`.
const reused = engine.createSession();
const withFile = 'include("lib.alchemesh")\na = box(thick, 1, 1)';
reused.insertAsset("lib.alchemesh", new TextEncoder().encode("thick = 2"));
assert.equal(reused.run(withFile).parts.a.volume, 2);
assert.equal(reused.eval(withFile).parts.a.volume, 2);
reused.tx("reset");
assert.throws(() => reused.eval(withFile), /upload 'lib.alchemesh'/);
assert.throws(() => reused.run(withFile), /upload 'lib.alchemesh'/);
reused.insertAsset("lib.alchemesh", new TextEncoder().encode("thick = 3"));
assert.equal(reused.run(withFile).parts.a.volume, 3);
reused.free();

// The MCP server reads a file again after a reset.
const folder = mkdtempSync(join(tmpdir(), "alchemesh-live-"));
const server = spawn(process.execPath, [fileURLToPath(new URL("../bin/alchemesh-mcp.mjs", import.meta.url)), "--root", folder], { stdio: ["pipe", "pipe", "inherit"] });
try {
  const answers = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  const ask = async (method, params) => {
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
    return JSON.stringify(JSON.parse((await answers.next()).value));
  };
  const call = (name, args) => ask("tools/call", { name, arguments: args });
  await ask("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  writeFileSync(join(folder, "lib.alchemesh"), "def peg(w) = box(w, 1, 1)");
  assert.match(await call("eval", { code: 'include("lib.alchemesh")\na = peg(2)' }), /vol=2\.0/);
  writeFileSync(join(folder, "lib.alchemesh"), "def peg(w) = box(w, 1, 10)");
  await call("tx", { action: "reset" });
  assert.match(await call("eval", { code: 'include("lib.alchemesh")\na = peg(2)' }), /vol=20\.0/);
} finally {
  server.kill();
  rmSync(folder, { recursive: true });
}

console.log("npm live OK");
