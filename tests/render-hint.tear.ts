import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { loadAlchemesh, type AlchemeshSession } from "../lib/index.mjs";

type Action = { op: "call" | "pipe"; name: string };
const script = host<AlchemeshSession, Action, string>({
  async open() { return (await loadAlchemesh()).createSession(); },
  act(s, { op, name }) {
    if (op === "call" && ["camera", "light", "sun"].includes(name)) {
      // These scene commands work on their own line and must reach the exported scene.
      s.eval("p = box(1,1,1)\n" + name + "()");
      const glb = Buffer.from(s.exportSceneBytes("glb"));
      type Node = { camera?: number; extensions?: { KHR_lights_punctual?: { light: number } } };
      const doc = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
      const nodes: Node[] = doc.nodes;
      if (name === "camera") return doc.cameras?.[0] && nodes.some(n => n.camera === 0) ? "ok" : "missing camera";
      const lights = doc.extensions?.KHR_lights_punctual?.lights;
      return lights?.[0] && nodes.some(n => n.extensions?.KHR_lights_punctual?.light === 0) ? "ok" : "missing light";
    }
    const prefix = op === "pipe" ? "p = box(1,1,1) | " : "";
    try {
      s.eval(prefix + name + "()");
      return "accepted";
    } catch (err) {
      const message = String(err);
      if (!message.includes("accepted:")) return "missing alternatives";
      const camera = message.includes("alchemesh render --camera frame.json");
      if (name === "bevell") return !camera && message.includes("did you mean 'bevel'") ? "ok" : "lost typo hint";
      if (message.includes("did you mean")) return "misleading spelling suggestion";
      const command = name === "area_light" ? "light" : name;
      return camera && new RegExp("\\b" + command + "\\(").test(message) && message.includes("own line") ? "ok" : "missing render guidance";
    }
  },
  close: s => s.free(),
});

export default test<Action, undefined, { script: typeof script }>({
  id: "render-hint",
  hosts: { script },
  maxSteps: 1,
  choices: () => (["call", "pipe"] as const).flatMap(op =>
    ["camera", "light", "sun", "area_light", "bevell"].map(name => choice<Action>({ op, name }))),
  act(w, a) { w.hosts.script.send(a); },
  reply(_w, _event, result) { expect(result, "camera-light-guidance").toEqual("ok"); },
});
