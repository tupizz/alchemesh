//! The operations of the language, one row each.
//!
//! A row is data: the names of an operation, where it can stand, the arguments it takes and its
//! usage line. Suggestions, argument checks, usage hints and reserved names are read from here.
//! The code that runs an operation is in the matches of `pipeline.rs`.

use std::collections::HashMap;
use std::sync::LazyLock;

/// What the program has to know about an operation, besides how to run it.
pub(crate) struct Operation {
    /// The name we teach, then its other spellings.
    pub(crate) names: &'static [&'static str],
    /// The arguments of `name(...)`. Without them the operation starts nothing by itself, but a
    /// step also runs as `name(part, ...)`.
    pub(crate) call: Option<Args>,
    /// The arguments of `| name(...)`.
    pub(crate) step: Option<Args>,
    /// How to write it, for the end of an error message.
    pub(crate) usage: Option<&'static str>,
    listed: bool,
}

pub(crate) struct Args {
    /// How many arguments may come without a keyword.
    pub(crate) positional: usize,
    pub(crate) keywords: &'static [&'static str],
}

/// For operations that take as many positional arguments as the script gives them.
const ANY: usize = usize::MAX;

const fn args(positional: usize, keywords: &'static [&'static str]) -> Args {
    Args { positional, keywords }
}

const fn call(names: &'static [&'static str], call: Args) -> Operation {
    Operation {
        names,
        call: Some(call),
        step: None,
        usage: None,
        listed: true,
    }
}

const fn step(names: &'static [&'static str], step: Args) -> Operation {
    Operation {
        names,
        call: None,
        step: Some(step),
        usage: None,
        listed: true,
    }
}

const fn both(names: &'static [&'static str], call: Args, step: Args) -> Operation {
    Operation {
        names,
        call: Some(call),
        step: Some(step),
        usage: None,
        listed: true,
    }
}

impl Operation {
    const fn usage(mut self, usage: &'static str) -> Self {
        self.usage = Some(usage);
        self
    }

    /// Wrong on purpose: the program runs this operation, but no suggestion names it and a script
    /// can hide it with `def`. The lists that this table replaced had forgotten it.
    const fn unlisted(mut self) -> Self {
        self.listed = false;
        self
    }
}

