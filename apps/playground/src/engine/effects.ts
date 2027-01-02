/** What a change did to the parts around it: a model that changes one thing does not look at the others. */
import type { AlchemeshPartContact, AlchemeshRun, AlchemeshSession } from "../../../../lib/index";
import { depthAt, depthOf } from "./depth.ts";
import { placed, type Solid } from "./origin.ts";

export type Node = AlchemeshRun["nodes"][number];

/** A scene at one moment. */
export interface Shot {
  nodes: Node[];
  /** `null` when there are more than the engine compares: what is missing there would look as if it had come apart. */
  contacts: AlchemeshPartContact[] | null;
  solid: (node: Node) => Solid;
}

/** The scene that the session has now. `again` brings it back when the session went on to another one. */
export function shotOf(session: AlchemeshSession, nodes: Node[], again = () => {}): Shot {
  const { contacts, findings } = session.lint();
  return {
    nodes,
    contacts: findings.some(({ code }) => code === "CONTACT_CHECK_INCOMPLETE") ? null : contacts,
    solid: ({ mesh, matrix }) => {
      again();
      const { positions, indices } = session.mesh(mesh);
      return { positions: placed(positions, matrix), indices };
    },
  };
}

const MOST_NAMES = 12;
const MOST_LINES = 4;
/** Pairs of parts whose depth is measured. */
const MOST_DEPTHS = 12;
/** A part sinks when it goes this many times as deep as before, and this part of its own size deeper. */
const DEEPER = 1.5;
const BY = 0.05;

const partOf = ({ name, copy_of }: Node) => copy_of ?? name;
/** A scene can have tens of thousands of copies, and each is asked for more than once. */
const looks = new WeakMap<Node, string>();
export const looksOf = (node: Node) => {
  let seen = looks.get(node);
  if (seen === undefined) looks.set(node, (seen = `${node.mesh} ${node.matrix}`));
  return seen;
};
/** The number of a copy says nothing: when one goes away, all after it get another. */
const idOf = (node: Node) => (node.copy_of === null ? node.name : `${node.copy_of} ${looksOf(node)}`);
/** `leg_2` is one of the `leg`s. */
const kindOf = (node: Node) => partOf(node).replace(/_?\d+$/, "");
const pair = (a: string, b: string) => [a, b].sort().join("\n");

/** What the model reads about it, or nothing. */
export function effectsOf(then: Shot, now: Shot): string {
  const before = new Map(then.nodes.map((node) => [idOf(node), node]));
  const after = new Map(now.nodes.map((node) => [idOf(node), node]));
  const same = new Set([...now.nodes, ...then.nodes].filter((node) => {
    const [a, b] = [before.get(idOf(node)), after.get(idOf(node))];
    return a !== undefined && b !== undefined && looksOf(a) === looksOf(b);
  }));
  const stays = (node: Node) => same.has(node);
  if (same.size === now.nodes.length + then.nodes.length || !now.nodes.some(stays)) return "";
  const said = `Since the message: ${summary(then, now, stays)}. All other parts are as they were.`;
  if (!then.contacts || !now.contacts) return said;

  const byName = (shot: Shot) => new Map(shot.nodes.map((node) => [node.name, node]));
  const pairs = (shot: Shot) => {
    const names = byName(shot);
    return shot.contacts!.filter(({ kind }) => kind === "Intersecting" || kind === "FlushContact").map(({ a, b, kind }) => ({ a: names.get(a)!, b: names.get(b)!, crosses: kind === "Intersecting" }));
  };
  const [touched, touches] = [pairs(then), pairs(now)];
  const crossed = new Set(touched.filter(({ crosses }) => crosses).map(({ a, b }) => pair(idOf(a), idOf(b))));
  const crossedKinds = new Set(touched.filter(({ crosses }) => crosses).map(({ a, b }) => pair(kindOf(a), kindOf(b))));
  /** What a part that is gone now touched: another one can take its place. */
  const leftBy = new Set(touched.flatMap(({ a, b }) => [...(after.has(idOf(a)) ? [] : [kindOf(b)]), ...(after.has(idOf(b)) ? [] : [kindOf(a)])]));

  const enters: Pair[] = [];
  const stayedIn: Pair[] = [];
  for (const { a, b, crosses } of touches) {
    if (!crosses || stays(a) === stays(b)) continue;
    const [one, other] = stays(b) ? [a, b] : [b, a];
    const isNew = !before.has(idOf(one));
    if (crossed.has(pair(idOf(a), idOf(b)))) stayedIn.push({ one, other });
    else if (crossedKinds.has(pair(kindOf(a), kindOf(b)))) continue;
    else if (isNew && (leftBy.has(kindOf(other)) || standsIn(now.solid(one), now.solid(other)))) continue;
    else enters.push({ one, other });
  }

  const still = new Set(touches.map(({ a, b }) => pair(idOf(a), idOf(b))));
  const parts = new Set(then.nodes.map(partOf));
  const moved = new Set(then.nodes.filter((node) => !stays(node)).map(partOf));
  const leaves: Pair[] = [];
  // Whoever changes most of the parts arranges them anew.
  if (2 * moved.size < parts.size) {
    for (const { a, b } of touched) {
      if (stays(a) === stays(b) || !after.has(idOf(a)) || !after.has(idOf(b)) || still.has(pair(idOf(a), idOf(b)))) continue;
      leaves.push(stays(b) ? { one: a, other: b } : { one: b, other: a });
    }
  }

  const lines = [
    ...grouped(enters, (many) => `now ${many ? "go" : "goes"} into`),
    ...grouped(leaves, (many) => `no longer ${many ? "touch" : "touches"}`),
    ...sinks(stayedIn, before, then, now),
  ];
  if (!lines.length) return said;
  const rest = lines.length - MOST_LINES;
  return [`${said} Look at this, unless the request asks for it:`, ...lines.slice(0, MOST_LINES).map((line) => `- ${line}.`), ...(rest > 0 ? [`- And ${rest} more like these.`] : [])].join("\n");
}

