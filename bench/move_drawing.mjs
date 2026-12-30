// Moves a drawing of 156,816 triangles and prints the processor time of the engine for each move.
//
//   mkdir old new
//   npm install --prefix old alchemesh@0.4.8
//   npm install --prefix new alchemesh@0.4.9
//   node bench/move_drawing.mjs old
//   node bench/move_drawing.mjs new
//
// The engine runs without strict mode, as the editor does. The first move is apart: it is the one
// that finds out which faces are close to each other, and the next ones use what it found.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const home = resolve(process.argv[2] ?? ".", "node_modules/alchemesh");
const { loadAlchemesh } = await import(pathToFileURL(`${home}/lib/index.mjs`));
const { version } = JSON.parse(readFileSync(`${home}/package.json`, "utf8"));

const ROSETTES = 22; // in each direction
const CORNERS = 82;
const corner = (i, j, k) => {
  const angle = (k / CORNERS) * 2 * Math.PI;
  const radius = 4 + 0.8 * Math.cos(8 * angle);
  return `${(10 * i + 6 + radius * Math.cos(angle)).toFixed(3)},${(10 * j + 6 + radius * Math.sin(angle)).toFixed(3)}`;
};
const range = (count) => Array.from({ length: count }, (_, i) => i);
const path = range(ROSETTES).flatMap((i) => range(ROSETTES).map((j) => `M${range(CORNERS).map((k) => corner(i, j, k)).join("L")}Z`)).join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="232mm" height="232mm" viewBox="0 0 232 232"><path d="${path}"/></svg>`;

const session = (await loadAlchemesh()).createSession();
session.insertAsset("drawing.svg", new TextEncoder().encode(svg));
const run = (x) => {
  const before = process.cpuUsage();
  const { ok, text } = session.run(`units("mm")\ndrawing = load("drawing.svg") | move(${x}, 0, 0)\n`, { strict: false });
  if (!ok) throw new Error(text);
  const { user, system } = process.cpuUsage(before);
  return Math.round((user + system) / 1000);
};
run(0);
const [first, ...next] = range(6).map((i) => run(i + 1));
next.sort((a, b) => a - b);
const triangles = ROSETTES ** 2 * (4 * CORNERS - 4);
console.log(`alchemesh ${version}, ${triangles.toLocaleString("en")} triangles: first move ${first} ms, then ${next[2]} ms (${next[0]} to ${next.at(-1)})`);
