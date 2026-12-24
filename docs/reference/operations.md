# Operations of Alchemesh-Pipe

Every operation, with every spelling and keyword that the program accepts.
This page is written from the table in `crates/alchemesh-lang/src/operations.rs`, and a test compares the two, so change the table and not this page.

A **function** starts a value: `p = box(1, 1, 1)`.
A **step** changes the value on its left: `p | move(0, 0, 1)`. Every step also works as a function that takes the value first: `move(p, 0, 0, 1)`.
The first name of a row is the one we teach. The others do the same.
None of these names can be used for a `def`.

In the last column, a slash joins the names that set one value, such as `r`/`radius`, so a call takes only one of them.
A value also goes in only once, by position or by name.
Two names of `thread` set the value in another way: `major` and `minor` are diameters, and `length` gives the number of turns.

[Language, units, and formats](language-and-formats.md) explains the core operations with examples.

## Core operations, shown by `alchemesh spec`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `box` | function |  | `sx`/`x`/`w`/`width`, `sy`/`y`/`d`/`depth`, `sz`/`z`/`h`/`height`, `rot`/`rotate`, `at`/`center`, `z0` |
| `cyl`, `cylinder`, `prism` | function |  | `r`/`radius`, `h`/`height`/`len`/`length`, `segs`/`segments`/`sides`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `cone`, `frustum` | function |  | `r0`/`r_bot`/`r_bottom`, `r1`/`r_top`, `h`/`height`, `segs`/`segments`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `pipe`, `hollow_cyl` | function |  | `r_out`/`ro`/`outer`/`r`, `r_in`/`ri`/`inner`, `h`/`height`/`len`/`length`, `segs`/`segments`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `sphere` | function |  | `r`/`radius`, `segs`/`segments`, `rings`, `rot`/`rotate`, `at`/`center`, `z0` |
| `icosphere` | function |  | `r`/`radius`, `subdiv`/`subdivisions`/`level`/`levels`, `rot`/`rotate`, `at`/`center`, `z0` |
| `torus` | function |  | `R`/`major`, `r`/`minor`, `segs`/`segments`, `rings`, `rot`/`rotate`, `at`/`center`, `z0` |
| `revolve` | function |  | `profile`/`points`/`pts`, `segs`/`segments`, `rot`/`rotate`, `at`/`center`, `z0` |
| `arc_tube` | function |  | `center`/`at`, `rx`/`r_x`, `rz`/`r_z`, `start`/`start_deg`/`a0`, `end`/`end_deg`/`a1`, `r`/`tube_r`/`radius`, `segs`/`segments`/`arc_segs`, `rot`/`rotate`, `z0` |
| `tube` | function |  | `points`/`pts`, `r`/`radius`, `segs`/`segments`, `closed`, `scale_end`/`taper`, `scales`, `cap`, `rot`/`rotate`, `at`/`center`, `z0` |
| `extrude2d` | function or step |  | function: `points`/`pts`, `z0`, `z1`, `holes`, `rot`/`rotate`, `at`/`center`<br>step: `z0`, `z1`, `holes`, `rot`/`rotate`, `at`/`center` |
| `loft` | function |  | `sections`/`profiles`, `segs`/`segments`, `thickness`/`t`/`wall`, `align`, `exact`, `interp`/`interpolation`, `steps`/`subdivs`, `rot`/`rotate`, `at`/`center`, `z0` |
| `sheet` | function |  | `rows`/`grid`/`points`/`pts`, `thickness`/`t`/`wall`, `wrap_u`/`closed`, `open`, `rot`/`rotate`, `at`/`center`, `z0` |
| `thread`, `helix` | function |  | `r_minor`/`r_min`/`r_in`/`r0`/`r`/`minor`, `r_major`/`r_maj`/`r_out`/`r1`/`major`, `pitch`/`p`, `turns`/`n`/`length`/`h`/`height`, `segs`/`segments`, `rot`/`rotate`, `at`/`center`, `z0` |
| `text3d`, `text` | function |  | `text`, `size`/`h`/`height`, `depth`/`d`/`t`, `font`/`fontfile`, `rot`/`rotate`, `at`/`center`, `z0` |
| `gear` | function |  | `teeth`/`z`/`n`, `module`/`m`, `h`/`height`, `pressure_angle`/`pa`, `bore`/`bore_r`, `helix`/`helix_angle`, `helix_steps`/`steps`, `internal`, `rim`/`rim_thickness`, `rot`/`rotate`, `at`/`center`, `z0` |
| `add`, `union` | step |  | `other`, `at`, `rot`/`rotate` |
| `cut`, `sub`, `diff` | step |  | `other`, `at`, `rot`/`rotate` |
| `intersect` | step |  | `other`, `at`, `rot`/`rotate` |
| `bevel` | step |  | `edges`/`select`, `w`/`width`/`r`/`radius`, `segs`/`segments`, `shape` |
| `shell` | step |  | `t`/`thickness`/`wall`, `open_top` |
| `extrude` | step |  | `faces`, `dist`/`d` |
| `inset` | step |  | `faces`, `amt`/`amount`, `depth` |
| `subsurf`, `subdiv` | step |  | `levels`/`level`/`n`, `crease` |
| `mirror` | step |  | `axis`, `union` |
| `array`, `pattern_linear` | step |  | `count`/`n`, `step`, `union` |
| `radial`, `pattern_radial` | step |  | `count`/`n`, `r`/`radius`, `axis`, `union` |
| `move`, `translate` | step |  |  |
| `rot`, `rotate` | step |  |  |
| `scale` | step |  |  |
| `align` | step |  | `axis`, `mode`, `val`/`to` |
| `align_z0` | step |  |  |
| `on`, `place_on` | step |  | `base`, `gap` |
| `mat`, `material` | step |  | `name`, `color`, `metallic`/`m`, `roughness`/`r`, `alpha`/`opacity`/`a`, `emissive`, `emissive_strength`, `transmission`, `ior`, `double_sided`, `texture`/`map`/`base_color_texture`, `emissive_texture`/`emissive_map`, `faces`/`tag` |
| `color` | step |  | `alpha`/`opacity`/`a`, `faces`/`tag` |
| `smooth` | function or step |  | function: `angle`, `weighted`<br>step: `angle`, `weighted` |
| `flat` | function or step |  | function: <br>step:  |
| `between` | function |  | `a`, `b` |
| `group` | function or step | `group("parent/child") or group("parent/child", ["a", "b"])` | function: `path`/`name`, `parts`/`children`, `pivot`<br>step: `path`/`name`, `pivot` |
| `inst`, `instance` | function | `inst(proto, at=[(x,y,z),...], rot=[(rx,ry,rz),...], scale=, group=, name=)` | `part`/`mesh`/`proto`, `at`/`pos`, `rot`/`rotate`, `scale`, `group`/`parent`, `name` |
| `units`, `unit` | function |  | `name`/`unit` |
| `del`, `remove` | function |  | `name`/`tag` |
| `features`, `facts` | function |  | `part`/`p` |
| `section` | function |  | `part`/`p`, `z` |
| `clearance` | function |  | `a`, `b`, `analytic` |
| `range` | function |  |  |

