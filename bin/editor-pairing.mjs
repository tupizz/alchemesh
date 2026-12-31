/** The agent's end of a pairing with an open page. It asks only during a call and holds no connection. */
import { greet } from "../lib/pairing.mjs";

const HOME = "https://editor.alchemesh.dev";
const PATIENCE_MS = 5_000;
const ANSWER_MS = 60_000;
const LARGEST = 1_000_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const WHY = {
  404: "No open page has this pairing. The person ended it, or closed or reloaded the page.",
  410: "This code works once, and it was used. Ask the person for a new one.",
  413: "This is too large to send.",
  429: "Too many requests. Wait a minute.",
  0: "The page did not answer. Inspect the project before you try again.",
};

/** A code of the public editor, or the address of a page on this computer with its code. */
function placeOf(given) {
  const [, address = HOME, code] = /^(?:(https?:\/\/[^/#?@]+)\/#)?([\w-]{22})$/.exec(given) ?? [];
  const isHere = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(address);
  if (!code || (address !== HOME && !isHere)) throw Error("This is no code of an open page. Ask the person to press Connect in the editor.");
  return [`${address}/api/agent`, code];
}

/** Resolves to the function that sends one request and gives the answer, when the page let this agent in. */
export async function pairEditor(given) {
  const [address, code] = placeOf(given);
  const post = async (body, answer = ANSWER_MS) => {
    try {
      const response = await fetch(address, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(answer) });
      return [response.status, new Uint8Array(await response.arrayBuffer())];
    } catch {
      return [0];
    }
  };
  const failed = (status) => Object.assign(Error(WHY[status] ?? WHY[0]), { isOver: status === 404 });

  const door = await greet(code);
  // A code is good for one try, so nothing is sent twice here.
  const [status, answer] = await post(Buffer.from(`d${door.name}${JSON.stringify(door.hello)}`));
  if (status !== 200) throw failed(status);
  const session = await door.finish(JSON.parse(Buffer.from(answer).toString()));
  let number = 0;
  let last = Promise.resolve();

  const send = async (message, { patience = PATIENCE_MS, answer = ANSWER_MS } = {}) => {
    const mine = ++number;
    const head = Buffer.alloc(8);
    head.writeBigUInt64BE(BigInt(mine));
    const body = Buffer.concat([Buffer.from(`s${session.name}`), head, await session.seal(mine, Buffer.from(message))]);
    if (body.length > LARGEST) throw failed(413);
    const until = Date.now() + patience;
    // The page knows a message by its number, so the same one can go again and counts once.
    for (;;) {
      let [status, bytes] = await post(body, answer);
      if (status === 200) {
        const reply = await session.open(mine, bytes).then((words) => JSON.parse(Buffer.from(words).toString()), () => null);
        if (reply?.error) throw Error(reply.error);
        if (reply) return reply;
        status = 0;
      }
      if (Date.now() >= until) throw failed(status);
      await pause(200);
    }
  };
  return (message, options) => (last = last.catch(() => {}).then(() => send(message, options)));
}
