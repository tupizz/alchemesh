/** What the page shows before anyone asks for anything. */
export const FIRST_SCRIPT = `units("mm")

# Desk lamp. Change a number and watch.
reach = 160
tall = 330

foot = cyl(70, 14, z0=0, segs=96)
  | bevel(top_rim, 5, segs=4)
  | mat("cast iron", color=(0.16, 0.17, 0.18), metallic=0.5, roughness=0.5)

switch = cyl(9, 9, z0=14, at=(40, 0, 0), segs=48)
  | bevel(top_rim, 2, segs=3)
  | mat("brass", color=(0.86, 0.66, 0.32), metallic=1, roughness=0.25)

_path = bezier([(0, 0, 8), (0, 0, tall*1.25), (reach*0.75, 0, tall*1.18), (reach, 0, tall*0.86)], segs=40)
stem = sweep(circle2d(6, segs=32), _path)
  | add(cyl(12, 28, z0=32, segs=48) | rot(0, -22, 0) | move(reach + 20, 0, tall*0.86 - 56))
  | mat("brass", color=(0.86, 0.66, 0.32), metallic=1, roughness=0.25)

shade = revolve([(12, 60), (22, 60), (34, 50), (76, 3), (76, 0), (72, 0), (31, 46), (12, 55)], segs=96)
  | rot(0, -22, 0)
  | move(reach + 20, 0, tall*0.86 - 56)
  | mat("enamel", color=(0.76, 0.2, 0.12), roughness=0.32)

bulb = sphere(20, segs=48)
  | move(reach + 14, 0, tall*0.86 - 40)
  | mat("glass", color=(1, 0.94, 0.82), emissive=(1, 0.8, 0.5))
`;

export const PROMPTS = ["A headphone stand with a heavy base", "A planter with drainage holes and a saucer", "A chess rook, 45 mm tall"];
