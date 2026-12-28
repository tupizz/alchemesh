"""The parts of the comparison, in CadQuery, whose circles are exact until the file is written. Run by compare.py."""
import sys

import cadquery as cq

case, out = sys.argv[1:]
CORNERS = [(50, 29), (-50, 29), (-50, -29), (50, -29)]


def on(z):
    return cq.Workplane("XY", origin=(0, 0, z))


if case == "cube":
    part = cq.Workplane().box(1, 1, 1)
elif case == "plate":
    holes = [(-54 + 12 * (i % 10), -36 + 8 * (i // 10)) for i in range(100)]
    part = on(3).box(120, 80, 6).cut(on(-2).pushPoints(holes).circle(3).extrude(10))
else:
    part = on(20).box(120, 80, 40).cut(on(24).box(112, 72, 40))
    part = part.union(on(2).pushPoints(CORNERS).circle(5).extrude(32))
    part = part.cut(on(14).pushPoints(CORNERS).circle(1.5).extrude(24))
    part = part.cut(on(12).pushPoints([(-44 + 8 * i, -39.5) for i in range(12)]).rect(4, 9).extrude(20))

# As fine as the others, which have 48 sides for a hole.
step = 6.2832 / 48
cq.exporters.export(part, out, tolerance=1, angularTolerance=step)
