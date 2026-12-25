/**
 * Counts how many visits a day has and what happens in them, and nothing else. No address, no code
 * for a person and no time gets here, so two things cannot be put together.
 */
import { NAMES } from "./names.ts";
import { dayOf, keyOf, run } from "./store.ts";

export interface VisitsEnv {
  /** An Upstash Redis, with the names that Vercel gives to its variables. */
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  /** Only `production` counts. */
  VERCEL_ENV?: string;
}

/**
 * Names in a day, for the whole site. Each one is two commands, so a script that never stops uses
 * 180,000 of the 500,000 that the free plan of Upstash has for a month. The rest is for the rooms and
 * the free trial. A visit sends one or two names, so this is about 2000 visits.
 */
export const MOST_PER_DAY = 3000;
export const KEPT_DAYS = 400;
const LONGEST = Math.max(...NAMES.map(({ length }) => length));

const answer = (status: number) => new Response(null, { status });

export class Visits {
  #env: VisitsEnv;
  #fetch: typeof globalThis.fetch;
  /** The day that has its end in the store. */
  #begun = "";
  /** The day that counts no more. */
  #full = "";

  constructor(env: VisitsEnv, fetch = globalThis.fetch) {
    this.#env = env;
    this.#fetch = fetch;
  }

  /** The page never hears whether it was counted. */
  async count(request: Request): Promise<Response> {
    if (request.headers.get("sec-fetch-site") !== "same-origin") return answer(403);
    const said = Number(request.headers.get("content-length") ?? 0) > LONGEST ? "" : await request.text();
    const name = NAMES.find((name) => name === said);
    if (!name) return answer(400);
    const { KV_REST_API_URL: url, KV_REST_API_TOKEN: token, VERCEL_ENV: environment } = this.#env;
    const day = dayOf(Date.now());
    if (environment !== "production" || !url || !token || this.#full === day) return answer(204);

    const key = keyOf(environment, day);
    const end = this.#begun === day ? [] : [["EXPIRE", key, KEPT_DAYS * 86_400]];
    try {
      const [all] = await run({ url, token }, [["HINCRBY", key, "all", 1], ["HINCRBY", key, name, 1], ...end], this.#fetch);
      this.#begun = day;
      if (Number(all) >= MOST_PER_DAY) this.#full = day;
    } catch {
      // One visit less in a sum is not worth a line in the log.
    }
    return answer(204);
  }
}
