# How to work with units and process existing meshes

Use the [command line](../tutorials/first-part.md#prerequisites) to set the unit of a model or clean up a mesh.

## Declare model units inside your script (portable across all surfaces)

The default unit is the meter.
Start with `units("mm")` for millimeters, or choose `m`, `cm`, `um`, `in` or `ft`.
Save this as `enclosure.alchemesh`.

```text
units("mm")
enclosure = box(100, 60, 25, z0=0)
  | bevel(vertical, 4)
  | shell(2.4, open_top=true)
```

You can also set the starting unit from outside the script via `--unit` on both CLIs (native and npm), `{ unit: "mm" }` in the JS/TS API, or `"unit": "mm"` in `alchemesh-server` (`POST /v1/eval`):

```bash
alchemesh eval --unit mm --out enclosure.3mf enclosure.alchemesh          # native build
npx -y alchemesh eval --unit mm --out enclosure.3mf enclosure.alchemesh
```

## Verify how each exporter handles your declared unit

- `.3mf`: embeds `model/@unit` (`millimeter`, `meter`, `centimeter`, `micron`, `inch`, or `foot`) so slicers open the part at true physical scale.
- `.step`: declares the model length unit inside the STEP AP214 header.
- `.glb`: automatically scales vertex positions by `unit.meters_per_unit()` because the glTF 2.0 specification requires meters (and converts Z-up to glTF Y-up).
- `.svg`: labels orthographic dimension callouts, size, and volume with your declared unit symbol (`mm`, `in`, `m`, etc.).
- `.stl` and `.obj`: have no standard unit metadata field and are written in raw model units.

## Lay the parts flat for a 3D printer

Save this upright sign as `sign.alchemesh`.

```text
units("mm")
board = box(80, 4, 30, z0=0) | mat("oak")
sign = text3d("A", 20, 2) | rot(90, 0, 0) | move(0, -2, 15) | color(1, 0, 0)
```

The `--laid-flat` option puts both parts on the bed, with their names and colors.

```bash
alchemesh eval --laid-flat --out sign.3mf --render bed.png sign.alchemesh
```

In JavaScript it is `session.laidFlat()`, and in the online editor it is "3D printing, laid flat" in the Download menu.
Without that word the file has the parts where the script puts them, as before.

**The rule:** each part lies on the side that puts the most of it on the bed and leaves the least of it in the air, and low before high.
When two sides are as good, the part stays as it is, or lies on its back: a letter shows its face.

- **A part that somebody turned** lies flat all the same. A letter from a sign on a wall lands where you can read it, and a board that stands askew is straightened.
- **A part without a flat side:** a ball is as good on every side, so it keeps its turn and comes down to the bed. A ring or an egg goes down on its low side.
- **A part of loose pieces**, such as a word, stays one part. Its pieces keep their places, so one of them can still hang in the air when they are at different heights.
- **A part larger than a common bed** is laid flat whole, and a note has its name: `NOTE: beam is larger than a common bed (220 x 220 mm)`. `--json` has it in `warnings`.

The parts lie in rows, 5 mm from each other, in the smallest square that rows make.
When that square is larger than your bed, let your slicer share the parts out over more plates: each one lies on its best side already.
The rule looks at the shape alone. It does not know the direction in which a part has to be strong.

## Import, normalize, and decimate an existing mesh

Save the script below as `cleanup.alchemesh` next to a small, closed mesh called `scan.obj`.
The voxel size is in model units.
To try it with a sample file, run this first.

```bash
echo 'block = box(1, 1, 1)' | alchemesh eval --out scan.obj -
```

```text
part = load("scan.obj")
  | remesh(voxel_size=0.05)
  | decimate(ratio=0.5)
  | smooth(angle=35, weighted=true)
  | align_z0(0)
```

Evaluate and export with the CLI:

```bash
alchemesh eval --strict --out clean.glb --render preview.png cleanup.alchemesh
```

### Load a file at its real size

`load()` reads the unit that the file declares and converts it to the unit of your script.
This holds for `.glb`, `.gltf`, `.3mf`, `.usda`, `.usdz`, `.dae`, `.amf` and `.fbx`, and for a `.dxf` or `.svg` that declares its unit.
A 40 mm part loads as `40` after `units("mm")` and as `0.04` in a script in metres.

A `.dxf` declares it in `$INSUNITS`.
An `.svg` declares it in the `width` or `height` of the page, such as `width="210mm"`, and its `viewBox` says how many units of the drawing fit in that size.
`load()` makes a drawing 1 thick in the unit that the file declares: 1 mm for a page in millimetres, 1 inch for one in inches, points or picas.

`.obj`, `.stl`, `.ply`, `.off`, `.x3d`, `.wrl` and `.vox` are read in the unit of your script.
So is a `.dxf` without a unit, and an `.svg` whose page has no size or has it in pixels or percent.

`alchemesh-fem check` follows the same rule and works in millimetres, so a file without a unit is read in millimetres. It exits with code 3 when the part does not pass.
Its report gives the size of the part in `size_mm`.

Versions up to 0.4.7 ignored the unit of `.usda`, `.usdz`, `.dae`, `.amf` and `.fbx`.
If a script corrected that by hand, remove the correction:

```text
units("mm")
part = load("part.usda") | scale(1000)   # before: a file in metres came in 1000 times too small
part = load("part.usda")                 # now
```

Versions up to 0.4.7 ignored the unit of `.dxf` and `.svg`, and the same applies to them.
For a drawing with a wrong unit, pass the right one to `alchemesh convert --from-unit`.

### Load a file that has the other axis up

`load(..., yup=)`, `inspect --yup` and `"yup"` in `POST /v1/process` say which axis points up in the file, as `convert --from-up` does.
They win over what the file declares, in every format.

```text
part = load("part.stl", yup=true)     # the file is Y-up: turn it to Z-up
part = load("part.usda", yup=false)   # the file is Z-up, whatever it declares
```

An `.obj` does not say its axis.
Blender and Maya usually write it with Y up, so `load()`, `inspect` and `convert` warn about a file of theirs that they read as Z-up.
Nothing is turned until you say so: `yup=true` stands the part up, and `yup=false` keeps it and ends the warning.
The playground writes `yup=true` in the line of a new file from these programs.

Versions up to 0.4.7 ignored `yup=` in `.stl`, `.3mf`, `.ply`, `.off`, `.usda`, `.usdz`, `.dae`, `.amf`, `.fbx`, `.vox`, `.dxf` and `.svg`.
If a script passes it for one of these formats and also turns the part by hand, remove one of the two.

### Operator checklist for dirty or high-poly meshes

- **Give an open sheet or shell real wall thickness**: run `solidify(0.1)` to turn an open surface into a closed solid (`WT=ok NM=0 B=0`).
- **Heal open holes or multi-shell scans with interior volume**: run `remesh(voxel_size=0.08)` (pure-Rust Surface Nets voxel remesh) to produce a watertight solid before downstream booleans. Zero-thickness flat sheets need `solidify(t)` first.
- **Cut a flat base or split a closed model in half**: run `bisect(normal=(0, 0, 1), offset=0.0, clear_inner=false)` to slice a solid with a watertight planar cap. If an existing opening survives the cut, the clipped mesh stays uncapped. Use `--no-strict` to inspect open surfaces.
- **Reduce triangle count for real-time engines**: run `decimate(ratio=0.5)` or `decimate(faces=2000)` (Link-Condition QEM reduction that preserves `WT=ok NM=0`).
- **Generate clean UVs and shading normals**: run `unwrap(angle=45, margin=0.01)` followed by `smooth(angle=35, weighted=true)`.

## Twist a thin wall

This vase starts with a 1.2 mm wall.
The twist turns each horizontal slice a little more than the one below.
With only three intervals along the height, the faces cross and strict mode rejects the part.
Increase `subdivs` to reduce the angle between successive slices.

```text
units("mm")
height = 110
wall = 1.2
vase = cyl(32, height, segs=8, z0=0)
  | shell(wall, open_top=true)
  | deform("twist", axis=z, angle=50, subdivs=12)
```

Save this as `vase.alchemesh` and run `alchemesh eval vase.alchemesh --out vase.3mf`.
The twist can change the wall thickness.
Check the thinnest part in your slicer before printing.

## Strict mode and open-mesh limits

The CLI defaults to `--strict`, which rejects open meshes (boundary edges `B > 0`), non-manifold edges, inverted winding, or self-intersections with exit code `3` and rolls back the scene. Passing `--no-strict` relaxes that gate so you can inspect, transform, or export open meshes, while solid modeling operations still expect closed, consistently wound operands.

Create a tiny open-top cube (`open_box.obj`, 5 quad faces with 4 open boundary edges at `z = 1`):

```text
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 0 0 1
v 1 0 1
v 1 1 1
v 0 1 1
f 1 4 3 2
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
```

Evaluating under default `--strict` fails with exit code `3`:

```bash
printf 'cup = load("open_box.obj")\n' | alchemesh eval --strict -
# ERR: line 1: invariant violation on 'cup': non-manifold result (WT=false, CW=true, NM=0, NMV=0, B=4, NaN=0); at (0.500, 0.500, 1.000) [4 bad edges, coplanar at z=1.000]. The imported surface is open. Use | repair() to cap holes or | solidify(t) to give it thickness (auto-rolled back)
# exit code: 3
```

Evaluating with `--no-strict` exits `0`, prints the open-mesh warning, and still writes `.glb`/`.obj`/`.stl`/`.png`/`.svg` outputs:

```bash
printf 'cup = load("open_box.obj")\n' | alchemesh eval --no-strict --out open_box.glb --render open_box.png -
# OK [0.77ms] parts=1
# - cup: V=8 F=5 WT=BAD NM=0 B=4 g=0 vol=0.833 bbox=[0.00,0.00,0.00]..[1.00,1.00,1.00] size=[1.00,1.00,1.00]
#   tags: imported(5)
# diff: +cup (vol=0.833)
# WARN: part 'cup' invalid solid (WT=false CW=true NM=0 B=4 vol=8.333e-1) at (0.500, 0.500, 1.000) [4 bad edges, coplanar at z=1.000]. The imported surface is open. Use | repair() to cap holes or | solidify(t) to give it thickness
# exit code: 0
```

In the part summary, `B` counts open edges and `NM` counts non-manifold edges.
If you see `WT=BAD NM=0 B=0`, check the next fields. `NMV` counts non-manifold vertices,
`CW=BAD` flags inconsistent face winding, and `NaN` counts vertices with non-finite coordinates.
These extra fields appear only when the corresponding check fails.

If you want to continue in `--strict` mode, close the open shell inside the same pipeline before assigning it:

```bash
printf 'cup = load("open_box.obj") | solidify(0.1)\n' | alchemesh eval --strict -
# OK [1.80ms] parts=1
# - cup: V=16 F=14 WT=ok NM=0 B=0 g=0 vol=0.424 ...
```

| Workflow step | Open mesh (`B > 0`) | Requirement / notes |
| --- | --- | --- |
| `alchemesh inspect file.obj\|stl\|glb` | Supported | For the open box above, both CLIs exit `0` with `WT=BAD` and `B=4`. The native CLI also lists planar features. A `.glb` with several visual nodes is welded node by node and gets one line per visual node (`parts` in `--json`), so parts that only touch are not reported as one non-manifold mesh. |
| `load(...)` with `--no-strict` | Supported | Loads the mesh, logs `WARN: ... invalid solid`, and allows transforms (`move`, `rot`, `scale`, `align`), `mat`/`smooth`/`unwrap`, and `.glb`/`.obj`/`.stl`/`.png`/`.svg` export. |
| `load(...) \| solidify(t)` or `\| remesh(voxel_size=...)` | Supported (heals into a solid) | Produces a closed `WT=ok NM=0 B=0` solid that passes `--strict` (`remesh` requires enclosed 3D volume; use `solidify` on flat sheets). |
| Default `alchemesh eval --strict` | Rejected (exit `3`) | Enforces `WT=ok NM=0 B=0`, consistent winding, positive volume, and no self-intersections. |
| Booleans (`add`, `cut`, `intersect`), `shell`, `bevel` | Requires closed solid | Inside/outside classification assumes watertight, consistently wound solids; under `--no-strict` open operands produce unclosed boundaries (`WT=BAD`). |
| `bisect` capping | Closed retained loop required | Caps cleanly only where the cut plane intersects closed loops; slicing across open borders leaves open edges. |
| Watertight CAD / slicer export (`.step`, `.3mf`) | Closed solid recommended | `--no-strict` writes raw faces, but downstream CAD kernels and 3D-printing slicers expect closed `WT=ok` solids. |

## Normalize assets over HTTP without writing a script

If you run `alchemesh-server`, use `POST /v1/process` to perform Y-up to Z-up conversion (`"yup": true`), uniform or per-axis scaling (`"scale": 0.001` or `"scale": [sx, sy, sz]`), resting on `z = 0` (`"center_z0": true`), and QEM decimation (`"decimate"` and/or `"target_faces"`) in a single request. See [How to deploy Alchemesh](deploy-http-server.md).

## Related references

- [Reference: Language, units, and formats](../reference/language-and-formats.md)
- [Reference: CLI](../reference/cli.md)
