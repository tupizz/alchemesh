/**
 * The demo that plays without a key. The answers were written in advance, in the form the API
 * sends them. The engine, the tools and the images are live.
 */
import type { Answer } from "../agent/replay.ts";

export const DEMO_REQUEST = "A headphone stand with a heavy base";

const STAND = `units("mm")
height = 250
base_r = 48

# A solid base, low and heavy
base = cyl(base_r, 22, z0=0, segs=96)
  | bevel(top_rim, 4, segs=4)
  | mat("walnut", color=(0.4, 0.25, 0.15), roughness=0.55)

plate = cyl(base_r - 14, 3, z0=22, segs=96)
  | bevel(top_rim, 1, segs=2)
  | mat("brass", color=(0.86, 0.66, 0.32), metallic=1, roughness=0.28)

post = cyl(8, height - 24, z0=24, segs=48)
  | mat("black steel", color=(0.13, 0.13, 0.14), metallic=0.8, roughness=0.38)

collar = cyl(13, 14, z0=25, segs=48)
  | bevel(top_rim, 3, segs=3)
  | mat("brass", color=(0.86, 0.66, 0.32), metallic=1, roughness=0.28)

# A wide curve, so the headband keeps its shape
def arc(r, a) = (r*sin(a*pi/180), r*cos(a*pi/180) - 52)

saddle = extrude2d([arc(52, a) for a in range(-62, 63, 4)] + [arc(40, a) for a in range(62, -63, -4)], -21, 21)
  | rot(90, 0, 0)
  | move(0, 0, height + 10)
  | mat("walnut", color=(0.4, 0.25, 0.15), roughness=0.55)

pad = extrude2d([arc(55, a) for a in range(-58, 59, 4)] + [arc(52, a) for a in range(58, -59, -4)], -18, 18)
  | rot(90, 0, 0)
  | move(0, 0, height + 10)
  | mat("cork", color=(0.76, 0.57, 0.39), roughness=0.95)
`;

export const DEMO: Answer[] = [
  {
    blocks: [
      { thinking: "Planning a low, wide base, a slim post and a curved saddle that is wide enough for a headband." },
      { tool: "write_script", input: { script: STAND } },
    ],
  },
  { blocks: [{ tool: "look", input: { view: "quad" } }] },
  {
    blocks: [
      { text: "The saddle is almost as wide as the base, so a heavy pair could tip it. I'll widen the base." },
      { tool: "edit_script", input: { old_text: "base_r = 48", new_text: "base_r = 66" } },
    ],
  },
  { blocks: [{ text: "Here is a stand 263 mm tall on a solid walnut base 132 mm wide. Change `height` or `base_r` at the top to resize it." }] },
];
