/**
 * Keeps one value where two people wrote one at the same moment. The text of the room keeps what both
 * wrote, letter by letter: that is right for words, and makes one broken number out of two.
 */
import type { ChangeSet } from "@codemirror/state";
import { ContentString, createAbsolutePositionFromRelativePosition, createID, createRelativePositionFromJSON, createRelativePositionFromTypeIndex, decodeStateVector, type Doc, encodeStateVector, getItem, getState, type ID, type Item, type Map as YMap } from "yjs";
import { type Difference, piecesOf } from "../../language/replace.ts";
import { isSame, isStep, isValue, tokensOf } from "../../language/values.ts";
import { scriptOf } from "../script.ts";

/** Letters that one person wrote after each other. */
interface Letters {
  client: number;
  clock: number;
  length: number;
}

/** A value of this person, and how much of each other person they had heard when they wrote it. */
interface Mine extends Letters {
  heard: Map<number, number>;
}

type Turn = [from: number, turn: number];
const isTurn = (value: unknown): value is Turn => Array.isArray(value) && value.length === 2 && value.every((one) => Number.isSafeInteger(one) && one >= 0);
/** Only values that come at the same moment are compared. */
const MOST_TURNS = 20;
/** So many of their last values each person looks after. */
const MOST = 500;
/** What stands beside a value can be a whole script. The value of a rival is at the near end of it. */
const NEAR = 400;

const has = ({ client, clock, length }: Letters, id: ID | null) => id !== null && id.client === client && clock <= id.clock && id.clock < clock + length;

export class Values {
  readonly #doc: Doc;
  /** For each person, from which of their letters on they have which turn. */
  readonly #turns: YMap<unknown>;
  #mine: Mine[] = [];

  constructor(doc: Doc) {
    this.#doc = doc;
    this.#turns = doc.getMap("turns");
  }

