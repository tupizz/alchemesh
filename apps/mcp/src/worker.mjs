/** Makes one scene and ends. The script comes from a stranger, so nothing of this thread is used again. */
import { parentPort, workerData } from "node:worker_threads";
import { evalWithFiles } from "../../../bin/local-files.mjs";
import { loadAlchemesh } from "../../../lib/index.mjs";

/** About 200 parts. A longer answer fills the conversation of the assistant. */
const LONGEST = 20_000;

const { module, script } = workerData;

const nothing = () => {
  throw new Error("there are no files here. Make the shape in the script");
};

function short(text) {
  if (text.length <= LONGEST) return text;
  const end = text.lastIndexOf("\n", LONGEST);
  return `${text.slice(0, end)}\n... ${text.slice(end + 1).split("\n").length} more lines`;
}

const engine = await loadAlchemesh(module, { fresh: true });
engine.useServerLimits();
try {
  const session = engine.createSession();
  const { text } = await evalWithFiles(engine, session, script, { strict: true }, { allow: nothing });
  const { critique } = session.lint();
  const said = [text, critique, session.adrift()].filter(Boolean);
  parentPort.postMessage({ outcome: "made", text: said.map(short).join("\n") });
} catch (error) {
  parentPort.postMessage(engine._trapped ? { outcome: "broke" } : { outcome: "mistake", text: `ERR: ${short(error.message)}` });
}
