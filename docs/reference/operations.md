# Operations of Alchemesh-Pipe

Every operation, with every spelling and keyword that the program accepts.
This page is written from the table in `crates/alchemesh-lang/src/operations.rs` and `crates/alchemesh-lang/src/ops/`, and a test compares the two, so change the table and not this page.

A **function** starts a value: `p = box(1, 1, 1)`.
A **step** changes the value on its left: `p | move(0, 0, 1)`. Every step also works as a function that takes the value first: `move(p, 0, 0, 1)`.
The first name of a row is the one we teach. The others do the same.
None of these names can be used for a `def`, except the ones that are younger than the scripts that have it: `aim`, `animate`, `change`, `height_at`, `joint`, `pull`, `reach`, `without`.

In the last column, a slash joins the names that set one value, such as `r`/`radius`, so a call takes only one of them.
A value also goes in only once, by position or by name.
Two names of `thread` set the value in another way: `major` and `minor` are diameters, and `length` gives the number of turns.

[Language, units, and formats](language-and-formats.md) explains the core operations with examples.

## Core operations, shown by `alchemesh spec`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `add`, `union` | step |  | `other`, `at`, `rot`/`rotate` |
| `align` | step |  | `axis`, `mode`, `val`/`to` |
| `align_z0` | step |  |  |
| `arc_tube` | function |  | `center`/`at`, `rx`/`r_x`, `rz`/`r_z`, `start`/`start_deg`/`a0`, `end`/`end_deg`/`a1`, `r`/`tube_r`/`radius`, `segs`/`segments`/`arc_segs`, `rot`/`rotate`, `z0` |
| `array`, `pattern_linear` | step |  | `count`/`n`, `step`, `union` |
| `between` | function |  | `a`, `b` |
| `bevel` | step |  | `edges`/`select`, `w`/`width`/`r`/`radius`, `segs`/`segments`, `shape` |
| `box` | function |  | `sx`/`x`/`w`/`width`, `sy`/`y`/`d`/`depth`, `sz`/`z`/`h`/`height`, `rot`/`rotate`, `at`/`center`, `z0` |
| `clearance` | function |  | `a`, `b`, `analytic` |
| `color` | step |  | `alpha`/`opacity`/`a`, `faces`/`tag` |
| `cone`, `frustum` | function |  | `r0`/`r_bot`/`r_bottom`, `r1`/`r_top`, `h`/`height`, `segs`/`segments`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `cut`, `sub`, `diff` | step |  | `other`, `at`, `rot`/`rotate` |
| `cyl`, `cylinder`, `prism` | function |  | `r`/`radius`, `h`/`height`/`len`/`length`, `segs`/`segments`/`sides`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `del`, `remove` | function |  | `name`/`tag` |
| `extrude` | step |  | `faces`, `dist`/`d` |
| `extrude2d` | function or step |  | function: `points`/`pts`, `z0`, `z1`, `holes`, `rot`/`rotate`, `at`/`center`<br>step: `z0`, `z1`, `holes`, `rot`/`rotate`, `at`/`center` |
| `features`, `facts` | function |  | `part`/`p` |
| `flat` | function or step |  | function: <br>step:  |
| `gear` | function |  | `teeth`/`z`/`n`, `module`/`m`, `h`/`height`, `pressure_angle`/`pa`, `bore`/`bore_r`, `helix`/`helix_angle`, `helix_steps`/`steps`, `internal`, `rim`/`rim_thickness`, `rot`/`rotate`, `at`/`center`, `z0` |
| `group` | function or step | `group("parent/child") or group("parent/child", ["a", "b"])` | function: `path`/`name`, `parts`/`children`, `pivot`<br>step: `path`/`name`, `pivot` |
| `icosphere` | function |  | `r`/`radius`, `subdiv`/`subdivisions`/`level`/`levels`, `rot`/`rotate`, `at`/`center`, `z0` |
| `inset` | step |  | `faces`, `amt`/`amount`, `depth` |
| `inst`, `instance` | function | `inst(proto, at=[(x,y,z),...], rot=[(rx,ry,rz),...], scale=, group=, name=)` | `part`/`mesh`/`proto`, `at`/`pos`, `rot`/`rotate`, `scale`, `group`/`parent`, `name` |
| `intersect` | step |  | `other`, `at`, `rot`/`rotate` |
| `loft` | function |  | `sections`/`profiles`, `segs`/`segments`, `thickness`/`t`/`wall`, `align`, `exact`, `interp`/`interpolation`, `steps`/`subdivs`, `rot`/`rotate`, `at`/`center`, `z0` |
| `mat`, `material` | step |  | `name`, `color`, `metallic`/`m`, `roughness`/`r`, `alpha`/`opacity`/`a`, `emissive`, `emissive_strength`, `transmission`, `ior`, `double_sided`, `texture`/`map`/`base_color_texture`, `label`, `emissive_texture`/`emissive_map`, `faces`/`tag` |
| `mirror` | step |  | `axis`, `union` |
| `move`, `translate` | step |  |  |
| `on`, `place_on` | step |  | `base`, `gap` |
| `pipe`, `hollow_cyl` | function |  | `r_out`/`ro`/`outer`/`r`, `r_in`/`ri`/`inner`, `h`/`height`/`len`/`length`, `segs`/`segments`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `radial`, `pattern_radial` | step |  | `count`/`n`, `r`/`radius`, `axis`, `union` |
| `range` | function |  |  |
| `revolve` | function |  | `profile`/`points`/`pts`, `segs`/`segments`, `rot`/`rotate`, `at`/`center`, `z0` |
| `rot`, `rotate` | step |  |  |
| `scale` | step |  |  |
| `seam` | function | `seam(face), such as bevel(seam(top), 1) for one rim of the last cut` | `face` |
| `section` | function |  | `part`/`p`, `z` |
| `sheet` | function |  | `rows`/`grid`/`points`/`pts`, `thickness`/`t`/`wall`, `wrap_u`/`closed`, `open`, `rot`/`rotate`, `at`/`center`, `z0` |
| `shell` | step |  | `t`/`thickness`/`wall`, `open_top` |
| `smooth` | function or step |  | function: `angle`, `weighted`<br>step: `angle`, `weighted` |
| `sphere` | function |  | `r`/`radius`, `segs`/`segments`, `rings`, `rot`/`rotate`, `at`/`center`, `z0` |
| `subsurf`, `subdiv` | step |  | `levels`/`level`/`n`, `crease` |
| `text3d`, `text` | function |  | `text`, `size`/`h`/`height`, `depth`/`d`/`t`, `font`/`fontfile`, `rot`/`rotate`, `at`/`center`, `z0` |
| `thread`, `helix` | function |  | `r_minor`/`r_min`/`r_in`/`r0`/`r`/`minor`, `r_major`/`r_maj`/`r_out`/`r1`/`major`, `pitch`/`p`, `turns`/`n`/`length`/`h`/`height`, `segs`/`segments`, `rot`/`rotate`, `at`/`center`, `z0` |
| `torus` | function |  | `R`/`major`, `r`/`minor`, `segs`/`segments`, `rings`, `rot`/`rotate`, `at`/`center`, `z0` |
| `tube` | function |  | `points`/`pts`, `r`/`radius`, `segs`/`segments`, `closed`, `scale_end`/`taper`, `scales`, `cap`, `rot`/`rotate`, `at`/`center`, `z0` |
| `units`, `unit` | function |  | `name`/`unit` |

