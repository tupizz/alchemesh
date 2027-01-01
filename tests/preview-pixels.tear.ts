import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { pixels } from "./preview-png";
import { loadAlchemesh, type AlchemeshSession } from "../lib/index.mjs";

type Action = { op: "coverage" | "gradient" | "smooth" | "translucent" };

const preview = host<AlchemeshSession, Action, boolean>({
  async open() { return (await loadAlchemesh()).createSession(); },
  act(s, { op }) {
    if (op === "coverage") {
      s.eval("block = box(1,1,1)\nball = sphere(0.5, at=(3,0,0))", { strict: true });
      const at = pixels(s.exportViewPngBytes({ scene: true, size: 512, view: "quad", transparent: true }));
      // From the right the sphere fits inside the square face of the box. Count every
      // opaque pixel below the label. The thin outline outside the face can be partly
      // transparent where the sphere hides it, but the square itself must be full.
      let left = 512, right = 0, top = 256, bottom = 0, area = 0;
      for (let y = 20; y < 256; y++) {
        for (let x = 257; x < 512; x++) {
          if ((at(x, y) & 255) !== 255) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = y;
          area++;
        }
      }
      const side = right - left + 1;
      return side > 128 && side === bottom - top + 1 && area === side * side;
    }

    const shape = op === "translucent" ? 'box(1,1,1) | mat("white", color=(1,1,1), alpha=0.6)'
      : op === "smooth" ? "cyl(1,2) | smooth(angle=45)" : "cyl(1,2)";
    s.eval("p = " + shape + " | vcolor(low=(0,0,1), high=(1,0,0), axis=z)", { strict: true });
    const at = pixels(s.exportScenePngBytes(256, "front"));
    const top = at(128, 90), bottom = at(128, 166);
    return (top >> 16) > (top & 255) && (bottom & 255) > (bottom >> 16);
  },
  close: s => s.free(),
});

export default test<Action, undefined, { preview: typeof preview }>({
  id: "preview-pixels",
  hosts: { preview },
  maxSteps: 1,
  choices: () => (["coverage", "gradient", "smooth", "translucent"] as const).map(op => choice<Action>({ op })),
  act(w, a) { w.hosts.preview.send(a); },
  reply(_w, { action }, ok) { expect(ok, action.op).toEqual(true); },
});
