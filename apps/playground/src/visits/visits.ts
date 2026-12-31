/**
 * Counts how many visits a day has and what happens in them, and nothing else. No address, no code
 * for a person and no time of day is kept.
 */
import { allowanceOf, type Counters } from "../allowance.ts";
import { NAMES, type Name } from "./names.ts";
import { dayOf, keyOf, run } from "./store.ts";

export interface VisitsEnv {
  /** An Upstash Redis, with the names that Vercel gives to its variables. */
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  /** Only `production` counts. */
  VERCEL_ENV?: string;
}

/**
 * How often one name counts in a day, for the whole site. A script that never stops then uses about
 * 190,000 of the 500,000 commands that the free plan of Upstash has for a month. The rest is for the
 * rooms and the free trial.
 */
export const MOST_PER_DAY = 1200;
export const KEPT_DAYS = 400;
const LONGEST = Math.max(...NAMES.map(({ length }) => length));

const answer = (status: number) => new Response(null, { status });

/** The body, read no further than the longest name. */
async function read({ body }: Request): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const piece of body ?? []) {
    text += decoder.decode(piece, { stream: true });
    if (text.length > LONGEST) break;
  }
  return text;
}

/** What this server knows of a day. */
interface Today {
  day: string;
  counts: Map<Name, number>;
  hasEnd: boolean;
}

export class Visits {
  #env: VisitsEnv;
  #fetch: typeof globalThis.fetch;
  #counters?: Counters;
  #today: Today = { day: "", counts: new Map(), hasEnd: false };

  constructor(env: VisitsEnv, fetch = globalThis.fetch, counters?: Counters) {
    this.#env = env;
    this.#fetch = fetch;
    this.#counters = counters;
  }

  /** The page never hears whether it was counted. */
  async count(request: Request): Promise<Response> {
    const { headers } = request;
    if (headers.get("sec-fetch-site") !== "same-origin") return answer(403);
    const said = await read(request).catch(() => "");
    const name = NAMES.find((name) => name === said);
    if (!name) return answer(400);
    const wantsNone = headers.get("sec-gpc") === "1" || headers.get("dnt") === "1";
    const { KV_REST_API_URL: url, KV_REST_API_TOKEN: token, VERCEL_ENV: environment } = this.#env;
    if (wantsNone || environment !== "production" || !url || !token) return answer(204);

    const day = dayOf(Date.now());
    if (this.#today.day !== day) this.#today = { day, counts: new Map(), hasEnd: false };
    const today = this.#today;
    // Counted before the call, so the limit also holds while the answers are on their way.
    const mine = (today.counts.get(name) ?? 0) + 1;
    if (mine > MOST_PER_DAY) return answer(204);
    const allowance = allowanceOf(headers.get("x-real-ip"), this.#counters);
    if (allowance && !allowance.visits(name)) return answer(204);
    today.counts.set(name, mine);

    const key = keyOf(environment, day);
    const end = today.hasEnd ? [] : [["EXPIREAT", key, endOf(day)]];
    today.hasEnd = true;
    allowance?.pay(1 + end.length);
    try {
      const [total] = await run({ url, token }, [["HINCRBY", key, name, 1], ...end], this.#fetch);
      today.counts.set(name, Math.max(today.counts.get(name)!, Number(total)));
    } catch {
      // One visit less in a sum is not worth a line in the log.
      if (end.length) today.hasEnd = false;
    }
    return answer(204);
  }
}

/** The same moment for everybody. A time that starts at a visit would tell when that visit was. */
const endOf = (day: string): number => Date.parse(day) / 1000 + (KEPT_DAYS + 1) * 86_400;