## `alchemesh spec --topic person`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `person` | function | `person(pose="stand", height=1.7, build=0, face=0, hair=(r,g,b), haircut="short", smile=0, left_hand=(0.3, -0.4, 1.1), moves=[("walk", (x, y, 0)), ("turn", 90), ("sit", 1), ("wave", 2)], turn=0, at=, ground=land)` | `pose`, `height`, `build`, `shoulders`, `chest`, `waist`, `hip_width`, `legs`, `arms`, `face`, `smile`, `surprise`, `shout`, `oh`, `kiss`, `puff`, `tongue`, `frown`, `grimace`, `disgust`, `snarl`, `squint`, `scrunch`, `wink_left`, `wink_right`, `mouth_left`, `mouth_right`, `skin`, `top`, `trousers`, `shoes`, `hair`, `haircut`, `eyes`, `left_hand`, `right_hand`, `left_foot`, `right_foot`, `hips`, `head`, `moves`, `ground`, `turn`, `rot`/`rotate`, `at`/`center`, `z0` |

## `alchemesh spec --topic deform`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `deform` | step | `deform("bend"\|"twist"\|"taper", axis=x\|y\|z, angle=45, factor=0.5, subdivs=0) \| deform("curve", path=[(x,y,z),...], axis=x\|y\|z) \| deform("lattice", corners=[8 pts]) \| deform("noise", amount=0.2, scale=1.0, octaves=4, seed=0)` | `mode`, `axis`, `path`, `corners`, `angle`, `factor`, `subdivs`, `amount`/`amp`, `scale`, `octaves`, `seed` |
| `grid_on` | step | `grid_on(front, du=, dv=, w=0.05, d=0.1)` | `faces`/`face`/`sel`/`tag`, `du`/`u`, `dv`/`v`, `w`/`width`, `d`/`depth`/`t`/`thickness`, `origin`/`at`, `offset` |
| `hull` | function or step | `hull(a, b, ...)` | function: `parts`/`points`/`pts`, `rot`/`rotate`, `at`/`center`, `z0`<br>step:  |
| `imprint` | step | `imprint([(x,y),...], faces=top, tag="name", closed=)` | `curves`/`curve`/`profile`/`text`, `faces`, `tag`, `closed` |
| `noise` | function | `noise(x, y=0, z=0, seed=0)` | `x`, `y`, `z`, `seed` |
| `offset` | function or step | `offset(d)` | function: `mesh`/`part`, `d`/`dist`/`distance`/`offset`<br>step: `d`/`dist`/`distance`/`offset` |
| `pull` | step | `pull(side, by, from=)` | `side`, `by`, `from` |
| `scatter` | function | `scatter(part, count, seed=0, faces=)` | `part`/`mesh`/`p`, `count`/`n`, `seed`, `faces`/`tag` |
| `smooth_add`, `sadd` | function or step | `smooth_add(other, r, voxel_size=0.0, at=)` | function: `a`, `b`/`other`, `r`/`radius`/`k`, `voxel_size`/`size`<br>step: `other`/`b`, `r`/`radius`/`k`, `voxel_size`/`size`, `at` |
| `smooth_cut`, `scut` | function or step | `smooth_cut(other, r, voxel_size=0.0, at=)` | function: `a`, `b`/`other`, `r`/`radius`/`k`, `voxel_size`/`size`<br>step: `other`/`b`, `r`/`radius`/`k`, `voxel_size`/`size`, `at` |
| `smooth_intersect`, `sintersect` | function or step | `smooth_intersect(other, r, voxel_size=0.0, at=)` | function: `a`, `b`/`other`, `r`/`radius`/`k`, `voxel_size`/`size`<br>step: `other`/`b`, `r`/`radius`/`k`, `voxel_size`/`size`, `at` |
| `solidify` | step | `solidify(t, offset=-1.0, open_top=false)` | `t`/`thickness`, `offset`, `open_top` |

