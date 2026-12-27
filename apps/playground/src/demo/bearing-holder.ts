import { check, type Demo, edit, look, say, write } from "./demo.ts";

const HOLDER = `units("mm")
length = 80
width = 28
axis_z = 24
hole = 5.5

# A 608 bearing: 22 mm across, 7 mm wide, for an 8 mm shaft
seat_r = 11
wall = 6

_out = seat_r + wall
_deep = width - 6
_cheek = [(-_out - 7, 0), (_out + 7, 0), (_out, 14), (_out, axis_z), (-_out, axis_z), (-_out, 14)]
holder = extrude2d(rect2d(length, width, r=8, segs=12), 0, 8)
  | bevel(top_rim, 1, segs=3)
  | add(extrude2d(_cheek, -_deep/2, _deep/2) | rot(90, 0, 0))
  | add(cyl(_out, _deep, axis=y, at=(0, 0, axis_z), segs=128))
  | cut(cyl(seat_r, 8, axis=y, at=(0, 4 - _deep/2, axis_z), segs=128))
  | cut(cyl(8.5, 60, axis=y, at=(0, 0, axis_z), segs=96))
  | cut(cyl(hole/2, 40, segs=48), at=[(-32, 0, 0), (32, 0, 0)])
  | mat("aluminium", color=(0.75, 0.77, 0.8), metallic=1, roughness=0.36)
`;

const LAST_LINE = `  | mat("aluminium", color=(0.75, 0.77, 0.8), metallic=1, roughness=0.36)`;

const BEARING = `
# The bearing in its seat, and the shaft through it
_mid = 4.5 - _deep/2
_races = pipe(11, 9.3, 7, axis=y, segs=128) | add(pipe(6.2, 4, 7, axis=y, segs=96))
bearing = _races
  | bevel(sharp, 0.3, segs=2)
  | move(0, _mid, axis_z)
  | mat("bright steel", color=(0.88, 0.89, 0.9), metallic=1, roughness=0.12)
balls = sphere(1.98, segs=32, at=[(7.75*cos(rad(360/7*i)), _mid, axis_z + 7.75*sin(rad(360/7*i))) for i in range(7)])
  | mat("blue steel", color=(0.35, 0.5, 0.75), metallic=1, roughness=0.1)
shaft = cyl(4, 64, axis=y, at=(0, 6, axis_z), segs=64)
  | bevel(sharp, 0.8, segs=2)
  | mat("dark steel", color=(0.24, 0.25, 0.28), metallic=1, roughness=0.3)`;

export const demo: Demo = {
  first: {
    answers: [
      write("A 608 bearing is 22 mm across, 7 mm wide, for an 8 mm shaft. The seat stops at a shoulder, so the bearing cannot go through.", HOLDER),
      look("quad"),
      check("holder", ["abs(size_x(holder) - 80) < 0.01", "abs(2*seat_r - 22) < 0.01", "abs(hole - 5.5) < 0.01"]),
      say("The holder is 80 by 28 mm and 41 mm tall. The seat is 22 mm across with a wall of 6 mm around it, and the two holes are 5.5 mm."),
    ],
    proof: ["abs(size_x(holder) - 80) < 0.01", "abs(size_y(holder) - 28) < 0.01", "abs(size_z(holder) - 41) < 0.01", "2*seat_r == 22", "wall == 6", "hole == 5.5"],
  },
  then: [
    {
      ask: "Put the bearing and a shaft in it, to see that it fits",
      answers: [
        edit(LAST_LINE, `${LAST_LINE}\n${BEARING}`),
        look(),
        say("The bearing is 22 mm across, the same as the seat, so it goes in with a light press. The shaft is 8 mm."),
      ],
      proof: ["abs(size_x(bearing) - 22) < 0.01", "abs(size_x(shaft) - 8) < 0.01"],
      changes: ["balls", "bearing", "shaft"],
    },
    {
      ask: "The shaft has to be 34 mm above the table",
      answers: [
        edit("axis_z = 24", "axis_z = 34"),
        check("holder", ["abs(size_z(holder) - 51) < 0.01"]),
        say("The shaft is 34 mm above the table and the holder is 51 mm tall. The foot and its holes stayed where they were. Download has STEP, for a CAD program."),
      ],
      proof: ["axis_z == 34", "abs(size_z(holder) - 51) < 0.01"],
    },
  ],
};
