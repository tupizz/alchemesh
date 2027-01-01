import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { loadAlchemesh, type AlchemeshSession } from "../lib/index.mjs";

type Action = { op: "len" | "sum"; args: string; value: number | null };
const operations = ["len", "sum"] as const;
const helper = host<AlchemeshSession, Action, number | string>({
  async open() { return (await loadAlchemesh()).createSession(); },
  act(s, { op, args }) {
    try {
      // Offset by one so zero from an empty list still gives a solid.
      const p = s.eval(`p = box(1 + ${op}(${args}), 1, 1)`, { strict: true }).parts.p;
      return p.watertight ? Math.round(p.volume * 1e6) / 1e6 - 1 : "invalid box";
    } catch (error) {
      const message = String(error);
      if (!message.includes(op + "()") || !message.includes("'xs'")) return message;
      const conflict = args.startsWith("[")
        ? message.includes("positionally") && message.includes("keyword")
        : message.includes("'list'") && message.includes("only one");
      return conflict ? "duplicate" : message;
    }
  },
  close: s => s.free(),
});

export default test<Action, undefined, { helper: typeof helper }>({
  id: "list-helpers",
  hosts: { helper },
  maxSteps: 1,
  choices: () => operations.flatMap(op => [
    choice<Action>({ op, args: "[]", value: 0 }),
    choice<Action>({ op, args: "xs=[i for i in range(5)]", value: op === "len" ? 5 : 10 }),
    choice<Action>({ op, args: "list=[2,3,-1]", value: op === "len" ? 3 : 4 }),
    choice<Action>({ op, args: "[1], xs=[2,3]", value: null }),
    choice<Action>({ op, args: "xs=[1], list=[2,3]", value: null }),
  ]).concat(
    // Append cases so the saved replays still pick the same arguments for both helpers.
    operations.flatMap(op => [
      choice<Action>({ op, args: "[1], list=[2,3]", value: null }),
      choice<Action>({ op, args: "list=[1], xs=[2,3]", value: null }),
    ]),
  ),
  act(w, a) { w.hosts.helper.send(a); },
  reply(_w, { action }, result) {
    expect(result, action.op + "-single-input").toEqual(action.value ?? "duplicate");
  },
});