## `alchemesh spec --topic curves`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `bevel_gear` | function | `bevel_gear(teeth, m=1, cone=45, face_width=, bore=0)` | `teeth`/`z`/`n`, `module`/`m`, `cone`/`cone_angle`, `face_width`/`fw`/`w`, `pressure_angle`/`pa`, `bore`/`bore_r`, `rot`/`rotate`, `at`/`center`, `z0` |
| `bezier` | function | `bezier([(x,y,z),...], segs=24)` | `points`/`pts`, `segs`/`segments` |
| `capsule` | function | `capsule(r, h=1, segs=32, axis=z)` | `r`/`radius`, `h`/`height`/`len`/`length`, `segs`/`segments`, `axis`, `rot`/`rotate`, `at`/`center`, `z0` |
| `chamfer2d` | function or step | `chamfer2d(d)` | function: `points`/`pts`/`profile`, `d`/`dist`/`distance`<br>step: `d`/`dist`/`distance` |
| `circle2d` | function | `circle2d(r, at=(0,0), segs=32)` | `r`/`radius`, `segs`/`segments`, `at`/`center` |
| `conform` | function | `conform([(x,y),...], onto, t=0.05, dir=(0,0,-1), offset=0)` | `profile`/`points`/`pts`, `onto`/`target`/`mesh`, `t`/`thickness`, `dir`/`direction`, `offset`, `rot`/`rotate`, `at`/`center`, `z0` |
| `cut2d` | function or step | `cut2d(other_2d_profile)` | function: `a`, `b`/`other`<br>step: `other`/`b` |
| `ellipse2d`, `ellipse` | function | `ellipse2d(rx, ry, at=(0,0), segs=32)` | `rx`, `ry`, `segs`/`segments`, `at`/`center` |
| `ellipsoid` | function | `ellipsoid(rx, ry=rx, rz=ry, segs=32)` | `rx`, `ry`, `rz`, `segs`/`segments`, `rings`, `rot`/`rotate`, `at`/`center`, `z0` |
| `facets` | function | `facets([(x,y,z),...], [[i,j,k,...],...], thickness=)` | `points`/`pts`/`verts`, `faces`, `thickness`/`t`/`wall`, `offset`, `tags`, `rot`/`rotate`, `at`/`center`, `z0` |
| `fillet2d` | function or step | `fillet2d(r, segs=6)` | function: `points`/`pts`/`profile`, `r`/`radius`, `segs`/`segments`<br>step: `r`/`radius`, `segs`/`segments` |
| `heightfield` | function | `heightfield([[z,...],...] or "file.asc", cell=1, base=0, z_scale=1)` | `source`/`path`/`file`/`grid`/`heights`, `cell`, `base`/`base_z`, `z_scale`/`scale_z`, `cell_x`, `cell_y`, `rot`/`rotate`, `at`/`center`, `z0` |
| `intersect2d` | function or step | `intersect2d(other_2d_profile)` | function: `a`, `b`/`other`<br>step: `other`/`b` |
| `lens` | function | `lens(length, width, segs=32)` | `a`/`length`/`l`, `b`/`width`/`w`, `segs`/`segments`, `at`/`center` |
| `nurbs`, `bspline` | function | `nurbs([(x,y,z),...], degree=3, segs=32, weights=)` | `points`/`pts`, `degree`/`deg`, `segs`/`segments`, `weights` |
| `nurbs_surface` | function | `nurbs_surface([[(x,y,z),...],...], degree_u=2, degree_v=2, thickness=0.05, wrap_u=false)` | `grid`/`points`/`pts`/`ctrl`, `degree_u`/`deg_u`, `degree_v`/`deg_v`, `tol`/`tolerance`, `thickness`/`t`/`wall`, `wrap_u`/`closed`, `weights`, `rot`/`rotate`, `at`/`center`, `z0` |
| `offset2d` | function or step | `offset2d(d, join="miter"\|"round", segs=6)` | function: `points`/`pts`/`profile`, `d`/`delta`/`dist`, `join`, `segs`/`segments`<br>step: `d`/`delta`/`dist`, `join`, `segs`/`segments` |
| `rect2d`, `rrect` | function | `rect2d(w, h, at=(0,0), r=0, segs=8)` | `w`/`width`, `h`/`height`, `r`/`radius`, `segs`/`segments`, `at`/`center` |
| `regpoly2d` | function | `regpoly2d(n, r, at=(0,0), rot=0)` | `n`/`sides`, `r`/`radius`, `rot`/`rotate`, `at`/`center` |
| `slot2d` | function | `slot2d(length, width, at=(0,0), segs=16)` | `length`/`len`/`l`, `width`/`w`, `segs`/`segments`, `at`/`center` |
| `spline`, `curve` | function | `spline([(x,y,z),...], segs=12, closed=false)` | `points`/`pts`, `segs`/`segments`/`n`, `closed` |
| `superellipse` | function | `superellipse(a, b=a, n=2.5, segs=48)` | `a`/`rx`, `b`/`ry`, `n`/`exp`, `segs`/`segments`, `at`/`center` |
| `sweep` | function | `sweep(profile2d, path3d, scale_end=1.0, scales=, cap="flat"\|"round"\|"round_tip", twist=0.0, closed=false, up=)` | `profile`, `path`, `closed`, `scale_end`/`taper`, `scales`, `cap`, `twist`/`twist_deg`, `up`, `rot`/`rotate`, `at`/`center`, `z0` |
| `union2d` | function or step | `union2d(other_2d_profile)` | function: `a`, `b`/`other`<br>step: `other`/`b` |
| `worm` | function | `worm(m=1, starts=1, length=20*m, pitch_radius=)` | `module`/`m`, `starts`, `length`/`len`/`l`/`h`, `pitch_radius`/`rp`/`r`, `rot`/`rotate`, `at`/`center`, `z0` |

