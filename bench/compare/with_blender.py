"""The parts of the comparison, in Blender. Run by compare.py."""
import sys
from math import cos, pi, sin

import bmesh
import bpy
from mathutils import Matrix, Vector

case, out = sys.argv[sys.argv.index("--") + 1 :]
CORNERS = [(50, 29), (-50, 29), (-50, -29), (50, -29)]


def solid(*pieces):
    """One object with all these pieces, which do not touch each other, so one modifier takes them all."""
    mesh = bmesh.new()
    for add in pieces:
        add(mesh)
    data = bpy.data.meshes.new("piece")
    mesh.to_mesh(data)
    mesh.free()
    made = bpy.data.objects.new("piece", data)
    bpy.context.collection.objects.link(made)
    return made


def box(size, center):
    return lambda mesh: bmesh.ops.create_cube(mesh, size=1, matrix=Matrix.LocRotScale(Vector(center), None, Vector(size)))


def cylinder(r, h, center, segments, turn=Matrix()):
    place = Matrix.Translation(Vector(center)) @ turn
    return lambda mesh: bmesh.ops.create_cone(mesh, cap_ends=True, segments=segments, radius1=r, radius2=r, depth=h, matrix=place)


def ball():
    """As data, because the operator of Blender that makes a sphere takes seconds for one this fine."""
    rows, sides = 256, 128
    points = [(0, 0, -30), (0, 0, 30)]
    for k in range(1, rows):
        r, z = 30 * sin(pi * k / rows), -30 * cos(pi * k / rows)
        points += [(r * cos(2 * pi * i / sides), r * sin(2 * pi * i / sides), z) for i in range(sides)]
    at = lambda k, i: 2 + (k - 1) * sides + i % sides
    faces = [(0, at(1, i + 1), at(1, i)) for i in range(sides)] + [(1, at(rows - 1, i), at(rows - 1, i + 1)) for i in range(sides)]
    faces += [(at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)) for k in range(1, rows - 1) for i in range(sides)]
    data = bpy.data.meshes.new("ball")
    data.from_pydata(points, [], faces)
    made = bpy.data.objects.new("ball", data)
    bpy.context.collection.objects.link(made)
    return made


def change(target, operation, other):
    step = target.modifiers.new(operation, "BOOLEAN")
    step.operation, step.object, step.solver = operation, other, "MANIFOLD"  # The fastest of the three.
    other.hide_set(True)


bpy.ops.wm.read_factory_settings(use_empty=True)
if case == "cube":
    part = solid(box((1, 1, 1), (0, 0, 0)))
elif case == "plate":
    part = solid(box((120, 80, 6), (0, 0, 3)))
    change(part, "DIFFERENCE", solid(*[cylinder(3, 10, (-54 + 12 * (i % 10), -36 + 8 * (i // 10), 3), 48) for i in range(100)]))
elif case == "case":
    part = solid(box((120, 80, 40), (0, 0, 20)))
    change(part, "DIFFERENCE", solid(box((112, 72, 40), (0, 0, 24))))
    change(part, "UNION", solid(*[cylinder(5, 32, (x, y, 18), 48) for x, y in CORNERS]))
    change(part, "DIFFERENCE", solid(*[cylinder(1.5, 24, (x, y, 26), 48) for x, y in CORNERS]))
    change(part, "DIFFERENCE", solid(*[box((4, 9, 20), (-44 + 8 * i, -39.5, 22)) for i in range(12)]))
else:
    part = ball()
    for turn in (Matrix(), Matrix.Rotation(pi / 2, 4, "Y"), Matrix.Rotation(pi / 2, 4, "X")):
        change(part, "DIFFERENCE", solid(cylinder(9, 80, (0, 0, 0), 96, turn)))

part.select_set(True)
bpy.context.view_layer.objects.active = part
bpy.ops.wm.stl_export(filepath=out, export_selected_objects=True, apply_modifiers=True)
