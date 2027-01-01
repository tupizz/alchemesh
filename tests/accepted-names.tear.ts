import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { loadAlchemesh, type AlchemeshSession } from "../lib/index.mjs";

const cases = {
  call: ["p = bx(1,1,1)", "box"],
  incompleteCall: ["p = bx()", "box"],
  incompletePipe: ["p = box(1,1,1) | bevell()", "bevel"],
  shared: ["groupp()", "group"],
  pipe: ["p = box(1,1,1) | bevell(all,0.1)", "bevel"],
};
type Action = { op: keyof typeof cases };
const script = host<AlchemeshSession, Action, string>({
  async open() { return (await loadAlchemesh()).createSession(); },
  act(s, { op }) {
    const [code, suggestion] = cases[op];
    try {
      s.eval(code);
      return "accepted typo";
    } catch (err) {
      const message = String(err);
      if (!message.includes("did you mean '" + suggestion + "'")) return message;
      // A complete example gets a correction that can be pasted straight back in.
      if (op === "call" || op === "pipe") {
        const fix = message.split("; fix: ")[1];
        if (!fix?.includes(suggestion + "(") || message.includes("accepted:")) return message;
        return s.eval(fix, { strict: true }).parts.p?.watertight ? "" : "invalid fix";
      }
      const names = message.split("accepted: ")[1]?.split(", ") ?? [];
      if (!names.includes(suggestion)) return message;
      const required = ["anchor", "decal_anchor", "group", "tangents", "bevel"];
      if (!required.every(name => names.includes(name))) return "missing operation";
      return names.filter((name, i) => names.indexOf(name) !== i).join(", ");
    }
  },
  close: s => s.free(),
});

export default test<Action, undefined, { script: typeof script }>({
  id: "accepted-names",
  hosts: { script },
  maxSteps: 1,
  choices: () => (Object.keys(cases) as Action["op"][]).map(op => choice<Action>({ op })),
  act(w, a) { w.hosts.script.send(a); },
  reply(_w, _event, problem) { expect(problem, "usable-fix-or-unique-names").toEqual(""); },
});