/** `one` changed, and `other` is as it was. */
interface Pair {
  one: Node;
  other: Node;
}

function summary(then: Shot, now: Shot, stays: (node: Node) => boolean): string {
  const [old, all] = [then, now].map(({ nodes }) => new Map(nodes.filter(({ copy_of }) => copy_of === null).map((node) => [node.name, node])));
  const names = (nodes: Node[]) => {
    const kinds = Map.groupBy(nodes, kindOf);
    const words = [...kinds.values()].flatMap((alike) => (alike.length > MOST_LINES ? [`${alike[0].name} and ${alike.length - 1} more like it`] : alike.map(({ name }) => name)));
    return words.length > MOST_NAMES ? `${words.slice(0, MOST_NAMES).join(", ")} and ${words.length - MOST_NAMES} more` : words.join(", ");
  };
  const copies = (shot: Shot) => Map.groupBy(shot.nodes.filter(({ copy_of }) => copy_of !== null), partOf);
  const [oldCopies, allCopies] = [copies(then), copies(now)];
  const sets = { changed: [] as string[], fresh: [] as string[], gone: [] as string[] };
  for (const name of new Set([...oldCopies.keys(), ...allCopies.keys()])) {
    const [was, is] = [oldCopies.get(name) ?? [], allCopies.get(name) ?? []];
    const kept = is.filter(stays).length;
    const [fresh, gone] = [is.length - kept, was.length - was.filter(stays).length];
    if (!was.length) sets.fresh.push(`${fresh} ${name} copies`);
    else if (!is.length) sets.gone.push(`${gone} ${name} copies`);
    else if (fresh || gone) sets.changed.push(`${name} copies (${[`${kept} as they were`, ...(fresh ? [`${fresh} new`] : []), ...(gone ? [`${gone} gone`] : [])].join(", ")})`);
  }
  const changed = names([...all.values()].filter((node) => old.has(node.name) && !stays(node)));
  const fresh = names([...all.values()].filter(({ name }) => !old.has(name)));
  const gone = names([...old.values()].filter(({ name }) => !all.has(name)));
  const list = (word: string, ...items: string[]) => (items.some(Boolean) ? [`${word} ${items.filter(Boolean).join(", ")}`] : []);
  return [...list("changed", changed, ...sets.changed), ...list("new", fresh, ...sets.fresh), ...list("gone", gone, ...sets.gone)].join(", ");
}

/** One line for all that are alike. */
function grouped(found: Pair[], verb: (many: boolean) => string, end = ""): string[] {
  const groups = Map.groupBy(found, ({ one, other }) => `${kindOf(one)}\n${one.copy_of === null}\n${kindOf(other)}\n${other.copy_of ?? other.name}`);
  return [...groups.values()].map((alike) => {
    const [{ one, other }] = alike;
    const count = new Set(alike.map(({ one }) => one.name)).size;
    const who = one.copy_of !== null ? `${count} of the ${one.copy_of} copies` : count > 1 ? `${one.name} and ${count - 1} more like it` : one.name;
    return `${who} ${verb(count > 1)} ${other.copy_of === null ? other.name : `a copy of ${other.copy_of}`}${end}`;
  });
}

/** The parts that were in another one, and now go much deeper. A part that grows about its middle does that. */
function sinks(pairs: Pair[], before: Map<string, Node>, then: Shot, now: Shot): string[] {
  const near = pairs.map(({ one, other }) => {
    const solids = [now.solid(one), now.solid(other)] as const;
    const boxes = solids.map(({ positions }) => boxOf(positions));
    return { one, other, solids, boxes, size: Math.hypot(...boxes[0].max.map((value, k) => value - boxes[0].min[k])) };
  });
  const lines: string[] = [];
  const olds = near.map(({ one }) => then.solid(before.get(idOf(one))!));
  let left = MOST_DEPTHS;
  near.forEach(({ one, other, solids: [inner, outer], boxes: [box, around], size }, i) => {
    // Where the boxes share no more than before, nothing went deeper. That costs almost nothing to see.
    const [is, was] = [shared(box, around), shared(boxOf(olds[i].positions), around)];
    if (!is.some((value, k) => value > was[k] + BY * size) || !left--) return;
    const [deep, shallow] = [depthOf(inner, outer), depthOf(olds[i], outer)];
    if (deep < DEEPER * shallow || deep < shallow + BY * size) return;
    const number = (value: number) => String(Number(value.toPrecision(3)));
    lines.push(...grouped([{ one, other }], () => `goes ${number(deep)} into`, `, and went ${number(shallow)} before`));
  });
  return lines;
}

interface Extent {
  min: number[];
  max: number[];
}

function boxOf(positions: ArrayLike<number>): Extent {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  return { min, max };
}

const shared = (a: Extent, b: Extent) => a.min.map((value, k) => Math.min(a.max[k], b.max[k]) - Math.max(value, b.min[k]));

/** Whether the lowest end of a part is in the other one, as the end of a post is in the ground. */
function standsIn({ positions }: Solid, other: Solid): boolean {
  const { min, max } = boxOf(positions);
  const low = min[2] + 0.02 * (max[2] - min[2]);
  const middle = [0, 0];
  let count = 0;
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 2] > low) continue;
    middle[0] += positions[i];
    middle[1] += positions[i + 1];
    count++;
  }
  return depthAt([middle[0] / count, middle[1] / count, min[2]], other) > 0;
}
