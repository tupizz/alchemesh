/** Counts what the free trial gives away. Whoever cannot be counted is not answered. */
import { createHash } from "node:crypto";

export interface Limits {
  perPerson: number;
  perDay: number;
  dollarsPerMonth: number;
}

export type Refusal = "busy" | "day" | "month";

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

  /** Reserves the most that a request can cost, so that many at once cannot pass the ceiling together. */
  async admit(address: string, reserve: number): Promise<Admission | Refusal> {
    const today = new Date().toISOString().slice(0, 10);
    const person = createHash("sha256").update(`${today} ${this.#token} ${home(address)}`).digest("hex").slice(0, 32);
    const busy = `${this.#prefix}:busy:${person}`;
    const [free] = await this.#run([["SET", busy, 1, "NX", "EX", BUSY_SECONDS]]);
    if (free !== "OK") return "busy";

    // A person over their limit does not use up the day of the others.
    const own = await this.#count(`${this.#prefix}:${today}:${person}`, 1, TWO_DAYS);
    if (own > this.#limits.perPerson) return this.#release(busy, "day");
    if ((await this.#count(`${this.#prefix}:${today}`, 1, TWO_DAYS)) > this.#limits.perDay) return this.#release(busy, "day");

    const dollars = `${this.#prefix}:dollars:${today.slice(0, 7)}`;
    const spent = await this.#count(dollars, micro(reserve), FORTY_DAYS);
    if (spent > micro(this.#limits.dollarsPerMonth)) {
      await this.#count(dollars, -micro(reserve), FORTY_DAYS);
      return this.#release(busy, "month");
    }
    return {
      settle: async (real) => {
        await this.#run([["INCRBY", dollars, micro(real) - micro(reserve)], ["DEL", busy]]);
      },
    };
  }

  async #release(busy: string, refusal: Refusal): Promise<Refusal> {
    await this.#run([["DEL", busy]]);
    return refusal;
  }

  async #count(key: string, by: number, seconds: number): Promise<number> {
    const [count] = await this.#run([["INCRBY", key, by], ["EXPIRE", key, seconds]]);
    if (typeof count !== "number") throw new Error("The counter did not answer with a number.");
    return count;
  }

  async #run(commands: Command[]): Promise<unknown[]> {
    const response = await this.#fetch(`${this.#url}/pipeline`, { method: "POST", headers: { authorization: `Bearer ${this.#token}` }, body: JSON.stringify(commands) });
    if (!response.ok) throw new Error(`The counter answered ${response.status}.`);
    const answers = (await response.json()) as { result?: unknown; error?: string }[];
    if (answers.some(({ error }) => error)) throw new Error("The counter refused a command.");
    return answers.map(({ result }) => result);
  }
}

/** A home has one IPv4 address, or a whole /64 of IPv6 ones. */
function home(address: string): string {
  if (!address.includes(":")) return address;
  const [head, tail] = address.split("::");
  const groups = head.split(":");
  if (tail !== undefined) while (groups.length + (tail ? tail.split(":").length : 0) < 8) groups.push("0");
  return groups.slice(0, 4).join(":");
}
