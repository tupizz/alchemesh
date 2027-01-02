/** Counts what the free trial gives away. Whoever cannot be counted is not answered. */
import { MAX_REQUESTS } from "../agent/request.ts";
import type { Allowance } from "../allowance.ts";
import { isBusy } from "../busy-days.ts";
import { visitor } from "../visitor.ts";
import { Refused, report } from "./report.ts";

/** Messages for a person and for everyone in a day, and dollars for everyone in a month. */
export interface Limits {
  /** `null` when the owner did not set it: then the day decides. */
  perPerson: number | null;
  perDay: number;
  dollarsPerMonth: number;
}

/** `network` asked for too much of everything, `person` has used their own messages of the day, and `day` means that everyone together did. */
export type Refusal = "busy" | "network" | "person" | "day" | "month";

export interface Admission {
  /**
   * Replaces the reserved dollars with the real ones and lets the person ask again. It never fails.
   * When nobody answered, the person and the day get back the message that this request counted, but
   * not the dollars that may have been spent.
   */
  settle: (dollars: number, isAnswered: boolean) => Promise<void>;
}

/** A day may take so many times its even share of what the month has left, so that no day takes it from the others. */
const SHARES = 1.5;
/** Messages of a person on any other day than a busy one. */
const PER_PERSON = 10;
/**
 * A busy day: the messages of a person, the dollars that everyone has on top of any other day, and what a message costs
 * there. The dollars are a purse of their own beside the one of the month, so the other days keep their shares. It goes
 * with the last of the busy days.
 */
