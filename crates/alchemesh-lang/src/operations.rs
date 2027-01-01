//! The operations of the language, one row each.
//!
//! A row is data: the names of an operation, where it can stand, the arguments it takes, its topic
//! and its usage line. Suggestions, argument checks, usage hints, reserved names and the end of each
//! topic are read from here.
//! An operation that has a file in `ops/` has its row there, with the code that runs it. The others
//! have their row in this file and their code in the matches of `pipeline.rs`.

use crate::arguments::Given;
use crate::ops::{self, Work};
use alchemesh_core::sorting::SharedSort as _;
use alchemesh_core::PolyMesh;
use std::collections::HashMap;
use std::sync::LazyLock;

/// How an operation runs. An error does not say where it happened: the caller adds the line and the name.
pub(crate) enum Run {
    /// In the matches of `pipeline.rs`. This goes away with the last operation there.
    Match,
    /// `name(...)` makes a shape. `rot=`, `at=` and `z0=` place it afterwards, as they do for every shape.
    Make(fn(&mut Work, &Given) -> Result<PolyMesh, String>),
    /// `| name(...)` changes a part.
    Change(fn(&mut Work, PolyMesh, &Given) -> Result<PolyMesh, String>),
}

/// What the program has to know about an operation.
pub(crate) struct Operation {
    /// The name we teach, then its other spellings.
    pub(crate) names: &'static [&'static str],
    /// The arguments of `name(...)`. Without them the operation starts nothing by itself, but a
    /// step also runs as `name(part, ...)`.
    pub(crate) call: Option<Args>,
    /// The arguments of `| name(...)`.
    pub(crate) step: Option<Args>,
    /// The topic of `spec_topic` that describes it. Operations without one are in `SPEC_PIPE`.
    pub(crate) topic: Option<&'static str>,
    /// How to write it, for the topic and for the end of an error message.
    pub(crate) usage: Option<&'static str>,
    /// Whether errors end with the usage line.
    pub(crate) hints_usage: bool,
    pub(crate) run: Run,
    /// The parts of the scene that its arguments name, for [`Work::part`]. The statement runs again when one changes.
    pub(crate) parts: Option<fn(&Given) -> Vec<String>>,
    /// The arguments that the operation would ignore, and when.
    pub(crate) no_effect: &'static [NoEffect],
    /// Costly, and its result depends only on what it is given, so a scene with a cache keeps it.
    pub(crate) cached: bool,
    /// Changes the part that it is given and brings in no other. A script that gives the result a new
    /// name leaves two parts in the same place, which it is told about.
    pub(crate) refines: bool,
    /// Takes another part into the one that it is given.
    pub(crate) joins: bool,
    /// Works on a flat profile, which is a list of points and not a part.
    pub(crate) sketch: bool,
    /// Does something to the scene, so a script writes it on a line of its own.
    pub(crate) alone: bool,
    /// Younger than the scripts that have a `def` of the same name, and in those the `def` counts.
    pub(crate) yields: bool,
}

/// Arguments, by the first of their names, that have no effect in a form of the operation.
/// A call that gives one of them in that form is refused.
pub(crate) struct NoEffect {
    pub(crate) arguments: &'static [&'static str],
    pub(crate) when: When,
}

/// Each text is an argument, `"faces"`, or an argument with one of its values and the other
/// spellings of the value, `"join=round/arc"`.
pub(crate) enum When {
    /// One of them is given.
    With(&'static [&'static str]),
    /// All of them are given.
    WithAll(&'static [&'static str]),
    /// None of them is given. A value here is the one that would make the arguments count.
    Without(&'static [&'static str]),
}
use When::{With, WithAll, Without};

pub(crate) const fn no_effect(arguments: &'static [&'static str], when: When) -> NoEffect {
    NoEffect { arguments, when }
}

pub(crate) struct Args {
    /// How many arguments may come without a keyword.
    pub(crate) positional: usize,
    /// One text for each argument, with all its names: `"r radius"`. The arguments that may come
    /// without a keyword are the first ones, in order.
    ///
    /// An operation that has a file in `ops/` also says what the value is, and what it is when the
    /// script gives none: `"r radius: size"`, `"segs segments: whole = 32"`. [`Given`] has the kinds.
    pub(crate) arguments: &'static [&'static str],
    /// The place of an argument depends on the others, so the code of the operation checks it.
    moving: bool,
}

impl Args {
    const fn moving(mut self) -> Self {
        self.moving = true;
        self
    }

    /// Every name that works as a keyword.
    pub(crate) fn names(&self) -> Vec<&'static str> {
        self.arguments.iter().flat_map(|argument| names_of(argument)).collect()
    }

    /// The arguments that positional values fill, in order.
    pub(crate) fn places(&self) -> &'static [&'static str] {
        match self.positional {
            ANY => &[],
            _ if self.moving => &[],
            count => &self.arguments[..count.min(self.arguments.len())],
        }
    }

    /// The same, also when the places depend on the arguments. Most of those operations start with a
    /// selector or a part that can be left out. When the first value is a number, only an operation
    /// whose row starts with a number says what it is.
    pub(crate) fn usual_places(&self, starts_with_number: bool) -> &'static [&'static str] {
        let known = match (self.moving, starts_with_number) {
            (false, _) => return self.places(),
            (true, false) => self.positional,
            (true, true) => self.arguments.first().map_or(0, |first| usize::from(first.contains(':'))),
        };
        &self.arguments[..known.min(self.arguments.len())]
    }
}

/// The names in the text of an argument: `r` and `radius` in `"r radius: size = 1"`.
pub(crate) fn names_of(argument: &str) -> std::str::Split<'_, char> {
    argument.split(':').next().unwrap_or(argument).split(' ')
}

/// For operations that take as many positional arguments as the script gives them.
const ANY: usize = usize::MAX;

pub(crate) const fn args(positional: usize, arguments: &'static [&'static str]) -> Args {
    Args { positional, arguments, moving: false }
}

