/**
 * How a page and the agent of its person find each other through a server that must not read what they say.
 *
 * Both know a code that is good for one meeting. It only proves that the two belong together: the keys of the
 * session come from two fresh key pairs that never leave their side, so the code opens nothing afterwards.
 * Everything here is WebCrypto, which browsers and Node have.
 */
const BYTES = 16;
const CURVE = { name: "ECDH", namedCurve: "P-256" };
const { subtle } = globalThis.crypto;

const utf8 = (text) => new TextEncoder().encode(text);
export const toText = (bytes) => {
  let all = "";
  for (let at = 0; at < bytes.length; at += 8192) all += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(all).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
export const toBytes = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

/** Words with the time before them, by the clock of the page. */
export function dated(time, words) {
  const said = utf8(words);
  const all = new Uint8Array(8 + said.length);
  new DataView(all.buffer).setBigUint64(0, BigInt(time));
  all.set(said, 8);
  return all;
}
export const datedOf = (bytes) => ({ time: Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(0)), words: new TextDecoder().decode(bytes.subarray(8)) });

export const newCode = () => toText(crypto.getRandomValues(new Uint8Array(BYTES)));

async function derive(secret, salt, purpose, bits) {
  const key = await subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: utf8(`alchemesh pairing ${purpose}`) }, key, bits));
}

/** Where the two meet. The server sees it, and it does not lead back to the code. */
export const nameOf = async (code) => toText(await derive(toBytes(code), new Uint8Array(), "name", BYTES * 8));

/** The proof that somebody has the code, for these words and no others. */
async function prover(code) {
  const key = await subtle.importKey("raw", await derive(toBytes(code), new Uint8Array(), "proof", 256), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const said = (words) => utf8(JSON.stringify(words));
  return {
    prove: async (...words) => toText(new Uint8Array(await subtle.sign("HMAC", key, said(words)))),
    holds: async (proof, ...words) => subtle.verify("HMAC", key, toBytes(proof), said(words)),
  };
}

async function keyPair() {
  const { privateKey, publicKey } = await subtle.generateKey(CURVE, false, ["deriveBits"]);
  return { privateKey, shown: toText(new Uint8Array(await subtle.exportKey("raw", publicKey))) };
}

/** Each direction has a key of its own, and `name` is where the two go on. */
async function sessionOf(privateKey, theirs, transcript, isPage) {
  const key = await subtle.importKey("raw", toBytes(theirs), CURVE, false, []);
  const secret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: key }, privateKey, 256));
  const salt = new Uint8Array(await subtle.digest("SHA-256", utf8(JSON.stringify(transcript))));
  const cipher = async (purpose, use) => subtle.importKey("raw", await derive(secret, salt, purpose, 256), "AES-GCM", false, [use]);
  const [mine, others] = isPage ? ["to agent", "to page"] : ["to page", "to agent"];
  const [sealing, opening, name] = await Promise.all([cipher(mine, "encrypt"), cipher(others, "decrypt"), derive(secret, salt, "name", BYTES * 8)]);
  /** A number is used once with a key, so it is all of the nonce. */
  const nonce = (number) => {
    const bytes = new Uint8Array(12);
    new DataView(bytes.buffer).setBigUint64(4, BigInt(number));
    return { name: "AES-GCM", iv: bytes };
  };
  let last = 0;
  return {
    name: toText(name),
    /** `number` has to grow. The same message can be sent again as it was sealed, and never sealed again. */
    async seal(number, bytes) {
      if (!Number.isSafeInteger(number) || number <= last) throw Error("This number was used.");
      last = number;
      return new Uint8Array(await subtle.encrypt(nonce(number), sealing, bytes));
    },
    /** Fails when it is not from the other side, or has another number. */
    open: async (number, bytes) => new Uint8Array(await subtle.decrypt(nonce(number), opening, bytes)),
  };
}

/** The side of the page, which made the code. It takes the first agent that proves the code, and no other. */
export async function offer(code) {
  const [name, { prove, holds }, own] = await Promise.all([nameOf(code), prover(code), keyPair()]);
  let isTaken = false;
  return {
    name,
    /** `null` when it is not the agent, or not the first one. */
    async accept({ key, proof }) {
      if (isTaken || !(await holds(proof, "agent", name, key).catch(() => false)) || isTaken) return null;
      isTaken = true;
      const session = await sessionOf(own.privateKey, key, [name, key, own.shown], true);
      return { session, answer: { key: own.shown, proof: await prove("page", name, key, own.shown) } };
    },
  };
}

/** The side of the agent. `finish` takes what the page answered to `hello`. */
export async function greet(code) {
  const [name, { prove, holds }, own] = await Promise.all([nameOf(code), prover(code), keyPair()]);
  return {
    name,
    hello: { key: own.shown, proof: await prove("agent", name, own.shown) },
    async finish({ key, proof }) {
      if (!(await holds(proof, "page", name, own.shown, key))) throw Error("Whoever answered does not have the code.");
      return sessionOf(own.privateKey, key, [name, own.shown, key], false);
    },
  };
}