const TABLE: &[Operation] = &[
    // Solids
    call(&["box"], args(3, &["sx", "x", "w", "width", "sy", "y", "d", "depth", "sz", "z", "h", "height", "rot", "rotate", "at", "center", "z0"])),
    call(&["cyl", "cylinder", "prism"], args(4, &["r", "radius", "h", "height", "len", "length", "segs", "segments", "sides", "axis", "rot", "rotate", "at", "center", "z0"])),
    call(&["cone", "frustum"], args(4, &["r0", "r_bot", "r_bottom", "r1", "r_top", "h", "height", "segs", "segments", "axis", "rot", "rotate", "at", "center", "z0"])),
    call(&["pipe", "hollow_cyl"], args(5, &["r_out", "ro", "outer", "r", "r_in", "ri", "inner", "h", "height", "len", "length", "segs", "segments", "axis", "rot", "rotate", "at", "center", "z0"])),
    call(&["sphere"], args(2, &["r", "radius", "segs", "segments", "rings", "rot", "rotate", "at", "center", "z0"])),
    call(&["icosphere"], args(2, &["r", "radius", "subdiv", "subdivisions", "level", "levels", "rot", "rotate", "at", "center", "z0"])),
    call(&["ellipsoid"], args(5, &["rx", "ry", "rz", "segs", "segments", "rings", "rot", "rotate", "at", "center", "z0"])).unlisted(),
    call(&["capsule"], args(4, &["r", "radius", "h", "height", "len", "length", "segs", "segments", "axis", "rot", "rotate", "at", "center", "z0"])).unlisted(),
    call(&["torus"], args(3, &["R", "major", "r", "minor", "segs", "segments", "rings", "rot", "rotate", "at", "center", "z0"])),
    call(&["revolve"], args(2, &["profile", "points", "pts", "segs", "segments", "rot", "rotate", "at", "center", "z0"])),
    call(&["arc_tube"], args(7, &["center", "at", "rx", "r_x", "rz", "r_z", "start", "start_deg", "a0", "end", "end_deg", "a1", "r", "tube_r", "radius", "segs", "segments", "arc_segs", "rot", "rotate", "z0"])),
    call(&["tube"], args(3, &["points", "pts", "r", "radius", "segs", "segments", "closed", "scale_end", "taper", "scales", "cap", "rot", "rotate", "at", "center", "z0"])),
    both(&["extrude2d"], args(3, &["points", "pts", "z0", "z1", "holes", "rot", "rotate", "at", "center"]), args(2, &["z0", "z1", "holes", "rot", "rotate", "at", "center"])),
    call(&["loft"], args(3, &["sections", "profiles", "segs", "segments", "thickness", "t", "wall", "align", "exact", "interp", "interpolation", "steps", "subdivs", "rot", "rotate", "at", "center", "z0"])),
    call(&["sheet"], args(3, &["rows", "grid", "points", "pts", "thickness", "t", "wall", "wrap_u", "closed", "open", "rot", "rotate", "at", "center", "z0"])),
    call(&["nurbs_surface"], args(7, &["grid", "points", "pts", "ctrl", "weights", "degree_u", "deg_u", "degree_v", "deg_v", "tol", "tolerance", "thickness", "t", "wall", "wrap_u", "closed", "rot", "rotate", "at", "center", "z0"])).unlisted(),
    call(&["facets"], args(3, &["points", "pts", "verts", "faces", "thickness", "t", "wall", "offset", "tags", "rot", "rotate", "at", "center", "z0"])),
    call(&["thread", "helix"], args(5, &["r_minor", "r_min", "r_in", "r0", "r", "r_major", "r_maj", "r_out", "r1", "major", "minor", "pitch", "p", "turns", "n", "length", "h", "height", "segs", "segments", "rot", "rotate", "at", "center", "z0"])),
    call(&["sweep"], args(2, &["profile", "path", "closed", "scale_end", "taper", "scales", "cap", "twist", "twist_deg", "up", "rot", "rotate", "at", "center", "z0"]))
        .usage(r#"sweep(profile2d, path3d, scale_end=1.0, scales=, cap="flat"|"round"|"round_tip", twist=0.0, closed=false, up=)"#),
    call(&["text3d", "text"], args(4, &["text", "size", "h", "height", "depth", "d", "t", "font", "fontfile", "rot", "rotate", "at", "center", "z0"])),
    call(&["gear"], args(7, &["teeth", "z", "n", "module", "m", "h", "height", "pressure_angle", "pa", "bore", "bore_r", "helix", "helix_angle", "helix_steps", "steps", "internal", "rim", "rim_thickness", "rot", "rotate", "at", "center", "z0"])),
    call(&["bevel_gear"], args(6, &["teeth", "z", "n", "module", "m", "cone", "cone_angle", "face_width", "fw", "w", "pressure_angle", "pa", "bore", "bore_r", "rot", "rotate", "at", "center", "z0"])),
    call(&["worm"], args(4, &["module", "m", "starts", "length", "len", "l", "h", "pitch_radius", "rp", "r", "rot", "rotate", "at", "center", "z0"])),
    call(&["heightfield"], args(4, &["source", "path", "file", "grid", "heights", "cell", "cell_x", "cell_y", "base", "base_z", "z_scale", "scale_z", "rot", "rotate", "at", "center", "z0"])),
    call(&["conform"], args(5, &["profile", "points", "pts", "onto", "target", "mesh", "t", "thickness", "dir", "direction", "offset", "rot", "rotate", "at", "center", "z0"])),

    // Profiles
    call(&["rect2d"], args(4, &["w", "width", "h", "height", "at", "center", "r", "radius", "segs", "segments"]))
        .usage("rect2d(w, h, at=(0,0), r=0, segs=8)"),
    call(&["rrect"], args(4, &["w", "width", "h", "height", "at", "center", "r", "radius", "segs", "segments"])).unlisted(),
    call(&["circle2d"], args(2, &["r", "radius", "at", "center", "segs", "segments"]))
        .usage("circle2d(r, at=(0,0), segs=32)"),
    call(&["ellipse2d"], args(3, &["rx", "ry", "at", "center", "segs", "segments"]))
        .usage("ellipse2d(rx, ry, at=(0,0), segs=32)"),
    call(&["ellipse"], args(3, &["rx", "ry", "at", "center", "segs", "segments"])).unlisted(),
    call(&["superellipse"], args(4, &["a", "rx", "b", "ry", "n", "exp", "segs", "segments", "at", "center"])).unlisted(),
    call(&["lens"], args(3, &["a", "length", "l", "b", "width", "w", "segs", "segments", "at", "center"])).unlisted(),
    call(&["slot2d"], args(3, &["length", "len", "l", "width", "w", "at", "center", "segs", "segments"]))
        .usage("slot2d(length, width, at=(0,0), segs=16)"),
    call(&["regpoly2d"], args(3, &["n", "sides", "r", "radius", "at", "center", "rot", "rotate"]))
        .usage("regpoly2d(n, r, at=(0,0), rot=0)"),
    both(&["fillet2d"], args(3, &["points", "pts", "profile", "r", "radius", "segs", "segments"]), args(2, &["r", "radius", "segs", "segments"]))
        .usage("fillet2d(r, segs=6)"),
    both(&["chamfer2d"], args(2, &["points", "pts", "profile", "d", "dist", "distance"]), args(1, &["d", "dist", "distance"]))
        .usage("chamfer2d(d)"),
    both(&["offset2d"], args(4, &["points", "pts", "profile", "d", "delta", "dist", "join", "segs", "segments"]), args(3, &["d", "delta", "dist", "join", "segs", "segments"]))
        .usage(r#"offset2d(d, join="miter"|"round", segs=6)"#),
    both(&["union2d"], args(2, &["a", "b", "other"]), args(1, &["other", "b"]))
        .usage("cut2d(other_2d_profile)"),
    both(&["cut2d"], args(2, &["a", "b", "other"]), args(1, &["other", "b"]))
        .usage("cut2d(other_2d_profile)"),
    both(&["intersect2d"], args(2, &["a", "b", "other"]), args(1, &["other", "b"]))
        .usage("cut2d(other_2d_profile)"),

    // Curves
    call(&["bezier"], args(2, &["points", "pts", "segs", "segments"]))
        .usage("bezier([(x,y,z),...], segs=24)"),
    call(&["nurbs", "bspline"], args(3, &["points", "pts", "degree", "deg", "segs", "segments", "weights"]))
        .usage("nurbs([(x,y,z),...], degree=3, segs=32, weights=)"),
    call(&["spline", "curve"], args(3, &["points", "pts", "segs", "segments", "n", "closed"])).unlisted(),

    // Combining parts
    step(&["add", "union"], args(1, &["other", "at", "rot", "rotate"])),
    step(&["cut", "sub", "diff"], args(1, &["other", "at", "rot", "rotate"])),
    step(&["intersect"], args(1, &["other", "at", "rot", "rotate"])),
    both(&["smooth_add", "sadd"], args(4, &["a", "b", "other", "r", "radius", "k", "voxel_size", "size"]), args(3, &["other", "b", "r", "radius", "k", "voxel_size", "size", "at"]))
        .usage("smooth_add(other, r, voxel_size=0.0, at=)"),
    both(&["smooth_cut", "scut"], args(4, &["a", "b", "other", "r", "radius", "k", "voxel_size", "size"]), args(3, &["other", "b", "r", "radius", "k", "voxel_size", "size", "at"]))
        .usage("smooth_cut(other, r, voxel_size=0.0, at=)"),
    both(&["smooth_intersect", "sintersect"], args(4, &["a", "b", "other", "r", "radius", "k", "voxel_size", "size"]), args(3, &["other", "b", "r", "radius", "k", "voxel_size", "size", "at"]))
        .usage("smooth_intersect(other, r, voxel_size=0.0, at=)"),
    both(&["hull"], args(ANY, &["parts", "points", "pts", "rot", "rotate", "at", "center", "z0"]), args(0, &[])).unlisted(),
    both(&["merge"], args(ANY, &["parts", "meshes", "rot", "rotate", "at", "center", "z0"]), args(0, &[])).unlisted(),

    // Shape
    step(&["bevel"], args(4, &["edges", "select", "w", "width", "r", "radius", "segs", "segments", "shape"])),
    step(&["shell"], args(2, &["t", "thickness", "wall", "open_top"])),
    both(&["offset"], args(2, &["mesh", "part", "d", "dist", "distance", "offset"]), args(1, &["d", "dist", "distance", "offset"])),
    step(&["extrude"], args(2, &["faces", "dist", "d"])),
    step(&["inset"], args(3, &["faces", "amt", "amount", "depth"])),
    step(&["subsurf", "subdiv"], args(2, &["levels", "level", "n", "crease"])),
    step(&["solidify"], args(5, &["t", "thickness", "offset", "open_top"]))
        .usage("solidify(t, offset=-1.0, open_top=false)"),
    step(&["deform"], args(5, &["mode", "axis", "path", "corners", "angle", "factor", "subdivs", "amount", "amp", "scale", "octaves", "seed"]))
        .usage(r#"deform("bend"|"twist"|"taper", axis=x|y|z, angle=45, factor=0.5, subdivs=0) | deform("curve", path=[(x,y,z),...], axis=x|y|z) | deform("lattice", corners=[8 pts]) | deform("noise", amount=0.2, scale=1.0, octaves=4, seed=0)"#),
    step(&["mirror"], args(2, &["axis", "union"])),
    step(&["array", "pattern_linear"], args(3, &["count", "n", "step", "union"])),
    step(&["radial", "pattern_radial"], args(3, &["count", "n", "r", "radius", "axis", "union"])),
    step(&["imprint"], args(2, &["curves", "curve", "profile", "text", "faces", "tag", "closed"])),
    step(&["grid_on"], args(5, &["faces", "face", "sel", "tag", "du", "u", "dv", "v", "w", "width", "d", "depth", "t", "thickness", "origin", "at", "offset"])),

    // Mesh
    both(&["repair"], args(4, &["mesh", "part", "weld_tol", "tol", "fill_holes", "fix_winding"]), args(3, &["weld_tol", "tol", "fill_holes", "fix_winding"]))
        .usage("repair(weld_tol=0.0, fill_holes=true, fix_winding=true)"),
    step(&["remesh"], args(1, &["voxel_size", "size"]))
        .usage("remesh(voxel_size=0.0)"),
    step(&["decimate", "lod"], args(1, &["ratio", "faces", "target_faces"]))
        .usage("decimate(ratio=0.5, faces=)"),
    step(&["bisect"], args(5, &["normal", "offset", "clear_inner"]))
        .usage("bisect(normal=(0,0,1), offset=0.0, clear_inner=false)"),

    // Placement
    step(&["move", "translate"], args(3, &[])),
    step(&["rot", "rotate"], args(3, &[])),
    step(&["scale"], args(3, &[])),
    step(&["align"], args(3, &["axis", "mode", "val", "to"])),
    step(&["align_z0"], args(1, &[])),
    step(&["on", "place_on"], args(2, &["base", "gap"])),
    both(&["pivot"], args(2, &["mode", "at"]), args(1, &["mode", "at"])),

    // Appearance
    step(&["mat", "material"], args(5, &["name", "color", "metallic", "m", "roughness", "r", "alpha", "opacity", "a", "emissive", "emissive_strength", "transmission", "ior", "double_sided", "texture", "map", "base_color_texture", "emissive_texture", "emissive_map", "faces", "tag"])),
    step(&["color"], args(4, &["alpha", "opacity", "a", "faces", "tag"])),
    step(&["vcolor", "bake_color"], args(1, &["color", "low", "high", "ramp", "axis", "sun", "shadow", "ambient", "steps", "ao", "faces", "tag", "multiply", "fn"]))
        .usage("vcolor(color=(r,g,b), low=, high=, ramp=[(pos,(r,g,b)),...], axis=z, sun=(x,y,z), shadow=, ambient=0.35, steps=0, ao=0, faces=, multiply=false)"),
    both(&["smooth"], args(3, &["angle", "weighted"]), args(2, &["angle", "weighted"])),
    both(&["flat"], args(1, &[]), args(0, &[])),
    step(&["unwrap", "uv"], args(2, &["angle", "margin", "fn", "faces", "tag"]))
        .usage("unwrap(angle=45, margin=0.01)"),
    both(&["box_uv"], args(3, &["mesh", "part", "scale", "s", "axis", "rect", "atlas"]), args(2, &["scale", "s", "axis", "rect", "atlas"])).unlisted(),
    both(&["tangents"], args(4, &["mode", "origin", "at", "axis"]), args(3, &["mode", "origin", "at", "axis"]))
        .usage(r#"tangents(mode="mikk"|"radial", origin=(x,y,z), axis=z)"#),
    both(&["decal_anchor", "anchor"], args(6, &["part", "name", "size", "at", "origin", "normal", "up", "mode"]), args(6, &["name", "size", "at", "origin", "normal", "up", "mode"]))
        .usage("decal_anchor(name, size=(w,h[,d]), at=(x,y,z), normal=(0,0,1), up=(0,1,0), mode=)"),

    // Selectors
    call(&["between"], args(2, &["a", "b"])),
    call(&["slope"], args(2, &["min", "min_deg", "max", "max_deg"])),

    // Scene
    both(&["group"], args(2, &["path", "name", "parts", "children", "pivot"]), args(1, &["path", "name", "pivot"]))
        .usage(r#"group("parent/child") or group("parent/child", ["a", "b"])"#),
    call(&["inst", "instance"], args(ANY, &["part", "mesh", "proto", "at", "pos", "rot", "rotate", "scale", "group", "parent", "name"]))
        .usage("inst(proto, at=[(x,y,z),...], rot=[(rx,ry,rz),...], scale=, group=, name=)"),
    step(&["intent"], args(4, &["kind", "tag", "intent"]))
        .usage(r#"intent("seated"|"reveal"|"display"|"sheet")"#),
    call(&["camera"], args(4, &["eye", "at", "pos", "target", "look_at", "up", "fov", "fov_deg", "znear", "zfar", "name"])).unlisted(),
    call(&["light"], args(5, &["kind", "type", "at", "pos", "target", "look_at", "color", "intensity", "inner_cone", "outer_cone", "name"])).unlisted(),
    call(&["sun"], args(4, &["at", "pos", "dir", "target", "color", "intensity", "name"])).unlisted(),
    call(&["units", "unit"], args(1, &["name", "unit"])),
    call(&["chord_tol"], args(1, &["tol", "tolerance", "error"])),
    call(&["del", "remove"], args(1, &["name", "tag"])),
    call(&["checkpoint"], args(1, &["name", "tag"])),
    call(&["rollback"], args(1, &["name", "tag"])),
    call(&["undo"], args(0, &[])),

    // Files
    call(&["load", "import"], args(3, &["path", "file", "yup", "union", "rot", "rotate", "at", "center", "z0"]))
        .usage(r#"load("path.glb|obj|stl", yup=, union=false)"#),
    call(&["load_solid"], args(2, &["path", "yup"]))
        .usage(r#"load_solid("path.glb", yup=)"#),
    call(&["load_scene"], args(2, &["path", "yup", "frames"]))
        .usage(r#"load_scene("path.glb", yup=, frames=)"#),
    call(&["load_csv"], args(3, &["path", "file", "header", "sep", "delimiter"])),
    call(&["load_json"], args(2, &["path", "file", "key"])),
    call(&["include"], args(1, &["path", "file"])),

    // Measurements and contracts
    call(&["features", "facts"], args(1, &["part", "p"])),
    call(&["section"], args(2, &["part", "p", "z"])),
    call(&["section_loops"], args(2, &["part", "p", "z"])),
    call(&["section_area"], args(2, &["part", "p", "z"])),
    call(&["volume"], args(1, &["part", "p"])),
    call(&["size_x"], args(1, &["part", "p"])),
    call(&["size_y"], args(1, &["part", "p"])),
    call(&["size_z"], args(1, &["part", "p"])),
    call(&["clearance"], args(2, &["a", "b", "analytic"])),
    call(&["swing_clear"], args(7, &["moving", "part", "a", "obstacle", "other", "b", "origin", "pivot", "at", "axis", "deg", "angle", "max_deg", "steps", "tol"]))
        .usage("swing_clear(moving, obstacle, origin=(0,0,0), axis=z, deg=90, steps=24, tol=0)"),
    call(&["slide_clear"], args(6, &["moving", "part", "a", "obstacle", "other", "b", "dir", "axis", "dist", "distance", "steps", "tol"]))
        .usage("slide_clear(moving, obstacle, dir=x, dist=1.0, steps=24, tol=0)"),
    call(&["grounded"], args(3, &["part", "p", "z", "tol"]))
        .usage("grounded(part, z=0, tol=1e-4)"),
    call(&["connected"], args(2, &["part", "p", "tol"]))
        .usage("connected([part], tol=1e-4)"),

    // Numbers and lists
    call(&["abs"], args(1, &["x"])),
    call(&["sqrt"], args(1, &["x"])),
    call(&["exp"], args(1, &["x"])).unlisted(),
    call(&["log"], args(1, &["x"])).unlisted(),
    call(&["pow"], args(2, &["base", "exp"])),
    call(&["hypot"], args(2, &["a", "b", "x", "y"])).unlisted(),
    call(&["sign"], args(1, &["x"])).unlisted(),
    call(&["sin"], args(1, &["x"])),
    call(&["cos"], args(1, &["x"])),
    call(&["tan"], args(1, &["x"])),
    call(&["asin"], args(1, &["x"])),
    call(&["acos"], args(1, &["x"])),
    call(&["atan"], args(1, &["x"])),
    call(&["atan2"], args(2, &["y", "x"])),
    call(&["deg"], args(1, &["x"])),
    call(&["rad"], args(1, &["x"])),
    call(&["floor"], args(1, &["x"])),
    call(&["ceil"], args(1, &["x"])),
    call(&["round"], args(1, &["x"])),
    call(&["min"], args(ANY, &[])),
    call(&["max"], args(ANY, &[])),
    call(&["clamp"], args(3, &["x", "lo", "hi"])),
    call(&["lerp"], args(3, &["a", "b", "t"])).unlisted(),
    call(&["smoothstep"], args(3, &["edge0", "edge1", "e0", "e1", "x"])).unlisted(),
    call(&["rand"], args(2, &["i", "seed"])),
    call(&["noise"], args(4, &["x", "y", "z", "seed"]))
        .usage("noise(x, y=0, z=0, seed=0)"),
    call(&["range"], args(3, &[])).unlisted(),
    call(&["linspace"], args(3, &["start", "a", "stop", "b", "n", "count"])).unlisted(),
    call(&["len"], args(1, &["xs", "list"])),
    call(&["sum"], args(1, &["xs", "list"])),
    call(&["rev"], args(1, &["xs", "list"])).unlisted(),
    call(&["scatter"], args(4, &["part", "mesh", "p", "count", "n", "seed", "faces", "tag"]))
        .usage("scatter(part, count, seed=0, faces=)"),
];

static BY_NAME: LazyLock<HashMap<&'static str, &'static Operation>> = LazyLock::new(|| {
    TABLE
        .iter()
        .flat_map(|op| op.names.iter().map(move |name| (*name, op)))
        .collect()
});

pub(crate) fn find(name: &str) -> Option<&'static Operation> {
    BY_NAME.get(name).copied()
}

/// Whether a script may not use this name for a `def`.
pub(crate) fn is_listed(name: &str) -> bool {
    find(name).is_some_and(|op| op.listed)
}

/// Every name that works as `name(...)`, in alphabetical order.
pub(crate) fn call_names() -> Vec<&'static str> {
    sorted_names(|_| true)
}

/// Every name that works as `| name(...)`, in alphabetical order.
pub(crate) fn step_names() -> Vec<&'static str> {
    sorted_names(|op| op.step.is_some())
}

fn sorted_names(accepts: impl Fn(&Operation) -> bool) -> Vec<&'static str> {
    let rows = TABLE.iter().filter(|op| op.listed && accepts(op));
    let mut names: Vec<_> = rows.flat_map(|op| op.names).copied().collect();
    names.sort_unstable();
    names
}