/// What a row does not say.
const NOTHING: Operation = Operation {
    names: &[],
    call: None,
    step: None,
    topic: None,
    usage: None,
    hints_usage: true,
    run: Run::Match,
    parts: None,
    no_effect: &[],
    cached: false,
    refines: false,
    joins: false,
    sketch: false,
    alone: false,
    yields: false,
};

pub(crate) const fn call(names: &'static [&'static str], call: Args) -> Operation {
    Operation { names, call: Some(call), ..NOTHING }
}

pub(crate) const fn step(names: &'static [&'static str], step: Args) -> Operation {
    Operation { names, step: Some(step), ..NOTHING }
}

const fn both(names: &'static [&'static str], call: Args, step: Args) -> Operation {
    Operation { names, call: Some(call), step: Some(step), ..NOTHING }
}

impl Operation {
    /// The code of `name(...)`, for a shape.
    pub(crate) const fn make(mut self, make: fn(&mut Work, &Given) -> Result<PolyMesh, String>) -> Self {
        self.run = Run::Make(make);
        self
    }

    /// The code of `| name(...)`.
    pub(crate) const fn change(mut self, change: fn(&mut Work, PolyMesh, &Given) -> Result<PolyMesh, String>) -> Self {
        self.run = Run::Change(change);
        self
    }

    /// The text of the argument that is, in the function form, the value that a step takes from its left.
    pub(crate) fn value(&self) -> &'static str {
        let first = self.call.as_ref().and_then(|args| args.arguments.first()).copied().unwrap_or_default();
        let is_of_the_step = self.step.as_ref().is_some_and(|args| args.arguments.contains(&first));
        if is_of_the_step { "" } else { first }
    }

    pub(crate) const fn parts(mut self, parts: fn(&Given) -> Vec<String>) -> Self {
        self.parts = Some(parts);
        self
    }

    pub(crate) const fn topic(mut self, topic: &'static str) -> Self {
        self.topic = Some(topic);
        self
    }

    pub(crate) const fn usage(mut self, usage: &'static str) -> Self {
        self.usage = Some(usage);
        self
    }

    pub(crate) const fn ignores(mut self, no_effect: &'static [NoEffect]) -> Self {
        self.no_effect = no_effect;
        self
    }

    pub(crate) const fn cached(mut self) -> Self {
        self.cached = true;
        self
    }

    pub(crate) const fn refines(mut self) -> Self {
        self.refines = true;
        self
    }

    /// What it joins is costly to calculate, so it is also kept.
    const fn joins(mut self) -> Self {
        self.joins = true;
        self.cached()
    }

    const fn alone(mut self) -> Self {
        self.alone = true;
        self
    }

    pub(crate) const fn yields(mut self) -> Self {
        self.yields = true;
        self
    }

    const fn sketch(mut self) -> Self {
        self.sketch = true;
        self
    }

    /// A function of numbers or lists. Its errors already name the argument that is wrong, so they
    /// do not repeat the usage line.
    const fn math(mut self, usage: &'static str) -> Self {
        self.hints_usage = false;
        self.topic("stdlib").usage(usage)
    }
}