## `alchemesh spec --topic uv`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `box_uv` | function or step | `box_uv(size=(width, height), faces=) or box_uv(scale=1, axis=) or box_uv(rect=(u0,v0,u1,v1), axis=, faces=)` | function: `mesh`/`part`, `scale`/`s`, `rect`/`atlas`, `axis`, `size`, `faces`<br>step: `scale`/`s`, `rect`/`atlas`, `axis`, `size`, `faces` |
| `decimate`, `lod` | step | `decimate(ratio=0.5) or decimate(faces=500)` | `ratio`, `faces`/`target_faces` |
| `slope` | function | `slope(min_deg, max_deg)` | `min`/`min_deg`, `max`/`max_deg` |
| `tangents` | function or step | `tangents(mode="mikk"\|"radial", origin=(x,y,z), axis=z)` | function: `mode`, `origin`/`at`, `axis`<br>step: `mode`, `origin`/`at`, `axis` |
| `unwrap`, `uv` | step | `unwrap(angle=45, margin=0.01)` | `angle`, `margin`, `fn`, `faces`/`tag` |
| `vcolor`, `bake_color` | step | `vcolor(color=(r,g,b), low=, high=, ramp=[(pos,(r,g,b)),...], axis=z, sun=(x,y,z), shadow=, ambient=0.35, steps=0, ao=0, faces=, multiply=false)` | `color`, `low`, `high`, `ramp`, `axis`, `sun`, `shadow`, `ambient`, `steps`, `ao`, `faces`/`tag`, `multiply`, `fn` |

