import { type Demo, edit, look, say, write } from "./demo.ts";

const VAN = `units("mm")
wheel_r = 15
floor_z = wheel_r - 3
paint = (0.93, 0.42, 0.16)
cream = (0.96, 0.92, 0.82)

# Four tyres and their hubs
_axles = [(x, y, wheel_r) for x in [-54, 54] for y in [-33, 33]]
_tyre = cyl(wheel_r, 12, axis=y, segs=64) | bevel(sharp, 2.5, segs=4) | mat("rubber", color=(0.09, 0.09, 0.1), roughness=0.85)
_hub = cyl(wheel_r*0.58, 13.4, axis=y, segs=48) | bevel(sharp, 1.4, segs=3) | mat("cream paint", color=cream, roughness=0.35)
inst(_tyre, at=_axles, name="tyre")
inst(_hub, at=_axles, name="hub")

# The painted half, with arches for the wheels
body = loft([(0, rect2d(170, 70, r=20, segs=10)), (6, rect2d(180, 78, r=24, segs=10)), (36, rect2d(180, 78, r=24, segs=10)), (39, rect2d(178, 76, r=23, segs=10))])
  | move(0, 0, floor_z)
  | cut(cyl(wheel_r + 3, 100, axis=y, segs=64), at=[(-54, 0, wheel_r), (54, 0, wheel_r)])
  | mat("paint", color=paint, roughness=0.28)

# The cabin leans in, and the windows follow it
def cabin_shape(e) = loft([(38, rect2d(176 + e, 74 + e, r=22, segs=10)), (62, rect2d(166 + e, 67 + e, r=22, segs=10)), (72, rect2d(156 + e, 60 + e, r=22, segs=10)), (77, rect2d(138 + e, 46 + e, r=18, segs=10))])
_side = [extrude2d(rect2d(w, 17, r=4, segs=6), -60, 60) | rot(90, 0, 0) | move(x, 0, 53) for (x, w) in [(-52, 36), (-10, 38), (34, 38)]]
_ends = extrude2d(rect2d(50, 18, r=5, segs=6), -100, 100) | rot(90, 0, 90) | move(0, 0, 53)
_openings = union(_side) | add(_ends)
cabin = cabin_shape(0)
  | cut(_openings)
  | move(0, 0, floor_z)
  | mat("cream paint", color=cream, roughness=0.35)
windows = cabin_shape(0.8)
  | intersect(_openings)
  | move(0, 0, floor_z)
  | mat("dark glass", color=(0.1, 0.15, 0.19), roughness=0.06)

# The face: two lamps, a badge and a bumper at each end
lamps = cyl(7, 4, axis=x, segs=48, at=[(89.5, -24, floor_z + 24), (89.5, 24, floor_z + 24)])
  | bevel(sharp, 1.2, segs=3)
  | mat("lamp", color=(1, 0.96, 0.84), emissive=(0.5, 0.46, 0.34), roughness=0.15)
bumpers = sweep(rect2d(4, 6, r=1.8, segs=5), bezier([(80, -41, 0), (96, -38, 0), (96, 38, 0), (80, 41, 0)], segs=32))
  | move(0, 0, floor_z + 7)
  | mirror(x, union=true)
  | mat("chrome", color=(0.86, 0.87, 0.88), metallic=1, roughness=0.14)
tail_lamps = box(3, 7, 13, at=[(-89.5, -29, floor_z + 25), (-89.5, 29, floor_z + 25)])
  | bevel(sharp, 1, segs=3)
  | mat("red lamp", color=(0.75, 0.06, 0.05), emissive=(0.25, 0.01, 0.01), roughness=0.2)
`;

const LAST_LINE = `  | mat("red lamp", color=(0.75, 0.06, 0.05), emissive=(0.25, 0.01, 0.01), roughness=0.2)`;

const BOARD = `
# A rack on the roof, with a board tied to it
roof_z = floor_z + 77
rack = union([box(5, 58, 2.5, at=(x, 0, roof_z + 3.5)) for x in [-34, 34]])
  | add(union([box(5, 3, 8, at=(x, y, roof_z)) for x in [-34, 34] for y in [-20, 20]]))
  | mat("chrome", color=(0.86, 0.87, 0.88), metallic=1, roughness=0.14)
surfboard = ellipsoid(92, 19, 3.4, segs=64)
  | deform("bend", axis=x, angle=10)
  | move(0, 0, roof_z + 8)
  | mat("board", color=(0.97, 0.8, 0.3), roughness=0.22)`;

export const demo: Demo = {
  first: {
    answers: [
      write("A rounded body with arches, a cabin that leans in, and windows that follow it. Every height comes from the wheels.", VAN),
      look("quad"),
      say("Here is a camper van, 188 mm from bumper to bumper. The wheels, the paint and the cream are the first lines of the script."),
    ],
    proof: ["abs(size_x(bumpers) - 188) < 0.1"],
  },
  then: [
    {
      ask: "Paint it mint green",
      answers: [edit("paint = (0.93, 0.42, 0.16)", "paint = (0.45, 0.76, 0.66)"), say("It is mint green now. Only the painted half changed.")],
      proof: [],
      changes: ["body"],
    },
    {
      ask: "Put a surfboard on the roof",
      answers: [edit(LAST_LINE, `${LAST_LINE}\n${BOARD}`), look(), say("The board is 184 mm long and lies on a chrome rack. The van is as it was.")],
      proof: ["abs(size_x(surfboard) - 184) < 0.5"],
      changes: ["rack", "surfboard"],
    },
    {
      ask: "Bigger wheels!",
      answers: [
        edit("wheel_r = 15", "wheel_r = 19"),
        say("The wheels went from 30 to 38 mm. The arches grew with them, and the van with its board stands 4 mm higher."),
      ],
      proof: ["wheel_r*2 == 38", "grounded(body, z=12 + 4)", "15*2 == 30"],
    },
  ],
};
