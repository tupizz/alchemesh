/** Makes the scene of a script that nobody checked, within limits of time and memory. */
import { readFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { withMemoryLimit } from "./memory.mjs";

const SECONDS = 10;
const MEGABYTES = 512;
/** Together they fit in the 2 GB of an instance. The others wait. */
const AT_ONCE = 3;

const WASM = new URL("../../../wasm/alchemesh.wasm", import.meta.url);
/** Compiled once. Each scene gets a memory of its own. */
export const module = await WebAssembly.compile(withMemoryLimit(await readFile(WASM), MEGABYTES * 16));

const SAID = {
  slow: `ERR: stopped after ${SECONDS} s. Make the scene simpler: fewer faces, fewer cuts, or inst() for copies`,
  broke: `ERR: the engine stopped. Most often the scene needs more than ${MEGABYTES} MB of memory. Use fewer faces, or inst() for copies`,
  busy: "ERR: too many scenes at the same time. Send the same script again in a moment",
  left: "ERR: cancelled",
};

let running = 0;
const waiting = new Set();

/** A place to work in, or why there is none. */
function place(signal) {
  if (running < AT_ONCE) return void running++;
  return new Promise((done) => {
    const end = (why) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", leave);
      waiting.delete(end);
      done(why);
    };
    const leave = () => end("left");
    const timer = setTimeout(end, SECONDS * 1000, "busy");
    signal.addEventListener("abort", leave);
    waiting.add(end);
  });
}

/** Whoever waits longest gets the place. */
function leavePlace() {
  const [next] = waiting;
  if (next) next();
  else running--;
}

function work(script, signal) {
  return new Promise((done) => {
    const worker = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: { module, script }, env: {}, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const end = (answer) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", leave);
      worker.terminate().then(() => done(answer));
    };
    const leave = () => end({ outcome: "left" });
    const timer = setTimeout(end, SECONDS * 1000, { outcome: "slow" });
    signal.addEventListener("abort", leave);
    worker.once("message", end);
    worker.once("error", ({ code, name }) => end({ outcome: "broke", error: code ?? name }));
  });
}

/** `outcome` is "made", "mistake" or a key of `SAID`, `text` is for the assistant, and `error` for the log. */
export async function make(script, signal) {
  const refused = signal.aborted ? "left" : await place(signal);
  let answer = { outcome: refused };
  if (!refused) answer = await work(script, signal).finally(leavePlace);
  return { ...answer, text: answer.text ?? SAID[answer.outcome] };
}