/// The operations whose code is in `pipeline.rs`.
const IN_PIPELINE: &[Operation] = &[
    // Solids
    call(&["cone", "frustum"], args(4, &["r0 r_bot r_bottom", "r1 r_top", "h height", "segs segments: whole", "axis", "rot rotate", "at center", "z0"])),
    call(&["pipe", "hollow_cyl"], args(5, &["r_out ro outer r", "r_in ri inner", "h height len length", "segs segments: whole", "axis", "rot rotate", "at center", "z0"])),
    call(&["sphere"], args(2, &["r radius", "segs segments: whole", "rings: whole", "rot rotate", "at center", "z0"])),
    call(&["icosphere"], args(2, &["r radius", "subdiv subdivisions level levels: whole", "rot rotate", "at center", "z0"])),
    call(&["ellipsoid"], args(5, &["rx", "ry", "rz", "segs segments: whole", "rings: whole", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("ellipsoid(rx, ry=rx, rz=ry, segs=32)"),
    call(&["capsule"], args(4, &["r radius", "h height len length", "segs segments: whole", "axis", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("capsule(r, h=1, segs=32, axis=z)"),
    call(&["torus"], args(3, &["R major", "r minor", "segs segments: whole", "rings: whole", "rot rotate", "at center", "z0"])),
    call(&["revolve"], args(2, &["profile points pts", "segs segments: whole", "rot rotate", "at center", "z0"])),
    call(&["arc_tube"], args(7, &["center at", "rx r_x", "rz r_z", "start start_deg a0", "end end_deg a1", "r tube_r radius", "segs segments arc_segs: whole", "rot rotate", "z0"])),
    call(&["tube"], args(3, &["points pts", "r radius", "segs segments: whole", "closed", "scale_end taper", "scales", "cap", "rot rotate", "at center", "z0"]))
        .ignores(&[
            no_effect(&["cap"], With(&["closed"])),
            no_effect(&["scale_end"], With(&["scales"])),
        ]),
    both(&["extrude2d"], args(3, &["points pts", "z0", "z1", "holes", "rot rotate", "at center"]), args(2, &["z0", "z1", "holes", "rot rotate", "at center"])).sketch(),
    call(&["loft"], args(3, &["sections profiles", "segs segments: whole", "thickness t wall", "align", "exact", "interp interpolation", "steps subdivs: whole", "rot rotate", "at center", "z0"]))
        .ignores(&[
            no_effect(&["segs", "align"], With(&["exact"])),
            no_effect(&["steps"], Without(&["interp"])),
            no_effect(&["steps"], With(&["interp=linear/none"])),
        ]),
    call(&["sheet"], args(3, &["rows grid points pts", "thickness t wall", "wrap_u closed", "open", "rot rotate", "at center", "z0"])),
    call(&["nurbs_surface"], args(6, &["grid points pts ctrl", "degree_u deg_u: whole", "degree_v deg_v: whole", "tol tolerance", "thickness t wall", "wrap_u closed", "weights", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("nurbs_surface([[(x,y,z),...],...], degree_u=2, degree_v=2, thickness=0.05, wrap_u=false)"),
    call(&["facets"], args(3, &["points pts verts", "faces", "thickness t wall", "offset", "tags", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("facets([(x,y,z),...], [[i,j,k,...],...], thickness=)")
        .ignores(&[no_effect(&["offset"], Without(&["thickness"]))]),
    call(&["thread", "helix"], args(5, &["r_minor r_min r_in r0 r minor", "r_major r_maj r_out r1 major", "pitch p", "turns n length h height", "segs segments: whole", "rot rotate", "at center", "z0"])),
    call(&["sweep"], args(2, &["profile", "path", "closed", "scale_end taper", "scales", "cap", "twist twist_deg", "up", "rot rotate", "at center", "z0"]))
        .topic("curves")
        .usage(r#"sweep(profile2d, path3d, scale_end=1.0, scales=, cap="flat"|"round"|"round_tip", twist=0.0, closed=false, up=)"#)
        .ignores(&[
            no_effect(&["cap"], With(&["closed"])),
            no_effect(&["scale_end"], With(&["scales"])),
        ]),
    call(&["text3d", "text"], args(4, &["text", "size h height", "depth d t", "font fontfile", "rot rotate", "at center", "z0"])),
    call(&["gear"], args(7, &["teeth z n: whole", "module m", "h height", "pressure_angle pa", "bore bore_r", "helix helix_angle", "helix_steps steps: whole", "internal", "rim rim_thickness", "rot rotate", "at center", "z0"]))
        .ignores(&[
            no_effect(&["bore", "helix", "helix_steps"], With(&["internal"])),
            no_effect(&["rim"], Without(&["internal"])),
            no_effect(&["helix_steps"], Without(&["helix"])),
        ]),
    call(&["bevel_gear"], args(6, &["teeth z n: whole", "module m", "cone cone_angle", "face_width fw w", "pressure_angle pa", "bore bore_r", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("bevel_gear(teeth, m=1, cone=45, face_width=, bore=0)"),
    call(&["worm"], args(4, &["module m", "starts: whole", "length len l h", "pitch_radius rp r", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("worm(m=1, starts=1, length=20*m, pitch_radius=)"),
    call(&["heightfield"], args(4, &["source path file grid heights", "cell", "base base_z", "z_scale scale_z", "cell_x", "cell_y", "rot rotate", "at center", "z0"]))
        .topic("curves").usage(r#"heightfield([[z,...],...] or "file.asc", cell=1, base=0, z_scale=1)"#)
        .ignores(&[no_effect(&["cell"], WithAll(&["cell_x", "cell_y"]))]),
    call(&["conform"], args(5, &["profile points pts", "onto target mesh", "t thickness", "dir direction", "offset", "rot rotate", "at center", "z0"]))
        .topic("curves").usage("conform([(x,y),...], onto, t=0.05, dir=(0,0,-1), offset=0)"),

    // Profiles
    call(&["rect2d", "rrect"], args(4, &["w width", "h height", "r radius", "segs segments: whole", "at center"]))
        .topic("curves").usage("rect2d(w, h, at=(0,0), r=0, segs=8)")
        .ignores(&[no_effect(&["segs"], Without(&["r"]))]),
    call(&["circle2d"], args(2, &["r radius", "segs segments: whole", "at center"]))
        .topic("curves").usage("circle2d(r, at=(0,0), segs=32)"),
    call(&["ellipse2d", "ellipse"], args(3, &["rx", "ry", "segs segments: whole", "at center"]))
        .topic("curves").usage("ellipse2d(rx, ry, at=(0,0), segs=32)"),
    call(&["superellipse"], args(4, &["a rx", "b ry", "n exp", "segs segments: whole", "at center"]))
        .topic("curves").usage("superellipse(a, b=a, n=2.5, segs=48)"),
    call(&["lens"], args(3, &["a length l", "b width w", "segs segments: whole", "at center"]))
        .topic("curves").usage("lens(length, width, segs=32)"),
    call(&["slot2d"], args(3, &["length len l", "width w", "segs segments: whole", "at center"]))
        .topic("curves").usage("slot2d(length, width, at=(0,0), segs=16)"),
    call(&["regpoly2d"], args(3, &["n sides: whole", "r radius", "rot rotate", "at center"]))
        .topic("curves").usage("regpoly2d(n, r, at=(0,0), rot=0)"),
    both(&["fillet2d"], args(3, &["points pts profile", "r radius", "segs segments: whole"]), args(2, &["r radius", "segs segments: whole"])).sketch()
        .topic("curves").usage("fillet2d(r, segs=6)"),
    both(&["chamfer2d"], args(2, &["points pts profile", "d dist distance"]), args(1, &["d dist distance"])).sketch()
        .topic("curves").usage("chamfer2d(d)"),
    both(&["offset2d"], args(4, &["points pts profile", "d delta dist", "join", "segs segments: whole"]), args(3, &["d delta dist", "join", "segs segments: whole"])).sketch()
        .topic("curves").usage(r#"offset2d(d, join="miter"|"round", segs=6)"#)
        .ignores(&[
            no_effect(&["segs"], With(&["join=miter/sharp"])),
            no_effect(&["segs"], Without(&["join=round"])),
        ]),
    both(&["union2d"], args(2, &["a", "b other"]), args(1, &["other b"])).sketch()
        .topic("curves").usage("union2d(other_2d_profile)"),
    both(&["cut2d"], args(2, &["a", "b other"]), args(1, &["other b"])).sketch()
        .topic("curves").usage("cut2d(other_2d_profile)"),
    both(&["intersect2d"], args(2, &["a", "b other"]), args(1, &["other b"])).sketch()
        .topic("curves").usage("intersect2d(other_2d_profile)"),

    // Curves
    call(&["bezier"], args(2, &["points pts", "segs segments: whole"]))
        .topic("curves").usage("bezier([(x,y,z),...], segs=24)"),
    call(&["nurbs", "bspline"], args(3, &["points pts", "degree deg: whole", "segs segments: whole", "weights"]))
        .topic("curves").usage("nurbs([(x,y,z),...], degree=3, segs=32, weights=)"),
    call(&["spline", "curve"], args(3, &["points pts", "segs segments n: whole", "closed"]))
        .topic("curves").usage("spline([(x,y,z),...], segs=12, closed=false)"),

    // Combining parts
    step(&["add", "union"], args(1, &["other", "at", "rot rotate"])).joins(),
    step(&["cut", "sub", "diff"], args(1, &["other", "at", "rot rotate"])).joins(),
    step(&["intersect"], args(1, &["other", "at", "rot rotate"])).joins(),
    both(&["smooth_add", "sadd"], args(4, &["a", "b other", "r radius k", "voxel_size size"]), args(3, &["other b", "r radius k", "voxel_size size", "at"])).joins()
        .topic("deform").usage("smooth_add(other, r, voxel_size=0.0, at=)"),
    both(&["smooth_cut", "scut"], args(4, &["a", "b other", "r radius k", "voxel_size size"]), args(3, &["other b", "r radius k", "voxel_size size", "at"])).joins()
        .topic("deform").usage("smooth_cut(other, r, voxel_size=0.0, at=)"),
    both(&["smooth_intersect", "sintersect"], args(4, &["a", "b other", "r radius k", "voxel_size size"]), args(3, &["other b", "r radius k", "voxel_size size", "at"])).joins()
        .topic("deform").usage("smooth_intersect(other, r, voxel_size=0.0, at=)"),
    both(&["hull"], args(ANY, &["parts points pts", "rot rotate", "at center", "z0"]), args(0, &[]))
        .topic("deform").usage("hull(a, b, ...)"),
    both(&["merge"], args(ANY, &["parts meshes", "rot rotate", "at center", "z0"]), args(0, &[]))
        .topic("remesh").usage("merge(a, b, ...)"),

    // Shape
    step(&["bevel"], args(4, &["edges select", "w width r radius", "segs segments: whole", "shape"]).moving()).cached().refines(),
    step(&["shell"], args(2, &["t thickness wall", "open_top"])).cached().refines(),
    both(&["offset"], args(2, &["mesh part", "d dist distance offset"]), args(1, &["d dist distance offset"]))
        .topic("deform").usage("offset(d)"),
    step(&["extrude"], args(2, &["faces", "dist d"])).cached().refines(),
    step(&["subsurf", "subdiv"], args(2, &["levels level n: whole", "crease"])).cached().refines(),
    step(&["solidify"], args(3, &["t thickness", "offset", "open_top"])).cached().refines()
        .topic("deform").usage("solidify(t, offset=-1.0, open_top=false)"),
    step(&["deform"], args(5, &["mode", "axis", "path", "corners", "angle", "factor", "subdivs: whole", "amount amp", "scale", "octaves: whole", "seed"]).moving()).cached().refines()
        .topic("deform")
        .usage(r#"deform("bend"|"twist"|"taper", axis=x|y|z, angle=45, factor=0.5, subdivs=0) | deform("curve", path=[(x,y,z),...], axis=x|y|z) | deform("lattice", corners=[8 pts]) | deform("noise", amount=0.2, scale=1.0, octaves=4, seed=0)"#)
        .ignores(&[
            no_effect(&["axis", "subdivs"], With(&["mode=lattice", "mode=noise"])),
            no_effect(&["angle"], With(&["mode=taper", "mode=curve", "mode=lattice", "mode=noise"])),
            no_effect(&["factor"], With(&["mode=bend", "mode=twist", "mode=curve", "mode=lattice", "mode=noise"])),
            no_effect(&["path"], With(&["mode=bend", "mode=twist", "mode=taper", "mode=lattice", "mode=noise"])),
            no_effect(&["corners"], With(&["mode=bend", "mode=twist", "mode=taper", "mode=curve", "mode=noise"])),
            no_effect(&["amount", "scale", "octaves", "seed"], With(&["mode=bend", "mode=twist", "mode=taper", "mode=curve", "mode=lattice"])),
        ]),
    step(&["radial", "pattern_radial"], args(3, &["count n: whole", "r radius", "axis", "union"]).moving()),
    step(&["imprint"], args(2, &["curves curve profile text", "faces", "tag", "closed"])).cached()
        .topic("deform").usage(r#"imprint([(x,y),...], faces=top, tag="name", closed=)"#),
    step(&["grid_on"], args(5, &["faces face sel tag", "du u", "dv v", "w width", "d depth t thickness", "origin at", "offset"]))
        .topic("deform").usage("grid_on(front, du=, dv=, w=0.05, d=0.1)"),

    // Mesh
    both(&["repair"], args(4, &["mesh part", "weld_tol tol", "fill_holes", "fix_winding"]), args(3, &["weld_tol tol", "fill_holes", "fix_winding"])).cached().refines()
        .topic("remesh").usage("repair(weld_tol=0.0, fill_holes=true, fix_winding=true)"),
    step(&["remesh"], args(1, &["voxel_size size"])).cached().refines()
        .topic("remesh").usage("remesh(voxel_size=0.0)"),
    step(&["decimate", "lod"], args(1, &["ratio", "faces target_faces"])).cached().refines()
        .topic("uv").usage("decimate(ratio=0.5) or decimate(faces=500)")
        .ignores(&[no_effect(&["ratio"], With(&["faces"]))]),
    step(&["bisect"], args(3, &["normal", "offset", "clear_inner"])).cached().refines()
        .topic("remesh").usage("bisect(normal=(0,0,1), offset=0.0, clear_inner=false)"),

    // Placement
    step(&["move", "translate"], args(3, &[])),
    step(&["rot", "rotate"], args(3, &[])),
    step(&["scale"], args(3, &[])),
    step(&["align"], args(3, &["axis", "mode", "val to"])),
    step(&["align_z0"], args(1, &[])),
    step(&["on", "place_on"], args(2, &["base", "gap"])),
    both(&["pivot"], args(2, &["mode at"]).moving(), args(1, &["mode at"]))
        .topic("scene"),

    // Appearance
    step(&["mat", "material"], args(5, &["name", "color: color", "metallic m", "roughness r", "alpha opacity a", "emissive: color", "emissive_strength", "transmission", "ior", "double_sided", "texture map base_color_texture", "label", "emissive_texture emissive_map", "faces tag"])).refines()
        .ignores(&[no_effect(&["emissive_strength", "emissive_texture"], Without(&["emissive"]))]),
    step(&["color"], args(4, &["alpha opacity a", "faces tag"]).moving()).refines(),
    step(&["vcolor", "bake_color"], args(1, &["color: color", "low: color", "high: color", "ramp", "axis", "sun", "shadow: color", "ambient", "steps: whole", "ao", "faces tag", "multiply", "fn"]))
        .topic("uv")
        .usage("vcolor(color=(r,g,b), low=, high=, ramp=[(pos,(r,g,b)),...], axis=z, sun=(x,y,z), shadow=, ambient=0.35, steps=0, ao=0, faces=, multiply=false)")
        .ignores(&[
            no_effect(&["color", "low", "high", "ramp", "axis", "sun", "shadow", "ambient", "steps", "ao"], With(&["fn"])),
            no_effect(&["color"], With(&["ramp", "low"])),
            no_effect(&["low", "high"], With(&["ramp"])),
            no_effect(&["axis"], Without(&["ramp", "low"])),
            no_effect(&["ambient"], With(&["shadow"])),
            no_effect(&["ambient"], Without(&["sun", "steps"])),
        ]),
    both(&["smooth"], args(3, &["angle", "weighted"]).moving(), args(2, &["angle", "weighted"])).refines(),
    both(&["flat"], args(1, &[]), args(0, &[])).refines(),
    step(&["unwrap", "uv"], args(2, &["angle", "margin", "fn", "faces tag"])).cached().refines()
        .topic("uv").usage("unwrap(angle=45, margin=0.01)")
        .ignores(&[
            no_effect(&["angle", "margin"], With(&["fn"])),
            no_effect(&["faces"], Without(&["fn"])),
        ]),
    both(&["box_uv"], args(3, &["mesh part", "scale s", "rect atlas", "axis", "size", "faces"]), args(2, &["scale s", "rect atlas", "axis", "size", "faces"]))
        .topic("uv").usage("box_uv(size=(width, height), faces=) or box_uv(scale=1, axis=) or box_uv(rect=(u0,v0,u1,v1), axis=, faces=)")
        .ignores(&[no_effect(&["scale"], With(&["rect"])), no_effect(&["scale", "rect", "axis"], With(&["size"])), no_effect(&["axis"], With(&["faces"]))]),
    both(&["tangents"], args(4, &["mode", "origin at", "axis"]).moving(), args(3, &["mode", "origin at", "axis"]))
        .topic("uv").usage(r#"tangents(mode="mikk"|"radial", origin=(x,y,z), axis=z)"#)
        .ignores(&[
            no_effect(&["origin", "axis"], With(&["mode=mikk/uv/auto"])),
            no_effect(&["origin", "axis"], Without(&["mode=radial"])),
        ]),
    both(&["decal_anchor", "anchor"], args(6, &["part", "name", "size", "at origin", "normal", "up", "mode"]).moving(), args(6, &["name", "size", "at origin", "normal", "up", "mode"]))
        .topic("scene")
        .usage("decal_anchor(name, size=(w,h[,d]), at=(x,y,z), normal=(0,0,1), up=(0,1,0), mode=)"),

    // Selectors
    call(&["between"], args(2, &["a", "b"])),
    call(&["seam"], args(1, &["face"])).usage("seam(face), such as bevel(seam(top), 1) for one rim of the last cut"),
    call(&["slope"], args(2, &["min min_deg", "max max_deg"]))
        .topic("uv").usage("slope(min_deg, max_deg)"),

    // Scene
    both(&["group"], args(2, &["path name", "parts children", "pivot"]), args(1, &["path name", "pivot"])).alone()
        .usage(r#"group("parent/child") or group("parent/child", ["a", "b"])"#),
    call(&["inst", "instance"], args(4, &["part mesh proto", "at pos", "rot rotate", "scale", "group parent", "name"])).alone()
        .usage("inst(proto, at=[(x,y,z),...], rot=[(rx,ry,rz),...], scale=, group=, name=)"),
    step(&["change"], args(1, &["copy", "move", "rot", "scale", "was"])).yields()
        .topic("scene").usage("change(17, move=(1,0,0), rot=(0,0,30), scale=1.2, was=(x,y,z)) after inst(...)"),
    step(&["without"], args(1, &["copy", "was"])).yields()
        .topic("scene").usage("without(18, was=(x,y,z)) after inst(...)"),
    step(&["intent"], args(4, &["kind tag intent"]).moving())
        .topic("scene").usage(r#"intent("seated"|"reveal"|"display"|"sheet")"#),
    call(&["camera"], args(4, &["eye at pos", "target look_at", "up", "fov fov_deg", "znear", "zfar", "name"])).alone()
        .topic("scene").usage("camera(eye=(x,y,z), target=(0,0,0), up=(0,0,1), fov=35, name=)"),
    call(&["light"], args(5, &["kind type", "at pos", "target look_at", "color: color", "intensity", "inner_cone", "outer_cone", "name"]).moving()).alone()
        .topic("scene").usage(r#"light("point"|"spot"|"sun", at=(x,y,z), target=(0,0,0), color=(r,g,b), intensity=1, inner_cone=15, outer_cone=30, name=)"#)
        .ignores(&[
            no_effect(&["inner_cone", "outer_cone"], With(&["kind=point/omni", "kind=directional/sun/dir"])),
            no_effect(&["inner_cone", "outer_cone"], Without(&["kind=spot"])),
        ]),
    call(&["sun"], args(4, &["at pos dir", "target", "color: color", "intensity", "name"])).alone()
        .topic("scene").usage("sun(at=(x,y,z), target=(0,0,0), color=(r,g,b), intensity=1, name=)"),
    call(&["animate"], args(4, &["from", "to", "seconds", "ease", "keys"])).alone().yields()
        .topic("scene").usage(r#"animate(from, to, seconds=2, ease="linear"|"in"|"out"|"in_out"|"hold") or animate(keys=[(0, value), (2, value, ease)])"#),
    call(&["joint"], args(2, &["name", "parts", "at", "limit"])).alone().yields()
        .topic("scene").usage(r#"joint("name", ["part", ...], at=(x,y,z), limit=180)"#),
    call(&["aim"], args(2, &["joint", "target", "along", "lock"])).alone().yields()
        .topic("scene").usage(r#"aim("joint", (x,y,z), along=(0,0,-1), lock=false)"#),
    call(&["reach"], args(2, &["joint", "target", "from", "tip", "bend", "turn", "lock"])).alone().yields()
        .topic("scene").usage(r#"reach("elbow", (x,y,z), from="shoulder", tip=(x,y,z)|"wrist", bend=(x,y,z), turn=(rx,ry,rz), lock=false)"#),
    call(&["units", "unit"], args(1, &["name unit"])).alone(),
    call(&["chord_tol"], args(1, &["tol tolerance error"])).alone()
        .topic("limits").usage("chord_tol(max_deviation)"),
    call(&["del", "remove"], args(1, &["name tag"])).alone(),
    call(&["checkpoint"], args(1, &["name tag"])).alone()
        .topic("scene").usage(r#"checkpoint("name")"#),
    call(&["rollback"], args(1, &["name tag"])).alone()
        .topic("scene").usage(r#"rollback("name")"#),
    call(&["undo"], args(0, &[])).alone()
        .topic("scene").usage("undo()"),

    // Files
    call(&["load", "import"], args(3, &["path file", "yup", "union", "colors", "clip", "rot rotate", "at center", "z0"]))
        .topic("remesh").usage(r#"load("path.glb|obj|stl", yup=, union=false, colors=, clip="Walk")"#),
    call(&["load_solid"], args(2, &["path", "yup"]))
        .topic("remesh").usage(r#"load_solid("path.glb", yup=)"#),
    call(&["load_scene"], args(2, &["path", "yup", "frames"])).alone()
        .topic("remesh").usage(r#"load_scene("path.glb", yup=, frames=)"#),
    call(&["load_csv"], args(3, &["path file", "header", "sep delimiter"]))
        .topic("remesh").usage(r#"load_csv("file.csv", header=false, sep=",")"#),
    call(&["load_json"], args(2, &["path file", "key"]))
        .topic("remesh").usage(r#"load_json("file.json", key="a.b")"#),
    call(&["include"], args(1, &["path file"])).alone()
        .topic("remesh").usage(r#"include("file.alchemesh")"#),

    // Measurements and contracts
    call(&["features", "facts"], args(1, &["part p"])),
    call(&["section"], args(2, &["part p", "z"])),
    call(&["section_loops"], args(2, &["part p", "z"]))
        .topic("scene"),
    call(&["section_area"], args(2, &["part p", "z"]))
        .topic("scene"),
    call(&["volume"], args(1, &["part p"]))
        .topic("scene"),
    call(&["size_x"], args(1, &["part p"]))
        .topic("scene"),
    call(&["size_y"], args(1, &["part p"]))
        .topic("scene"),
    call(&["size_z"], args(1, &["part p"]))
        .topic("scene"),
    call(&["height_at"], args(3, &["part p", "x", "y"])).yields()
        .topic("scene").usage("height_at(part, x, y)"),
    call(&["clearance"], args(2, &["a", "b", "analytic"])),
    call(&["swing_clear"], args(7, &["moving part a", "obstacle other b", "origin pivot at", "axis", "deg angle max_deg", "steps: whole", "tol"]))
        .topic("scene")
        .usage("swing_clear(moving, obstacle, origin=(0,0,0), axis=z, deg=90, steps=24, tol=0)"),
    call(&["slide_clear"], args(6, &["moving part a", "obstacle other b", "dir axis", "dist distance", "steps: whole", "tol"]))
        .topic("scene").usage("slide_clear(moving, obstacle, dir=x, dist=1.0, steps=24, tol=0)"),
    call(&["grounded"], args(3, &["part p", "z", "tol"]))
        .topic("scene").usage("grounded(part, z=0, tol=1e-4)"),
    call(&["connected"], args(2, &["part p", "tol"]))
        .topic("scene").usage("connected([part], tol=1e-4)"),

    // Numbers and lists
    call(&["abs"], args(1, &["x"])).math("abs(x)"),
    call(&["sqrt"], args(1, &["x"])).math("sqrt(x)"),
    call(&["exp"], args(1, &["x"])).math("exp(x)"),
    call(&["log"], args(1, &["x"])).math("log(x)"),
    call(&["pow"], args(2, &["base", "exp"])).math("pow(base, exp)"),
    call(&["hypot"], args(2, &["a x", "b y"])).math("hypot(a, b)"),
    call(&["sign"], args(1, &["x"])).math("sign(x)"),
    call(&["sin"], args(1, &["x"])).math("sin(radians)"),
    call(&["cos"], args(1, &["x"])).math("cos(radians)"),
    call(&["tan"], args(1, &["x"])).math("tan(radians)"),
    call(&["asin"], args(1, &["x"])).math("asin(x)"),
    call(&["acos"], args(1, &["x"])).math("acos(x)"),
    call(&["atan"], args(1, &["x"])).math("atan(x)"),
    call(&["atan2"], args(2, &["y", "x"])).math("atan2(y, x)"),
    call(&["deg"], args(1, &["x"])).math("deg(radians)"),
    call(&["rad"], args(1, &["x"])).math("rad(degrees)"),
    call(&["floor"], args(1, &["x"])).math("floor(x)"),
    call(&["ceil"], args(1, &["x"])).math("ceil(x)"),
    call(&["round"], args(1, &["x"])).math("round(x)"),
    call(&["min"], args(ANY, &[])).math("min(a, b, ...)"),
    call(&["max"], args(ANY, &[])).math("max(a, b, ...)"),
    call(&["clamp"], args(3, &["x", "lo", "hi"])).math("clamp(x, lo, hi)"),
    call(&["lerp"], args(3, &["a", "b", "t"])).math("lerp(a, b, t)"),
    call(&["smoothstep"], args(3, &["edge0 e0", "edge1 e1", "x"])).math("smoothstep(edge0, edge1, x)"),
    call(&["rand"], args(2, &["i", "seed"])).math("rand(i, seed=0)"),
    call(&["noise"], args(4, &["x", "y", "z", "seed"]))
        .topic("deform").usage("noise(x, y=0, z=0, seed=0)"),
    call(&["range"], args(3, &[])),
    call(&["linspace"], args(3, &["start a", "stop b", "n count: whole"])).math("linspace(start, stop, n)"),
    call(&["len"], args(1, &["xs list"])).math("len(list)"),
    call(&["sum"], args(1, &["xs list"])).math("sum(list)"),
    call(&["rev"], args(1, &["xs list"])).math("rev(list)"),
    call(&["concat"], args(ANY, &[])).math("concat(list, list, ...)"),
    call(&["scatter"], args(4, &["part mesh p", "count n: whole", "seed", "faces tag"]))
        .topic("deform").usage("scatter(part, count, seed=0, faces=)"),
];

/// The whole table.
fn rows() -> impl Iterator<Item = &'static Operation> {
    ops::ROWS.iter().chain(IN_PIPELINE)
}

static BY_NAME: LazyLock<HashMap<&'static str, &'static Operation>> = LazyLock::new(|| {
    rows()
        .flat_map(|op| op.names.iter().map(move |name| (*name, op)))
        .collect()
});

/// Operations that are a mistake when the part comes out as it went in, and what to tell a person.
const IF_UNCHANGED: &[(&str, &str)] =
    &[("cut", "cut nothing: the tool does not reach the part. Check its size and where at= puts it. A round part has flat sides inside its radius: for a shallow cut, give it more segs=")];

pub(crate) fn advice_if_unchanged(name: &str) -> Option<&'static str> {
    let op = find(name)?;
    IF_UNCHANGED.iter().find(|(first_name, _)| *first_name == op.names[0]).map(|(_, advice)| *advice)
}

pub(crate) fn find(name: &str) -> Option<&'static Operation> {
    BY_NAME.get(name).copied()
}

/// Whether an operation takes another part into the one that it is given.
pub(crate) fn joins(name: &str) -> bool {
    find(name).is_some_and(|op| op.joins)
}

/// Whether an operation changes the part that it is given and brings in no other.
pub(crate) fn refines(name: &str) -> bool {
    find(name).is_some_and(|op| op.refines)
}

/// Whether an operation works on a flat profile.
pub(crate) fn is_sketch(name: &str) -> bool {
    find(name).is_some_and(|op| op.sketch)
}

/// The text of a topic, followed by a line with the operations that it does not show.
pub(crate) fn complete_topic(topic: &str, text: &str) -> String {
    let missing: Vec<String> = rows()
        .filter(|op| op.topic == Some(topic) && !text.contains(&format!("{}(", op.names[0])))
        .filter_map(|op| op.usage)
        .map(|usage| format!("`{usage}`"))
        .collect();
    if missing.is_empty() {
        return text.to_string();
    }
    format!("{text}\n- Also: {}", missing.join(", "))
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
    let mut names: Vec<_> = rows().filter(|op| accepts(op)).flat_map(|op| op.names).copied().collect();
    names.sort_shared();
    names
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{spec_topic, SPEC_PIPE, TOPICS};

    /// Whether a text shows how to write the operation: `name(`, not as the end of a longer name.
    fn shows(text: &str, name: &str) -> bool {
        let written = format!("{name}(");
        text.match_indices(&written).any(|(at, _)| {
            !text[..at].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        })
    }

    #[test]
    fn the_spec_or_a_topic_shows_how_to_write_every_operation() {
        let mut texts = vec![SPEC_PIPE];
        texts.extend(TOPICS.map(|(topic, _)| spec_topic(topic).expect("the topic exists")));

        let silent: Vec<_> = rows()
            .map(|op| op.names[0])
            .filter(|name| !texts.iter().any(|text| shows(text, name)))
            .collect();

        assert!(silent.is_empty(), "no text shows {silent:?}");
    }

    #[test]
    fn a_usage_line_starts_with_the_name_that_we_teach() {
        for op in rows() {
            let usage = op.usage.unwrap_or(op.names[0]);
            assert!(usage.starts_with(op.names[0]), "{:?} has the usage line {usage}", op.names);
        }
    }

    #[test]
    fn a_name_belongs_to_one_operation() {
        let names: usize = rows().map(|op| op.names.len()).sum();
        assert_eq!(BY_NAME.len(), names);
    }

    #[test]
    fn a_keyword_belongs_to_one_argument_and_each_place_has_a_name() {
        for op in rows() {
            for args in [&op.call, &op.step].into_iter().flatten() {
                let names = args.names();
                let different: std::collections::BTreeSet<_> = names.iter().collect();
                assert_eq!(different.len(), names.len(), "{:?} repeats a name in {names:?}", op.names);
                // `move(1, 2, 3)` has no names at all.
                let is_named = args.moving || args.arguments.is_empty() || args.positional == ANY;
                assert!(is_named || args.positional <= args.arguments.len(), "{:?}", op.names);
            }
        }
    }

    fn code(names: &[&str]) -> String {
        names.iter().map(|name| format!("`{name}`")).collect::<Vec<_>>().join(", ")
    }

    /// `r`/`radius`, `h`: a slash joins the names of one argument.
    fn arguments(args: &Args) -> String {
        let joined = |argument: &&str| code(&names_of(argument).collect::<Vec<_>>()).replace(", ", "/");
        args.arguments.iter().map(joined).collect::<Vec<_>>().join(", ")
    }

    /// `|` separates the columns of a Markdown table, also inside code.
    fn usage(op: &Operation) -> String {
        op.usage.map(|usage| format!("`{}`", usage.replace('|', "\\|"))).unwrap_or_default()
    }

    fn keywords(op: &Operation) -> String {
        let lists: Vec<_> = [("function", &op.call), ("step", &op.step)]
            .into_iter()
            .filter_map(|(place, args)| Some((place, arguments(args.as_ref()?))))
            .collect();
        match lists.as_slice() {
            [(_, one)] => one.clone(),
            many => many.iter().map(|(place, list)| format!("{place}: {list}")).collect::<Vec<_>>().join("<br>"),
        }
    }

    /// In alphabetical order, so that the page stays the same when an operation moves to another file.
    fn by_name() -> Vec<&'static Operation> {
        let mut all: Vec<_> = rows().collect();
        all.sort_by_key(|op| op.names[0].to_lowercase());
        all
    }

    fn section(title: &str, topic: Option<&str>) -> String {
        let rows = by_name().into_iter().filter(|op| op.topic == topic).map(|op| {
            let place = match (&op.call, &op.step) {
                (Some(_), Some(_)) => "function or step",
                (Some(_), None) => "function",
                _ => "step",
            };
            format!("| {} | {place} | {} | {} |\n", code(op.names), usage(op), keywords(op))
        });
        format!("\n## {title}\n\n| Names | Written as | Usage | Keywords |\n|---|---|---|---|\n{}", rows.collect::<String>())
    }

    /// `with `join="round"``, `without `ramp` or `low``.
    fn when(when: &When) -> String {
        let one = |condition: &&str| match condition.split_once('=') {
            Some((name, value)) => format!("`{name}=\"{}\"`", value.split('/').next().unwrap_or(value)),
            None => format!("`{condition}`"),
        };
        let all = |conditions: &[&str], word: &str| conditions.iter().map(one).collect::<Vec<_>>().join(word);
        match when {
            With(any) => format!("with {}", all(any, " or ")),
            WithAll(every) => format!("with {}", all(every, " and ")),
            Without(any) => format!("without {}", all(any, " or ")),
        }
    }

    fn no_effect_section() -> String {
        let rows = by_name().into_iter().flat_map(|op| {
            op.no_effect
                .iter()
                .map(|rule| format!("| `{}` | {} | {} |\n", op.names[0], code(rule.arguments), when(&rule.when)))
        });
        format!("{NO_EFFECT}\n| Operation | Arguments | Refused |\n|---|---|---|\n{}", rows.collect::<String>())
    }

    #[test]
    fn a_rule_names_arguments_of_its_operation() {
        for op in rows() {
            let args = op.step.as_ref().or(op.call.as_ref()).expect("an operation can stand somewhere");
            let known: Vec<_> = args.arguments.iter().filter_map(|argument| names_of(argument).next()).collect();
            for rule in op.no_effect {
                let (With(conditions) | WithAll(conditions) | Without(conditions)) = &rule.when;
                let conditions = conditions.iter().filter_map(|condition| condition.split('=').next());
                for name in rule.arguments.iter().copied().chain(conditions) {
                    assert!(known.contains(&name), "{:?} has no argument {name}", op.names);
                }
            }
        }
    }

    const NO_EFFECT: &str = "
## Arguments that do not go together

Some arguments count only in one form of an operation.
A call that gives one of them in another form is refused, with a message such as `'bore' has no effect with 'internal'`.
An option with the value `false` counts as not given.
";

    const INTRO: &str = "\
# Operations of Alchemesh-Pipe

Every operation, with every spelling and keyword that the program accepts.
This page is written from the table in `crates/alchemesh-lang/src/operations.rs` and `crates/alchemesh-lang/src/ops/`, and a test compares the two, so change the table and not this page.

A **function** starts a value: `p = box(1, 1, 1)`.
A **step** changes the value on its left: `p | move(0, 0, 1)`. Every step also works as a function that takes the value first: `move(p, 0, 0, 1)`.
The first name of a row is the one we teach. The others do the same.
None of these names can be used for a `def`, except the ones that are younger than the scripts that have it: YIELDS.

In the last column, a slash joins the names that set one value, such as `r`/`radius`, so a call takes only one of them.
A value also goes in only once, by position or by name.
Two names of `thread` set the value in another way: `major` and `minor` are diameters, and `length` gives the number of turns.

[Language, units, and formats](language-and-formats.md) explains the core operations with examples.
";

    fn page() -> String {
        let younger: Vec<_> = by_name().into_iter().filter(|op| op.yields).flat_map(|op| op.names).copied().collect();
        let mut page = INTRO.replace("YIELDS", &code(&younger));
        page += &section("Core operations, shown by `alchemesh spec`", None);
        for (topic, _) in TOPICS {
            page += &section(&format!("`alchemesh spec --topic {topic}`"), Some(topic));
        }
        page += &no_effect_section();
        page
    }

    #[test]
    fn the_reference_page_shows_the_table() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/reference/operations.md");
        let current = std::fs::read_to_string(path).unwrap_or_default();
        let expected = std::env::temp_dir().join("operations.md");
        std::fs::write(&expected, page()).expect("write the expected page");
        assert!(current == page(), "the page is out of date, run: cp {} docs/reference/operations.md", expected.display());
    }
}
