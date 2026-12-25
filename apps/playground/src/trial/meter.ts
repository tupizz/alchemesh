/** Counts what the free trial gives away. Whoever cannot be counted is not answered. */
import { MAX_REQUESTS } from "../agent/request.ts";
import { visitor } from "../visitor.ts";

/** Messages for a person and for everyone in a day, and dollars for everyone in a month. */
export interface Limits {
  perPerson: number;
  perDay: number;
  dollarsPerMonth: number;
}

/** `person` has used their own messages of the day, and `day` means that everyone together did. */
export type Refusal = "busy" | "person" | "day" | "month";

export interface Admission {
  /** Replaces the reserved dollars with the real ones and lets the person ask again. */
  settle: (dollars: number) => Promise<void>;
}

/** Longer than an answer can take, so a lock never outlives a request by much. */
const BUSY_SECONDS = 320;
const TWO_DAYS = 172_800;
const FORTY_DAYS = 3_456_000;
const micro = (dollars: number) => Math.ceil(dollars * 1e6);

type Command = (string | number)[];

/** Dollars that were spent or reserved, in millionths, and the most that they may be. */
interface Purse {
  key: string;
  seconds: number;
  most: number;
  refusal: Refusal;
}

export class Meter {
  #url: string;
  #token: string;
  #prefix: string;
  #limits: Limits;
  #fetch: typeof globalThis.fetch;

  constructor(store: { url: string; token: string; environment: string }, limits: Limits, fetch: typeof globalThis.fetch) {
    this.#url = store.url;
    this.#token = store.token;
    this.#prefix = `${store.environment}:trial`;
    this.#limits = limits;
    this.#fetch = fetch;
  }

  /**
   * Counts a message of a person, unless the request goes on with one that was counted. Reserves the
   * most that a request can cost, so that many at once cannot pass the ceiling together.
   */
  async admit(address: string | null, reserve: number, goesOn: boolean): Promise<Admission | Refusal> {
    const today = new Date().toISOString().slice(0, 10);
    const person = visitor(address, today, this.#token);
    const busy = `${this.#prefix}:busy:${person}`;
    const [free] = await this.#run([["SET", busy, 1, "NX", "EX", BUSY_SECONDS]]);
    if (free !== "OK") return "busy";

    const own = `${this.#prefix}:${today}:${person}`;
    const everyone = `${this.#prefix}:${today}`;
    // Anyone can say that they go on, so a message has as many requests as the page makes for one. The next is another message.
    const left = `${own}:left`;
    if (!goesOn || (await this.#count(left, -1, TWO_DAYS)) < 0) {
      // A person over their limit does not use up the day of the others.
      if ((await this.#count(own, 1, TWO_DAYS)) > this.#limits.perPerson) return this.#release(busy, "person");
      if ((await this.#count(everyone, 1, TWO_DAYS)) > this.#limits.perDay) return this.#release(busy, "day");
      await this.#run([["SET", left, MAX_REQUESTS - 1, "EX", TWO_DAYS]]);
    }

    // On average a message costs at most what the most expensive request does. This one comes on top, until it is settled.
    const messages = (count: number) => (count + 1) * micro(reserve);
    const purses: Purse[] = [
      { key: `${own}:dollars`, seconds: TWO_DAYS, most: messages(this.#limits.perPerson), refusal: "person" },
      { key: `${everyone}:dollars`, seconds: TWO_DAYS, most: messages(this.#limits.perDay), refusal: "day" },
      { key: `${this.#prefix}:dollars:${today.slice(0, 7)}`, seconds: FORTY_DAYS, most: micro(this.#limits.dollarsPerMonth), refusal: "month" },
    ];
    const add = (dollars: number) => purses.map(({ key }): Command => ["INCRBY", key, dollars]);
    const spent = await this.#run([...add(micro(reserve)), ...purses.map(({ key, seconds }): Command => ["EXPIRE", key, seconds])]);
    const empty = purses.find(({ most }, i) => toNumber(spent[i]) > most);
    if (empty) {
      await this.#run(add(-micro(reserve)));
      return this.#release(busy, empty.refusal);
    }
    return {
      settle: async (real) => {
        await this.#run([...add(micro(real) - micro(reserve)), ["DEL", busy]]);
      },
    };
  }

  async #release(busy: string, refusal: Refusal): Promise<Refusal> {
    await this.#run([["DEL", busy]]);
    return refusal;
  }

  async #count(key: string, by: number, seconds: number): Promise<number> {
    const [count] = await this.#run([["INCRBY", key, by], ["EXPIRE", key, seconds]]);
    return toNumber(count);
  }

  async #run(commands: Command[]): Promise<unknown[]> {
    const response = await this.#fetch(`${this.#url}/pipeline`, { method: "POST", headers: { authorization: `Bearer ${this.#token}` }, body: JSON.stringify(commands) });
    if (!response.ok) throw new Error(`The counter answered ${response.status}.`);
    const answers = (await response.json()) as { result?: unknown; error?: string }[];
    if (answers.some(({ error }) => error)) throw new Error("The counter refused a command.");
    return answers.map(({ result }) => result);
  }
}

function toNumber(count: unknown): number {
  if (typeof count !== "number") throw new Error("The counter did not answer with a number.");
  return count;
}
