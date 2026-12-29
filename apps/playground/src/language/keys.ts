/**
 * The keys of `animate(...)`: where a script writes each of them, what they move, and how a hand changes them.
 * A change touches the numbers of the keys and leaves the words around them. Times and values that a script
 * calculates stay calculated.
 */
import { stepsOf, write } from "./change.ts";
import { Follower } from "./follow.ts";
import { type Argument, call, NUMBER, type Range, split, type Step, tuple } from "./reading.ts";
import { isDefinition, type Statement, statements } from "./statements.ts";

/** The engine calculates the scene this often, so a key on a frame is exact. */
export const FRAMES = 30;
/** Nearer than this to a frame, a key is on it. */
const NEAR = 0.02;
/** Two times that are closer are one. */
const SAME = 1e-6;
/** The engine takes no longer motion. */
const LONGEST = 120;

export type KeyValue = number | readonly number[];

/** How a value goes from a key to the next one. */
export type Ease = "linear" | "in" | "out" | "in_out" | "hold";

export interface Key {
  second: number;
  /** Whole, but for a key that the script has between two frames. */
  frame: number;
  /** `null` when only the engine can calculate it. */
  value: KeyValue | null;
  /** The words of a time that is no number. A hand does not move such a key. */
  held: string | null;
  /** The words of each number of the value that is no number: one for a number, and three for a point. */
  fixed: readonly (string | null)[];
  /** How it goes to the next key: its own word, or the one of the call. */
  ease: string;
}

export interface Channel {
  /** Stays the same while others change other lines. */
  id: string;
  name: string;
  /** The part that it moves, or the camera. `null` when it moves several parts. */
  group: string | null;
  axis: 0 | 1 | 2 | null;
  /** Every part that it moves. */
  parts: string[];
  /** `null` when the script calculates the list, so no key has a place of its own. */
  keys: Key[] | null;
  /** The statement that has it. */
  from: number;
  to: number;
}

/** A key, as a person chose it. Another change of the script leaves it valid as long as the key has that time. */
export interface Picked {
  channel: string;
  second: number;
  /** Its place in the list. Without it, the first key at that second. */
  place?: number;
}

export interface Changed {
  script: string;
  /** How many frames later the keys are now, which can be less far than asked for. */
  by: number;
  /** How far up their values are now. 0 when all of them stay. */
  up: number;
  /** The same keys where they are now. */
  picked: Picked[];
  /** The words of the times and values that hold some of them. */
  held: string[];
}

/** How far the values of keys go up. */
export interface Lift {
  by: number;
  /** The one number of a point that goes. Without it, all of them do. */
  only?: number | null;
}

/** A key as the text has it. */
interface Item extends Range {
  second: number;
  held: string | null;
  time: Range | null;
  value: Range;
  /** The numbers of the value, and what is there in the place of one. */
  numbers: readonly (Range & { held: string | null })[];
  /** Its own word for the way to the next key. */
  ease: Range | null;
}
interface Read {
  channel: Channel;
  /** The keys of the channel, also of a list that is out of order. */
  keys: Key[] | null;
  /** The whole call. */
  at: Range;
  items: Item[];
  /** The inside of the brackets of `keys=[...]`. `null` for `animate(from, to, seconds=2)`. */
  list: Range | null;
  /** The words that say how it goes from a key to the next, for the keys without their own. */
  ease: Range | null;
  /** Where the last argument of the call ends. */
  end: Range;
}

const AXES = ["X", "Y", "Z"];
const STEPS: Record<string, string> = { move: "Location", translate: "Location", rot: "Rotation", rotate: "Rotation", scale: "Scale" };
const CAMERA: Record<string, string> = { eye: "Location", target: "Target", fov: "Field of view", up: "Up" };
const CAMERA_PLACES = ["eye", "target"];

// Reading

/**
 * What a script moves with keys, in the order of the parts. The engine takes no list that is out of order, so its
 * keys are `null`. With `isUnderHand` they are there: somebody else can move a key past the one that a hand has.
 */
export const channels = (script: string, isUnderHand = false): Channel[] => read(script).map(({ channel, keys }) => (isUnderHand && keys && !channel.keys ? { ...channel, keys } : channel));

const isInOrder = (keys: readonly { second: number }[]) => keys.every(({ second }, i) => i === 0 || second > keys[i - 1].second);

let last: { script: string; reads: Read[] } | null = null;
function read(script: string): Read[] {
  if (last?.script === script) return last.reads;
  fresh = new Map();
  last = { script, reads: script.includes("animate") ? new Reader(script).all() : [] };
  calls = fresh;
  return last.reads;
}

/** What the words of a call say, for each call of the last script, and of the one that is being read. */
interface Call {
  from: number;
  items: Item[] | null;
  list: Range | null;
  ease: Argument | null;
  end: Range;
  keys: Key[] | null;
  isInOrder: boolean;
}
let calls = new Map<string, Call>();
let fresh = new Map<string, Call>();