  /** Changes the script. */
  write(changes: ChangeSet): void {
    const script = scriptOf(this.#doc);
    const { clientID: client, store } = this.#doc;
    const before = script.toString();
    const heard = decodeStateVector(encodeStateVector(this.#doc));
    const mine: Mine[] = [];
    const first = getState(store, client);
    let turn = this.#turnOf({ client, clock: first });
    const last = turn;
    let moved = 0;
    for (const { from, to, insert } of piecesOf(changes)) {
      if (insert) for (const other of this.#others(from + moved, to + moved)) turn = Math.max(turn, this.#turnOf(other) + 1);
      if (to > from) script.delete(from + moved, to - from);
      const clock = getState(store, client);
      if (insert) script.insert(from + moved, insert);
      if (insert && isValue(before.slice(from, to), insert)) mine.push({ client, clock, length: insert.length, heard });
      moved += insert.length - (to - from);
    }
    if (turn > last) this.#turns.set(String(client), [...this.#turnsOf(client), [first, turn] satisfies Turn].slice(-MOST_TURNS));
    if (mine.length) this.#mine = [...this.#mine, ...mine].slice(-MOST);
  }

  /**
   * What to take out of the script, in the order of the text. Of two values that came at the same moment one
   * stays, and all pages choose the same one, whatever they hear first.
   */
  extra(): Difference[] {
    const found = new Map<number, Difference>();
    this.#mine = this.#mine.filter((mine) => {
      const item = this.#itemOf(mine);
      if (!item) return false;
      const rivals = [...this.#beside(mine, item, "left"), ...this.#beside(mine, item, "right")];
      const isLost = rivals.some((rival) => this.#wins(rival, mine));
      for (const { client, clock, length } of isLost ? [mine] : rivals) {
        const from = createAbsolutePositionFromRelativePosition(createRelativePositionFromJSON({ item: { client, clock } }), this.#doc)!.index;
        found.set(from, { from, to: from + length, insert: "" });
      }
      return !isLost;
    });
    return [...found.values()].sort((a, b) => a.from - b.from);
  }

  /** Whoever has something of these places in the hand. */
  holder(places: readonly Difference[], people: readonly { id: number; holds: number | null }[]): number | null {
    const since = new Map(people.flatMap(({ id, holds }) => (holds === null ? [] : [[id, holds] as const])));
    for (const { from, to } of places) {
      for (const { client, clock } of this.#others(from, to)) if (clock >= (since.get(client) ?? Infinity)) return client;
    }
    return null;
  }

  #item({ client, clock }: ID): Item {
    return getItem(this.#doc.store, createID(client, clock)) as Item;
  }

  /** The letters are still there, and nobody wrote between them. */
  #itemOf({ client, clock, length }: Letters): Item | null {
    const item = this.#item(createID(client, clock));
    return !item.deleted && clock + length <= item.id.clock + item.length ? item : null;
  }

  /** The values that others wrote for the same place, without knowing of this one. */
  #beside(mine: Mine, own: Item, side: "left" | "right"): Letters[] {
    const isLeft = side === "left";
    const { client, clock, length, heard } = mine;
    // More of the same person goes on there.
    if (isLeft ? own.id.clock < clock : clock + length < own.id.clock + own.length) return [];
    const text = (own.content as ContentString).str.slice(clock - own.id.clock, clock - own.id.clock + length);
    const found: Letters[] = [];
    const between = [own];
    for (let item = own[side]; item; between.push(item), item = item[side]) {
      if (item.deleted) continue;
      const { id, content } = item;
      if (!(content instanceof ContentString)) break;
      const isRival = id.client !== client && id.clock >= (heard.get(id.client) ?? 0) && !isApart(item, between, isLeft ? "rightOrigin" : "origin");
      const tokens = tokensOf(isLeft ? content.str.slice(-NEAR) : content.str.slice(0, NEAR));
      let at = isLeft ? item.length : 0;
      for (const token of isLeft ? tokens.toReversed() : tokens) {
        if (isLeft) at -= token.length;
        if (isRival && isValue(text, token) && isSame(text, token)) found.push({ client: id.client, clock: id.clock + at, length: token.length });
        else if (!isStep(text) || !isStep(token)) return found;
        if (!isLeft) at += token.length;
      }
    }
    return found;
  }

  /** A value that somebody made out of the one of another person has a higher turn than that one, so it also wins where that one did. */
  #turnOf({ client, clock }: ID): number {
    return this.#turnsOf(client).findLast(([from]) => from <= clock)?.[1] ?? 0;
  }

  /** Whoever can edit can write anything here, so what is no turn does not count. */
  #turnsOf(client: number): Turn[] {
    const turns = this.#turns.get(String(client));
    return Array.isArray(turns) ? turns.slice(-MOST_TURNS).filter(isTurn) : [];
  }

  /** With the same turn, the person with the lower number wins. */
  #wins(one: ID, other: ID): boolean {
    return (this.#turnOf(one) - this.#turnOf(other) || other.client - one.client) > 0;
  }

  /** The letters of others in a place. */
  *#others(from: number, to: number): Generator<ID> {
    const { item: start } = createRelativePositionFromTypeIndex(scriptOf(this.#doc), from);
    let left = to - from;
    let clock = start?.clock ?? 0;
    for (let item = start && this.#item(start); item && left > 0; item = item.right, clock = item?.id.clock ?? 0) {
      if (item.deleted) continue;
      const end = Math.min(item.id.clock + item.length, clock + left);
      left -= end - clock;
      if (item.id.client !== this.#doc.clientID) yield createID(item.id.client, end - 1);
    }
  }
}

/** Whether somebody knew that something else stands between their letters and those of the other person. */
function isApart(theirs: Item, between: readonly Item[], towards: "origin" | "rightOrigin"): boolean {
  for (let next = theirs[towards]; next; ) {
    const item = between.find(({ id, length }) => has({ ...id, length }, next));
    if (!item) return false;
    // They wrote a value there before this one.
    if (!item.deleted || item.id.client !== theirs.id.client) return true;
    next = item[towards];
  }
  return false;
}
