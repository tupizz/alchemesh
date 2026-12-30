import { type Demo, edit, look, say, write } from "./demo.ts";

const RIBBON = `ribbon = box(0.123, 0.022, 0.1315, at=gift_at, z0=table_height) | add(box(0.022, 0.123, 0.1315, at=gift_at, z0=table_height)) | mat("ribbon", color=(0.95, 0.86, 0.66), roughness=0.4)`;

const ROOM = `units("m")
table_height = 1.05
gift_at = (0.16, 0.03, table_height)

# The corner of a small cafe, open to the camera
def oak(m) = m | mat("oak", color=(0.5, 0.32, 0.18), roughness=0.6)
def dark(m) = m | mat("dark metal", color=(0.07, 0.08, 0.09), metallic=0.6, roughness=0.45)
def china(m) = m | mat("white china", color=(0.92, 0.91, 0.88), roughness=0.25)
floor = box(4.9, 3.1, 0.1, at=(0.15, 0.2, 0), z0=-0.1) | mat("floor", color=(0.42, 0.34, 0.28), roughness=0.85)
wall = box(4.9, 0.1, 2.7, at=(0.15, 1.7, 0), z0=0) | cut(box(1.5, 0.3, 1.3, at=(-1.1, 1.7, 0), z0=1.05)) | mat("plaster", color=(0.3, 0.44, 0.41), roughness=0.95)
side_wall = box(0.1, 3, 2.7, at=(2.55, 0.15, 0), z0=0) | mat("warm plaster", color=(0.62, 0.47, 0.33), roughness=0.95)
picture = box(0.03, 0.6, 0.8, at=(2.485, -0.35, 0), z0=1.3) | bevel(sharp, 0.005, segs=2) | mat("poster", color=(0.2, 0.33, 0.32), roughness=0.9) | add(cyl(0.17, 0.034, segs=96) | rot(0, 90, 0) | move(2.483, -0.35, 1.72) | mat("poster sun", color=(0.9, 0.62, 0.25), roughness=0.9))
window = box(1.5, 0.08, 0.06, at=(-1.1, 1.7, 0), z0=1.05) | add(box(1.5, 0.08, 0.06, at=(-1.1, 1.7, 0), z0=2.29)) | add(box(0.06, 0.08, 1.3, at=[(-1.82, 1.7, 0), (-1.1, 1.7, 0), (-0.38, 1.7, 0)], z0=1.05)) | oak()
counter = box(2.2, 0.5, 0.95, at=(1.4, 1.38, 0), z0=0) | mat("tile", color=(0.78, 0.74, 0.66), roughness=0.5)
counter_top = box(2.28, 0.56, 0.05, at=(1.36, 1.36, 0), z0=0.95) | bevel(sharp, 0.01, segs=2) | oak()
machine = box(0.55, 0.36, 0.36, at=(0.85, 1.4, 0), z0=1.06) | bevel(sharp, 0.03, segs=3) | add(box(0.45, 0.2, 0.06, at=(0.85, 1.36, 0), z0=1)) | dark()
shelves = box(1.7, 0.22, 0.04, at=[(1.55, 1.54, 1.6), (1.55, 1.54, 1.97)]) | oak()
jars = [cyl(0.055, 0.13 + 0.04*(i % 2), segs=48, at=(0.88 + 0.19*i, 1.53, 0), z0=1.62 + 0.37*k) for i in range(8) for k in range(2)] | china()
lamp = cone(0.2, 0.05, 0.2, segs=96, z0=2.15) | add(cyl(0.008, 0.36, segs=24, z0=2.34)) | add(box(0.03, 1.7, 0.03, at=(0, 0.83, 0), z0=2.67)) | mat("brass", color=(0.75, 0.52, 0.2), metallic=0.8, roughness=0.3)

# A table to stand at, with two cups and a gift
table = cyl(0.28, 0.03, segs=96, z0=table_height - 0.03) | bevel(sharp, 0.006, segs=2) | oak()
stand = cyl(0.03, table_height - 0.03, segs=48, z0=0) | add(cyl(0.2, 0.025, segs=96, z0=0)) | dark()
def cup(x, y) = cyl(0.036, 0.08, segs=64, z0=table_height) | cut(cyl(0.031, 0.09, segs=64, z0=table_height + 0.055)) | add(torus(0.022, 0.005) | rot(90, 0, 0) | move(0.04, 0, table_height + 0.042)) | color(0.92, 0.91, 0.88) | move(x, y, 0)
cup_ana = cup(-0.14, 0.1)
cup_leo = cup(0.05, 0.19)
gift = box(0.12, 0.12, 0.13, at=gift_at, z0=table_height) | bevel(sharp, 0.004, segs=2) | mat("wrapping paper", color=(0.75, 0.08, 0.08), roughness=0.45)
${RIBBON}
`;

