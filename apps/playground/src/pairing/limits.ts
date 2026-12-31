/** What the page and the server of a pairing agree on. */

/**
 * Whether a public site offers it. An agent needs a package that knows how to pair, so this waits for its
 * release. Off, it works only on the computer that serves the page.
 */
export const IS_PUBLIC = false;
/** The first package that can pair. */
export const PACKAGE = "0.4.10";

export const isOffered = (host: string): boolean => IS_PUBLIC || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);

/** Pairings that are open at the same time. */
export const PLACES = 20;
/** And from one address. */
export const PLACES_EACH = 3;
/**
 * Redis commands that all pairings together use in a day before no `new` one starts, and before `all` of them
 * stop. The free plan has 500,000 in a month for everything. The count of visits can take 190,000 of them
 * (`src/visits/visits.ts`) and the second line, reached every day, 198,400. The rest is for the shared scenes
 * and the free messages.
 */
export const COMMANDS_PER_DAY = { new: 3_200, all: 6_400 };
/** Bytes of one message. */
export const LARGEST = 1_000_000;
/** Letters of a name, and of the number of an answer. */
export const NAME = 22;

/** Why the server closed a connection. */
export const Closed = { Lost: 4408, Moved: 4409, Full: 4429, Enough: 4430, Spent: 4431 } as const;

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

/** `full`, `enough`, `spent` and `lost` can come before there was a pairing. */
export type Ended = "door" | "idle" | "longest" | "full" | "enough" | "spent" | "lost";
