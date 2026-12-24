import { readFileSync } from "node:fs";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { loadAlchemesh } from "../lib/index.mjs";

const bytes = readFileSync(new URL("../wasm/alchemesh.wasm", import.meta.url));
function compileWithout(name: string) {
  // Rename just this export, preserving the policy version and the module layout.
  const copy = Buffer.from(bytes);
  const offset = copy.indexOf(Buffer.from([name.length, ...Buffer.from(name)]));
  if (offset < 0) throw new Error("missing fixture export " + name);
  copy[offset + 1] = 95; // underscore
  return new WebAssembly.Module(copy);
}
const modules = {
  memory: compileWithout("memory"),
  alchemesh_session_new: compileWithout("alchemesh_session_new"),
  valid: new WebAssembly.Module(bytes),
};
type Action = { op: keyof typeof modules; instance: boolean };
const loader = host<undefined, Action, string>({
  open: () => undefined,
  async act(_, { op, instance }) {
    const mod = modules[op];
    try {
      await loadAlchemesh(instance ? new WebAssembly.Instance(mod) : mod);
      return "loaded";
    } catch (err) {
      return err instanceof TypeError && err.message.includes(op) ? "rejected" : String(err);
    }
  },
  close() {},
});

export default test<Action, undefined, { loader: typeof loader }>({
  id: "wasm-exports",
  hosts: { loader },
  maxSteps: 1,
  choices: () => (["memory", "alchemesh_session_new", "valid"] as const).flatMap(op =>
    [false, true].map(instance => choice<Action>({ op, instance }))),
  act(w, a) { w.hosts.loader.send(a); },
  reply(_w, { action }, result) {
    expect(result, "wasm-engine-exports").toEqual(action.op === "valid" ? "loaded" : "rejected");
  },
});