## `alchemesh spec --topic deform`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `smooth_add`, `sadd` | function or step | `smooth_add(other, r, voxel_size=0.0, at=)` | function: `a`, `b`/`other`, `r`/`radius`/`k`, `voxel_size`/`size`<br>step: `other`/`b`, `r`/`radius`/`k`, `voxel_size`/`size`, `at` |
| `smooth_cut`, `scut` | function or step | `smooth_cut(other, r, voxel_size=0.0, at=)` | function: `a`, `b`/`other`, `r`/`radius`/`k`, `voxel_size`/`size`<br>step: `other`/`b`, `r`/`radius`/`k`, `voxel_size`/`size`, `at` |
| `smooth_intersect`, `sintersect` | function or step | `smooth_intersect(other, r, voxel_size=0.0, at=)` | function: `a`, `b`/`other`, `r`/`radius`/`k`, `voxel_size`/`size`<br>step: `other`/`b`, `r`/`radius`/`k`, `voxel_size`/`size`, `at` |
| `hull` | function or step | `hull(a, b, ...)` | function: `parts`/`points`/`pts`, `rot`/`rotate`, `at`/`center`, `z0`<br>step:  |
| `offset` | function or step | `offset(d)` | function: `mesh`/`part`, `d`/`dist`/`distance`/`offset`<br>step: `d`/`dist`/`distance`/`offset` |
| `solidify` | step | `solidify(t, offset=-1.0, open_top=false)` | `t`/`thickness`, `offset`, `open_top` |
| `deform` | step | `deform("bend"\|"twist"\|"taper", axis=x\|y\|z, angle=45, factor=0.5, subdivs=0) \| deform("curve", path=[(x,y,z),...], axis=x\|y\|z) \| deform("lattice", corners=[8 pts]) \| deform("noise", amount=0.2, scale=1.0, octaves=4, seed=0)` | `mode`, `axis`, `path`, `corners`, `angle`, `factor`, `subdivs`, `amount`/`amp`, `scale`, `octaves`, `seed` |
| `imprint` | step | `imprint([(x,y),...], faces=top, tag="name", closed=)` | `curves`/`curve`/`profile`/`text`, `faces`, `tag`, `closed` |
| `grid_on` | step | `grid_on(front, du=, dv=, w=0.05, d=0.1)` | `faces`/`face`/`sel`/`tag`, `du`/`u`, `dv`/`v`, `w`/`width`, `d`/`depth`/`t`/`thickness`, `origin`/`at`, `offset` |
| `noise` | function | `noise(x, y=0, z=0, seed=0)` | `x`, `y`, `z`, `seed` |
| `scatter` | function | `scatter(part, count, seed=0, faces=)` | `part`/`mesh`/`p`, `count`/`n`, `seed`, `faces`/`tag` |