const BUSY = { perPerson: 30, dollars: 5, message: 0.006 };
/** Longer than an answer can take, so a lock never outlives a request by much. */
const BUSY_SECONDS = 320;
/** The counter answers in a few milliseconds, or something is wrong. */
const ANSWER_MS = 5_000;
/** A lock can end while its request still runs. The one that is there then belongs to someone else. */
const UNLOCK = 'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end return 0';
const DAY = 86_400;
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
  #after: (work: Promise<unknown>) => void;
  #allowance: Allowance | null = null;

  /** `after` keeps the server awake for work that nobody has to wait for. */
  constructor(store: { url: string; token: string; environment: string }, limits: Limits, fetch: typeof globalThis.fetch, after: (work: Promise<unknown>) => void) {
    this.#url = store.url;
    this.#token = store.token;
    this.#prefix = `${store.environment}:trial`;
    this.#limits = limits;
    this.#fetch = fetch;
    this.#after = after;
  }

  /**
   * Counts a message of a person, unless the request goes on with one that was counted. Reserves the
   * most that a request can cost, so that many at once cannot pass the ceiling together.
   */
  async admit(address: string | null, allowance: Allowance | null, reserve: number, goesOn: boolean, now: number): Promise<Admission | Refusal> {
    const today = new Date(now).toISOString().slice(0, 10);
    const person = visitor(address, today, this.#token);
    this.#allowance = allowance;
    if (this.#allowance?.isUsedUp) return "network";
    // The last message can still go on.
    if (!goesOn && this.#allowance?.isRefused(`messages ${today}`)) return "person";
    const lock = `${this.#prefix}:busy:${person}`;
    const unlock: Command = ["EVAL", UNLOCK, 1, lock, crypto.randomUUID()];
    /** Takes back the message that this request counts. */
    const uncount: Command[] = [];
    try {
      const [free] = await this.#run([["SET", lock, unlock[4], "NX", "EX", BUSY_SECONDS]]);
      if (free !== "OK") return "busy";
      const refuse = async (refusal: Refusal, sums: Command[] = []) => {
        await this.#end(unlock, [...sums, ...uncount]);
        return refusal;
      };

      const isBusyDay = isBusy(today) && this.#limits.perDay > 0 && this.#limits.dollarsPerMonth > 0;
      const perPerson = this.#limits.perPerson ?? (isBusyDay ? BUSY.perPerson : PER_PERSON);
      const own = `${this.#prefix}:${today}:${person}`;
      const everyone = `${this.#prefix}:${today}`;
      // Anyone can say that they go on, so a message has as many requests as the page makes for one. The next is another message.
      const left = `${own}:left`;
      if (!goesOn || (await this.#count(left, -1, TWO_DAYS)) < 0) {
        // A person over their limit does not use up the day of the others.
        for (const { key, most, refusal } of [
          { key: own, most: perPerson, refusal: "person" as const },
          { key: everyone, most: this.#limits.perDay + (isBusyDay ? Math.floor(BUSY.dollars / BUSY.message) : 0), refusal: "day" as const },
        ]) {
          const count = await this.#count(key, 1, TWO_DAYS);
          uncount.push(["INCRBY", key, -1]);
          if (count > most) {
            if (refusal === "person") this.#allowance?.refuse(`messages ${today}`, DAY);
            return await refuse(refusal);
          }
        }
        await this.#run([["SET", left, MAX_REQUESTS - 1, "EX", TWO_DAYS]]);
        uncount.push(["DEL", left]);
      }

      // On average a message costs at most what the most expensive request does. This one comes on top, until it is settled.
      const messages = (count: number) => (count + 1) * micro(reserve);
      const ofPerson: Purse = { key: `${own}:dollars`, seconds: TWO_DAYS, most: messages(perPerson), refusal: "person" };
      const ofDay: Purse = { key: `${everyone}:dollars`, seconds: TWO_DAYS, most: messages(this.#limits.perDay), refusal: "day" };
      const ofMonth: Purse = { key: `${this.#prefix}:dollars:${today.slice(0, 7)}`, seconds: FORTY_DAYS, most: micro(this.#limits.dollarsPerMonth), refusal: "month" };
      const add = (purses: Purse[], dollars: number) => purses.map(({ key }): Command => ["INCRBY", key, dollars]);
      /** Takes the most that this request can cost out of all of them, and says which one had too little. */
      const take = async (purses: Purse[]): Promise<Refusal | null> => {
        const spent = await this.#run([...add(purses, micro(reserve)), ...purses.map(({ key, seconds }): Command => ["EXPIRE", key, seconds])]);
        const [, day, month] = purses.map((_, i) => toNumber(spent[i]));
        const empty = purses.find(({ most }, i) => toNumber(spent[i]) > most)?.refusal ?? null;
        if (empty || !purses.includes(ofMonth)) return empty;
        const share = (SHARES * (ofMonth.most - (month - day))) / daysLeft(today);
        return day > share + micro(reserve) ? "day" : null;
      };

      const ofBusyDay: Purse = { key: `${everyone}:more`, seconds: TWO_DAYS, most: micro(BUSY.dollars), refusal: "day" };
      const ofAnyDay = [ofPerson, ofDay, ofMonth];
      let purses = isBusyDay ? [ofPerson, ofBusyDay] : ofAnyDay;
      let empty = await take(purses);
      if (isBusyDay && empty === "day") {
        await this.#run(add(purses, -micro(reserve)));
        purses = ofAnyDay;
        empty = await take(purses);
      }
      if (empty) return await refuse(empty, add(purses, -micro(reserve)));
      return {
        settle: (real, isAnswered) => {
          const pay = add(purses, micro(real) - micro(reserve));
          return this.#end(unlock, isAnswered ? pay : [...pay, ...uncount]);
        },
      };
    } catch (error) {
      // The lock may be there although its answer got lost. The person does not wait for this.
      this.#after(this.#end(unlock, uncount));
      throw error;
    }
  }

  /** Nobody can do anything about a counter that fails here, so it only says so in the log. */
  async #end(unlock: Command, sums: Command[]): Promise<void> {
    try {
      await this.#run([...sums, unlock]);
    } catch (error) {
      report("counter", error);
      // The sums may have arrived, and then a second time would be wrong. The lock can go back twice.
      await this.#run([unlock]).catch((error) => report("counter", error));
    }
  }

  async #count(key: string, by: number, seconds: number): Promise<number> {
    const [count] = await this.#run([["INCRBY", key, by], ["EXPIRE", key, seconds]]);
    return toNumber(count);
  }

  async #run(commands: Command[]): Promise<unknown[]> {
    // The one script that is here makes two calls, and each is billed.
    this.#allowance?.pay(commands.length + 2 * commands.filter(([name]) => name === "EVAL").length);
    const response = await this.#fetch(`${this.#url}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.#token}` },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (!response.ok) throw new Refused(response.status);
    const answers = (await response.json()) as { result?: unknown; error?: string }[];
    if (answers.some(({ error }) => error)) throw new Refused("with an error");
    return answers.map(({ result }) => result);
  }
}

/** In its month, with this one. */
function daysLeft(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate() - date + 1;
}

function toNumber(count: unknown): number {
  if (typeof count !== "number") throw new Refused("without a number");
  return count;
}
