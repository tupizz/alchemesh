/** The pieces that a script leaves in the scene after it made another part with them. */
import type { AlchemeshSession } from "../../../../lib/index";
import { namesBehind } from "../language/shape.ts";
import { onlyCuts } from "../language/uses.ts";
import { looksOf, type Node } from "./effects.ts";
import { corner, cross, find, minus, placed, type Solid, spotAt } from "./origin.ts";

/** The script of a scene and its parts. What is `moving` with time is somewhere else later. */
interface Made {
  script: string;
  nodes: readonly Node[];
  moving: readonly string[];
}

const MOST_NAMES = 12;
/** Pairs of a part and a whole that are looked at. The others come after a repair, when these are gone. */
const MOST_PAIRS = 24;
/** Places of a surface that are looked for in the other one, and triangles that this may pass in all. */
const MOST_PLACES = 60;
const MOST_TESTS = 10_000_000;

/**
 * What the model reads about those that are other than in the scene `before`, or nothing.
 *
 * A peg in the hole that it made and the tool of an empty mug have the same shapes and the same lines. The paint
 * tells them apart: what is there to be seen has its own, and a tool beside painted parts has none.
 */
export function leftoversOf(scene: AlchemeshSession, { script, nodes, moving }: Made, before: readonly Node[]): string {
  const meshes = new Map<string, ReturnType<AlchemeshSession["mesh"]>>();
  const meshOf = ({ mesh }: Node) => meshes.get(mesh) ?? meshes.set(mesh, scene.mesh(mesh)).get(mesh)!;
  const isPainted = (node: Node) => meshOf(node).materials.some(({ name }) => name);
  const solid = (node: Node): Solid => ({ positions: placed(meshOf(node).positions, node.matrix), indices: meshOf(node).indices });
  const old = new Map(before.map((node) => [node.name, looksOf(node)]));
  const isNews = (node: Node) => old.get(node.name) !== looksOf(node);
  const behind = namesBehind(script);
  const shown = new Map(nodes.filter(({ name, copy_of }) => copy_of === null && !moving.includes(name)).map((node) => [node.name, node]));
  const pairs = [...shown.values()]
    .flatMap((whole) => {
      const sources = behind(whole.name);
      const parts = [...sources].sort().flatMap((name) => shown.get(name) ?? []);
      return parts.filter((part) => part !== whole && (isNews(part) || isNews(whole))).map((part) => ({ part, whole, sources }));
    })
    .slice(0, MOST_PAIRS);
  const names = (found: typeof pairs) => Map.groupBy(found, ({ whole }) => whole.name);
  const tools = pairs.filter(({ part, whole, sources }) => !isPainted(part) && isPainted(whole) && onlyCuts(script, part.name).some((name) => sources.has(name)));
  const twice = pairs.filter((pair) => !tools.includes(pair)).filter(({ part, whole }) => isIn(solid(part), solid(whole)));
  const said = [
    ...[...names(tools)].map(([whole, all]) => `${listed(all)} only ${all.length > 1 ? "cut" : "cuts"} ${whole}`),
    ...[...names(twice)].map(([whole, all]) => `${listed(all)} ${all.length > 1 ? "are" : "is"} there twice, alone and in ${whole}`),
  ];
  if (!said.length) return "";
  const [{ part }] = [...tools, ...twice];
  return `left in the scene: ${said.join("; ")}. Start each of these names with _ wherever the script has it, as in _${part.name}, and it leaves the scene. Leave what the person wrote, and what is meant to be seen, as a peg in its hole.`;
}

function listed(pairs: readonly { part: Node }[]): string {
  const names = pairs.map(({ part }) => part.name);
  const last = names.length > MOST_NAMES ? "others" : names.pop()!;
  const first = names.slice(0, MOST_NAMES);
  return first.length ? `${first.join(", ")} and ${last}` : last;
}

/** Whether most of the surface of a part is surface of the other one too, and looks the same way. What a tool cuts looks the other way. */
function isIn(part: Solid, whole: Solid): boolean {
  const count = part.indices.length / 3;
  const places = Math.min(count, MOST_PLACES, Math.max(1, Math.floor((3 * MOST_TESTS) / whole.indices.length)));
  let [all, shared] = [0, 0];
  for (let i = 0; i < places; i++) {
    const triangle = Math.floor((i * count) / places);
    const [a, b, c] = [0, 1, 2].map((k) => corner(part, 3 * triangle + k));
    const area = Math.hypot(...cross(minus(b, a), minus(c, a)));
    if (!area) continue;
    all += area;
    if (find(whole, spotAt(part, { triangle, weights: [1 / 3, 1 / 3, 1 / 3] }))) shared += area;
  }
  return 2 * shared > all;
}