## `alchemesh spec --topic curves`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `ellipsoid` | function | `ellipsoid(rx, ry=rx, rz=ry, segs=32)` | `rx`, `ry`, `rz`, `segs`/`segments`, `rings`, `rot`/`rotate`, `at`/`center`, `z0` |
| `capsule` | function | `capsule(r, h=1, segs=32, axis=z)` | `r`/`radius`, `h`/`height`/`len`/`length`, `segs`/`segments`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `nurbs_surface` | function | `nurbs_surface([[(x,y,z),...],...], degree_u=2, degree_v=2, thickness=0.05, wrap_u=false)` | `grid`/`points`/`pts`/`ctrl`, `degree_u`/`deg_u`, `degree_v`/`deg_v`, `tol`/`tolerance`, `thickness`/`t`/`wall`, `wrap_u`/`closed`, `weights`, `rot`/`rotate`, `at`/`center`, `z0` |
| `facets` | function | `facets([(x,y,z),...], [[i,j,k,...],...], thickness=)` | `points`/`pts`/`verts`, `faces`, `thickness`/`t`/`wall`, `offset`, `tags`, `rot`/`rotate`, `at`/`center`, `z0` |
| `sweep` | function | `sweep(profile2d, path3d, scale_end=1.0, scales=, cap="flat"\|"round"\|"round_tip", twist=0.0, closed=false, up=)` | `profile`, `path`, `closed`, `scale_end`/`taper`, `scales`, `cap`, `twist`/`twist_deg`, `up`, `rot`/`rotate`, `at`/`center`, `z0` |
| `bevel_gear` | function | `bevel_gear(teeth, m=1, cone=45, face_width=, bore=0)` | `teeth`/`z`/`n`, `module`/`m`, `cone`/`cone_angle`, `face_width`/`fw`/`w`, `pressure_angle`/`pa`, `bore`/`bore_r`, `rot`/`rotate`, `at`/`center`, `z0` |
| `worm` | function | `worm(m=1, starts=1, length=20*m, pitch_radius=)` | `module`/`m`, `starts`, `length`/`len`/`l`/`h`, `pitch_radius`/`rp`/`r`, `rot`/`rotate`, `at`/`center`, `z0` |
| `heightfield` | function | `heightfield([[z,...],...] or "file.asc", cell=1, base=0, z_scale=1)` | `source`/`path`/`file`/`grid`/`heights`, `cell`, `base`/`base_z`, `z_scale`/`scale_z`, `cell_x`, `cell_y`, `rot`/`rotate`, `at`/`center`, `z0` |
| `conform` | function | `conform([(x,y),...], onto, t=0.05, dir=(0,0,-1), offset=0)` | `profile`/`points`/`pts`, `onto`/`target`/`mesh`, `t`/`thickness`, `dir`/`direction`, `offset`, `rot`/`rotate`, `at`/`center`, `z0` |
| `rect2d`, `rrect` | function | `rect2d(w, h, at=(0,0), r=0, segs=8)` | `w`/`width`, `h`/`height`, `r`/`radius`, `segs`/`segments`, `at`/`center` |
| `circle2d` | function | `circle2d(r, at=(0,0), segs=32)` | `r`/`radius`, `segs`/`segments`, `at`/`center` |
| `ellipse2d`, `ellipse` | function | `ellipse2d(rx, ry, at=(0,0), segs=32)` | `rx`, `ry`, `segs`/`segments`, `at`/`center` |
| `superellipse` | function | `superellipse(a, b=a, n=2.5, segs=48)` | `a`/`rx`, `b`/`ry`, `n`/`exp`, `segs`/`segments`, `at`/`center` |
| `lens` | function | `lens(length, width, segs=32)` | `a`/`length`/`l`, `b`/`width`/`w`, `segs`/`segments`, `at`/`center` |
| `slot2d` | function | `slot2d(length, width, at=(0,0), segs=16)` | `length`/`len`/`l`, `width`/`w`, `segs`/`segments`, `at`/`center` |
| `regpoly2d` | function | `regpoly2d(n, r, at=(0,0), rot=0)` | `n`/`sides`, `r`/`radius`, `rot`/`rotate`, `at`/`center` |
| `fillet2d` | function or step | `fillet2d(r, segs=6)` | function: `points`/`pts`/`profile`, `r`/`radius`, `segs`/`segments`<br>step: `r`/`radius`, `segs`/`segments` |
| `chamfer2d` | function or step | `chamfer2d(d)` | function: `points`/`pts`/`profile`, `d`/`dist`/`distance`<br>step: `d`/`dist`/`distance` |
| `offset2d` | function or step | `offset2d(d, join="miter"\|"round", segs=6)` | function: `points`/`pts`/`profile`, `d`/`delta`/`dist`, `join`, `segs`/`segments`<br>step: `d`/`delta`/`dist`, `join`, `segs`/`segments` |
| `union2d` | function or step | `union2d(other_2d_profile)` | function: `a`, `b`/`other`<br>step: `other`/`b` |
| `cut2d` | function or step | `cut2d(other_2d_profile)` | function: `a`, `b`/`other`<br>step: `other`/`b` |
| `intersect2d` | function or step | `intersect2d(other_2d_profile)` | function: `a`, `b`/`other`<br>step: `other`/`b` |
| `bezier` | function | `bezier([(x,y,z),...], segs=24)` | `points`/`pts`, `segs`/`segments` |
| `nurbs`, `bspline` | function | `nurbs([(x,y,z),...], degree=3, segs=32, weights=)` | `points`/`pts`, `degree`/`deg`, `segs`/`segments`, `weights` |
| `spline`, `curve` | function | `spline([(x,y,z),...], segs=12, closed=false)` | `points`/`pts`, `segs`/`segments`/`n`, `closed` |

