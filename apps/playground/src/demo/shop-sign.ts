import { check, type Demo, edit, look, say, write } from "./demo.ts";

const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <path fill-rule="evenodd" d="M36 90H140V98H150C168 98 178 108 178 121S168 146 150 146H135C127 162 112 170 88 170C54 170 36 154 36 124ZM142 110V134H150C160 134 166 129 166 121S160 110 150 110Z"/>
  <path d="M26 179H152V189H26Z"/>
  <path d="M60 78C50 64 70 56 60 38C78 50 66 62 74 78Z"/>
  <path d="M86 78C76 60 98 50 86 24C108 44 92 60 100 78Z"/>
  <path d="M112 78C102 64 122 56 112 38C130 50 118 62 126 78Z"/>
</svg>
`;

const SIGN = `units("mm")
r = 190
hang_z = r + 9

def brass(m) = m | mat("brass", color=(0.86, 0.6, 0.24), metallic=1, roughness=0.24)

# The sign has the logo on both faces
board = cyl(r, 26, axis=y, segs=128) | bevel(sharp, 4, segs=3) | move(0, 0, hang_z) | mat("night blue", color=(0.03, 0.07, 0.12), roughness=0.35)
rim = pipe(r + 9, r - 5, 38, axis=y, segs=128) | bevel(sharp, 3, segs=3) | move(0, 0, hang_z) | brass()
_face = load("corner-cafe.svg") | scale(1.4, 1.4, 10) | rot(90, 0, 0) | align("x", "center", 4) | align("z", "center", hang_z) | align("y", "max", -12)
logo = merge(_face, _face | rot(0, 0, 180)) | brass()
`;

const LOGO = "logo = merge(_face, _face | rot(0, 0, 180)) | brass()";
const HANGS = `
arm_z = hang_z + 313
def iron(m) = m | mat("iron", color=(0.05, 0.055, 0.06), metallic=0.6, roughness=0.45)

# A pillar of bricks, each a little different
def brick(i, x) = box(150 + 4*rand(i), 146 + 4*rand(i, 1), 62, at=(x, 2*rand(i, 2), 35 + 70*i)) | bevel(sharp, 4, segs=2)
bricks = [brick(i, -330) for i in range(11)] | mat("brick", color=(0.5, 0.19, 0.11), roughness=0.9)
mortar = box(140, 138, 766, z0=0, at=(-330, 0, 0)) | mat("mortar", color=(0.62, 0.58, 0.52), roughness=0.95)

# The bracket
bracket = box(14, 60, 230, at=(-247, 0, arm_z - 50)) | bevel(sharp, 3, segs=2)
  | add(tube([(-245, 0, arm_z), (215, 0, arm_z)], r=9, segs=24))
  | add(sphere(16, at=(222, 0, arm_z)))
  | add(tube(spline([(-243, 0, arm_z - 140), (-190, 0, arm_z - 126), (-142, 0, arm_z - 76), (-126, 0, arm_z - 2)], segs=16), r=7, segs=20))
  | iron()
links = [torus(11, 3, segs=32, rings=12) | scale(1, 1.5, 1) | rot(90, 90*(i % 2), 90) | move(x, 0, arm_z - 18 - 24*i) for i in range(5) for x in [-90, 90]] | iron()`;

export const demo: Demo = {
  files: { "corner-cafe.svg": DRAWING },
  first: {
    answers: [
      write("The drawing has no size of its own. It becomes brass, 10 mm thick, on both faces of a round board.", SIGN),
      look(),
      check("logo", ["abs(size_x(rim) - 398) < 0.1", "abs(size_x(_face) - 212.8) < 0.1"]),
      say("The sign is 398 mm across with its brass rim, and your logo is 212.8 mm wide on both faces."),
    ],
    proof: ["abs(size_x(rim) - 398) < 0.1", "abs(size_x(_face) - 212.8) < 0.1"],
  },
  then: [
    {
      ask: "Hang it from an iron bracket on a brick pillar",
      answers: [
        edit("hang_z = r + 9", "hang_z = 380"),
        edit(LOGO, `${LOGO}\n${HANGS}`),
        look("quad"),
        say("It hangs from two chains, with its lower edge 181 mm above the ground."),
      ],
      proof: ["abs(hang_z - r - 9 - 181) < 0.1"],
    },
    {
      ask: "Light up the logo",
      answers: [
        edit(LOGO, LOGO.replace("brass()", 'mat("lit glass", color=(1, 0.86, 0.6), emissive=(1, 0.66, 0.28), roughness=0.4)')),
        say("The logo glows in a warm white. The rim is still brass."),
      ],
      proof: [],
      changes: ["logo"],
    },
  ],
};
