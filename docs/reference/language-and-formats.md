# Language, units, and formats reference

This page follows `main`.
Sections marked "after 0.4.10" describe changes since the published package and binaries.
Run `alchemesh spec` to see the language your copy knows.

## Coordinate system and evaluation rules

- **Axes**: Right-handed Z-up internally. `glTF` (`.glb`) export automatically converts to Y-up (`[x, z, -y]`).
- **Default unit**: `1.0` equals one meter (`Unit::Meter`) unless overridden by `units("...")`, `--unit`, JS `{ unit }`, or HTTP `unit`.
- **Export target**: The last assigned or modified part exports by default unless a specific `part` or multi-part `scene` export/render (`scene: true` / `--scene` for `.glb`, `.blend`, `.obj`, `.3mf`, `.stl`, `.step`, `.png`, or `.svg`) is requested.
- **Variables & scope**: Scalar variables persist across stateful `eval` calls (such as MCP sessions) and roll back with `tx`. Mesh variables prefixed with `_` (for example `_tmp = ...`) stay local to the script and do not pollute `scene.parts` or `scene: true` exports. Use `del("name")` to delete a named part from `scene.parts`.
- **Comments** start with `#` and run to the end of the line in both dialects. Put one on its own line or after a statement such as `base = box(4, 2, 0.4)  # plate`. Alchemesh-Pipe keeps a quoted `#` as text, uses `//` for floor division and rejects `/* */` comments.
- **Checked before it runs**: Alchemesh reads an `Alchemesh-Pipe` script from the first line to the last, and calculates only when every line is well written. A missing value or a bracket too many is refused on its line, also inside a macro that no line calls, on the side of an `if` that is not chosen, or after an `or` that is already true. The scene, its variables and the undo steps stay as they were. The file of an `include()` is read the same way when its line runs. What depends on names and values, such as an unknown operation or a radius below zero, is found when its line is calculated.
- **Words as names**: `if`, `else`, `for`, `in`, `and`, `or` and `not` can also name a variable or a part, as in `for = box(1, 1, 1)`. `not` before a value is the operator (`not a`, `not a > 2`, `not (a and b)`), unless the script or the scene calls something `not`: then `not - 1`, `not[0]` and `not(1)` use that name.
- **Undo and rollback** apply to the session. A successful edit creates one undo step for the entire `eval_script` call. Read-only queries and checkpoints leave the undo stack unchanged. If a statement fails or violates strict invariants, Alchemesh restores the previous geometry, scalar variables, units and history. To return to a point within a script, use `checkpoint("x")` before editing and `rollback("x")` to restore it. In Compact, use `ckpt x` and `rb x`.
- **Error fixes**: When Alchemesh can verify a correction, the error may end with `; fix: <corrected line>`. Several fixed lines appear as `; fix line N: ...`, and an error that still remains further down appears as `; next: ...`. Fixes cover common foreign idioms, such as method chaining (`box(...).cut(...)`), mesh `+`/`-`, OpenSCAD `cube`/`difference`/`$fn`/`center=true`/vector arguments, `rotate_z(a)` and the other names with one axis, `d=` for the diameter of a round part, `fillet`/`chamfer`, named colours, and names or keywords with one typo. A fix keeps the meaning of the line. When a name can mean something else, the error only asks `did you mean`. A mistake of writing comes first, even when a line above it has an unknown name, and the fixes for both are shown together. A fix is shown only if the patched script evaluates past that line on a sandboxed scratch copy of the scene (with filesystem imports disabled), so the grammar is unchanged and working scripts behave as before. When nothing verifies, the error may end with `; hint: ...` instead.

## Dialects