## `alchemesh spec --topic remesh`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `bisect` | step | `bisect(normal=(0,0,1), offset=0.0, clear_inner=false)` | `normal`, `offset`, `clear_inner` |
| `include` | function | `include("file.alchemesh")` | `path`/`file` |
| `load`, `import` | function | `load("path.glb\|obj\|stl", yup=, union=false, colors=, clip="Walk")` | `path`/`file`, `yup`, `union`, `colors`, `clip`, `rot`/`rotate`, `at`/`center`, `z0` |
| `load_csv` | function | `load_csv("file.csv", header=false, sep=",")` | `path`/`file`, `header`, `sep`/`delimiter` |
| `load_json` | function | `load_json("file.json", key="a.b")` | `path`/`file`, `key` |
| `load_scene` | function | `load_scene("path.glb", yup=, frames=)` | `path`, `yup`, `frames` |
| `load_solid` | function | `load_solid("path.glb", yup=)` | `path`, `yup` |
| `merge` | function or step | `merge(a, b, ...)` | function: `parts`/`meshes`, `rot`/`rotate`, `at`/`center`, `z0`<br>step:  |
| `remesh` | step | `remesh(voxel_size=0.0)` | `voxel_size`/`size` |
| `repair` | function or step | `repair(weld_tol=0.0, fill_holes=true, fix_winding=true)` | function: `mesh`/`part`, `weld_tol`/`tol`, `fill_holes`, `fix_winding`<br>step: `weld_tol`/`tol`, `fill_holes`, `fix_winding` |

