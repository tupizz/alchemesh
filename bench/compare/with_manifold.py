"""The parts of the comparison, with the Manifold library. Run by compare.py."""
import struct
import sys
from math import cos, pi, sin

import numpy as np
from manifold3d import CrossSection, Manifold, OpType

case, out = sys.argv[1:]
CORNERS = [(50, 29, 0), (-50, 29, 0), (-50, -29, 0), (50, -29, 0)]


def box(size, center):
    return Manifold.cube(size, True).translate(center)


def cylinder(r, h, center, segments):
    return Manifold.cylinder(h, r, r, segments, True).translate(center)


def together(parts):
    return Manifold.batch_boolean(parts, OpType.Add)


if case == "cube":
    part = box((1, 1, 1), (0, 0, 0))
elif case == "plate":
    part = box((120, 80, 6), (0, 0, 3)) - together([cylinder(3, 10, (-54 + 12 * (i % 10), -36 + 8 * (i // 10), 3), 48) for i in range(100)])
elif case == "case":
    part = box((120, 80, 40), (0, 0, 20)) - box((112, 72, 40), (0, 0, 24))
    part += together([cylinder(5, 32, (x, y, 18), 48) for x, y, _ in CORNERS])
    part -= together([cylinder(1.5, 24, (x, y, 26), 48) for x, y, _ in CORNERS])
    part -= together([box((4, 9, 20), (-44 + 8 * i, -39.5, 22)) for i in range(12)])
else:
    profile = CrossSection([[(30 * sin(pi * k / 256) if k % 256 else 0, -30 * cos(pi * k / 256)) for k in range(257)]])
    bar = cylinder(9, 80, (0, 0, 0), 96)
    part = profile.revolve(128) - bar - bar.rotate((0, 90, 0)) - bar.rotate((90, 0, 0))

mesh = part.to_mesh()
corners = np.asarray(mesh.vert_properties, dtype="<f4")[:, :3][np.asarray(mesh.tri_verts)]
rows = np.zeros(len(corners), dtype=[("normal", "<f4", 3), ("corners", "<f4", (3, 3)), ("extra", "<u2")])
rows["corners"] = corners
with open(out, "wb") as file:
    file.write(bytes(80) + struct.pack("<I", len(rows)) + rows.tobytes())
