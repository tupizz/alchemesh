import { type Demo, edit, look, say, write } from "./demo.ts";

const CHART = `units("mm")
visitors = [("JAN", 140), ("FEB", 220), ("MAR", 310), ("APR", 270), ("MAY", 400)]

# The height of one visitor, and how far apart the bars stand
one = 0.24
step = 42

n = len(visitors)
def left(i) = (i - (n - 1)/2)*step
def top(i) = 24 + one*visitors[i][1]
def bar(i) = box(28, 28, one*visitors[i][1], z0=24, at=(left(i), 8, 0)) | bevel(top_rim, 3, segs=4)
def teal(m) = m | mat("teal", color=(0.03, 0.42, 0.46), roughness=0.35)
def cream(m) = m | mat("cream", color=(0.96, 0.92, 0.82), roughness=0.5)

# A board with a sloping front for the names
_board = [(-40, 0), (32, 0), (32, 24), (-14, 24), (-34, 7), (-40, 7)]
board = extrude2d([(y, z) for (y, z) in _board], -n*step/2 - 8, n*step/2 + 8) | rot(90, 0, 90) | bevel(sharp, 1.2, segs=2) | mat("walnut", color=(0.2, 0.105, 0.055), roughness=0.5)
bars = [bar(i) for i in range(n)] | teal()
names = [text3d(visitors[i][0], height=11, depth=2) | rot(40.4, 0, 0) | move(left(i), -24.6, 16) for i in range(n)] | cream()
numbers = [text3d("" + visitors[i][1], height=11, depth=3) | rot(90, 0, 0) | move(left(i), 9, top(i) + 7) for i in range(n)] | cream()
`;

const BARS = "bars = [bar(i) for i in range(n)] | teal()";
const GOLD = `best = 5
best_bar = bar(best) | mat("gold", color=(0.95, 0.66, 0.2), metallic=1, roughness=0.28)
bars = [bar(i) for i in range(n - 1)] | teal()`;

export const demo: Demo = {
  first: {
    answers: [
      write("The table goes in as it is, and every bar, name and number reads it. One visitor is 0.24 mm.", CHART),
      look(),
      say("Five bars, 0.24 mm for each visitor, so May with 400 is 96 mm tall. The table is the first line of the script."),
    ],
    proof: ["n == 5", "one == 0.24", "visitors[4][1] == 400", "abs(size_z(bars) - 96) < 0.01"],
  },
  then: [
    {
      ask: "June is in: 460",
      answers: [
        edit('("MAY", 400)]', '("MAY", 400), ("JUN", 460)]'),
        say("June has its bar, 110.4 mm tall, and the board grew by 42 mm. The others kept their height."),
      ],
      proof: ["visitors[5][1] == 460", "abs(size_z(bars) - 110.4) < 0.01", "step == 42", "abs(size_x(board) - (n*42 + 16)) < 0.01"],
    },
    {
      ask: "Make the best month gold",
      answers: [edit(BARS, GOLD), look(), say("June is gold: 460 is the most of all 6 months.")],
      proof: ["visitors[best][1] == 460", "n == 6", "max(visitors[0][1], visitors[1][1], visitors[2][1], visitors[3][1], visitors[4][1]) < 460"],
      changes: ["bars", "best_bar"],
    },
  ],
};