## `alchemesh spec --topic uv`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `decimate`, `lod` | step | `decimate(ratio=0.5) or decimate(faces=500)` | `ratio`, `faces`/`target_faces` |
| `vcolor`, `bake_color` | step | `vcolor(color=(r,g,b), low=, high=, ramp=[(pos,(r,g,b)),...], axis=z, sun=(x,y,z), shadow=, ambient=0.35, steps=0, ao=0, faces=, multiply=false)` | `color`, `low`, `high`, `ramp`, `axis`, `sun`, `shadow`, `ambient`, `steps`, `ao`, `faces`/`tag`, `multiply`, `fn` |
| `unwrap`, `uv` | step | `unwrap(angle=45, margin=0.01)` | `angle`, `margin`, `fn`, `faces`/`tag` |
| `box_uv` | function or step | `box_uv(scale=1, axis=) or box_uv(rect=(u0,v0,u1,v1), axis=)` | function: `mesh`/`part`, `scale`/`s`, `rect`/`atlas`, `axis`<br>step: `scale`/`s`, `rect`/`atlas`, `axis` |
| `tangents` | function or step | `tangents(mode="mikk"\|"radial", origin=(x,y,z), axis=z)` | function: `mode`, `origin`/`at`, `axis`<br>step: `mode`, `origin`/`at`, `axis` |
| `slope` | function | `slope(min_deg, max_deg)` | `min`/`min_deg`, `max`/`max_deg` |