/** Whether a script can have keys, without reading all of it. */
export const hasKeys = (script: string): boolean => script.includes("animate") && /(?<![\w.])animate\s*\(/.test(bare(script));

/** The text without what is in comments and strings, and as long, so that a word in it is a word of the language. */
const bare = (script: string): string => script.replace(/#[^\n]*|"[^"]*"|'[^']*'/g, (text) => (text[0] === "#" ? " " : "\u0001").repeat(text.length));

/** A name that a script takes the value of. */
const READ = /(?<![\w.])[A-Za-z_]\w*(?!\w|\s*=(?!=))/g;

/** What a value goes into. */
interface Use {
  group: string;
  name: string;
  axis: Channel["axis"];
}

class Reader {
  #script: string;
  #bare: string;
  #follower: Follower;
  #statements: readonly Statement[];
  /** The names that each statement reads. */
  #reads: Set<string>[];
  #uses = new Map<string, Use>();
  /** Where the script takes each name. -1 for one that it takes more than once. */
  #places = new Map<string, number>();
  #sums: Sums;

  constructor(script: string) {
    this.#script = script;
    this.#bare = bare(script);
    this.#follower = new Follower(script);
    this.#statements = statements(script);
    this.#sums = new Sums(script, this.#follower);
    // The name before a single `=` is what a call names, or what the statement makes.
    this.#reads = this.#statements.map(({ from, to }) => new Set([...this.#bare.slice(from, to).matchAll(READ)].map(([name]) => name)));
  }

  all(): Read[] {
    // A statement without the word has no key and gets no key, but it can say where a value goes.
    const found = this.#statements.flatMap((statement, index) => this.#callsIn(statement).map((at) => ({ statement, index, at })));
    if (!found.length) return [];
    this.#findUses();
    const times = new Map<string, number>();
    const all = found.map(({ statement, index, at }) => {
      const one = this.#read(statement, index, at);
      const count = (times.get(one.channel.id) ?? 0) + 1;
      times.set(one.channel.id, count);
      if (count > 1) one.channel.id += `#${count}`;
      return one;
    });
    // The channels of a part stand together, where its first one is. What moves several parts comes last.
    const order = [...new Set(all.map(({ channel }) => channel.group))].filter((group) => group !== null);
    const place = ({ channel: { group } }: Read) => (group === null ? order.length : order.indexOf(group));
    return all.sort((a, b) => place(a) - place(b));
  }

  #callsIn({ from, to }: Statement): Range[] {
    if (isDefinition(this.#script, from)) return [];
    return [...this.#bare.slice(from, to).matchAll(/(?<![\w.])animate\s*\(/g)].flatMap(({ index, 0: head }) => {
      const start = from + index;
      const end = close(this.#bare, start + head.length - 1);
      return end < 0 ? [] : [{ from: start, to: end + 1 }];
    });
  }

  /** Where a step or the camera takes a number as it is. */
  #findUses(): void {
    this.#statements.forEach((statement) => {
      const { name, from, to } = statement;
      if (!/(?<!\w)(?:move|translate|rot|rotate|scale|camera)\s*\(/.test(this.#bare.slice(from, to))) return;
      const steps = name === null ? split(this.#script, { from, to }, "|").map((stage): Step => ({ ...stage, ...call(this.#script, stage) })) : stepsOf(this.#script, statement);
      for (const step of steps ?? []) {
        const say = (argument: Range, use: Use) => this.#uses.set(`${argument.from}`, use);
        if (step.name === "camera") {
          const own = step.args.find((argument) => argument.name === "name")?.text.replace(/["']/g, "");
          step.args.forEach((argument, i) => {
            const label = CAMERA[argument.name ?? CAMERA_PLACES[i]];
            if (label) say(argument, { group: own ?? "Camera", name: label, axis: null });
          });
        } else if (name !== null && step.name && STEPS[step.name]) {
          const label = STEPS[step.name];
          const given = step.args.filter((argument) => argument.name === null);
          const items: Range[] = given.length === 1 ? (tuple(this.#script, given[0]) ?? given) : given;
          items.forEach((item, i) => say(item, { group: name, name: items.length === 1 ? label : `${AXES[i]} ${label}`, axis: items.length === 1 ? null : (i as 0 | 1 | 2) }));
        }
      }
    });
  }

  #read(statement: Statement, index: number, at: Range): Read {
    const head = /^\s*[A-Za-z_]\w*\s*=\s*/.exec(this.#script.slice(statement.from, statement.to))?.[0].length ?? 0;
    const name = statement.name !== null && statement.from + head === at.from && statement.to === at.to ? statement.name : null;
    const parts = this.#movedBy(index);
    const use = name === null ? this.#uses.get(`${at.from}`) : this.#onlyUse(name);
    const group = use?.group ?? (parts.length === 1 ? parts[0] : null);
    const label = use?.name ?? name ?? statement.name ?? "animate";
    const call = this.#callAt(at);
    const { list, ease, end, keys } = call;
    return {
      channel: { id: name ?? `${group ?? ""}.${label}`, name: label, group, axis: use?.axis ?? null, parts, keys: call.isInOrder ? keys : null, from: statement.from, to: statement.to },
      keys,
      at,
      get items() {
        return call.items ?? [];
      },
      list,
      ease,
      end,
    };
  }

  /** A change touches one of the calls, and the others are only at another place of the text. */
  #callAt(at: Range): Call {
    const text = this.#script.slice(at.from, at.to);
    const known = calls.get(text);
    if (known) {
      fresh.set(text, known);
      const by = at.from - known.from;
      const shift = <T extends Range>(range: T): T => ({ ...range, from: range.from + by, to: range.to + by });
      const { items, list, ease, end, keys } = known;
      let moved: Item[] | null = null;
      return {
        from: at.from,
        keys,
        isInOrder: known.isInOrder,
        list: list && shift(list),
        ease: ease && shift(ease),
        end: shift(end),
        // Nobody asks for the places of a call that stays as it is.
        get items() {
          return (moved ??= by ? items!.map((item) => ({ ...shift(item), time: item.time && shift(item.time), value: shift(item.value), numbers: item.numbers.map(shift), ease: item.ease && shift(item.ease) })) : items);
        },
      };
    }
    const args = this.#argumentsOf(at);
    const { items, list } = this.#items(args);
    const ease = args.find((argument) => argument.name === "ease") ?? (list ? undefined : args.filter((argument) => argument.name === null)[3]) ?? null;
    const ofAll = ease ? wordOf(ease.text) : "linear";
    const keys = items?.map(({ second, held, value, numbers, ease: own }): Key => ({ second, frame: frameOf(second), held, value: this.#sums.of(value), fixed: numbers.map(({ held }) => held), ease: own ? wordOf(this.#script.slice(own.from, own.to)) : ofAll })) ?? null;
    const last = args.at(-1)?.to ?? at.to - 1;
    const read = { from: at.from, items, list, ease, end: { from: last, to: last }, keys, isInOrder: keys !== null && isInOrder(keys) };
    // With a name in it, the same words can be another motion after a change of another line.
    const words = this.#bare.slice(at.from, at.to).replace(/\banimate\b|[A-Za-z_]\w*\s*=(?!=)/g, "");
    if (keys && !/[A-Za-z_]/.test(words)) fresh.set(text, read);
    return read;
  }

  /** `call` does the same, and a list of a hundred thousand keys needs a shorter way. */
  #argumentsOf({ from, to }: Range): Argument[] {
    return pieces(this.#bare, this.#bare.indexOf("(", from) + 1, to - 1).map((range) => {
      const [prefix, name] = /^([A-Za-z_]\w*)\s*=(?!=)\s*/.exec(this.#bare.slice(range.from, Math.min(range.to, range.from + 40))) ?? [""];
      return { name: name ?? null, start: range.from, from: range.from + prefix.length, to: range.to, text: this.#script.slice(range.from + prefix.length, range.to) };
    });
  }

  /** What the name goes into, when the whole script takes it only there. */
  #onlyUse(name: string): Use | undefined {
    if (!this.#places.size) for (const { 0: word, index } of this.#bare.matchAll(READ)) this.#places.set(word, this.#places.has(word) ? -1 : index);
    const index = this.#places.get(name) ?? -1;
    if (index < 0) return undefined;
    const use = this.#uses.get(`${index}`);
    // `turn + 5` starts with the name too.
    return use && /^\s*[,)]/.test(this.#bare.slice(index + name.length)) ? use : undefined;
  }

  /** The parts that a statement makes or changes, through every name on the way. */
  #movedBy(index: number): string[] {
    const reached = new Set([index]);
    for (const at of reached) {
      const { name } = this.#statements[at];
      if (name !== null) this.#reads.forEach((reads, other) => other > at && reads.has(name) && reached.add(other));
    }
    const ends = [...reached].sort((a, b) => a - b).flatMap((at) => {
      const { name, from, to } = this.#statements[at];
      if (/(?<!\w)camera\s*\(/.test(this.#bare.slice(from, to))) return ["Camera"];
      return name !== null && !name.startsWith("_") && !isDefinition(this.#script, from) && this.#isShape(at, new Set()) ? [name] : [];
    });
    return [...new Set(ends)];
  }

  /** Whether a statement makes a part, and not a number. */
  #isShape(at: number, seen: Set<number>): boolean {
    if (seen.has(at)) return false;
    seen.add(at);
    const { from, to } = this.#statements[at];
    if (MAKES.test(this.#bare.slice(from, to))) return true;
    return this.#statements.some(({ name }, other) => name !== null && this.#reads[at].has(name) && other !== at && this.#isShape(other, seen));
  }

  #items(args: Argument[]): { items: Item[] | null; list: Range | null } {
    const given = args.find(({ name }) => name === "keys");
    if (given) return this.#listed(given);
    const value = (name: string, place: number) => args.find((argument) => argument.name === name) ?? (args[place]?.name === null ? args[place] : undefined);
    const [from, to, seconds] = [value("from", 0), value("to", 1), value("seconds", 2)];
    const second = seconds && this.#sums.of(seconds);
    if (!from || !to || !seconds || typeof second !== "number" || second <= 0) return { items: null, list: null };
    const isNumber = NUMBER.test(seconds.text);
    return {
      items: [
        { from: from.from, to: from.to, second: 0, held: null, time: null, value: from, numbers: this.#numbersOf(from), ease: null },
        { from: to.from, to: to.to, second, held: isNumber ? null : seconds.text, time: isNumber ? seconds : null, value: to, numbers: this.#numbersOf(to), ease: null },
      ],
      list: null,
    };
  }

  #listed(given: Argument): { items: Item[] | null; list: Range | null } {
    const none = { items: null, list: null };
    if (this.#script[given.from] !== "[" || close(this.#bare, given.from) !== given.to - 1) return none;
    const list = { from: given.from + 1, to: given.to - 1 };
    if (/(?<!\w)for(?!\w)/.test(this.#bare.slice(list.from, list.to))) return none;
    const items: Item[] = [];
    for (const range of pieces(this.#bare, list.from, list.to)) {
      const pair = this.#bare[range.from] === "(" && close(this.#bare, range.from) === range.to - 1 ? pieces(this.#bare, range.from + 1, range.to - 1) : null;
      const second = pair?.length === 2 || pair?.length === 3 ? this.#sums.of(pair[0]) : null;
      if (typeof second !== "number") return none;
      const text = this.#script.slice(pair![0].from, pair![0].to);
      const isNumber = NUMBER.test(text);
      items.push({ ...range, second, held: isNumber ? null : text, time: isNumber ? pair![0] : null, value: pair![1], numbers: this.#numbersOf(pair![1]), ease: pair![2] ?? null });
    }
    return items.length > 1 ? { items, list } : none;
  }

  #numbersOf(value: Range): Item["numbers"] {
    const isPoint = this.#bare[value.from] === "(" && close(this.#bare, value.from) === value.to - 1;
    const inside = isPoint ? pieces(this.#bare, value.from + 1, value.to - 1) : [];
    return (inside.length > 1 ? inside : [{ from: value.from, to: value.to }]).map(({ from, to }) => {
      const text = this.#script.slice(from, to);
      return { from, to, held: NUMBER.test(text) ? null : text };
    });
  }
}

/** A call that gives a shape. The words that only place or paint one need another that made it. */
const MAKES = /(?<!\w)(?:box|cyl|cone|sphere|icosphere|torus|pipe|tube|revolve|extrude2d|loft|sheet|gear|arc_tube|thread|text3d|text|person|load|union|smooth_add|smooth_cut|inst|plate|add|cut|intersect)\s*\(/;

/** The bracket that closes the one at `from`. */
function close(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    // ( [ {
    if (c === 40 || c === 91 || c === 123) depth++;
    // ) ] }
    else if ((c === 41 || c === 93 || c === 125) && --depth === 0) return i;
  }
  return -1;
}

/** What is between the commas, without the spaces and the comments around it. */
function pieces(text: string, from: number, to: number): Range[] {
  const found: Range[] = [];
  let [depth, start, end] = [0, -1, 0];
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (c === 44 && depth === 0) {
      if (start >= 0) found.push({ from: start, to: end });
      start = -1;
    } else if (c > 32 || c === 1) {
      if (start < 0) start = i;
      end = i + 1;
      if (c === 40 || c === 91 || c === 123) depth++;
      else if (c === 41 || c === 93 || c === 125) depth--;
    }
  }
  if (start >= 0) found.push({ from: start, to: end });
  return found;
}

const wordOf = (text: string): string => text.replace(/["']/g, "");

/** What a simple calculation gives. Anything more is for the engine. */
class Sums {
  #script: string;
  #follower: Follower;

  constructor(script: string, follower: Follower) {
    this.#script = script;
    this.#follower = follower;
  }

  of(range: Range, depth = 0): KeyValue | null {
    const text = this.#script.slice(range.from, range.to);
    if (NUMBER.test(text)) return Number(text);
    if (depth > 8 || text.includes("#")) return null;
    const items = tuple(this.#script, range);
    if (items) {
      const values = items.map((item) => this.of(item, depth + 1));
      return values.every((value) => typeof value === "number") ? (values as number[]) : null;
    }
    const tokens = text.match(/\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+|[A-Za-z_]\w*|[-+*/()]|\S/g) ?? [];
    let at = 0;
    const name = (word: string): KeyValue | null => {
      const value = this.#follower.valueOf(word);
      return value && this.of(value, depth + 1);
    };
    if (tokens.length === 1 && /^[A-Za-z_]/.test(text)) return name(text);
    const factor = (): number => {
      const token = tokens[at++];
      if (token === "-") return -factor();
      if (token === "(") {
        const inside = sum();
        return tokens[at++] === ")" ? inside : Number.NaN;
      }
      if (token !== undefined && /^[A-Za-z_]/.test(token)) {
        const value = name(token);
        return typeof value === "number" ? value : Number.NaN;
      }
      return token === undefined ? Number.NaN : Number(token);
    };
    const product = (): number => {
      let value = factor();
      while (tokens[at] === "*" || tokens[at] === "/") value = tokens[at++] === "*" ? value * factor() : value / factor();
      return value;
    };
    const sum = (): number => {
      let value = product();
      while (tokens[at] === "+" || tokens[at] === "-") value = tokens[at++] === "+" ? value + product() : value - product();
      return value;
    };
    const value = sum();
    return at === tokens.length && Number.isFinite(value) ? value : null;
  }
}

/** The frame of a second. One that is nearly whole is whole. */
export function frameOf(second: number): number {
  const frame = second * FRAMES;
  return Math.abs(frame - Math.round(frame)) < NEAR ? Math.round(frame) : frame;
}

/** The same for two times that are one, however many digits the script has for them. */
export const tick = (second: number): number => Math.round(second * 10_000);

/** The value at a second, as the engine has it. `null` when only the engine knows. */
export function valueAt({ keys }: Pick<Channel, "keys">, second: number): KeyValue | null {
  if (!keys) return null;
  let [low, high] = [0, keys.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (keys[middle].second <= second + SAME) low = middle + 1;
    else high = middle;
  }
  const [before, after] = [keys[Math.max(low - 1, 0)], keys[Math.max(low - 1, 0) + 1]];
  if (!after || low === 0) return before.value;
  const part = eased(before.ease, (second - before.second) / (after.second - before.second));
  const [a, b] = [before.value, after.value];
  if (part <= 0 || a === null || b === null) return part <= 0 ? a : null;
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * part;
  return typeof a === "number" || typeof b === "number" ? null : a.map((from, i) => from + (b[i] - from) * part);
}

function eased(ease: string, part: number): number {
  const at = Math.min(Math.max(part, 0), 1);
  if (ease === "in") return at * at;
  if (ease === "out") return at * (2 - at);
  if (ease === "in_out") return at * at * (3 - 2 * at);
  return ease === "hold" ? Number(at >= 1) : at;
}

// Writing

/** A key after a change: one that was there, perhaps at another time, or a new one. */
interface Next {
  /** Its place in the list of before. `null` for a new one. */
  item: number | null;
  second: number;
  isPicked: boolean;
  /** The words of a new time. */
  time?: string;
  /** The words of a new value. */
  value?: string;
  /** The words of a new way to the next key. `null` for the one of the call. */
  ease?: string | null;
}
interface Edit {
  read: Read;
  next: Next[];
  /** The words of a new way for every key without its own. */
  ease?: string;
}

/** Short, and close enough for the engine to see the key on its frame. */
function writeSecond(second: number): string {
  for (let digits = 0; digits < 5; digits++) {
    const text = second.toFixed(digits);
    if (Math.abs(Number(text) - second) < SAME) return text;
  }
  return second.toFixed(5);
}

const writeValue = (value: KeyValue): string => (typeof value === "number" ? write(value) : `(${value.map(write).join(", ")})`);

/** The keys go `frames` later, or earlier below zero, and their values go up. `null` when one of them is not there any more. */
export function moveKeys(script: string, picked: readonly Picked[], frames: number, lift: Lift = { by: 0 }): Changed | null {
  const chosen = choose(script, picked);
  if (!chosen) return null;
  const all = chosen.flatMap(({ read, at }) => [...at].map((i) => read.items[i]));
  const seconds = all.flatMap(({ held, second }) => (held === null ? [second] : []));
  let by = seconds.length ? within(frames, seconds) : 0;
  // Two keys are the least that a motion has.
  while (by !== 0 && chosen.some((one) => after(one, by).length < 2)) by -= Math.sign(by);
  const edits = chosen.map((one) => ({ read: one.read, next: lift.by ? lifted(script, one, after(one, by), lift) : after(one, by) }));
  const held = all.flatMap(({ held, numbers }) => [held, ...(lift.by ? rising(numbers, lift).map(({ held }) => held) : [])]).filter((words) => words !== null);
  const up = all.some(({ numbers }) => rising(numbers, lift).some(({ held }) => held === null)) ? lift.by : 0;
  return { ...apply(script, edits), by, up, held: [...new Set(held)] };
}

/** The numbers of a value that a lift is for. */
const rising = (numbers: Item["numbers"], { only }: Lift) => (typeof only === "number" && numbers.length > 1 ? numbers.slice(only, only + 1) : numbers);

/** The same keys with the new words of their values. What is around the numbers stays. */
function lifted(script: string, { read, at }: Chosen, next: Next[], lift: Lift): Next[] {
  return next.map((one) => {
    if (one.item === null || !at.has(one.item)) return one;
    const { value: whole, numbers } = read.items[one.item];
    let [value, from] = ["", whole.from];
    for (const number of rising(numbers, lift)) {
      if (number.held !== null) continue;
      value += script.slice(from, number.from) + write(Number(script.slice(number.from, number.to)) + lift.by);
      from = number.to;
    }
    return from === whole.from ? one : { ...one, value: value + script.slice(from, whole.to) };
  });
}

/** As far as the first of these can go back, and the last one ahead. */
function within(frames: number, seconds: readonly number[]): number {
  let [first, latest] = [Infinity, -Infinity];
  for (const second of seconds) [first, latest] = [Math.min(first, second), Math.max(latest, second)];
  return Math.min(Math.max(frames, -Math.floor(frameOf(first) + NEAR)), Math.floor(LONGEST * FRAMES - frameOf(latest) + NEAR)) || 0;
}

/** The keys of a channel when the chosen ones go this far. They take the place of the ones that they land on. */
function after({ read, at }: Chosen, by: number): Next[] {
  const go = (second: number): number => {
    const frame = frameOf(second);
    return Number.isInteger(frame) ? (frame + by) / FRAMES : second + by / FRAMES;
  };
  const next = read.items.map(({ second, held }, item): Next => {
    if (!by || held !== null || !at.has(item)) return { item, second, isPicked: at.has(item) };
    return { item, second: go(second), isPicked: true, time: writeSecond(go(second)) };
  });
  const taken = new Set(next.flatMap(({ time, second }) => (time === undefined ? [] : [tick(second)])));
  return next.filter(({ time, second }) => time !== undefined || !taken.has(tick(second))).sort((a, b) => a.second - b.second);
}

/** Another key at a second in each of these channels, with the value that it has there. One that is there already is only chosen. */
export function insertKeys(script: string, ids: readonly string[], second: number): Changed | null {
  const frame = frameOf(second);
  const at = Number.isInteger(frame) ? frame / FRAMES : second;
  const edits = read(script).flatMap((one): Edit[] => {
    if (!ids.includes(one.channel.id) || !one.channel.keys) return [];
    const next = one.items.map(({ second }, item): Next => ({ item, second, isPicked: Math.abs(second * FRAMES - at * FRAMES) < NEAR }));
    if (next.some(({ isPicked }) => isPicked)) return [{ read: one, next }];
    const value = valueAt(one.channel, at);
    if (value === null) return [];
    // Between two keys it goes on in the way that was there.
    const way = one.items.findLast((item) => item.second < at)?.ease;
    return [{ read: one, next: [...next, { item: null, second: at, isPicked: true, time: writeSecond(at), value: writeValue(value), ease: way && script.slice(way.from, way.to) }].sort((a, b) => a.second - b.second) }];
  });
  return edits.length ? { ...apply(script, edits), by: 0, up: 0, held: [] } : null;
}

/** Takes keys away. A value with one key left is that value, and without any it stays as it is at `second`. */
export function removeKeys(script: string, picked: readonly Picked[], second: number): Changed | null {
  const chosen = choose(script, picked);
  if (!chosen) return null;
  const edits = chosen.map(({ read, at }) => ({ read, next: read.items.flatMap(({ second }, item): Next[] => (at.has(item) ? [] : [{ item, second, isPicked: false }])) }));
  return { ...apply(script, edits, second), by: 0, up: 0, held: [] };
}

/** These keys go to the next one in another way. */
export function easeKeys(script: string, picked: readonly Picked[], ease: Ease): Changed | null {
  const chosen = choose(script, picked);
  if (!chosen) return null;
  const words = `"${ease}"`;
  const edits = chosen.map(({ read, at }): Edit => {
    const { items } = read;
    const next = items.map(({ second }, item): Next => ({ item, second, isPicked: at.has(item) }));
    // Nothing comes after the last key.
    const goes = next.slice(0, -1);
    if (goes.every(({ isPicked }) => isPicked)) return { read, next: next.map((one, i) => (items[i].ease ? { ...one, ease: null } : one)), ease: words };
    const ofAll = read.ease ? wordOf(script.slice(read.ease.from, read.ease.to)) : "linear";
    return { read, next: next.map((one, i) => (one.isPicked && i < goes.length ? { ...one, ease: ease === ofAll ? null : words } : one)) };
  });
  return { ...apply(script, edits), by: 0, up: 0, held: [] };
}

interface Chosen {
  read: Read;
  at: Set<number>;
}

/** Finds the keys in the text. `null` when one of them is gone. */
function choose(script: string, picked: readonly Picked[]): Chosen[] | null {
  const known = new Map(read(script).map((one) => [one.channel.id, one]));
  const chosen = new Map<string, Chosen>();
  for (const { channel, second, place } of picked) {
    const one = chosen.get(channel) ?? { read: known.get(channel)!, at: new Set<number>() };
    const item = one.read ? (place ?? (one.read.channel.keys ? itemAt(one.read.items, second) : -1)) : -1;
    if (item < 0) return null;
    one.at.add(item);
    chosen.set(channel, one);
  }
  return [...chosen.values()];
}

/** More comparisons than this take too long while a hand moves. */
const MOST = 100_000;

/**
 * Where each key of `before` is in `now`, after somebody else wrote. -1 for one that is gone. Two keys are the
 * same one when their time or their value is: a key can get the time that another one had.
 */
export function followKeys(before: readonly Key[], now: readonly Key[]): number[] {
  const hasTime = (i: number, j: number) => tick(before[i].second) === tick(now[j].second);
  const hasValue = (i: number, j: number) => `${before[i].value}` === `${now[j].value}` && `${before[i].fixed}` === `${now[j].fixed}`;
  const isSame = (i: number, j: number) => hasTime(i, j) && hasValue(i, j);
  const found = before.map(() => -1);
  let start = 0;
  while (start < before.length && start < now.length && isSame(start, start)) found[start] = start++;
  let [end, last] = [before.length, now.length];
  while (end > start && last > start && isSame(end - 1, last - 1)) found[--end] = --last;
  const [rows, columns] = [end - start, last - start];
  if (rows * columns > MOST) {
    // Most often a hand took many of them along, and each has its place in the list.
    for (let i = start; i < end; i++) found[i] = rows === columns ? i : itemAt(now, before[i].second);
    return found;
  }
  /** What it costs that these two are one key. Less than one that goes and one that comes, unless nothing is the same. */
  const cost = (i: number, j: number) => (hasValue(i, j) ? 0 : 2) + (hasTime(i, j) ? 0 : 1);
  const GONE = 1.4;
  // least[i][j]: from the key i of before and the key j of now on.
  const least = Array.from({ length: rows + 1 }, () => new Float64Array(columns + 1));
  for (let i = rows; i >= 0; i--)
    for (let j = columns; j >= 0; j--) {
      if (i === rows || j === columns) least[i][j] = (rows - i + columns - j) * GONE;
      else least[i][j] = Math.min(cost(start + i, start + j) + least[i + 1][j + 1], GONE + least[i + 1][j], GONE + least[i][j + 1]);
    }
  for (let [i, j] = [0, 0]; i < rows && j < columns; ) {
    if (least[i][j] === cost(start + i, start + j) + least[i + 1][j + 1]) found[start + i++] = start + j++;
    else if (least[i][j] === GONE + least[i + 1][j]) i++;
    else j++;
  }
  return found;
}

/** The key at a second, or -1. */
function itemAt(items: readonly { second: number }[], second: number): number {
  let [low, high] = [0, items.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle].second < second - 1e-4) low = middle + 1;
    else high = middle;
  }
  return low < items.length && Math.abs(items[low].second - second) <= 1e-4 ? low : -1;
}

/** `second` says when to take the value of a channel that loses every key. */
function apply(script: string, edits: readonly Edit[], second = 0): Pick<Changed, "script" | "picked"> {
  const pieces = edits.flatMap((edit) => rewrite(script, edit, second)).sort((a, b) => a.from - b.from);
  const picked = edits.flatMap(({ read, next }) => next.flatMap(({ isPicked, second }) => (isPicked ? [{ channel: read.channel.id, second }] : [])));
  return { script: spliced(script, { from: 0, to: script.length }, pieces), picked };
}

type Piece = Range & { insert: string };

/** The new words of a key that keeps its place in the list. */
const changesOf = ({ time, value, ease }: Next, item: Item): Piece[] => [
  ...(time && item.time ? [{ ...item.time, insert: time }] : []),
  ...(value ? [{ ...item.value, insert: value }] : []),
  ...(ease === undefined || (ease === null && !item.ease) ? [] : [{ from: item.value.to, to: item.ease?.to ?? item.value.to, insert: ease === null ? "" : `, ${ease}` }]),
];

/** A piece of the text with these changes, which are in order. */
function spliced(script: string, { from, to }: Range, changes: readonly Piece[]): string {
  let [text, at] = ["", from];
  for (const change of changes) {
    text += script.slice(at, change.from) + change.insert;
    at = change.to;
  }
  return text + script.slice(at, to);
}

/** The smallest changes that give a call these keys. */
function rewrite(script: string, { read, next, ease: ofAll }: Edit, second: number): Piece[] {
  const { at, items, list, ease, end } = read;
  const words = ({ from, to }: Range) => script.slice(from, to);
  if (next.length < 2) {
    const now = valueAt(read.channel, second);
    const value = next.length ? words(items[next[0].item!].value) : now === null ? words(items[0].value) : writeValue(now);
    return [{ ...at, insert: isWhole(value) ? value : `(${value})` }];
  }
  if (ofAll) return [...next.flatMap((one, i) => changesOf(one, items[i])), ease ? { ...ease, insert: ofAll } : { ...end, insert: `, ease=${ofAll}` }].sort((a, b) => a.from - b.from);
  const timeOf = (one: Next) => one.time ?? (items[one.item!].time ? words(items[one.item!].time!) : (items[one.item!].held ?? "0"));
  const pairOf = (one: Next) => `(${timeOf(one)}, ${one.value ?? words(items[one.item!].value)}${one.ease ? `, ${one.ease}` : ""})`;
  if (!list) {
    const [start, end] = next;
    const isShort = next.length === 2 && start.item === 0 && !start.time && end.item === 1;
    if (!isShort) return [{ ...at, insert: `animate(keys=[${next.map(pairOf).join(", ")}]${ease ? `, ease=${words(ease)}` : ""})` }];
    return next.flatMap((one, i) => changesOf(one, items[i]));
  }
  if (next.length === items.length && next.every(({ item }, i) => item === i)) return next.flatMap((one, i) => changesOf(one, items[i]));
  const keyOf = (one: Next): string => {
    if (one.item === null) return pairOf(one);
    const { from, to } = items[one.item];
    return spliced(script, { from, to }, changesOf(one, items[one.item]));
  };
  return [{ ...list, insert: relist(script, list, items, next, keyOf) }];
}

/** A place in the list, which stays while the keys go through it. */
interface Place {
  /** What is before the key: spaces, line breaks, and comments in lines of their own. */
  lead: string;
  /** What is between the key and its comma. */
  gap: string;
  /** The comment at the end of a line with several keys. */
  note: string;
}

/** Writes the list with other keys. The comment beside a key goes with it when the key has the line to itself. */
function relist(script: string, list: Range, items: readonly Item[], next: readonly Next[], keyOf: (one: Next) => string): string {
  const places: Place[] = [];
  /** The comment that each key takes along. */
  const notes: string[] = [];
  const breaks = (from: number, to: number) => script.slice(from, to).includes("\n");
  let [at, hasComma] = [list.from, false];
  items.forEach(({ from, to }, i) => {
    const lead = script.slice(at, from);
    const rest = script.slice(to, items[i + 1]?.from ?? list.to);
    // A comment can have a comma too.
    const comma = bare(rest).indexOf(",");
    const gap = rest.slice(0, Math.max(comma, 0));
    const [note] = /^(?:[ \t]*#[^\n]*)?/.exec(rest.slice(comma + 1))!;
    hasComma = comma >= 0;
    at = to + comma + 1 + note.length;
    const isAlone = (i === 0 || breaks(items[i - 1].to, from)) && (i === items.length - 1 || breaks(to, items[i + 1].from));
    places.push({ lead, gap, note: isAlone ? "" : note });
    notes.push(isAlone ? note : "");
  });
  const indent = /\n[ \t]*$/.exec(places.find(({ lead }) => lead.includes("\n"))?.lead ?? "")?.[0] ?? "\n";

  const kept = new Set(next.map(({ item }) => item));
  const left: Place[] = [];
  /** What the places that go leave for the one after them. */
  let before: string | null = null;
  places.forEach((place, i) => {
    const { lead, note } = place;
    if (kept.has(i)) {
      left.push({ ...place, lead: joined(before, lead) });
      before = null;
      return;
    }
    before = joined(before, lead);
    // The line still has the keys before this one.
    if (note && !lead.includes("\n") && left.length && !before.includes("\n")) left.at(-1)!.note = note;
  });
  next.forEach(({ item }, i) => {
    if (item !== null) return;
    const other = left[i] ?? left[i - 1];
    const lead = other.lead.includes("\n") ? indent : " ";
    left.splice(i, 0, { lead: i ? lead : "", gap: "", note: "" });
    if (!i) [left[0].lead, left[1].lead] = lead === " " ? [left[1].lead, lead] : [lead, left[1].lead];
  });

  let text = "";
  // Nothing can stand after a comment in its line.
  const add = (lead: string, isAfterNote: boolean) => (text += isAfterNote && !/^[ \t]*\n/.test(lead) ? indent + lead.trimStart() : lead);
  let isAfterNote = false;
  next.forEach((one, i) => {
    const { lead, gap, note } = left[i];
    add(lead, isAfterNote);
    const own = one.item === null ? "" : notes[one.item];
    text += keyOf(one) + gap + (i < next.length - 1 || hasComma ? "," : "") + own + note;
    isAfterNote = own + note !== "";
  });
  add((before as string | null)?.includes("#") ? joined(before, script.slice(at, list.to)) : script.slice(at, list.to), isAfterNote);
  return text;
}

/** The space of a key that goes, and then the one after it. Comments in it stay, and so does the first line break. */
function joined(gone: string | null, lead: string): string {
  if (!gone?.includes("#")) return lead.includes("\n") ? lead : (gone ?? lead);
  return lead.includes("\n") ? gone.replace(/\n[ \t]*$/, "") + lead : gone;
}

/** Whether a value can stand in the place of a call without brackets of its own. */
const isWhole = (value: string) => NUMBER.test(value) || /^[A-Za-z_]\w*$/.test(value) || (value.startsWith("(") && close(bare(value), 0) === value.length - 1);