| Dialect | CLI `--dialect` values | Structure | Formal grammar |
| --- | --- | --- | --- |
| `Alchemesh-Pipe` (default) | `pipe`, `alchemesh-pipe`, `a`, `default` | Expression pipeline: `name = prim \| op \| op` with multi-line `\|`, macros (`def name(p1, p2=default) = expr`), list comprehensions (`[expr for i in range(n)]`, 1/2/3-arg `range`, `[expr for x in xs]`, `[expr for (x,z) in pairs]`), list concatenation (`[..] + [..]`), arithmetic (`+ - * / // % sqrt sin cos tan asin acos atan atan2 abs deg rad floor ceil round min max clamp pow rand len sum pi`, see [Expression maths](#expression-maths)), keyword arguments, and coordinate lists `at=[(x,y,z), ...]`. | `grammar/alchemesh_pipe.gbnf` (`spec --gbnf`) |
| `Alchemesh-DSL` (compact) | `compact`, `dsl`, `alchemesh-dsl`, `b` | Line-oriented imperative statements (`new`, `add`, `sub`, `int`, `bev`, `shl`, `ext`, `ins`, `subdiv`, `mov`, `rot`, `scl`, `z0`, `mir`, `del`, `ckpt`, `rb`, `undo`, `units`). | Built-in EBNF (`spec --dialect compact`) |

## Expression maths

Every expression in `Alchemesh-Pipe` can use these, inside `at=[...]` comprehensions as well as in scalar assignments.

| Name | Meaning | Error |
| --- | --- | --- |
| `a // b` | Floor division has the same precedence as `*`, `/` and `%`. For example, `-7 // 2` gives `-4`. Start comments with `#`. | Zero divisor or non-finite result |
| `a % b` | Floored remainder, as in Python: the result has the sign of `b`, so `-1 % 3` is `2`. Binds like `*` and `/`. | `b` is `0` |
| `floor(x)`, `ceil(x)` | Largest whole number not above `x`, smallest not below it. | - |
| `round(x)` | Nearest whole number; halves go away from zero (`round(2.5)` is `3`, `round(-2.5)` is `-3`). | - |
| `min(a, b, ...)`, `max(a, b, ...)` | Smallest or largest of two or more numbers. Bare `min` and `max` are still selector keywords, as in `align(z, min)`. | Fewer than two numbers |
| `clamp(x, lo, hi)` | `x` held inside `[lo, hi]`. | `lo > hi` |
| `"tile_" + i` | When either operand is a string, join strings and numbers from left to right. Use parentheses for arithmetic, as in `"tile_" + (i + 1)`. | Invalid operand or more than 16 MiB of combined join results in one evaluation |
| `len(xs)` | Count the top-level items in a list or the Unicode scalar values in a string. | The input is neither a list nor a string |
| `sum(xs)` | Add the numbers in a list from left to right. An empty list gives zero. | The input is not a numeric list or the total is non-finite |
| `pow(base, exp)` | `base` raised to `exp`. | A result that is not finite, such as `pow(-8, 1/3)` |
| `rand(i, seed=0)` | A number in `[0, 1)` fixed by `i` and `seed`. It has no state, so the same whole-number arguments give the same number on every run, platform and call order; use the loop index and a literal seed, as in `rand(i, 7)`. | `i` or `seed` is not a whole number from `-2^32` to `2^32` |

A zero result is always `0`, never `-0`, and a result that is not finite is an error.
Pass one input to `len` or `sum`, either by position or with the keyword `xs=` or `list=`.
For example, `p = box(len([1,2,3]), sum([1,2,3]), len("abcd"))` builds a 3 × 6 × 4 box.

`sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, and `pow` come from the platform maths library and can differ in the last bit (1 ULP) between native and WASM builds.
`floor`, `ceil`, `round` and `%` of such a value can therefore differ between the two when it sits exactly on a boundary, as in any language that uses the platform library.
`rand` takes whole numbers so that passing such a value straight in fails with an error on at least one of the two instead of moving a part; a whole number computed from it, for example with `round` or a subtraction, can still differ.
`rand` is SplitMix64 over the IEEE-754 bits of both arguments, with `-0` taken as `0`: `(mix(bits(i) ^ mix(bits(seed))) >> 11) / 2^53`.

```text
tiles  = box(0.9, 0.9, 0.1, at=[(i % 3, floor(i / 3), 0) for i in range(12)])
apples = sphere(0.04, at=[(0.3 * rand(i, 1), 0.2 * rand(i, 2), 0.04) for i in range(21)])
```

## Core `Alchemesh-Pipe` primitives

[Operations](operations.md) lists every operation of the language with all its names and keywords. This page explains the main ones.

| Primitive | Signature | Notes |
| --- | --- | --- |
| `box` | `box(sx, sy, sz, at=, z0=)` | Centered at origin, also in height, unless `at` or `z0` is given. |
| `cyl` | `cyl(r, h, segs=32, axis=z, at=, z0=)` | Centered in height like `box`: `z0=0` puts its base on the ground. `segs=6` places vertices at `k * 60` degrees. |
| `cone` | `cone(r0, r1, h, segs=32)` | Tapered frustum or cone when `r1=0`. Centered in height like `box`, so it goes from `-h/2` to `h/2`. |
| `sphere` | `sphere(r, segs=32, rings=)` | Closed watertight UV/polyhedral sphere. `segs` sets the longitude sectors and `rings` the latitude bands (default `max(segs/2, 12)`, range 3-48), so `sphere(r, segs=6, rings=4)` gives a low-poly ball. |
| `icosphere` | `icosphere(r, subdiv=1)` | Closed watertight icosphere: an icosahedron with every triangle split into four per subdivision level and the new vertices pushed out to `r`. `subdiv` 0-5 gives `20 * 4^subdiv` near-equal triangles (20 to 20,480) with no poles. Compact syntax is `new p ico 1 2` for radius 1 and level 2. Both dialects reject negative, fractional and over-limit levels. |
| `torus` | `torus(R, r, segs=32, rings=)` | Major radius `R`, minor tube radius `r`. `segs` sets the segments around the ring (range 3-96) and `rings` the segments around the tube (default `max(segs/2, 12)`, range 3-48), so `torus(R, r, segs=6, rings=4)` gives a low-poly ring. |
| `revolve` | `revolve([(r, z), ...], segs=32)` | Lathe profile around Z. Open profiles close to `r = 0`. For a hollow ring, repeat the first point as in `revolve([(5,0),(10,0),(10,5),(5,5),(5,0)])`. `segs` ranges 3-128, so a low count gives a faceted solid (`segs=5` is five-sided). |
| `arc_tube` | `arc_tube(center=(x, y, z), rx=, rz=, start=-90, end=90, r=0.08)` | Swept tube along an XZ elliptical arc (degrees). |
| `tube` | `tube([(x, y, z), ...], r=0.08)` | Circular tube along a 3D polyline or `bezier()`/`nurbs()` path. |
| `extrude2d` | `extrude2d([(x, y), ...], z0, z1, holes=)` | Watertight 2D polygon extrusion with optional inner hole loops. |
| `pipe` | `pipe(ro, ri, h)` | Hollow cylinder (outer radius `ro`, inner radius `ri`); `segs=32`, range 3-128. |
| `gear` | `gear(teeth, module=1.0, h=1.0, pressure_angle=20, bore=0)` | Involute spur gear with tooth 0 on `+X`. Use center distance `m*(z1+z2)/2` and rotate the second gear by `180/z2` degrees for even `z2` or zero for odd `z2`. The 32-sided bore rotates with the gear. For a flush fit, rotate `cyl(bore, h)` by the same angle. Offsets of a whole facet (11.25°) also align. Otherwise use a smaller shaft to avoid `PART_INTERSECTION`. |
| `loft` | `loft([(z, [(x, y), ...]), ...])` | Equal-size profiles connect their original corners directly. With different vertex counts, `segs` (default 24, range 8–128) sets the ring size. Shorter profiles gain points along edges, longer ones are resampled by perimeter and may lose corners. Use `exact=true` to reject mismatched counts. |
| `facets` | `facets(points, faces, t=, offset=0, tags=)` | Watertight faceted polyhedron or mitred thickened shell from explicit 3D corners and face index tuples. Validates consistent face winding across shared edges and optionally assigns one tag per face (`tags=["south", "north"]`). |
| `thread` | `thread(r0, r1, pitch, turns)` | Helical screw thread solid (`r0`/`r_minor`, `r1`/`r_major`). |
| `sweep` | `sweep(profile2d, path3d, scale_end=1.0, twist=0.0, closed=false)` | Parallel-transport 3D rail sweep with optional taper and twist. |
| `text3d` | `text3d("AB", height=0.5, depth=0.1, font="round")` | Watertight 3D extruded text (`size=` alias). Without `font=` the letters are square capitals, and accents are left out. The bundled fonts `"round"` and `"plain"` support lowercase letters and accents. For these fonts, `height` sets the height of a capital. A missing letter gives an error. `font="Name.ttf"` is a TrueType file, where `height` is the height of its em square. |

If you move the native program, keep the `letters` folder beside it or set [`ALCHEMESH_LETTERS`](cli.md#environment-variables) to the folder containing `round.ttf` and `plain.ttf`.
If you embed WebAssembly, [load the font into the session](../how-to/embed-wasm-js.md#use-the-letters-that-come-with-alchemesh).

After 0.4.10, in `text3d` and `text`, `\n` starts a new line, so `text3d("A\nB", 10, 2)` puts A above B.
Each line is centered, and `\n\n` leaves a blank line.
Use `\n` alone for a line break.
Writing `\r\n` leaves the backslash and r in the first line, and `\\n` leaves one backslash before the break.
There is no escape for a literal backslash followed by n in a label.

> **Hollow `revolve()` bowl profile:** an open profile automatically caps to the `r = 0` axis, which fills the center. To build a hollow stadium bowl or open ring, trace both the outer and inner wall and repeat the starting `(r, z)` point to close the 2D loop:
> ```text
> bowl = revolve([(18, 0), (26, 0), (30, 8), (28, 8), (24, 1.5), (18, 1.5), (18, 0)], segs=48)
> assert section_loops(bowl, 4.0) == 2   # open interior cavity (genus 1)
> ```
>
> The thickness of a wall is measured at a right angle to its surface. Where the wall leans by an angle `a` from the vertical, the two outlines are `t / cos(a)` apart along `r` for a wall `t` thick.

### Raise or engrave letters in a second color

Place half the depth of the letters inside the plate.
Then `add` leaves 0.8 mm above the surface and `cut` leaves a recess 0.8 mm deep.

```text
units("mm")
thickness = 3
relief = 0.8
_blank = box(56, 20, thickness, z0=0) | mat("navy", color="#123456")
_letters = text3d("Lia", 9, 2*relief, font="round", z0=thickness-relief)
  | mat("ink", color="#ffb230")
raised = _blank | add(_letters)
engraved = _blank | cut(_letters) | move(0, 24, 0)
```

Save this as `plates.alchemesh`.
Run `alchemesh eval plates.alchemesh --scene --out plates.3mf` to keep both plates and their face colors.

## Core `Alchemesh-Pipe` operators and queries

| Category | Operators |
| --- | --- |
| Booleans & smooth SDF | `add(b, at=)`, `cut(b, at=)`, `intersect(b)` (`at` accepts `(x,y,z)` or `[(x,y,z), ...]`); `smooth_add(b, r)` (`sadd`), `smooth_cut(b, r)` (`scut`), `smooth_intersect(b, r)` (`sintersect`) for C¹ smooth-filleted booleans |
| 2D sketch & 2D booleans | `rect2d(w, h, at=, r=, segs=)`, `circle2d(r, at=, segs=)`, `ellipse2d(rx, ry, at=, segs=)`, `slot2d(length, width, at=, segs=)`, `regpoly2d(n, r, at=, rot=)`; pipeable/functional `fillet2d(r, segs=)`, `chamfer2d(d)`, `offset2d(d, join="miter"\|"round", segs=)`, `union2d(b)`, `cut2d(b)`, `intersect2d(b)` → `extrude2d(z0, z1)` |
| Patterns and symmetry | `mirror(x\|y\|z)`, `array(n, step)` / `pattern_linear(n, step)`, `radial(n, r=, axis=z)` / `pattern_radial(n, r=, axis=z)` |
| Topology modifiers & repair | `shell(t, open_top=true)`, `subsurf(levels=1, crease=false)`, `bevel(edges, w, segs=1, shape=0.5)`, `extrude(faces, d)`, `inset(faces, amt, depth=0)`, `grid_on(faces, du=, dv=, w=0.05, d=0.1, origin=(0,0,0), offset=1.0)`, `repair(weld_tol=0.0, fill_holes=true, fix_winding=true)` |
| Transforms and placement | `move(x, y, z)`, `rot(rx, ry, rz)`, `scale(sx, sy, sz)`, `align(x\|y\|z, min\|center\|max, val)`, `on(base, gap=0)`, `align_z0(z)` |
| Materials | `mat("oak")` ([names that have a look](#materials-by-name)), `mat(name, color=(r, g, b[, a]), metallic=0.0, roughness=0.5, alpha=1.0, emissive=(r, g, b), emissive_strength=1.0, transmission=0.0, ior=1.5, double_sided=false, faces=)`, `color(r, g, b[, a], alpha=)` (display sRGB converted to linear RGB in glTF `.glb` export) |
| Export pivots & smoothing | `pivot("origin"\|"center"\|"base")` and `smooth(50)` / `flat()` as bare statements set scene export defaults (parts are auto-smoothed at 35 degrees otherwise); `part \| pivot("base")` or `part \| pivot((x, y, z))` sets one part's glTF node origin |
| Queries, contracts, state & units | `assert <expr> [, "msg"]` (`== != < <= > >=`; rolls back on failure), `clearance(a, b)`, `swing_clear(moving, obstacle, origin=, axis=, deg=, steps=24, tol=0)`, `slide_clear(moving, obstacle, dir=, dist=, steps=24, tol=0)`, `grounded(part, z=0, tol=1e-4)`, `connected([part], tol=1e-4)`, `section(part, z\|[z,...])` (also accepts `range(start, stop, step)` and emits a `sections` array in `--json`), `section_loops(part, z)`, `section_area(part, z)`, `volume(part)`, `size_x/y/z(part)`, `height_at(part, x, y)` (the z of its highest place there, as in `move(2, 1, height_at(land, 2, 1))`), `units("m\|cm\|mm\|um\|in\|ft")`, `chord_tol(d)`, `checkpoint(tag)`, `rollback(tag)`, `undo()`, `del(name)`. A line that only has a number, such as `size_x(part)`, answers with it |

In 0.4.10, set the radius when you make the cylinder, as in `cyl(1.6, 3)`.
After 0.4.10, on a plain upright cylinder with at least 16 sides, `extrude(sides, d)` adds `d` to the radius and keeps both ends in place.
For example, `cyl(2, 3) | extrude(sides, -0.4)` has radius 1.6 and height 3.
Keep the radius positive and resize the cylinder before rounding a rim or cutting a hole.

> **`on(base, gap=0)` is a Z-only, absolute placement.** It sets the part's lowest point to `base`'s highest point plus `gap`, and leaves the part's own X/Y untouched — it does **not** centre the part on `base`. Chain `| move(x, y, 0)` afterwards to offset or centre it. Because the placement is absolute, a part authored at `z=100` and one authored at `z=-100` land in the same place.

## Group origins in scene GLBs

```text
stand = box(0.3,0.2,0.4, at=(2,0,0.2)) | group("desk/monitor", pivot="base")
screen = box(0.8,0.05,0.5, at=(2,0,0.65)) | group("desk/monitor")
```

Equivalently, assign both parts after creating them with `group("desk/monitor", ["stand", "screen"], pivot="base")`.
Export with `--scene` to turn the monitor around (2, 0, 0) in a viewer.
The last explicit `pivot=` sets the whole path until changed, even if members change.
Omitting it leaves the setting alone.

- `"origin"` clears the override, restoring the imported frame or the world origin for a plain group.
- `"center"` and `"base"` use the centre or bottom centre of the world-axis bounding box of all descendant parts and instances at export.
- `(x, y, z)` sets a world point in model units, for example a door hinge.

Group origins change only the exported translations.
Children keep their world positions and part pivots, and group pivots alone allow mesh sharing.
`load_scene()` bakes transforms into geometry.
To preserve rigid parent frames as well, use `load_scene("cabinet.glb", frames=true)`.
Mesh edits still use world coordinates.
A group pivot changes the world point while keeping the imported axes.
Use `pivot=(0,0,0)` to request the world origin explicitly.
Each placement is written relative to its current parent, so changing a hinge leaves other groups and meshes in place.
New groups start at the world origin with world axes.

Frames and pivot settings stay on empty paths for reuse until reset or rollback.
A default `load_scene` clears imported frames and their overrides on incoming group paths, including shared ancestors.
Plain authored pivots are unaffected.
A framed import with a conflicting frame on the same path fails.

Use distinct group paths of named, mesh-free parents with rigid TRS or matrix transforms.
Anonymous parents, names containing slashes, scaled, mirrored or sheared groups and GPU-instanced inputs are unsupported with `frames=true`.
Mesh origins and animation are not preserved.

## Semantic selectors

| Selector kind | Built-in selectors |
| --- | --- |
| Edge selectors (`bevel`) | `vertical`, `horizontal`, `top_rim`, `bottom_rim`, `outer_rim` (outer boundary rims only), `sharp`, `sharp:<deg>`, `seam`, `seam(face)` (the rim that the last cut left on that face), `between(a, b)` (e.g. `between(top, sides)` to include hole rims), `on(face)`, `boundary`, `all` |
| Face selectors (`extrude`, `inset`, `imprint`, `grid_on`, `scatter`, `mat`, `color`, `vcolor`, `unwrap`) | `top`, `bottom`, `front`, `back`, `left`, `right`, `sides`, `all`, a tag, or a position such as `"z>0.5"` |

`bevel(between(a, b), width)` on an edge that a bevel already rounded gives that edge the new width, and the edges around it keep theirs.
When a cut or another part goes through the round, it is an error: give the width before that step.
It is also an error when the name takes more than one round edge, or when the part was turned and its flat faces do not look that way anymore.

A face selector that matches nothing is an error, with the closest name that the part has.
`extrude` keeps the tags and the material of the faces that it moves, out or in.
`add` gives the material of the part to a second part without one when the part has a single material.
When it has more, such as a person, the second part stays with the default gray: nothing says which one to take.
`cut` and `intersect` with a second part without a material give the new faces the first material of the part. Version 0.4.8 gave some faces of an `intersect` the default gray instead.
"First" is the one that the part got first, not the one at the place of the cut: a hole in the blue end of a part that was red first is red.
Give the second part a `mat` to choose.
`subsurf` keeps the vertex colors, with the ones between two corners mixed.

`subsurf` makes a hollow box round as a whole: `box(3, 2, 1) | shell(0.1) | subsurf(2)` is a round tray with a flat rim.
A box with a square hole through it becomes a round tube when the hole takes at least half of the box in both directions: `box(2, 2, 3) | cut(box(1.6, 1.6, 4)) | subsurf(2)`.
When it takes a third or less in one direction, the box is a plate and keeps straight sides. Between the two, the shape changes little by little.
Smoothing makes a box smaller, to 88% of its size after two steps and 84% after four, and the wall may lose the same share.
Write a thicker wall if it has to keep its measure, or `crease=true` to keep the box as it is.

A bar keeps its flat ends and gets round rims: `cyl(1, 3) | subsurf(2)`. The same goes for every solid whose ends are flat and round with 16 corners or more, such as a cone, a bent `tube` or a part made with `revolve`.
With fewer corners the whole part becomes round, as a box does.

Round walls that something crosses keep their size, and their edges are rounded by the same width: a hole across a cylinder, two cylinders that are joined, a block with two round holes.
The width follows the place with the least room, and a place with less than a quarter of the room of the others makes only its own edges finer.
Such a wall still has the facets of its `segs`, and `.stl` and `.3mf` files show them. In the editor, a preview, a `.glb` and an `.obj` it catches the light like a round one. `flat()` shows the facets there too.

### Materials by name

`mat("oak")` looks like oak. The name gives what the script leaves out, and what the script writes wins: `mat("steel", roughness=0.7)` is rough steel, and `mat("oak", color="#5a3a1e")` is dark oak.

| Kind | Names |
| --- | --- |
| Metals | `steel`, `stainless steel`, `brushed steel`, `iron`, `cast iron`, `aluminium`, `chrome`, `silver`, `titanium`, `copper`, `bronze`, `brass`, `gold` |
| Woods | `oak`, `wood`, `walnut`, `pine` |
| Buildings | `brick`, `concrete`, `stone`, `marble`, `granite`, `tile` |
| Others | `ceramic`, `porcelain`, `plastic`, `rubber`, `glass`, `leather`, `fabric`, `paper` |

Any other name is a label.
So is a known one in a script that writes a color and one more value of the material, such as `mat("oak", color=(0.6, 0.4, 0.2), roughness=0.7)`, or that has an image of its own.
To give such a one another color and keep its look, write what the name gave as well: `mat("steel", roughness=0.2, color="teal", metallic=1)`, `transmission=0.9` for glass, and `texture="oak"` for a material with a pattern.
The panel of the editor does this by itself.

Woods, `brick`, `tile`, `concrete`, `stone`, `marble`, `granite`, `leather`, `fabric` and `brushed steel` have a pattern in its real size, in any unit.
The grain of the wood goes along the longest side of each piece, and its ends and cuts show the rings.
A brick is 21 x 6.5 cm with joints of 1 cm, the rows are level, and the first one starts at the bottom of the part.
A tile is 20 cm.
Around a closed wall, the bricks get a little longer or shorter, so that the last one meets the first.
The pattern moves and turns with the part, and faces that a later cut makes get it too.
To keep the bricks the same size as the wall grows, scale the wall first.
To enlarge the bricks too, scale it after applying the material.
This also works on just one face.

```alchemesh
k = 2
more_rows = box(1, 0.2, 1) | scale(k) | mat("brick", faces="front")
larger_bricks = box(1, 0.2, 1) | mat("brick", faces="front") | scale(k) | move(3, 0, 0)
```

`texture="oak"` gives the pattern to a material that you describe yourself: `mat("table", color="#5a3a1e", roughness=0.4, texture="oak")`.
In a file, all the woods share two images of 26 KB together, and each color of brick or tile has one of its own.
Each image has 8 or 17 KB, and the one of marble 33 KB.

A color is `(r, g, b)` from 0 to 1, a code such as `"#8a5a2b"`, or a [name of CSS](https://www.w3.org/TR/css-color-4/#named-colors) such as `"teal"`.
This works in `mat`, `color`, `vcolor`, `light` and `sun`.

`mat(texture=...)` shows the colors of the image. `color=` multiplies them, so leave it out unless the image needs a tint.

Each `inst()` places one set of copies, with the name of its part or the one in `name=`.
A second set with the same name in the same script is an error, because it would replace the first.
A later script in the same session can place a set again.
`inst(...) | move(...)`, `| rot(...)` and `| scale(...)` change the whole set, and the value stays the number of copies.
Put the steps on the line of the `inst()`: a variable has only the number, so `legs | move(...)` is an error.
A size that is not the same in every axis is an error when it would lean a copy that is turned: a copy has a place, a turn and a size, and none of them can lean it.
To paint one set, paint the part that it copies: `inst(_leg | color(0.1, 0.1, 0.1), at=..., name="leg")`.
Without `name=`, a part that is painted in the call has no name to give, and its copies are called `inst`.

### One copy of a set

`change` and `without` are for one copy, and the others stay as they are:

```text
_fir = cone(0.4, 0, 1.6)
forest = inst(_fir, at=[(i % 10 * 1.1, i // 10 * 1.2, 0) for i in range(60)], name="forest") | change(17, move=(0.5, 0, 0), rot=(0, 0, 30), scale=1.2, was=(7.7, 1.2, 0)) | without(18, was=(8.8, 1.2, 0))
```

- The number is the one in the name of the copy, from 0: `forest_17`.
- `move` goes from where the copy stands. `rot` and `scale` turn it and size it there, and come before `move`.
- After `without(18)` there is no `forest_18`. The others keep their names, and the value of the set is 59.
- The steps run from left to right, so `| move(...)` for the whole set can come before or after them.

`was=(x, y, z)` is the place of the copy before the step.
Write it when the script can still change, because the numbers go to other copies when the list does.
The copy on that spot of the ground is the one that changes. If several stand above each other, it is the one at the nearest height.

| What changed in the script | What happens |
| --- | --- |
| More copies at the end, or another height of the land | The same copy changes |
| Another number for the copy on that spot | The same copy changes, and a warning gives its new number |
| No copy stands there any more | Every copy stays as it is, and a warning says so |

Without `was`, only the number counts.

## Warnings and the `diff:` line

A script can run and still not do what it says.
These cases leave a warning, in the `WARN:` line and in `warnings`:

| Script | Warning |
| --- | --- |
| `cut(tool)` with a tool that does not reach the part | the part came out as it went in. A round part has flat sides inside its radius, so a shallow cut can need more `segs=` |
| `subsurf(2, crease=0.5)` | `crease` is an angle in degrees, not a weight from 0 to 1 |
| `change(17, ...)` or `without(17)` of a copy with another number, or of one that is gone | the new number, or that nothing changed |
| `deform("noise", ...)` with points farther apart than half a bump, `1 / scale` | how to add points first |

After a change, `diff:` says what is different in each part: volume and faces, size, materials (`material red -> blue`, or `material paint: roughness 0.5 -> 0.1` when the name stays), vertex colors, UVs, tags, shading and pivot.
A part is in the `unchanged(...)` line only when none of them is.

With `--no-strict` or `strict: false`, an open surface or shells that touch are accepted: the answer starts with `OK`, `ok` is `true`, and a warning says which part is no solid.

### When a boolean is not exact

Some solids touch in a way that a boolean can only solve by moving the tool a little.
The result is then close to what the script asks, and not equal to it.

- **Strict mode** refuses it with `ALCHEMESH_BOOLEAN_APPROXIMATE` and restores the scene. The command line exits with code `3` and writes no file.
- **With `--no-strict` or `strict: false`** the result stays, and a warning has the largest movement of a vertex of the tool, in model units. The error in the result can be larger.
- **`boolean_approximate`** is then `true` in the JSON of `eval` and `lint`, and in `asset.extras` of a `.glb`. It is about the whole scene, so a file with only the other parts has it too.
- **A file over HTTP**, and `exportMesh`, `renderPng` and `drawSvg` in JavaScript, are refused even without strict mode. Ask for `"format": "json"`, or run `session.eval(code, { strict: false })` and read the warning before you call `session.exportBytes()` or `session.exportSceneBytes()`.

To go on in strict mode, undo that operation, go back to a checkpoint from before it, or reset the scene.

## Progressive `spec_topic` domains

Query via `alchemesh spec --topic <name>`, `GET /spec?topic=<name>`, `getSpecTopic(name)`, or MCP `inspect({ topic })`.
A topic ends with the operations of its subject that its text does not explain, such as `light()` and `camera()` in `scene`.

| Topic | Aliases | Exposed operators / behavior |
| --- | --- | --- |
| `deform` | `deform` | `solidify(t, offset=-1.0, open_top=false)`, `pull(right\|left\|back\|front\|top\|bottom, by, from=)`, `deform("bend"\|"twist"\|"taper", axis=, angle=, factor=, subdivs=)`, `deform("curve", path=, axis=, subdivs=)`, `deform("lattice", corners=[8 Vec3 points in (x,y,z) bit order])`, `smooth_add`/`smooth_cut`/`smooth_intersect` |
| `curves` | `curves` | `rect2d`/`circle2d`/`ellipse2d`/`slot2d`/`regpoly2d`, `fillet2d`/`chamfer2d`/`offset2d`, `union2d`/`cut2d`/`intersect2d`, `bezier([(x,y,z), ...], segs=24)`, `nurbs([(x,y,z), ...], degree=3, segs=32, weights=)`, `extrude2d(profile_or_region, z0, z1, holes=...)`, `sweep(profile2d, path3d, scale_end=1.0, twist=0.0, closed=false)` |
| `uv` | `uv`, `normals` | `smooth(angle=35, weighted=true)`, `flat()`, `unwrap(angle=45, margin=0.01)`, `decimate(ratio=0.5)` or `decimate(faces=500)` |
| `remesh` | `remesh` | `repair(weld_tol=0.0, fill_holes=true, fix_winding=true)`, `remesh(voxel_size=0.0)` (`0` = auto `diag/28`), `bisect(normal=(0,0,1), offset=0.0, clear_inner=false)`, `load("path.glb\|obj\|stl", yup=)`, `load("drawing.svg", colors=)` |
| `scene` | `scene` | Declarative `assert` contracts (`grounded`, `connected`, `swing_clear`, `slide_clear`), multi-object scene graph export & rendering (`--scene` in CLI, `scene: true` in MCP `export` for `.glb`, `.blend`, `.obj`, `.3mf`, `.stl`, `.step`, `.png`, and `.svg`, `exportSceneBytes(format)` in JS/TS); `_`-prefixed locals and `del("name")`. |
| `stdlib` | `stdlib`, `lib`, `library`, `hardware`, `macros`, `idioms` | Lazy catalog of 8 verified strict-watertight industrial-design `def` macros (`cbore_hole`, `heatset_boss`, `snap_hook`, `gusset`, `pip_hinge_leaf`, `living_hinge_cuts`, `d_shaft`, `oring_groove`) at zero base-schema tokens. |
| `person` | `person` | Poses, gestures and movement. |
| `limits` | `limits` | Limits on scripts and scenes. |

## Invariant metrics (`MeshInvariants`)

The requirements are for strict mode.

| Field | Observation key | Strict requirement |
| --- | --- | --- |
| `watertight` | `WT=ok` / `WT=BAD` | Check the boundary and non-manifold counts, vertex fans and winding. A closed edge loop alone does not guarantee a solid. |
| `non_manifold_edges` | `NM=0` | Must be `0`. |
| `boundary_edges` | `B=0` | Must be `0`. |
| `consistent_winding` | Included in `ok` | Opposite half-edge orientation across shared edges. |
| `nan_verts` | Included in `ok` | Must be `0` (all vertex coordinates finite). |
| `degenerate_faces` | Included in `ok` | Area below `1e-12` or fewer than 3 vertices. |
| `volume`, `surface_area` | `vol=...` | Positive volume; compactness `volume / surface_area^1.5 >= 1e-9` (`MIN_COMPACTNESS`). |
| `verts`, `faces`, `genus` | `V=`, `F=`, `g=` | Reported for every named part along with `bbox`, `size`, and `tags`. |

## Unit conversion table (`crates/alchemesh-geometry/src/units.rs`)

| Symbol | Accepted aliases (case-insensitive) | Meters per unit | 3MF `model/@unit` |
| --- | --- | --- | --- |
| `um` | `micron`, `microns`, `micrometer`, `micrometers`, `micrometre`, `micrometres` | `1e-6` | `micron` |
| `mm` | `millimeter`, `millimeters`, `millimetre`, `millimetres` | `1e-3` | `millimeter` |
| `cm` | `centimeter`, `centimeters`, `centimetre`, `centimetres` | `1e-2` | `centimeter` |
| `m` (default) | `meter`, `meters`, `metre`, `metres` | `1.0` | `meter` |
| `in` | `inch`, `inches` | `0.0254` | `inch` |
| `ft` | `foot`, `feet` | `0.3048` | `foot` |

## Export and import formats

Import and export support are tracked separately below for core Alchemesh (`alchemesh`, `alchemesh-mcp`, the npm package and `alchemesh-server`):

| Format | Extension | Import (core) | Export (core) | Unit handling | Axis / notes |
| --- | --- | --- | --- | --- | --- |
| Binary glTF 2.0 | `.glb` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Scaled to meters (`meters_per_unit()`) on export; converted back to scene unit on import | Y-up ↔ Z-up conversion, PBR material factors, optional `TEXCOORD_0` UVs generated via `unwrap()`; supports multi-node `--scene` / `scene: true`. See the round-trip matrix below. |
| JSON glTF 2.0 | `.gltf` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Scaled to meters (`meters_per_unit()`) on export; converted back to scene unit on import | Self-contained base64 data-URI export; imports embedded `data:` URIs and relative external `.bin`/image files with full multi-node hierarchy & PBR parity with `.glb`. |
| Wavefront OBJ | `.obj` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Raw model units (format has no unit field) | Z-up by default (`# up: Z` written on export; auto-detects `# up: Y` / `# up: Z`; pass `load("f.obj", yup=true)`, `inspect --yup`, or `convert --from-up y --to-up y` for Y-up OBJs from Blender/Maya/three.js). An OBJ of Blender or Maya without `# up:` is read as Z-up too, with a warning until the call says `yup=`. Polygons/triangles (`v`, `vt`, `vn`, `f`, `o`/`g` multi-part; writes corner normals `vn` honoring `smooth()`/`flat()` and optional `vt` UVs); supports multi-object `o <name>` `--scene` / `scene: true`. |
| Binary / ASCII STL | `.stl` | Yes (`load()`, `inspect`, `convert`) | Yes (binary default; `--ascii` supported) | Raw model units (format has no unit field) | Triangulated mesh; supports combined `--scene` / `scene: true`. |
| 3D Manufacturing Format | `.3mf` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Reads and declares `model/@unit` (defaults to mm on import per 3MF spec) | Pure-Rust OPC ZIP (Store + DEFLATE) reader/writer supporting multi-object builds, component transforms, and `<basematerials>`/`<colorgroup>` colors. Each part is written with the color that covers most of it, and a face with another color has its own, so a slicer can give each one a filament. A scene without colors writes none. `--laid-flat` puts every part on its best side for the bed of a printer. |
| Stanford PLY | `.ply` | Yes (`load()`, `inspect`, `convert`) | Yes (binary LE default; `--ascii` supported) | Raw model units (format has no unit field) | Imports ASCII, binary little-endian, and binary big-endian PLY with polygon faces and optional vertex/face colors; exports compact binary LE or ASCII PLY. |
| Geomview OFF | `.off` | Yes (`load()`, `inspect`, `convert`) | Yes (`OFF` / `COFF`) | Raw model units (format has no unit field) | Imports `OFF`, `COFF`, `NOFF`, `CNOFF`, and `4OFF` with polygon faces and optional vertex/face colors; exports `OFF` or `COFF`. |
| OpenUSD ASCII | `.usda` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Reads and writes `metersPerUnit` | Pure-Rust parser & writer supporting `upAxis`, nested `Xform` transforms (`xformOp:transform`, translate/rotate/orient/scale and pivots), multi-mesh scenes, and the variants that each prim selects. Writes `UsdPreviewSurface` PBR materials and reads `displayColor`. |
| Apple USDZ (AR / Quick Look) | `.usdz` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Reads and writes `metersPerUnit` via embedded `.usda` | Pure-Rust uncompressed Stored ZIP with Apple's 64-byte payload alignment (`0x1986` extra field); ready for iOS/macOS Quick Look & RealityKit. |
| Collada | `.dae` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Reads and writes `<asset><unit meter="..."/>` | Collada 1.4/1.5 pure-Rust XML reader/writer with `up_axis`, `<visual_scene>` node transforms, `<triangles>`/`<tristrips>`/`<trifans>`/`<polylist>`/`<polygons>` with holes, and material diffuse colors. |
| Additive Manufacturing Format | `.amf` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Reads and writes `unit="..."` | Imports both plain XML and ZIP-compressed `.amf` with multi-object volumes and `<material>`/`<color>` metadata. |
| X3D | `.x3d` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Raw model units (Y-up) | Pure-Rust XML reader/writer supporting nested `<Transform>`, `<IndexedFaceSet>`, and `<Material diffuseColor>`. |
| VRML 2.0 / VRML97 | `.wrl`, `.vrml` | Yes (`load()`, `inspect`, `convert`) | Yes (`--out`, `--scene`, `convert`) | Raw model units (Y-up) | Pure-Rust tokenizer/parser and writer supporting `Transform`, `Shape`, `IndexedFaceSet`, and `Appearance`/`Material`. |
| Autodesk FBX | `.fbx` | Yes (pure-Rust Binary v7100–v7700+ & ASCII) | Optional (`--out`, `--scene`, `convert`, via local Blender bridge) | Reads `UnitScaleFactor` (defaults to `cm`) | Pure-Rust binary (32-bit/64-bit offsets, zlib-compressed arrays) and ASCII FBX mesh importer with `Objects`/`Connections`/Model TRS hierarchy, `RotationOrder` and `PreRotation`; `.fbx` export uses local Blender (`BLENDER_BIN` or `blender` on `PATH`). |
| MagicaVoxel | `.vox` | Yes (`load()`, `inspect`, `convert`) | Yes (`convert` / `--voxel-res 4..=128`) | Voxel units (Z-up) | Pure-Rust RIFF `.vox` v150 importer (exposed-face watertight mesh + palette colors) and solid voxelizer exporter. |
| AutoCAD DXF (2D ↔ 3D) | `.dxf` | Yes (2D profiles via `--extrude`) | Yes (3D `3DFACE` or 2D `--section <z>`) | Reads `$INSUNITS`; raw model units without it, and on export | Imports 2D `LINE`, `LWPOLYLINE` (with bulge arcs), `POLYLINE`, `CIRCLE`, and `ARC` entities into watertight extruded solids with automatic hole nesting; exports 3D `3DFACE` meshes or 2D `LWPOLYLINE` laser/CNC cross-sections. |
| STEP AP214 | `.step`, `.stp` | Only with `alchemesh-cad` (`convert`, `import-step`) | Yes (`--out`, `--scene`, `convert`) | Declares model unit in header | Lifts analytic B-Rep surfaces (`PLANE`, `CYLINDRICAL_SURFACE`, `CONICAL_SURFACE`, `SPHERICAL_SURFACE`, `TOROIDAL_SURFACE`) with exact analytic edges where a part is made of them, and watertight planar facets elsewhere: see [What is exact in a STEP file](#what-is-exact-in-a-step-file); supports multi-solid `--scene` / `scene: true`. |
| SVG blueprint & 2D profiles | `.svg` | Yes (2D profiles via `--extrude`) | Yes (`--draw`, `alchemesh draw`, `--out`, `--scene`, or 2D `--section <z>`) | Reads the size of the page (`width="210mm"` with `viewBox`); raw model units without it. Dimensioned in model units on export | Imports 2D `<path>` (M/L/H/V/C/S/Q/T/A/Z), `<rect>`, `<circle>`, `<ellipse>`, `<polygon>`, `<polyline>`, `<line>`, also inside a `<g>` with a `transform`, with automatic hole nesting, or with each color in its place (`load(..., colors=true)`); exports 3-view orthographic blueprints or 2D `--section` cut paths. |
| PDF blueprint | `.pdf` | No | Yes (`--draw`, `--out`, `--scene`, `convert`) | Dimensioned in model units | The `.svg` blueprint on an A4 landscape page, as vectors. |
| PNG preview | `.png` | No | Yes (`--render`, `alchemesh render`, `convert`) | Scale-invariant framed view | Pure-Rust software rasterizer (4-view `quad` default; single views `front\|back\|right\|left\|top\|iso`); supports `--scene` / `scene: true`. Shows `metallic`, `roughness`, `emissive`, glass and the images of materials; see [Materials in a preview](#materials-in-a-preview). |
| Blender scene | `.blend` | Optional (`inspect` and `convert` via local Blender bridge; `load()` names the command to run first) | Yes (CLI & MCP via local Blender bridge) | Scaled to meters via `.glb` bridge | Invokes a local Blender executable (`BLENDER_BIN` or `blender` on `PATH`) to convert `.blend` ↔ `.glb` cleanly. |

### Color and glass

The following changes to OBJ, 3MF and USD came after 0.4.10.
In 0.4.10, a 3MF keeps one solid color per face, a USD keeps one per part, and an OBJ has none.
For glass in 0.4.10, use GLB.

A single OBJ file can carry color in the common `v x y z r g b` extension.
Alchemesh reads and writes these sRGB values from 0 to 1.
If each face has a single color and the part has at most 256 colors, Alchemesh makes one material per color.
A later `color()` or `mat()` replaces that paint.
If any face has a gradient or the part has more than 256 colors, the whole part uses one white material and keeps the colors at the corners.
A later paint then tints every face.
If any RGB value is missing, unreadable or outside 0 to 1, Alchemesh opens the shape without the colors and warns.
One value after the position is a weight.
Two values trigger the warning about incomplete RGB.
With four values after the position, Alchemesh reads the first three as RGB.
Programs that read only the standard OBJ fields ignore the color.
The writer keeps corners shared so the surface stays closed.
If two faces need different colors at a shared corner, OBJ leaves out the part's colors.
Use 3MF for solid colors on those faces and GLB for gradients.
This export writes no separate MTL file, so glass looks opaque.

Alchemesh writes one color and opacity per face in 3MF, including paint shared by all its corners.
The writer multiplies the material and corner colors in linear light and multiplies their opacities.
If the corners differ, the first corner supplies the color and opacity, and the export note names the part.
Alchemesh reads back the opacity it writes in a 3MF color group.
Other programs may treat that group as opaque.
USD uses the material on the most faces of each part and includes the paint at the first corner of the first such face.
USDA and USDZ store that color and opacity in both the preview material and the mesh.
The export note names parts that lose differences in color or opacity.
For glass with no explicit alpha, these files use the same opacity as the PNG preview.
Use GLB to keep light transmission.
OBJ, 3MF and USD leave out images.
OBJ and 3MF also lose metal, roughness and glow.
When you export a 3MF without an OBJ, the note mentions roughness only for parts that also lose metal or glow.
USD keeps one value for each of those properties per part and omits glow strength.
Without `--scene`, a scene that contains only copies becomes one part.
The CLI and MCP name the affected parts once per export.
The editor shows the same note when you download a 3MF.

### What is exact in a STEP file

A STEP file has exact surfaces where the shape is one of these: a plane, a cylinder, a cone, a sphere or a torus.
Everything else that is round comes out in flat facets, closed and as fine as the mesh.

| Exact | In facets |
| --- | --- |
| `box`, and `cyl`, `pipe`, `cone`, `sphere`, `torus`, `capsule` and `arc_tube` with 16 sides or more | The round ones with fewer sides, which are flat on purpose |
| `extrude2d(circle2d(...))`, and a `revolve` whose profile has straight lines | `text3d` with a `font`, `thread`, `gear`, `nurbs_surface`, and a `sweep` along a path |
| A union, a cut and `shell` of exact shapes | `smooth_add`, `subsurf` and `hull` |
| `bevel(..., segs=1)`, also on the rim of a cylinder | A round `bevel` on the rim of a cylinder, or on edges of a box that meet in a corner |
| A round `bevel` on edges that do not meet, such as `vertical` | The wall of a hole whose rim has a `bevel` |
| The same scale in all directions, or along the axis | A cylinder that is scaled more to one side, and other deformed shapes |
| | A mesh from a file |

The edge between two crossing cylinders is a curve that comes close to the exact one.

Only [`alchemesh-cad`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-cad/README.md) reads a STEP file. The main program, its MCP server and the editor do not.

### What an import leaves out

`load()`, `load_scene()`, `load_solid()`, `alchemesh inspect` and `alchemesh convert` give one warning with everything that the file has and the part does not, such as `DAE features not kept on import: cameras, images`.
The kinds are cameras, lights, images, animations, skeletons, vertex colors, UV coordinates, lines and points, shapes that the reader does not know, and, in formats that read one material for each part, the other materials.
In a `.dxf` they are also splines, ellipses, blocks, texts and contours that do not close.
An entity of a `.dxf`, an element of an `.svg` or a line of an `.obj` that the reader does not know is told by its own name, with how often it comes, such as `REGION (3)`.
A layer of a `.dxf` that is off or frozen comes in all the same, and so does an entity that is marked as hidden. The warning names the layer.
In an `.svg` they are also the stroke of filled shapes, dashes, texts, patterns, markers, animations and blend modes. A path or a polygon with a mistake in it is read up to the mistake.
A `clip-path` or a `mask` cuts the shape, the group or the `use` that names it, with its stroke, as a browser shows it. It can be an attribute, a `style` or a simple rule of the style sheet, and one can be inside another.
A mask is read when it has only opaque shapes in white and black, or in any color with `mask-type: alpha`. One with gray, transparency, a gradient, a pattern, an image, a text, a filter or dashes is not guessed: the shapes that it cuts come in whole, and a warning says why. The same happens with a clip that has a text, is in another file or is written in CSS, such as `circle()`.
A drawing whose clips and masks have too many parts to work out is refused.
A drawing inside another one is not cut at the edge of its place, and neither is a symbol. The warning about clips and masks tells when that shows.
A shape that `use` repeats is in each place where the drawing puts it. It is left out, with a warning, when it is in another file, repeats itself, or asks for more than 8 MB of copies. When a part with the copies would have more than 200,000 faces or cannot be made, the drawing comes in without them.
Shapes in `defs` or `symbol` that nothing repeats are not drawn. A file that has nothing else, such as a set of icons, keeps them all, and a warning says so.
What the drawing hides, with `display`, `visibility` or an opacity of 0, is left out. A style sheet is not read, so what only a class hides still comes in.
[With its colors](#a-drawing-with-colors), an `.svg` keeps the stroke of filled shapes and the simple rules of its style sheet, such as `.cls-1 { fill: red }`, and a gradient becomes its mean color.
A binary `.stl` loses the colors that some programs write in it. An `.off` keeps its colors, except those that are only the number of a palette.
In a `.usda` or `.usdz` they are also the variant sets for which the file selects no variant.
Normals are always computed again, without a warning.

A shape with a stroke and no fill can be ink or a line to cut along, and an `.svg` does not say which.
A stroke wider than 1.5% of the longer side of the drawing is ink: the part is what its width covers, with its ends and corners, as in an icon.
A thinner one is a cut line: the part is what it encloses, as in a `--section` that Alchemesh writes.
The warning says which of the two was used.
The size is that of the shapes, so another scale or `viewBox` changes nothing.

### A drawing with colors

`load("badge.svg", colors=true)` makes the part look like the drawing: each color is in its place, and a shape covers what is under it.
The part is one closed solid of a single thickness, with a material for each color and no walls between them.
Shapes can cross, touch or lie inside one another.
A half transparent color is mixed with what is under it, on white paper.

`colors=false` reads a shape inside another one as its hole, whatever their colors, as for a plate with holes to cut.
What two shapes that cross cover together counts once.

Without `colors=`, the drawing is read as with `colors=false`, so a script from an older version keeps its part.
If the drawing has more to show in its colors, a warning says so, and either value ends it.
Many drawings whose shapes cross or touch come in with their colors instead, and a warning says so.
The playground writes `colors=true` in the line of a new file when it applies.

### What survives a `.glb` import → export round trip

Alchemesh exports `.3mf` for slicers. To load the geometry back into Alchemesh at the same scale, also export `.glb`. GLB stores positions in metres with 32-bit floating-point precision. Set the same scene unit before reloading (for example, `units("mm")`) to recover the original dimensions within rounding error.

`load("asset.glb")` imports geometry and supported material properties. The table shows which attributes survive a round trip and which Alchemesh regenerates.

| glTF 2.0 data | Imported on `load()` | Exported on `.glb` write | Notes |
| --- | --- | --- | --- |
| Positions & triangles (`POSITION`, `indices`, modes `4`, `5` and `6`) | Yes | Yes, as mode `4` | Y-up converted to Z-up on import (legacy Z-up GLBs auto-detected; override with `yup=true\|false`), scaled between meters and `Scene.unit`, and vertices welded. |
| Node hierarchy, world transforms & `EXT_mesh_gpu_instancing` | Baked to world coordinates | Re-emitted per named part/instance | `load()` merges visual primitives into one part. `read_glb_parts()` splits them by visual node and skips `UCX_*` collision and `*_LOD1+` helper nodes. `load_scene()` keeps named ancestors as a `group()` path. A `--scene` export rebuilds those parents with identity transforms by default (see [group origins](#group-origins-in-scene-glbs)). Part names and generated instance names must be distinct. For example, a two-member `inst(..., name="peg")` reserves `peg_0` and `peg_1`. |
| PBR scalar/color factors (`name`, `baseColorFactor`, `metallicFactor`, `roughnessFactor`, `emissiveFactor`, `doubleSided`, `KHR_materials_emissive_strength`, `KHR_materials_transmission`, `KHR_materials_ior`) | Yes | Yes | Linear ↔ display sRGB conversion; `alpha < 1` exports `alphaMode: "BLEND"`. A material of a GLB keeps its own `alphaMode` and `alphaCutoff`, until a step of the script gives the part another material. |
| Base-colour and emissive images (`baseColorTexture`, `emissiveTexture`, their `images` and `samplers`) | Yes, as PNG/JPEG bytes when sampled through `TEXCOORD_0` | Yes, unchanged | Images are copied, never decoded or resized. An image sampled through another UV set, stored outside the GLB, or in another format is dropped, and so is an emissive image whose `KHR_texture_transform` differs from the base-colour image's. A material none of whose faces has UVs is written without its images; faces without UVs in a material that has some get box-projected UVs. |
| Label finish (after 0.4.10) | Yes, for an Alchemesh label with its original map and coordinates | Yes | The metallic-roughness image also controls transmission on glass. |
| Normal, other metallic-roughness and occlusion maps | Dropped | Not exported | `load()`, `import()`, `load_scene()` and `load_solid()` warn about discarded maps, images and extra UV sets on imported primitives. |
| UV coordinates (`TEXCOORD_0`) | Yes | Yes | Imported UVs are kept, with the `KHR_texture_transform` of the material's images applied to them; `\| unwrap(...)` generates analytic `{Plane, Cylinder, Cone, Sphere, Torus}` (exact polar paper-cone sectors, 6-chart gnomonic Cube-Sphere, 4-quadrant torus strips), structured `R × C` sweep/loft/sheet, and LSCM UVs with `0` inverted UV triangles. |
| Analytic B-Rep & quad topology (`extras.alchemesh_surfaces`, `alchemesh_tri_surfaces`, `quad_tris`) | Yes | Yes | Preserves analytic surface tags (including revolved `Sphere` and `Torus` arcs) and polygonal quad pairs across Alchemesh ↔ Hullyeah `.glb` handoffs. |
| Normals (`NORMAL`) & tangents (`TANGENT`) | Dropped | Recomputed on export | By default, angle-weighted normals smooth edges under 35 degrees. Use `\| smooth(angle)` or `\| flat()` on a part. A standalone `smooth(...)` or `flat()` sets the scene default. Primitives with UVs get tangents, including those with imported UVs. Use `\| unwrap(...)` or `\| tangents(...)` to generate them. |
| Vertex colors (`COLOR_0`) | Yes | Yes, for parts that have them | `\| vcolor(...)` paints per-corner colors. Moving, rotating, scaling, `smooth()`, `mirror()`, `decimate()`, `bisect()` and booleans (`add`, `cut`, `intersect`) preserve them. Booleans and `bisect()` interpolate colors on split faces. Faces from an unpainted part keep their material color. |
| Cameras & lights (`cameras`, `KHR_lights_punctual`) | Dropped, with a warning | Yes, those of the script | `camera(...)`, `light(...)` and `sun(...)` write them. |
| Animations of nodes (`animations`) | With `load(..., clip="Walk")`. Without it, dropped, with a warning that names the clips | Yes, one for the scene, and then every clip of the files that it loads with `clip=` | [`animate(...)`](../how-to/animate-a-scene.md) moves parts, copies, joints and cameras. |
| Skeletons, skin weights (`JOINTS_0`/`WEIGHTS_0`) and morph targets | With [`clip=`](../how-to/animate-a-scene.md#bring-in-a-file-that-already-moves). Without it, dropped, with a warning | Yes, as the file has them | A file without clips keeps none of this yet. |
| Lines and points | Dropped, with a warning | Only those of a file with `clip=` | Handled downstream in Blender for now. The [roadmap](https://github.com/tupizz/alchemesh/blob/main/ROADMAP.md#where-this-is-going) has them. |

A part has at most 4,000,000 faces, and so has what `inst()` copies and what a file brings.
A face is a triangle or a polygon, and a file such as STL or GLB counts its triangles.
A cube divided 9 times has 1,572,864 faces, and 3,145,728 when it comes back from an STL.
All parts of a scene together have at most 8,000,000, where a part that `inst()` copies counts once and a face with its own colours or a place in an image counts twice.
A script that asks for more stops with an error that names the limit, and the scene of before stays.
`subsurf` divides at most 4 times in a call. Repeat it for more: `| subsurf(4) | subsurf(4) | subsurf(1)` divides 9 times.
In an MCP session, the scene, its checkpoints and the steps that `undo` can take back have at most 13,000,000 together.
The oldest steps make room for a new part, and the answer of `undo` says so. The last change of a scene with more than 6,500,000 faces can then not be undone, because both scenes do not fit.
A checkpoint is never forgotten: the scene that has no room beside it is refused.
With these limits full, the web module takes up to 3.3 GB of the 4 GB that it can have.
That module is also in the npm programs and in the online editor. It writes a scene of more than 4,000,000 faces only as a GLB, because the other formats need more memory for each face.
Strict mode looks for faces that cross in a part of any size. Above 200,000 faces it compares up to 64 pairs for each triangle, and refuses a part that needs more.
`ALCHEMESH_MAX_FACES` and `--max-faces` change the limit on your computer.
`alchemesh-server` and `https://mcp.alchemesh.dev` stop at 200,000.
In the online editor a click chooses a side of a part of up to 400,000 triangles, and all of a larger one.

A file has at most 200 MB, 4,096 mesh instances and 16,384 node visits.
What comes out of a compressed one, such as a `.3mf` or an `.fbx`, has at most 400 MB.
`ALCHEMESH_MAX_IMPORT_BYTES` and `--max-import-bytes` change the first number, and the second one is always twice as much.
`alchemesh-server` and the online editor stop at 32 MB.

Each evaluation of Alchemesh-Pipe has a work budget of 80,000,000 units.
A value that is calculated costs 1, and so does each list item that is made or copied.
A mesh costs 3 for each face, 4 for each vertex and 40 for itself.
An operation pays for what goes in or for what comes out, whichever is more, and a line that a call adds to the answer, such as a `section()` report, costs 1,000.
A mesh that goes in or out of a function of the script (`def`) costs only the 40: it is the same mesh, and the operations in the function count what they read and make.
Loops, macro calls, joined lists, `scatter()` and `fn=` formulas share this budget and have no limit of their own: 20,000 grass blades that each have their own turn and size need about 1,000,000 units.
The count does not depend on the computer, so a script that fits runs everywhere.

The default statement limit is 4,096 (1,024 on the server). Macro calls can nest 16 deep. The parser allows 128 levels, or about 63 nested brackets or calls.

A primitive accepts up to 512 placements in `at=[...]`. Boolean batches allow 512 placed tools per call. For example, split a two-tool cut into calls with at most 256 placements each.

### Materials in a preview

A preview starts with a bright ceiling, a dark floor and two studio lights that follow the camera.
After 0.4.10, point lights and spotlights in the script can dim the studio and light the part.
It shows what the material says, so brass, chrome, plastic and clay look different.

| In the material | In the picture |
| --- | --- |
| `metallic`, `roughness` | A metal gives its own colour to what it reflects. A plastic reflects white. A rough surface spreads the reflection. |
| `emissive`, `emissive_strength` | The part shows this light on its dark side too. It does not light other parts. |
| `transmission`, `ior` | What is behind the glass stays visible, and so do the reflections on it. Light does not bend. |
| `texture`, `emissive_texture` | The image, from a PNG or a JPEG, where the texture coordinates put it. |

An image needs texture coordinates, in the preview and in the `.glb`. Without them it shows nowhere, and the script leaves a warning.
`box_uv(size=0.9)` makes each image 0.9 wide and 0.9 high in the unit of the script, starts at the lower left corner of each side of the part, and repeats it from there.
Use `box_uv(size=(3.6, 2.7))` for an image that is not a square.
`box_uv(rect=(0, 0, 1, 1), faces="front")` puts one whole image on one face and leaves the coordinates of the others.
Give the next `mat` the same `faces`.
Put `brick.png` and `label.png` in the working directory before running this example.

```
wall = box(3.6, 0.12, 2.7) | box_uv(size=0.9) | mat("brick", texture="brick.png", roughness=0.9)
jar = box(60, 60, 90) | box_uv(rect=(0, 0, 1, 1), faces="front") | mat("label", texture="label.png", faces="front")
```

After 0.4.10, a label can also sit on glass.

```alchemesh
jar = box(60, 60, 90) | mat("glass") | box_uv(rect=(0, 0, 1, 1), faces="front") | mat(label="label.png", faces="front")
```

Use `mat(label="logo.png")` to put a logo on the finish each face already has.
On a solid part the clear pixels show the paint or the built-in pattern, which repeats with the logo.
On polished metal, opaque ink looks like paint with a roughness of about 0.5.
On glass, opaque ink blocks the light and clear pixels keep the glass color and transmission.
A partly transparent edge mixes the ink and the finish underneath.
If the face already has a photo from `texture="photo.jpg"`, the label replaces it and the script warns you.
Combine the two images first to see the photo through the gaps.
On translucent paint the PNG keeps its transparency.
In this step `color=(r,g,b)` changes the paint under the ink.
Set the other material properties in the preceding step.

The image stays where it is when `cut`, `add`, `intersect` or `bisect` changes the part. The new faces of a cut show it as large as the faces around them do, in the preview and in the `.glb`. The script only leaves a warning when the image looks different there, as after `unwrap`, which gives each face a piece of its own. A `box_uv` after the cut puts it where you want it.
`box_uv(scale=)` counts from the origin of the world and not from the part, so an image can start in the middle of it.
An image that cannot be read is magenta.
Lights that a script adds with `light()` are in the `.glb`.
The `intensity` of `light("point")` and `light("spot")` is in candela, and the one of `sun()` in lux, whatever the unit of the script.
In the playground, a script with `light("point")` or `light("spot")` and no `sun()` is shown at dusk: the room is darker, and the lamps light the parts and the floor.
This is also true of a project that was saved before.
Write `sun()` to get the light of the day back.
The playground shows the eight brightest lamps, and the three brightest cast shadows.
Light goes through parts that are `emissive`, such as a bulb or a lampshade.
A black part is hard to see at dusk away from the lamps. The Wireframe and Solid views stay bright.
In 0.4.10 the PNG uses the studio lights.
After 0.4.10, shaded PNG previews, including `--camera` and turntables, use up to eight lamps with the same strength and studio share as the playground.
A lamp with zero intensity has no effect.
A script with `sun()` keeps the full studio light and turns off the lamps, whatever the position of the sun.
Lamps in the PNG cast no shadows, so light can pass through walls.
The `section`, `wire` and `scale` modes always use the full studio.

### Blender interoperability and companion boundaries

Alchemesh focuses on fast headless procedural solid/mesh modeling, strict-by-default manifold booleans, CAD/slicer exports, engineering blueprints, and lightweight studio previews:

- **Use Alchemesh** to construct parametric geometry, run CSG booleans/bevels/shells, verify watertightness and clearances, and export `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.svg`, `.png`, or hand-off `.blend` files.
- **Hand off to Blender or companion tools** for opening/editing existing `.blend` scenes, rigging and skinning of your own characters, organic sculpting, image texture painting / map baking, and final path-traced rendering. See [`ROADMAP.md`](https://github.com/tupizz/alchemesh/blob/main/ROADMAP.md#where-this-is-going) for what Alchemesh will do itself, and the [Goal Planner guide](https://github.com/tupizz/alchemesh/blob/main/examples/goal-planner/README.md) for multi-engine pipelines (`Hullyeah` for mesh conditioning/colliders, `BoneDry` for rigging/animation, `Jolteon` for lighting/rendering).