## `alchemesh spec --topic remesh`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `merge` | function or step | `merge(a, b, ...)` | function: `parts`/`meshes`, `rot`/`rotate`, `at`/`center`, `z0`<br>step:  |
| `repair` | function or step | `repair(weld_tol=0.0, fill_holes=true, fix_winding=true)` | function: `mesh`/`part`, `weld_tol`/`tol`, `fill_holes`, `fix_winding`<br>step: `weld_tol`/`tol`, `fill_holes`, `fix_winding` |
| `remesh` | step | `remesh(voxel_size=0.0)` | `voxel_size`/`size` |
| `bisect` | step | `bisect(normal=(0,0,1), offset=0.0, clear_inner=false)` | `normal`, `offset`, `clear_inner` |
| `load`, `import` | function | `load("path.glb\|obj\|stl", yup=, union=false)` | `path`/`file`, `yup`, `union`, `rot`/`rotate`, `at`/`center`, `z0` |
| `load_solid` | function | `load_solid("path.glb", yup=)` | `path`, `yup` |
| `load_scene` | function | `load_scene("path.glb", yup=, frames=)` | `path`, `yup`, `frames` |
| `load_csv` | function | `load_csv("file.csv", header=false, sep=",")` | `path`/`file`, `header`, `sep`/`delimiter` |
| `load_json` | function | `load_json("file.json", key="a.b")` | `path`/`file`, `key` |
| `include` | function | `include("file.alchemesh")` | `path`/`file` |

## `alchemesh spec --topic scene`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `pivot` | function or step |  | function: `mode`/`at`<br>step: `mode`/`at` |
| `decal_anchor`, `anchor` | function or step | `decal_anchor(name, size=(w,h[,d]), at=(x,y,z), normal=(0,0,1), up=(0,1,0), mode=)` | function: `part`, `name`, `size`, `at`/`origin`, `normal`, `up`, `mode`<br>step: `name`, `size`, `at`/`origin`, `normal`, `up`, `mode` |
| `intent` | step | `intent("seated"\|"reveal"\|"display"\|"sheet")` | `kind`/`tag`/`intent` |
| `camera` | function | `camera(eye=(x,y,z), target=(0,0,0), up=(0,0,1), fov=35, name=)` | `eye`/`at`/`pos`, `target`/`look_at`, `up`, `fov`/`fov_deg`, `znear`, `zfar`, `name` |
| `light` | function | `light("point"\|"spot"\|"sun", at=(x,y,z), target=(0,0,0), color=(r,g,b), intensity=1, inner_cone=15, outer_cone=30, name=)` | `kind`/`type`, `at`/`pos`, `target`/`look_at`, `color`, `intensity`, `inner_cone`, `outer_cone`, `name` |
| `sun` | function | `sun(at=(x,y,z), target=(0,0,0), color=(r,g,b), intensity=1, name=)` | `at`/`pos`/`dir`, `target`, `color`, `intensity`, `name` |
| `checkpoint` | function | `checkpoint("name")` | `name`/`tag` |
| `rollback` | function | `rollback("name")` | `name`/`tag` |
| `undo` | function | `undo()` |  |
| `section_loops` | function |  | `part`/`p`, `z` |
| `section_area` | function |  | `part`/`p`, `z` |
| `volume` | function |  | `part`/`p` |
| `size_x` | function |  | `part`/`p` |
| `size_y` | function |  | `part`/`p` |
| `size_z` | function |  | `part`/`p` |
| `swing_clear` | function | `swing_clear(moving, obstacle, origin=(0,0,0), axis=z, deg=90, steps=24, tol=0)` | `moving`/`part`/`a`, `obstacle`/`other`/`b`, `origin`/`pivot`/`at`, `axis`, `deg`/`angle`/`max_deg`, `steps`, `tol` |
| `slide_clear` | function | `slide_clear(moving, obstacle, dir=x, dist=1.0, steps=24, tol=0)` | `moving`/`part`/`a`, `obstacle`/`other`/`b`, `dir`/`axis`, `dist`/`distance`, `steps`, `tol` |
| `grounded` | function | `grounded(part, z=0, tol=1e-4)` | `part`/`p`, `z`, `tol` |
| `connected` | function | `connected([part], tol=1e-4)` | `part`/`p`, `tol` |

