import { check, type Demo, edit, look, say, write } from "./demo.ts";

const ARM = `units("mm")
# Where the cup stands. The arm works out the rest.
cup_x = 330
cup_y = -60
lift = 0

far = hypot(cup_x, cup_y)
heading = deg(atan2(cup_y, cup_x))
reach_in = 112
grip = (cup_x*(1 - reach_in/far), cup_y*(1 - reach_in/far), 62 + lift)

def white(m) = m | mat("white enamel", color=(0.9, 0.9, 0.88), roughness=0.3)
def dark(m) = m | mat("dark rubber", color=(0.07, 0.075, 0.085), roughness=0.55)
def orange(m) = m | mat("orange", color=(0.95, 0.36, 0.06), roughness=0.4)

desk = extrude2d(rect2d(620, 400, r=30, segs=16), -24, 0) | bevel(top_rim, 4, segs=3) | move(165, -10, 0) | mat("birch", color=(0.78, 0.6, 0.4), roughness=0.55)
base = cyl(74, 26, z0=0, segs=96) | bevel(top_rim, 6, segs=4) | add(cyl(50, 40, z0=20, segs=96)) | white()
turret = box(26, 92, 72, z0=56) | bevel(sharp, 8, segs=4) | rot(0, 0, heading) | dark()
_knuckle = cyl(33, 62, axis=y, segs=64) | bevel(sharp, 4, segs=3)
upper = extrude2d(slot2d(280, 46, segs=32), -19, 19) | rot(0, 0, 90) | rot(90, 0, 0) | move(0, 0, 215) | bevel(sharp, 4, segs=3) | white()
elbow_cap = _knuckle | move(0, 0, 330) | orange()
shoulder_cap = _knuckle | move(0, 0, 105) | orange()
fore = extrude2d(slot2d(240, 36, segs=32), -15, 15) | rot(0, 0, 90) | rot(90, 0, 0) | move(0, 0, 430) | bevel(sharp, 4, segs=3) | white()
wrist_cap = cyl(24, 48, axis=y, segs=64, at=(0, 0, 530)) | bevel(sharp, 3, segs=3) | orange()
palm = box(34, 84, 30, at=(38, 0, 530)) | bevel(sharp, 6, segs=3) | dark()
fingers = box(76, 7, 26, at=(90, 41, 530)) | bevel(sharp, 3, segs=2) | mirror(y) | dark()
joint("shoulder", ["upper", "elbow_cap", "shoulder_cap"], at=(0, 0, 105))
joint("elbow", ["fore"], at=(0, 0, 330))
joint("wrist", ["wrist_cap", "palm", "fingers"], at=(0, 0, 530))
reach("elbow", grip, from="shoulder", tip="wrist", bend=(-1, 0, 0), turn=(0, 0, heading))

cup = revolve([(0, 0), (26, 0), (30, 4), (36.5, 90), (33.5, 90), (27.5, 7), (0, 7)], segs=96)
  | add(tube(spline([(32, 0, 74), (54, 0, 73), (62, 0, 52), (52, 0, 30), (29, 0, 24)], segs=10), r=4.5, segs=20))
  | move(cup_x, cup_y, lift) | mat("blue glaze", color=(0.1, 0.32, 0.55), roughness=0.15)
coffee = cyl(31.5, 2, segs=64, at=(cup_x, cup_y, 76 + lift)) | mat("coffee", color=(0.12, 0.05, 0.02), roughness=0.2)
`;

const LIFT = `lift_by = 150
seconds = 6
lift = animate(keys=[(0, 0), (1, 0), (2.5, lift_by), (3.5, lift_by), (5, 0), (seconds, 0)], ease="in_out")`;

export const demo: Demo = {
  first: {
    answers: [
      write("The arm bends to reach a point, so only the place of the cup is a number. The hand comes in level and points at the cup.", ARM),
      look(),
      check("cup", ["abs(size_z(cup) - 90) < 0.1", "abs(far - 335) < 1"]),
      say("The arm holds a cup 90 mm tall, 335 mm from the middle of its base. Its two joints follow the cup, wherever it stands."),
    ],
    proof: ["abs(size_z(cup) - 90) < 0.1", "abs(far - 335) < 1"],
  },
  then: [
    {
      ask: "Move the cup 18 cm to the back",
      answers: [edit("cup_y = -60", "cup_y = 120"), look(), say("The cup stands 18 cm further back, and the arm turned to it. I changed one number.")],
      proof: ["abs((cup_y + 60)/10 - 18) < 0.001"],
    },
    {
      ask: "Let it lift the cup and put it back",
      answers: [
        edit("lift = 0", LIFT),
        say("It lifts the cup 150 mm and puts it back, in a loop of 6 seconds. A GLB file keeps the motion."),
      ],
      proof: ["lift_by == 150", "seconds == 6"],
    },
  ],
};