const ANA = `ana = person(height=ana_height, at=(-0.72, 0, 0), turn=90, smile=0.35, face=1, haircut="bob", hair=(0.09, 0.05, 0.03), skin=(0.55, 0.36, 0.25), top=(0.95, 0.68, 0.1), trousers=(0.12, 0.18, 0.33)`;
const LEO = `leo = person(height=leo_height, at=(0.7, 0, 0), turn=-90, smile=0.5, face=14, hair=(0.3, 0.17, 0.08), skin=(0.78, 0.56, 0.43), top=(0.2, 0.32, 0.5), trousers=(0.2, 0.19, 0.18)`;
const PEOPLE = `
# Two people, one on each side of the table
ana_height = 1.66
leo_height = 1.8
${ANA})
${LEO})
`;

/** Where they look, and the way of the hand beside the gift and not through it */
const PLACES = `# Ana talks and Leo listens, and then the other way round
speech = 4
# As far ahead as they look at the start, so the film can play again without a jump
ana_ahead = (5, 0, 0.94*ana_height)
leo_ahead = (-5, 0, 0.94*leo_height)
ana_face = (-0.72, 0, 0.94*ana_height)
leo_face = (0.7, 0, 0.94*leo_height)
beside = (0.36, -0.28, table_height + 0.2)
hold = (0.21, -0.118, table_height + 0.08)
`;

const ANA_MOVES = `moves=[("look", leo_face), ("talk", speech), ("listen", 2), ("look", gift_at), ("listen", 3.5), ("look", ana_ahead), ("stand", 1)]`;
const LEO_MOVES = `${LEO}, moves=[("look", ana_face), ("listen", speech), ("talk", 1.5), ("look", gift_at), ("reach", beside), ("reach", hold), ("talk", 2.4), ("reach", beside), ("look", leo_ahead), ("stand", 1)])`;

/** The page has the camera at 30 moments of each second and goes straight between them. These cuts begin where a video of 24 or 30 frames has a frame, so none is halfway. */
const CAMERA = `
# Three shots: both of them, Leo over the shoulder of Ana, and the hand on the gift. A cut is two keys, a thousandth of a second apart
eye = animate(keys=[(0, (0, -2.5, 1.42)), (4.667, (0, -2.4, 1.42)), (4.668, (-1.5, -0.75, 1.68)), (7.501, (-1.4, -0.73, 1.68)), (7.502, (-0.32, -0.95, 1.42)), (10.834, (-0.27, -0.85, 1.39)), (10.835, (0, -2.5, 1.42))])
target = animate(keys=[(4.667, (0, 0, 1.3)), (4.668, (0.5, 0.02, 1.42)), (7.501, (0.5, 0.02, 1.42)), (7.502, (0.16, -0.02, 1.13)), (10.834, (0.16, -0.02, 1.13)), (10.835, (0, 0, 1.3))])
camera(eye=eye, target=target, fov=32)
`;

export const demo: Demo = {
  card: { second: 5.6 },
  first: {
    answers: [
      write("The room comes first, open to the camera. They will stand, because someone who sits cannot reach far over a table.", ROOM),
      look(),
      say("Here is the café: a window, a counter with shelves, and a table to stand at, 1.05 m high, with two cups and a gift. Who is in the scene?"),
    ],
    proof: ["table_height == 1.05"],
  },
  then: [
    {
      ask: "Ana and Leo, one on each side of the table. Leo is taller",
      answers: [
        edit(RIBBON, RIBBON + PEOPLE),
        look(),
        say("Ana is 1.66 m tall and Leo 1.8 m. They face each other over the table."),
      ],
      proof: ["ana_height == 1.66", "leo_height == 1.8"],
      changes: ["ana", "leo"],
    },
    {
      ask: "Ana talks and Leo listens, then they swap. Leo reaches for the gift",
      answers: [
        edit(`${ANA})`, `${PLACES}${ANA}, ${ANA_MOVES})`),
        edit(`${LEO})`, LEO_MOVES),
        say("Ana talks for 4 seconds. Then Leo answers, looks at the gift and puts a hand on it. They end as they began, so the scene can repeat."),
      ],
      proof: ["speech == 4"],
      changes: ["ana", "leo"],
    },
    {
      ask: "Film it in three shots: both of them, Leo over Ana's shoulder, and the hand on the gift",
      answers: [
        edit(LEO_MOVES, `${LEO_MOVES}\n${CAMERA}`),
        say("The film starts with both of them, cuts to Leo when he answers, and goes close when he reaches for the gift. Then it is back at the first shot."),
      ],
      proof: [],
      changes: [],
      camera: true,
    },
    {
      ask: "Make the gift blue",
      answers: [
        edit("color=(0.75, 0.08, 0.08)", "color=(0.08, 0.22, 0.7)"),
        say("The gift is blue. The people, the room and the shots are as they were. To keep the film, choose Download, then Video."),
      ],
      proof: [],
      changes: ["gift"],
    },
  ],
};
