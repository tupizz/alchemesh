/** What the page and the server say to each other. */
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";

export const LIMITS = {
  /** Who can edit. Whoever only looks gets in while there are fewer than this in all. */
  people: 12,
  /** Characters of the script. */
  script: 100_000,
  /** From one person. The page sends fewer than this whatever the person does. */
  messagesPerSecond: 30,
  /** Bytes of one message. */
  message: 512_000,
  daysUnused: 30,
  /** For a room that nobody changed since it was made, while the space for rooms is scarce. */
  daysUnchanged: 1,
};

/** The one refusal of a new room that no other try changes today. The page says the hour instead of the last words. */
export const FULL_DAY = "Too many new scenes today. Try again tomorrow.";

/** What the server says beside `Closed.Busy` when it is not this address, and all shared scenes had their day. */
export const DAY = "day";

/** The page asks for a room with its first message, so that the code is never part of an address. */
export interface Join {
  access: "edit" | "view";
  code: string;
  /** The number of the person in this room. Everyone sees it. */
  person: number;
  /** Only this page knows it. It proves that a new connection is the same person who was here before. */
  secret: string;
  /** This page understands `Kept`. One that was open before the site had it does not. */
  keeps?: boolean;
  /** This page was in the room already. Near the end of what a day has, only those get in. */
  was?: boolean;
}

/** After that, every message is one of these, in bytes. */
export const Kind = {
  /** The state of the sender, who wants what is missing from it. */
  Ask: 0,
  /** Changes of the script. */
  Change: 1,
  /** Where people are and what they point at. */
  Presence: 2,
  /** The sender wants the room to be deleted, for everyone. */
  Delete: 4,
  /** What the store has of the script, and whether it takes what is new. */
  Kept: 5,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export function pack(kind: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  return encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, kind);
    encoding.writeUint8Array(encoder, body);
  }) as Uint8Array<ArrayBuffer>;
}

export function unpack(message: Uint8Array): { kind: number; body: Uint8Array } {
  const decoder = decoding.createDecoder(message);
  return { kind: decoding.readVarUint(decoder), body: decoding.readTailAsUint8Array(decoder) };
}

/** `state` is a snapshot of Yjs: what was written, and what of that was deleted. */
export const packKept = (takesMore: boolean, state: Uint8Array) => pack(Kind.Kept, new Uint8Array([takesMore ? 1 : 0, ...state]));
export const unpackKept = (body: Uint8Array) => ({ takesMore: body[0] === 1, state: body.subarray(1) });

/** Why the server ended a connection. Only `Lost` and `Busy` are worth another try, and `Full` for a page that was in. */
export const Closed = {
  Missing: 4404,
  /** Somebody who can only look sent a change. */
  ReadOnly: 4403,
  Full: 4409,
  TooLong: 4413,
  TooFast: 4429,
  /** Someone who can edit deleted the room. */
  Deleted: 4410,
  /** The store cannot keep what is new in the room. */
  NoSpace: 4507,
  Garbled: 4400,
  /** This internet address used too much. Later it works again. */
  Busy: 4430,
  Lost: 4503,
} as const;
export type Closed = (typeof Closed)[keyof typeof Closed];

/** The person closed the page or looked away. Everyone else sees them go at once. */
export const LEFT = 4000;
