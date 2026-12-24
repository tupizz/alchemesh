/**
 * The link is the key. Whoever has the code to edit can work out the code to view, and either one
 * leads to the name under which the server keeps the room. None of that works backwards, so the
 * server never stores a code.
 */
export type Access = "edit" | "view";

export interface Key {
  access: Access;
  code: string;
}

const BYTES = 16;
const HASH = /^#(edit|view)=([\w-]{22})$/;

const toText = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

async function derive(code: string, purpose: Access | "room"): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`alchemesh ${purpose} ${code}`));
  return toText(new Uint8Array(digest, 0, BYTES));
}

export const newKey = (): Key => ({ access: "edit", code: toText(crypto.getRandomValues(new Uint8Array(BYTES))) });

/** The same room, for people who only look. */
export const toView = async (key: Key): Promise<Key> => (key.access === "view" ? key : { access: "view", code: await derive(key.code, "view") });

/** The name of the room on the server. */
export const roomOf = async (key: Key): Promise<string> => derive((await toView(key)).code, "room");

/** The code goes after `#`, a part of the address that browsers never send. */
export const toHash = ({ access, code }: Key): string => `#${access}=${code}`;

export function fromHash(hash: string): Key | null {
  const [, access, code] = HASH.exec(hash) ?? [];
  return access ? { access: access as Access, code } : null;
}
