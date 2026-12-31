/** What the page and the server of a pairing agree on. */
import { EDITOR } from "../addresses.ts";
import { isBusy } from "../busy-days.ts";

/**
 * Whether a public site offers it. An agent needs a package that knows how to pair, so this waits for its
 * release. Off, it works only on the computer that serves the page.
 */
export const IS_PUBLIC = false;
/** The first package that can pair. */
export const PACKAGE = "0.4.10";

/** By name: a preview of the site has another one, and shares the Redis of the site. */
export const isOffered = (host: string): boolean => (IS_PUBLIC && host === new URL(EDITOR).host) || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);

/** Pairings that are open at the same time. What they use in a day is the limit that counts. */
export const PLACES = 100;
/** And from one address. */
export const PLACES_EACH = 3;
/** Commands of Redis, bytes in and out of it, and seconds that connections and calls were open. */
export interface Use {
  commands: number;
  bytes: number;
  seconds: number;
}
/**
 * Hours that all of them together are open in a day. A server is awake, and paid for, as long as one is open on
 * it. Many can share a server, but nothing says how many do, so this holds when none does.
 */
const HOURS = { usual: 47, busy: 235 };
/**
 * What all pairings together use in a day before no `new` one starts, and before `all` of them stop. The free
 * plan has 500,000 commands and 10 GB in a month for everything. The count of visits can take 190,000 commands
 * (`src/visits/visits.ts`) and the second line, reached every day, 198,400 and 5 GB. The rest is for the shared
 * scenes and the free messages.
 */
export function perDay(day: string): Record<"new" | "all", Use> {
  const seconds = (isBusy(day) ? HOURS.busy : HOURS.usual) * 3600;
  return {
    new: { commands: 3_500, bytes: 80_000_000, seconds: seconds * 0.75 },
    all: { commands: 6_400, bytes: 160_000_000, seconds },
  };
}
/**
 * And what one address uses of that before only its own pairings stop. It takes four addresses to reach the first
 * line, and six to reach the second one. A day of one person, measured with a real Redis, on one server | on two |
 * on two when the page also changes its server each time:
 * 8 hours with 60 calls: 511 | 776 | 1,097 commands. 3 hours with 150 calls: 222 | 888 | 992, and 17 MB.
 * Every sixth call had a picture of 300 KB. The hours are a day of 8, and some time for the calls.
 */
export const SHARE: Use = { commands: 1_150, bytes: 25_000_000, seconds: 9 * 3600 };
/** Bytes of one message. An answer can have a picture or a file in it. */
export const LARGEST = 1_000_000;
/** A question is at most a whole script. */
export const LARGEST_QUESTION = 200_000;
/** Letters of a name, and of the number of an answer. */
export const NAME = 22;

/** Why the server closed a connection. */
export const Closed = { Lost: 4408, Moved: 4409, Full: 4429, Enough: 4430, Spent: 4431, Share: 4432 } as const;

/** Milliseconds. */
export const LIMITS = {
  /** A code that nobody used. */
  door: 10 * 60_000,
  /** A pairing without a message. */
  idle: 30 * 60_000,
  longest: 8 * 3600_000,
  /** The server ends a connection after five minutes, so the page has the next one before that. */
  renew: 270_000,
  /** Browsers let the timers of a hidden page run once a minute. */
  ping: 50_000,
};
export type Limits = typeof LIMITS;

/** `full`, `enough`, `spent`, `share` and `lost` can come before there was a pairing. */
export type Ended = "door" | "idle" | "longest" | "full" | "enough" | "spent" | "share" | "lost";
