import { type Demo, edit, look, say, write } from "./demo.ts";

const SAILS = `sails = cyl(0.3, 0.7, axis=y, segs=32) | add([_sail | rot(0, 90*i, 0) for i in range(4)]) | mat("white wood", color=(0.9, 0.87, 0.78), roughness=0.6) | rot(0, spin, 0) | move(0, mill_y - 2.7, 8.6)
`;

const FIELD = `units("m")
rows = 10
in_a_row = 200
spin = 20

# One tulip of each colour. All the others are copies of these five
def green(m) = m | mat("leaf green", color=(0.2, 0.4, 0.13), roughness=0.8)
_petal = revolve([(0, 0), (0.034, 0.05), (0, 0.12)], segs=4) | scale(1, 0.45, 1) | rot(9, 0, 0) | move(0, -0.016, 0.42)
def tulip(c) = merge(
  [_petal | rot(0, 0, 60*i) for i in range(6)] | mat("petals", color=c, roughness=0.55),
  cone(0.009, 0.007, 0.44, segs=4, z0=0) | green(),
  [cone(0.03, 0, 0.3, segs=4, z0=0) | scale(1, 0.25, 1) | rot(14, 0, 180*i + 30) | green() for i in range(2)])
def bed(k) = [(0.13*i - 13 + 0.08*rand(i, y + 40*k), 3.6/rows*y + 4.4*k - 14 + 0.1*rand(i, y + 40*k + 20), 0) for y in range(rows) for i in range(in_a_row)]
turns = [(0, 0, 360*rand(i, 7)) for i in range(rows*in_a_row)]
_red = tulip((0.8, 0.04, 0.05))
_yellow = tulip((0.95, 0.62, 0.05))
_pink = tulip((0.9, 0.33, 0.48))
_white = tulip((0.93, 0.9, 0.84))
_purple = tulip((0.36, 0.09, 0.42))
red = inst(_red, at=bed(0), rot=turns, name="red")
yellow = inst(_yellow, at=bed(1), rot=turns, name="yellow")
pink = inst(_pink, at=bed(2), rot=turns, name="pink")
white = inst(_white, at=bed(3), rot=turns, name="white")
purple = inst(_purple, at=bed(4), rot=turns, name="purple")

ground = box(28, 34, 0.5, z0=-0.5) | move(0, 2, 0) | bevel(top_rim, 0.12, segs=3) | mat("grass", color=(0.22, 0.36, 0.13), roughness=0.95)
soil = [box(26.6, 3.8, 0.04, at=(0, 4.4*k - 12.4, 0.01)) for k in range(5)] | mat("soil", color=(0.2, 0.13, 0.08), roughness=1)

# The windmill
mill_y = 13
tower = cone(2.5, 1.6, 8.4, segs=8, z0=0) | rot(0, 0, 22.5) | bevel(sharp, 0.05, segs=2) | move(0, mill_y, 0) | mat("thatch", color=(0.36, 0.25, 0.15), roughness=0.95)
foot = cyl(2.75, 1.5, segs=8, z0=0) | rot(0, 0, 22.5) | bevel(sharp, 0.05, segs=2) | move(0, mill_y, 0) | mat("brick", color=(0.5, 0.19, 0.11), roughness=0.9)
cap = ellipsoid(1.75, 2.1, 1.35, segs=48) | move(0, mill_y, 8.5) | mat("dark thatch", color=(0.2, 0.14, 0.09), roughness=0.95)
white_paint = [box(0.9, 0.1, 1.9, z0=0, at=(0, mill_y - 2.56, 0)), box(0.7, 0.1, 0.8, at=(0, mill_y - 2.06, 4.2)), box(0.6, 0.1, 0.7, at=(0, mill_y - 1.88, 6.2))] | mat("white paint", color=(0.92, 0.91, 0.87), roughness=0.5)
_bars = [box(1.15, 0.05, 0.05, at=(0.55, 0, 1.1 + 0.44*i)) for i in range(11)]
_sail = box(0.16, 0.16, 5.6, z0=0) | add([box(0.05, 0.05, 4.5, at=(x, 0, 3.3)) for x in [0.6, 1.1]]) | add(_bars)
${SAILS}`;

const CAMERA = `# From beside the flowers up to the whole field, and down again before the end
eye = animate(keys=[(0, (-3.2, -14.75, 0.72)), (2, (-3, -14.75, 0.75)), (6, (-11, -28, 8)), (9.5, (-10, -28, 8)), (12, (-3.2, -14.75, 0.72))], ease="in_out")
aim = animate(keys=[(0, (-2.2, -10, 0.9)), (2, (-2, -10, 0.95)), (6, (0, 4, 4.6)), (9.5, (0, 4, 4.6)), (12, (-2.2, -10, 0.9))], ease="in_out")
camera(eye=eye, target=aim, fov=45)
`;

export const demo: Demo = {
  card: { second: 3 },
  first: {
    answers: [
      write("Five beds, one of each colour. Every flower is a copy of the first of its bed, so the scene keeps the shape of five tulips only.", FIELD),
      look(),
      say("There are 10,000 tulips in 5 beds, all of them copies of 5 flowers. With the windmill, the scene has 1,925,352 triangles."),
    ],
    proof: ["5*len(turns) == 10000"],
    triangles: 1_925_352,
  },
  then: [
    {
      ask: "Start beside the flowers and rise to the windmill, with its sails turning",
      answers: [
        edit("spin = 20", "spin = animate(20, -340, seconds=12)"),
        edit(SAILS, SAILS + CAMERA),
        say("The camera starts beside the red tulips, rises until you see the whole windmill and comes back. The sails go round once in that time."),
      ],
      proof: [],
      camera: true,
    },
    {
      ask: "Twice as many tulips in the same beds",
      answers: [
        edit("rows = 10", "rows = 20"),
        say("Now there are 20,000, in rows half as far apart. They are still copies of the same 5 flowers, and the scene has 3,845,352 triangles."),
      ],
      proof: ["5*len(turns) == 20000"],
      triangles: 3_845_352,
      changes: ["pink copies", "purple copies", "red copies", "white copies", "yellow copies"],
    },
  ],
};