## `alchemesh spec --topic stdlib`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `abs` | function | `abs(x)` | `x` |
| `sqrt` | function | `sqrt(x)` | `x` |
| `exp` | function | `exp(x)` | `x` |
| `log` | function | `log(x)` | `x` |
| `pow` | function | `pow(base, exp)` | `base`, `exp` |
| `hypot` | function | `hypot(a, b)` | `a`/`x`, `b`/`y` |
| `sign` | function | `sign(x)` | `x` |
| `sin` | function | `sin(radians)` | `x` |
| `cos` | function | `cos(radians)` | `x` |
| `tan` | function | `tan(radians)` | `x` |
| `asin` | function | `asin(x)` | `x` |
| `acos` | function | `acos(x)` | `x` |
| `atan` | function | `atan(x)` | `x` |
| `atan2` | function | `atan2(y, x)` | `y`, `x` |
| `deg` | function | `deg(radians)` | `x` |
| `rad` | function | `rad(degrees)` | `x` |
| `floor` | function | `floor(x)` | `x` |
| `ceil` | function | `ceil(x)` | `x` |
| `round` | function | `round(x)` | `x` |
| `min` | function | `min(a, b, ...)` |  |
| `max` | function | `max(a, b, ...)` |  |
| `clamp` | function | `clamp(x, lo, hi)` | `x`, `lo`, `hi` |
| `lerp` | function | `lerp(a, b, t)` | `a`, `b`, `t` |
| `smoothstep` | function | `smoothstep(edge0, edge1, x)` | `edge0`/`e0`, `edge1`/`e1`, `x` |
| `rand` | function | `rand(i, seed=0)` | `i`, `seed` |
| `linspace` | function | `linspace(start, stop, n)` | `start`/`a`, `stop`/`b`, `n`/`count` |
| `len` | function | `len(list)` | `xs`/`list` |
| `sum` | function | `sum(list)` | `xs`/`list` |
| `rev` | function | `rev(list)` | `xs`/`list` |
| `concat` | function | `concat(list, list, ...)` |  |

## `alchemesh spec --topic limits`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `chord_tol` | function | `chord_tol(max_deviation)` | `tol`/`tolerance`/`error` |

## Arguments that do not go together

Some arguments count only in one form of an operation.
A call that gives one of them in another form is refused, with a message such as `'bore' has no effect with 'internal'`.
An option with the value `false` counts as not given.

| Operation | Arguments | Refused |
|---|---|---|
| `tube` | `cap` | with `closed` |
| `tube` | `scale_end` | with `scales` |
| `loft` | `segs`, `align` | with `exact` |
| `loft` | `steps` | without `interp` |
| `loft` | `steps` | with `interp="linear"` |
| `facets` | `offset` | without `thickness` |
| `sweep` | `cap` | with `closed` |
| `sweep` | `scale_end` | with `scales` |
| `gear` | `bore`, `helix`, `helix_steps` | with `internal` |
| `gear` | `rim` | without `internal` |
| `gear` | `helix_steps` | without `helix` |
| `heightfield` | `cell` | with `cell_x` and `cell_y` |
| `rect2d` | `segs` | without `r` |
| `offset2d` | `segs` | with `join="miter"` |
| `offset2d` | `segs` | without `join="round"` |
| `deform` | `axis`, `subdivs` | with `mode="lattice"` or `mode="noise"` |
| `deform` | `angle` | with `mode="taper"` or `mode="curve"` or `mode="lattice"` or `mode="noise"` |
| `deform` | `factor` | with `mode="bend"` or `mode="twist"` or `mode="curve"` or `mode="lattice"` or `mode="noise"` |
| `deform` | `path` | with `mode="bend"` or `mode="twist"` or `mode="taper"` or `mode="lattice"` or `mode="noise"` |
| `deform` | `corners` | with `mode="bend"` or `mode="twist"` or `mode="taper"` or `mode="curve"` or `mode="noise"` |
| `deform` | `amount`, `scale`, `octaves`, `seed` | with `mode="bend"` or `mode="twist"` or `mode="taper"` or `mode="curve"` or `mode="lattice"` |
| `decimate` | `ratio` | with `faces` |
| `mat` | `emissive_strength`, `emissive_texture` | without `emissive` |
| `vcolor` | `color`, `low`, `high`, `ramp`, `axis`, `sun`, `shadow`, `ambient`, `steps`, `ao` | with `fn` |
| `vcolor` | `color` | with `ramp` or `low` |
| `vcolor` | `low`, `high` | with `ramp` |
| `vcolor` | `axis` | without `ramp` or `low` |
| `vcolor` | `ambient` | with `shadow` |
| `vcolor` | `ambient` | without `sun` or `steps` |
| `unwrap` | `angle`, `margin` | with `fn` |
| `unwrap` | `faces` | without `fn` |
| `box_uv` | `scale` | with `rect` |
| `tangents` | `origin`, `axis` | with `mode="mikk"` |
| `tangents` | `origin`, `axis` | without `mode="radial"` |
| `light` | `inner_cone`, `outer_cone` | with `kind="point"` or `kind="directional"` |
| `light` | `inner_cone`, `outer_cone` | without `kind="spot"` |