## `alchemesh spec --topic scene`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `aim` | function | `aim("joint", (x,y,z), along=(0,0,-1), lock=false)` | `joint`, `target`, `along`, `lock` |
| `animate` | function | `animate(from, to, seconds=2, ease="linear"\|"in"\|"out"\|"in_out"\|"hold") or animate(keys=[(0, value), (2, value, ease)])` | `from`, `to`, `seconds`, `ease`, `keys` |
| `camera` | function | `camera(eye=(x,y,z), target=(0,0,0), up=(0,0,1), fov=35, name=)` | `eye`/`at`/`pos`, `target`/`look_at`, `up`, `fov`/`fov_deg`, `znear`, `zfar`, `name` |
| `change` | step | `change(17, move=(1,0,0), rot=(0,0,30), scale=1.2, was=(x,y,z)) after inst(...)` | `copy`, `move`, `rot`, `scale`, `was` |
| `checkpoint` | function | `checkpoint("name")` | `name`/`tag` |
| `connected` | function | `connected([part], tol=1e-4)` | `part`/`p`, `tol` |
| `decal_anchor`, `anchor` | function or step | `decal_anchor(name, size=(w,h[,d]), at=(x,y,z), normal=(0,0,1), up=(0,1,0), mode=)` | function: `part`, `name`, `size`, `at`/`origin`, `normal`, `up`, `mode`<br>step: `name`, `size`, `at`/`origin`, `normal`, `up`, `mode` |
| `grounded` | function | `grounded(part, z=0, tol=1e-4)` | `part`/`p`, `z`, `tol` |
| `height_at` | function | `height_at(part, x, y)` | `part`/`p`, `x`, `y` |
| `intent` | step | `intent("seated"\|"reveal"\|"display"\|"sheet")` | `kind`/`tag`/`intent` |
| `joint` | function | `joint("name", ["part", ...], at=(x,y,z), limit=180)` | `name`, `parts`, `at`, `limit` |
| `light` | function | `light("point"\|"spot"\|"sun", at=(x,y,z), target=(0,0,0), color=(r,g,b), intensity=1, inner_cone=15, outer_cone=30, name=)` | `kind`/`type`, `at`/`pos`, `target`/`look_at`, `color`, `intensity`, `inner_cone`, `outer_cone`, `name` |
| `pivot` | function or step |  | function: `mode`/`at`<br>step: `mode`/`at` |
| `reach` | function | `reach("elbow", (x,y,z), from="shoulder", tip=(x,y,z)\|"wrist", bend=(x,y,z), turn=(rx,ry,rz), lock=false)` | `joint`, `target`, `from`, `tip`, `bend`, `turn`, `lock` |
| `rollback` | function | `rollback("name")` | `name`/`tag` |
| `section_area` | function |  | `part`/`p`, `z` |
| `section_loops` | function |  | `part`/`p`, `z` |
| `size_x` | function |  | `part`/`p` |
| `size_y` | function |  | `part`/`p` |
| `size_z` | function |  | `part`/`p` |
| `slide_clear` | function | `slide_clear(moving, obstacle, dir=x, dist=1.0, steps=24, tol=0)` | `moving`/`part`/`a`, `obstacle`/`other`/`b`, `dir`/`axis`, `dist`/`distance`, `steps`, `tol` |
| `sun` | function | `sun(at=(x,y,z), target=(0,0,0), color=(r,g,b), intensity=1, name=)` | `at`/`pos`/`dir`, `target`, `color`, `intensity`, `name` |
| `swing_clear` | function | `swing_clear(moving, obstacle, origin=(0,0,0), axis=z, deg=90, steps=24, tol=0)` | `moving`/`part`/`a`, `obstacle`/`other`/`b`, `origin`/`pivot`/`at`, `axis`, `deg`/`angle`/`max_deg`, `steps`, `tol` |
| `undo` | function | `undo()` |  |
| `volume` | function |  | `part`/`p` |
| `without` | step | `without(18, was=(x,y,z)) after inst(...)` | `copy`, `was` |

## `alchemesh spec --topic stdlib`

