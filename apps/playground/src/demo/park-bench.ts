import { type Demo, edit, look, say, write } from "./demo.ts";

const WAVE = `ana = person(pose="wave", height=height, smile=0.7, skin=(0.72, 0.5, 0.37), top=(0.2, 0.42, 0.62), at=(-0.2, -0.55, 0.012))`;
const SIT = `ana = person(pose="sit", height=height, smile=0.7, skin=(0.72, 0.5, 0.37), top=(0.2, 0.42, 0.62), at=(-0.15, bench_y - 0.02, 0))`;

const PARK = `height = 1.7
# A seat that fits this person
seat = 0.23 * height
bench_y = 0.15

lawn = cyl(1.16, 0.1, z0=-0.1, segs=128) | bevel(top_rim, 0.03, segs=3) | mat("grass", color=(0.27, 0.42, 0.17), roughness=0.95)
path = extrude2d(rect2d(1.5, 0.5, r=0.1), 0, 0.012) | move(0, -0.55, 0) | mat("gravel", color=(0.72, 0.66, 0.55), roughness=0.95)

# The bench: two iron frames, and planks of oak
def iron(m) = m | mat("iron", color=(0.07, 0.09, 0.09), metallic=0.6, roughness=0.45)
def oak(m) = m | bevel(sharp, 0.006, segs=2) | mat("oak", color=(0.55, 0.34, 0.17), roughness=0.6)
_side = tube([(0, -0.22, 0.02), (0, -0.2, seat - 0.05), (0, 0.2, seat - 0.06), (0, 0.32, 0.82)], r=0.02, segs=16)
  | add(tube([(0, 0.2, seat - 0.06), (0, 0.27, 0.02)], r=0.02, segs=16))
  | add(tube([(0, -0.2, seat - 0.05), (0, -0.21, seat + 0.2), (0, 0.235, seat + 0.2)], r=0.016, segs=16))
sides = [_side | move(x, bench_y, 0) for x in [-0.53, 0.53]] | iron()
planks = [box(1.3, 0.088, 0.03, at=(0, bench_y - 0.19 + 0.1*i, seat - 0.015)) for i in range(4)] | oak()
backrest = [box(1.3, 0.03, 0.09) | rot(-16, 0, 0) | move(0, bench_y + 0.215 + 0.034*i, seat + 0.13 + 0.12*i) for i in range(3)] | oak()

# A lamp beside it
lamp_post = revolve([(0, 0), (0.12, 0), (0.12, 0.05), (0.07, 0.09), (0.045, 0.2), (0.03, 0.3), (0.028, 1.6), (0.06, 1.64), (0.06, 1.68), (0, 1.68)], segs=48) | move(0.8, 0.4, 0) | iron()
lamp = sphere(0.12, segs=48, at=(0.8, 0.4, 1.77)) | mat("milk glass", color=(1, 0.93, 0.75), emissive=(1, 0.78, 0.42), roughness=0.4)

${WAVE}
`;

export const demo: Demo = {
  card: "first",
  first: {
    answers: [
      write("An adult of 1.7 m, and a bench that fits: a seat at 0.23 of the height of whoever sits on it.", PARK),
      look(),
      say("Ana is 1.7 m tall and waves from the path. The bench is 1.3 m long, with a seat 39 cm above the lawn."),
    ],
    proof: ["height == 1.7", "abs(size_x(planks) - 1.3) < 0.001", "abs(100*seat - 39) < 0.2", "abs(seat/height - 0.23) < 0.001"],
  },
  then: [
    {
      ask: "Now sitting on the bench",
      answers: [edit(WAVE, SIT), look(), say("Ana sits on the bench, with both feet on the ground. Only that one line of the script changed.")],
      proof: ["grounded(ana)", "clearance(ana, planks) < 0.01"],
      changes: ["ana"],
    },
    {
      ask: "A yellow top, navy trousers and red shoes",
      answers: [
        edit("top=(0.2, 0.42, 0.62)", "top=(0.95, 0.68, 0.1), trousers=(0.12, 0.18, 0.33), shoes=(0.75, 0.16, 0.1)"),
        say("Done, and the pose and the park are as they were. When you like the view, Download has a picture of it to start a video from."),
      ],
      proof: [],
      changes: ["ana"],
    },
  ],
};
