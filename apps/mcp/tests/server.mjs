/** Starts the service as a program of its own, so that a test reads its log as the owner of the service does. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export async function start() {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../scripts/serve.mjs", import.meta.url)), "--port", "0"], { stdio: ["ignore", "pipe", "pipe"] });
  const log = [];
  child.stderr.on("data", (piece) => log.push(String(piece)));
  const lines = createInterface({ input: child.stdout });
  const url = await new Promise((done, fail) => {
    child.on("exit", (code) => fail(new Error(`the service stopped with ${code}: ${log.join("")}`)));
    lines.on("line", (line) => {
      const address = /http:\/\/\S+/.exec(line)?.[0];
      if (address) done(address);
      log.push(line + "\n");
    });
  });
  return {
    url,
    log: () => log.join(""),
    stop: () => new Promise((done) => child.removeAllListeners("exit").on("exit", done).kill()),
  };
}