| Names | Written as | Usage | Keywords |
|---|---|---|---|
| `abs` | function | `abs(x)` | `x` |
| `acos` | function | `acos(x)` | `x` |
| `asin` | function | `asin(x)` | `x` |
| `atan` | function | `atan(x)` | `x` |
| `atan2` | function | `atan2(y, x)` | `y`, `x` |
| `ceil` | function | `ceil(x)` | `x` |
| `clamp` | function | `clamp(x, lo, hi)` | `x`, `lo`, `hi` |
| `concat` | function | `concat(list, list, ...)` |  |
| `cos` | function | `cos(radians)` | `x` |
| `deg` | function | `deg(radians)` | `x` |
| `exp` | function | `exp(x)` | `x` |
| `floor` | function | `floor(x)` | `x` |
| `hypot` | function | `hypot(a, b)` | `a`/`x`, `b`/`y` |
| `len` | function | `len(list)` | `xs`/`list` |
| `lerp` | function | `lerp(a, b, t)` | `a`, `b`, `t` |
| `linspace` | function | `linspace(start, stop, n)` | `start`/`a`, `stop`/`b`, `n`/`count` |
| `log` | function | `log(x)` | `x` |
| `max` | function | `max(a, b, ...)` |  |
| `min` | function | `min(a, b, ...)` |  |
| `pow` | function | `pow(base, exp)` | `base`, `exp` |
| `rad` | function | `rad(degrees)` | `x` |
| `rand` | function | `rand(i, seed=0)` | `i`, `seed` |
| `rev` | function | `rev(list)` | `xs`/`list` |
| `round` | function | `round(x)` | `x` |
| `sign` | function | `sign(x)` | `x` |
| `sin` | function | `sin(radians)` | `x` |
| `smoothstep` | function | `smoothstep(edge0, edge1, x)` | `edge0`/`e0`, `edge1`/`e1`, `x` |
| `sqrt` | function | `sqrt(x)` | `x` |
| `sum` | function | `sum(list)` | `xs`/`list` |
| `tan` | function | `tan(radians)` | `x` |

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
| `box_uv` | `scale` | with `rect` |
| `box_uv` | `scale`, `rect`, `axis` | with `size` |
| `box_uv` | `axis` | with `faces` |
| `decimate` | `ratio` | with `faces` |
| `deform` | `axis`, `subdivs` | with `mode="lattice"` or `mode="noise"` |
| `deform` | `angle` | with `mode="taper"` or `mode="curve"` or `mode="lattice"` or `mode="noise"` |
| `deform` | `factor` | with `mode="bend"` or `mode="twist"` or `mode="curve"` or `mode="lattice"` or `mode="noise"` |
| `deform` | `path` | with `mode="bend"` or `mode="twist"` or `mode="taper"` or `mode="lattice"` or `mode="noise"` |
| `deform` | `corners` | with `mode="bend"` or `mode="twist"` or `mode="taper"` or `mode="curve"` or `mode="noise"` |
| `deform` | `amount`, `scale`, `octaves`, `seed` | with `mode="bend"` or `mode="twist"` or `mode="taper"` or `mode="curve"` or `mode="lattice"` |
| `facets` | `offset` | without `thickness` |
| `gear` | `bore`, `helix`, `helix_steps` | with `internal` |
| `gear` | `rim` | without `internal` |
| `gear` | `helix_steps` | without `helix` |
| `heightfield` | `cell` | with `cell_x` and `cell_y` |
| `light` | `inner_cone`, `outer_cone` | with `kind="point"` or `kind="directional"` |
| `light` | `inner_cone`, `outer_cone` | without `kind="spot"` |
| `loft` | `segs`, `align` | with `exact` |
| `loft` | `steps` | without `interp` |
| `loft` | `steps` | with `interp="linear"` |
| `mat` | `emissive_strength`, `emissive_texture` | without `emissive` |
| `offset2d` | `segs` | with `join="miter"` |
| `offset2d` | `segs` | without `join="round"` |
| `person` | `z0` | with `ground` |
| `rect2d` | `segs` | without `r` |
| `sweep` | `cap` | with `closed` |
| `sweep` | `scale_end` | with `scales` |
| `tangents` | `origin`, `axis` | with `mode="mikk"` |
| `tangents` | `origin`, `axis` | without `mode="radial"` |
| `tube` | `cap` | with `closed` |
| `tube` | `scale_end` | with `scales` |
| `unwrap` | `angle`, `margin` | with `fn` |
| `unwrap` | `faces` | without `fn` |
| `vcolor` | `color`, `low`, `high`, `ramp`, `axis`, `sun`, `shadow`, `ambient`, `steps`, `ao` | with `fn` |
| `vcolor` | `color` | with `ramp` or `low` |
| `vcolor` | `low`, `high` | with `ramp` |
| `vcolor` | `axis` | without `ramp` or `low` |
| `vcolor` | `ambient` | with `shadow` |
| `vcolor` | `ambient` | without `sun` or `steps` |
