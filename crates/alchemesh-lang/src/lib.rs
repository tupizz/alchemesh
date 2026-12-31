//! alchemesh-lang: Parsers and transactional evaluators for Alchemesh's modeling languages.
//!
//! - `pipeline` (`Alchemesh-Pipe`, default): Declarative pipe notation
//!   (`name = prim(...) | op(...)`) with named keyword arguments and semantic selectors.
//! - `compact` (`Alchemesh-DSL`): Positional line-oriented notation
//!   (`new f box 4 2 .4` / `sub f cyl .5 1 @ ...`).

/// Limits of the Pipe evaluator, each written once: the evaluator applies them and the help text
/// below prints them. They are literals because `concat!` accepts nothing else.
macro_rules! limit {
    (work) => { 80000000 };
    (batch) => { 512 };
    (macro_depth) => { 16 };
    (parse_depth) => { 128 };
}

mod arguments;
mod bare_expr;
mod budget;
pub mod compact;
mod csv;
pub mod edit;
mod evaluate;
mod faces;
mod lexer;
pub mod live;
mod moments;
mod operations;
mod ops;
mod pipe_expr;
pub mod pipeline;
mod placement;
mod plain_parts;
mod repair;
mod rigging;
pub mod syntax;

use alchemesh_core::limits::{limits, USUAL};
use alchemesh_core::{Observation, Scene, SceneError};
use std::borrow::Cow;
use std::fmt;
use std::sync::LazyLock;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

/// Typed error returned by `eval_script_typed`, eliminating string-sniffing at CLI/server boundaries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LangError {
    InvariantViolation {
        context: String,
        part: String,
        reason: String,
    },
    Message(String),
}

impl LangError {
    pub fn from_scene(context: impl Into<String>, err: SceneError) -> Self {
        let context = context.into();
        match err {
            SceneError::InvariantViolation { part, reason } => Self::InvariantViolation {
                context,
                part,
                reason,
            },
            other => Self::Message(format!("{context}: {other}")),
        }
    }

    pub fn is_invariant_violation(&self) -> bool {
        matches!(self, Self::InvariantViolation { .. })
    }
}

impl fmt::Display for LangError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvariantViolation {
                context,
                part,
                reason,
            } => write!(
                f,
                "{context}: invariant violation on '{part}': {reason} (auto-rolled back)"
            ),
            Self::Message(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for LangError {}

impl From<String> for LangError {
    fn from(s: String) -> Self {
        Self::Message(s)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Pipe,
    Compact,
}

impl Dialect {
    pub fn parse_name(s: &str) -> Result<Self, String> {
        match s.to_lowercase().as_str() {
            "pipe" | "alchemesh-pipe" | "a" | "default" => Ok(Self::Pipe),
            "compact" | "dsl" | "alchemesh-dsl" | "b" => Ok(Self::Compact),
            _ => Err(format!("unknown dialect '{s}' (use 'pipe' or 'compact')")),
        }
    }
}

/// Evaluate a script in the chosen dialect against a Scene, returning a compact Observation.
/// On any error, the Scene is automatically rolled back to its pre-eval state (transactional!).
pub fn eval_script(scene: &mut Scene, dialect: Dialect, src: &str) -> Result<Observation, String> {
    eval_script_typed(scene, dialect, src).map_err(|e| e.to_string())
}

/// Typed variant of [`eval_script`] returning [`LangError`] so callers can distinguish
/// strict invariant violations without substring sniffing.
pub fn eval_script_typed(
    scene: &mut Scene,
    dialect: Dialect,
    src: &str,
) -> Result<Observation, LangError> {
    eval_script_with_unit_typed(scene, dialect, src, None)
}

/// Apply an optional starting unit inside the same undo/rollback boundary as the script.
pub fn eval_script_with_unit(
    scene: &mut Scene,
    dialect: Dialect,
    src: &str,
    unit: Option<alchemesh_core::Unit>,
) -> Result<Observation, String> {
    eval_script_with_unit_typed(scene, dialect, src, unit).map_err(|e| e.to_string())
}

/// Typed variant of [`eval_script_with_unit`] using `Scene::with_transaction`.
///
/// When an Alchemesh-Pipe script fails, the error gains a verified `; fix: <corrected line>`
/// (see `repair`). Scripts that evaluate today are unaffected: repair runs only on failure.
pub fn eval_script_with_unit_typed(
    scene: &mut Scene,
    dialect: Dialect,
    src: &str,
    unit: Option<alchemesh_core::Unit>,
) -> Result<Observation, LangError> {
    evaluate_script(scene, dialect, src, unit, None)
}

/// `memory` gives back what an earlier run of a similar script already calculated.
fn evaluate_script(
    scene: &mut Scene,
    dialect: Dialect,
    src: &str,
    unit: Option<alchemesh_core::Unit>,
    mut memory: Option<&mut live::Memory>,
) -> Result<Observation, LangError> {
    // Ignore a single UTF-8 BOM at the start of either dialect.
    let src = src.strip_prefix('\u{feff}').unwrap_or(src);
    match eval_script_core(scene, dialect, src, unit, &mut 0, memory.as_deref_mut()) {
        Err(LangError::Message(msg)) if dialect == Dialect::Pipe => {
            // The failed transaction already rolled `scene` back to its pre-eval state.
            // Disable filesystem imports on the scratch copy so speculative hint verification
            // can never read local files that the failing script never reached (#902).
            let mut base = scene.clone();
            base.allow_fs_import = false;
            let mut work = 0;
            Err(LangError::Message(repair::annotate(src, msg, |patched| {
                // Verification re-runs the script; heavy scripts keep the plain error.
                if work > MAX_REPAIR_WORK {
                    return Err("repair budget spent".to_string());
                }
                let mut scratch = base.clone();
                eval_script_core(&mut scratch, dialect, patched, unit, &mut work, memory.as_deref_mut())
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })))
        }
        other => other,
    }
}

/// Once verification has spent this much for one failed eval, it tries no other fix. The units are
/// the ones of the work budget, not time, so a busy machine shows the same fixes.
const MAX_REPAIR_WORK: usize = 400_000;

fn eval_script_core(
    scene: &mut Scene,
    dialect: Dialect,
    src: &str,
    unit: Option<alchemesh_core::Unit>,
    work: &mut usize,
    memory: Option<&mut live::Memory>,
) -> Result<Observation, LangError> {
    #[cfg(not(target_arch = "wasm32"))]
    let t0 = Instant::now();
    let prev = scene.part_states();
    scene.with_transaction(|sc| {
        if let Some(unit) = unit {
            sc.unit = unit;
        }
        sc.require_unperturbed_session()
            .map_err(|e| LangError::from_scene("eval", e))?;
        sc.take_notes();
        sc.take_warnings();
        sc.subsurf_seam_warnings.clear();
        let (_, events) = alchemesh_core::boolean::with_tool_nudge_report(|| match dialect {
            Dialect::Pipe => pipeline::eval_pipe_inner(sc, src, work, memory),
            Dialect::Compact => compact::eval_compact_inner(sc, src).map_err(|e| {
                if is_invariant_violation_err(&e) {
                    LangError::InvariantViolation {
                        context: String::new(),
                        part: String::new(),
                        reason: e,
                    }
                } else {
                    LangError::Message(e)
                }
            }),
        })?;
        sc.accept_boolean_nudges("eval: nested Boolean", "scene", &events)
            .map_err(|e| LangError::from_scene("eval", e))?;
        sc.check_size().map_err(|e| LangError::from_scene("eval", e))?;
        Ok::<(), LangError>(())
    })?;
    #[cfg(not(target_arch = "wasm32"))]
    let ms = t0.elapsed().as_secs_f64() * 1000.0;
    #[cfg(target_arch = "wasm32")]
    let ms = 0.0;
    let obs = scene.observe(ms, Some(&prev));
    scene.take_notes();
    scene.take_warnings();
    Ok(obs)
}

/// Returns true when an `eval_script` error string originated from a strict manifold/invariant
/// violation (`SceneError::InvariantViolation`), so CLIs can exit with the documented code `3`.
pub fn is_invariant_violation_err(err: &str) -> bool {
    err.contains("invariant violation on '")
}

/// Formal GBNF grammar for zero-syntax-error constrained decoding (llama.cpp / XGrammar / vLLM).
pub const SPEC_PIPE_GBNF: &str = include_str!("../../../grammar/alchemesh_pipe.gbnf");

/// Concise reference for Alchemesh-Pipe (~485 o200k tokens).
/// Keeps core MCP tool schemas strictly under 800 tokens; advanced topics load on demand via `spec_topic`.
pub const SPEC_PIPE: &str = concat!(r##"Alchemesh-Pipe (Z-up, watertight, default m; scalars persist; # comment):
name = expr | op (multi-line |; _tmp local; del("name"); def f(a=1)=expr; [e for i in xs], [e for (x,z) in pairs], range(n); mesh lists union; [..]+[..]; add/cut/union([..]); len/sum; math +-*/ //(floor) % sqrt sin cos tan asin acos atan atan2 abs pi; "+" joins str+num; last exports, pass --scene/scene=true for all).
Prims (at=(x,y,z)|[...], z0=Z, rot=(rx,ry,rz)):
box(sx,sy,sz) cyl(r,h,segs=32,axis=z) [6:k*60deg] cone(r0,r1,h,segs=32) sphere(r,segs=32,rings=) icosphere(r,subdiv=1) torus(R,r,segs=32,rings=) pipe(ro,ri,h)
revolve([(r,z),...],segs=32) extrude2d([(x,y),...],z0,z1,holes=) loft([(z,[(x,y),...]),...],t=0) sheet([[(x,y,z),...],...],t=0.02,closed=false) gear(z,m=,h=,bore=)
arc_tube(center=,rx=,rz=,start=-90,end=90,r=) tube([(x,y,z),...],r=) thread(r0,r1,pitch,turns) text3d("T",height,depth,font="round"|"plain")
Ops (| or op(m,...)):
add(b,at=) cut(b,at=) intersect(b) mirror(x|y|z) array(n,step) radial(n,r=,axis=z) shell(t,open_top=true) subsurf(levels=1,crease=false)
bevel(edges,w,segs=1) [vertical|top_rim|bottom_rim|outer_rim|sharp|seam|seam(face)|between(a,b)|all] extrude(faces,d) inset(faces,amt,depth=0) [top|bottom|sides|all]
move(x,y,z) rot(rx,ry,rz) scale(sx,sy,sz) align(x|y|z,min|center|max,val) on(base) align_z0(z)
mat("oak",color="#8a5a2b"|"teal"|(r,g,b[,a]),metallic=,roughness=,alpha=,emissive=,transmission=,double_sided=false) [name alone looks right: steel iron copper brass gold aluminium chrome oak walnut pine brick concrete marble granite tile plastic rubber glass ceramic leather fabric paper; others are labels, as is one with color= and more: add metallic=1, transmission=0.9 or texture="oak"] color(r,g,b[,a]) smooth(angle=35) flat() group(path) inst(p,at=,rot=,group=) units("mm") [m|cm|um|in|ft] clearance(a,b) height_at(p,x,y) section(p,z) features(p)
Limits: 4096 stmts, 4M faces/part, "##, limit!(work), " work units, ", limit!(batch), " at/batch, ",
    limit!(macro_depth), r#" macro depth, 256 array (64 overlap); inst() for copies.
Topics: deform(solidify,deform,smooth_add/cut) curves(bezier,nurbs,sweep,rect2d/fillet2d/cut2d) uv(unwrap,tangents,decimate,vcolor) remesh(remesh,repair,bisect,load) scene(group,inst,assert,swing_clear) stdlib(cbore,heatset,snap,gusset,hinge,d_shaft,oring) person(sit,walk,hills,wave) limits"#);

/// Compact 1-line usage signature for progressive-topic ops, attached inline on errors to save an `inspect(topic=...)` turn.
pub fn op_usage_hint(name: &str) -> Option<&'static str> {
    operations::find(name).filter(|op| op.hints_usage)?.usage
}

/// The hand-written text of each topic. The table of operations adds what a text does not show.
const TOPICS: [(&str, &str); 8] = [
        ("person",
            "Alchemesh-Pipe // People:\n\
             - `ana = person(pose=\"sit\", height=1.72, smile=0.6, turn=90, at=(1,0,0))` — an adult in plain clothes, one part. `person()` stands, looks to -Y and has the feet on z=0 under `at`. `turn` is degrees to their left. `height` is always metres, 1.45 to 2.05\n\
             - Poses: stand, sit, crouch, kneel, wave, point, think, cheer, walk, run\n\
             - Points: `left_hand=(0.3,-0.4,1.1)`, also `right_hand`, `left_foot`, `right_foot`, `hips`, `head`, bring that part there from the pose. A point is in metres from the floor under them, before `turn` and `at`: +X is their left and -Y is ahead. Lower hips bend the knees, and a lower head bends the back. Out of reach gets the nearest pose, with a warning\n\
             - Expressions, 0 to 1 and they add up: smile, surprise, shout, oh, kiss, puff, tongue, frown, grimace, disgust, snarl, squint, scrunch, wink_left, wink_right, mouth_left, mouth_right\n\
             - Motion: `moves=[(\"walk\", (3,0,0)), (\"turn\", 90), (\"sit\", 2), (\"wave\", 2)]`, one after the other from `stand`, so leave `pose` out. `walk` turns and goes to a point of the scene, not one from the person as `left_hand` has. `turn` is degrees to their left, and the others are seconds: `stop`, `wave`, `talk`, `listen` and each pose, which they stay in until they walk, turn or take another\n\
             - A hill or stairs: `person(at=(-4,0,0), ground=land, moves=[(\"walk\", (4,0))])` stands and walks on that part or list of parts. No z of `at` or a walk counts then, and the walk follows each change of the land. One step is at most 0.15 of their height up or down. A tree on it: `tree | move(2, 1, height_at(land, 2, 1))`\n\
             - A conversation: two people turned to each other, one with `(\"talk\", 3)` while the other has `(\"listen\", 3)`. The mouth does not follow words\n\
             - `(\"look\", (1,0.4,1.6))` turns the head and the eyes to a point of the scene in 0.6 seconds, and they stay on it until a `walk` or a `turn`. Eyes are at 0.94 of the height, and of someone who sits at 0.73 of it and 0.17 of it behind `at`. Beyond 100 degrees to a side, or 35 in `think`, the body turns too, and who sits gets up\n\
             - `(\"reach\", (0.2,-0.4,1.1))` brings the palm of the nearest hand to a point of the scene in 0.8 seconds. It stays there until a `walk`, `turn` or other pose, and the other hand waves and talks. They do not walk or lean for it: stop 0.25 of their height before it. The answer says which hand, and how far it stays from a point out of reach. In `think` only the left hand can reach\n\
             - `(\"take\", \"cup\")` closes the nearest hand around a part of an earlier line, at most 0.15 m wide, and the part goes with the hand, upright, until `(\"put\", (2,0.1,0.9))` stands its foot on that point. One at a time. Write the part where it starts, without `animate`. Stop before it as for `reach`: a part too far away stays where it is, with a warning\n\
             - A chair, as shares of their height: the seat is 0.23 high, and goes from 0.16 to 0.35 behind the point where they stop. Walk to that point, turn their back to the chair, then `sit`\n\
             - Body, -1 to 1, 0 is the middle and the height stays: build, shoulders, chest, waist, hip_width, legs, arms. `face=7` is one of 32 other faces. Give each person of a group their own\n\
             - Hair: `hair=(r,g,b)` is its colour and brings brows. `haircut=` is short, close, full, bob (over the ears) or none (brows alone). Without `hair` there is neither\n\
             - Colours: `skin=(r,g,b)`, `top=`, `trousers=`, `shoes=`, `eyes=`. To change a person, edit its line: do not write a second one"
        ),
        ("deform",
            "Alchemesh-Pipe // Deform, Solidify & Smooth SDF Blending:\n\
             - `solidify(t, offset=-1.0, open_top=false)` — true vertex-normal offset shell (safe on concave/curved shapes)\n\
             - `deform(\"bend\"|\"twist\"|\"taper\", axis=x|y|z, angle=45, factor=0.5, subdivs=0)` — auto-subdivides & deforms\n\
             - `deform(\"curve\", path=[(x,y,z),...], axis=x|y|z)` — parallel-transport curve warp (accepts `bezier()`/`nurbs()`)\n\
             - `deform(\"lattice\", corners=[8 Vec3 points in (x,y,z) bit order: 000,100,010,110,001,101,011,111])` — trilinear 3D FFD cage\n\
             - `deform(\"noise\", amount=0.2, scale=1.0, octaves=4, seed=0)` — deterministic fBM normal displacement (accepts `amp=` alias); pair with `noise(x, y=0, z=0, seed=0)` in expressions and `scatter(part, count, seed=0, faces=)` for terrain/rock scatter\n\
             - `smooth_add(other, r, voxel_size=0)` (`sadd`), `smooth_cut(other, r, voxel_size=0)` (`scut`), `smooth_intersect(other, r, voxel_size=0)` (`sintersect`) — C¹ polynomial SDF smooth-filleted booleans (guaranteed WT=ok NM=0 B=0; preserves materials)"
        ),
        ("curves",
            "Alchemesh-Pipe // 2D Sketching, 2D Booleans & Curves:\n\
             - 2D primitives (return CCW loop): `rect2d(w, h, at=(0,0), r=0, segs=8)`, `circle2d(r, at=(0,0), segs=32)`, `ellipse2d(rx, ry, at=(0,0), segs=32)`, `slot2d(length, width, at=(0,0), segs=16)`, `regpoly2d(n, r, at=(0,0), rot=0)`\n\
             - 2D ops (pipeable or functional): `fillet2d(r, segs=6)`, `chamfer2d(d)`, `offset2d(d, join=\"miter\"|\"round\", segs=6)`, `union2d(b)`, `cut2d(b)`, `intersect2d(b)` — e.g. `rect2d(60, 40) | fillet2d(6) | cut2d(slot2d(20, 8)) | extrude2d(0, 5)`\n\
             - `bezier([(x,y,z),...], segs=24)` -> returns 3D path list for `tube()`, `sweep()`, `deform(\"curve\")`\n\
             - `nurbs([(x,y,z),...], degree=3, segs=32, weights=)` -> clamped Cox-de Boor NURBS 3D path\n\
             - `extrude2d(profile_or_region, z0, z1, holes=[[(x,y),...], ...])` -> watertight extrusion with automatic multi-loop hole/island nesting\n\
             - `sweep(profile2d, path3d, scale_end=1.0, scales=, cap=\"flat\"|\"round\"|\"round_tip\", twist=0.0, closed=false, up=)` -> tapered/twisted 3D rail sweep (`scale_end=0` or PCHIP `scales=[...]` forms watertight apex; `up=(0,0,1)` keeps upright)"
        ),
        ("uv",
            "Alchemesh-Pipe // Smooth Normals, Tangents & LSCM UVs:\n\
             - `smooth(angle=35, weighted=true)` / `flat()` — auto-smooth & area/angle-weighted normals in GLB\n\
             - Bare `smooth(50)` or bare `flat()` (no part) changes the default for every part that never calls `smooth()`/`flat()`\n\
             - `unwrap(angle=45, margin=0.01)` — LSCM UV unwrap, packed into [0,1]^2 (also emits glTF `TANGENT`)\n\
             - `box_uv(size=(width, height))` — the size of one image, from a corner of the part; `box_uv(rect=(0, 0, 1, 1), faces=\"front\")` — one whole image on one face. Then `mat(\"brick\", texture=\"brick.png\", faces=)`\n\
             - `tangents(mode=\"mikk\"|\"radial\", origin=, axis=)` — emit glTF `TANGENT` (`VEC4`); `\"radial\"` finds the axis of spun metal\n\
             - `vcolor(color=, low=, high=, ramp=[(pos, color), ...], axis=z, sun=, shadow=, ambient=0.35, steps=0, ao=0, faces=, multiply=false)` — bake vertex colors: height ramps, sun and shadow, toon steps, ambient occlusion\n\
             - `decimate(ratio=0.5)` or `decimate(faces=500)` — fewer triangles, still closed"
        ),
        ("remesh",
            "Alchemesh-Pipe // Remesh, Repair, Bisect & Import:\n\
             - `repair(weld_tol=0.0, fill_holes=true, fix_winding=true)` — welds vertices, removes degenerate and duplicate faces, splits T-junctions, prunes non-manifold fins, fixes winding and caps holes; sharp edges stay\n\
             - `remesh(voxel_size=0.0)` — Surface Nets voxel remesh (0 = auto diag/28; heals dirty/multi-shell meshes to watertight)\n\
             - `bisect(normal=(0,0,1), offset=0.0, clear_inner=false)` — plane cut with a planar cap unless an existing opening survives\n\
             - `load(\"path.glb|obj|stl\", union=false)` — a 3D file; `union=true` joins its shells, `clip=\"Walk\"` plays a .glb and keeps its clips\n\
             - `load(\"drawing.svg\", colors=true)` — each color in its place, and a shape covers what is under it (without it, a shape inside another one is its hole)\n\
             - `features(part)` — compile & cache compact CAD facts (planes, bores/bosses, symmetry, wall thickness)"
        ),
        ("scene",
            "Alchemesh-Pipe // Multi-Object Scene Graph, Contracts & Instancing:\n\
             - `assert <expr> [, \"msg\"]` — declarative spatial & kinematic contract (supports `== != < <= > >=`; fails with invariant violation + rollback): `grounded(part, z=0, tol=1e-4)`, `connected([part], tol=1e-4)`, `clearance(a, b)`, `swing_clear(moving, obstacle, origin=, axis=, deg=, steps=24, tol=0)`, `slide_clear(moving, obstacle, dir=, dist=, steps=24, tol=0)`, `section_loops(part, z)`, `section_area(part, z)`, `volume(part)`, `size_x(part)`, `size_y(part)`, `size_z(part)`.\n\
             - `part = expr | group(\"pavilion/drum\")` or `group(\"pavilion/drum\", [\"a\", \"b\"])` — build nested glTF parents. Both forms accept pivot=\"origin\" (default), \"base\", \"center\" or (x,y,z) in world units. Bounds include all descendants.\n\
             - `inst(proto, at=[(x,y,z),...], rot=[(rx,ry,rz),...], scale=..., group=\"pavilion/grille\", name=\"bar\")` — spawn lightweight instances sharing 1 `Arc<PolyMesh>` prototype (O(1) RAM, 1-line observe summary, shared glTF mesh). `inst(...) | move(...)`, `| rot(...)` and `| scale(...)` change the whole set. After it, `| change(17, move=(1,0,0), rot=, scale=)` changes only `bar_17`, from where it stands, and `| without(18)` takes that one out. Add `was=(x,y,z)`, its place before the change: when the script changes, the copy on that spot is the one, whatever its number.\n\
             - `joint(\"head\", [\"shade\", \"bulb\"], at=(x,y,z), limit=60)` — parts (names, also of `inst` sets) that turn together around a point, by at most `limit` degrees; `aim(\"head\", (x,y,z), along=(0,0,-1))` turns it until the direction `along` looks at the target. Files, pictures and the screen show the turned parts; measures and `lint` see them as written. `lock=true` keeps the target from being dragged. `reach(\"elbow\", (x,y,z), from=\"shoulder\", tip=(x,y,z), bend=(-1,0,0))` bends two joints so that `tip`, a point of the parts of the elbow at rest, comes to the target. Both bones keep their length, and `bend` is the side where the elbow goes at rest. A target that is too far or too close gets the nearest pose and a warning. For a foot or a hand, give it a joint of its own at the tip and write `tip=\"ankle\", turn=(0,0,0)`: it keeps the direction it was drawn with, flat on the ground, whatever the leg does. `turn` is degrees as in `rot`, in the axes of the scene, and can be `animate`. Give the target and what the hand holds one variable, `goal = (x,y,z)`, and change that line: both go together.\n\
             - `turn = animate(0, 360, seconds=6, ease=\"in_out\")` — a number that changes with time, or a point: `animate(keys=[(0, (0,0,1)), (2, (3,0,1))])`. With `ease=\"hold\"` a value stays until the next key and changes there, as a camera that cuts to another shot, and `(2, 8, \"hold\")` does it from one key. Use it in `move`, `rot`, `scale`, `aim`, `reach`, `inst` or `camera`, and in formulas. The scene lasts as long as its longest `animate` and starts again: end where it began for a loop without a jump, and `rot(0, 0, 3 * turn)` turns three times in it. The shape of a part has to stay: a `cut`, `add` or `union` after a `rot` or `move` that changes with time is refused, so put those last. `.glb` and `.gltf` files have the motion, and the others its first moment.\n\
             - `part | decal_anchor(\"label\", size=(w,h[,d]), at=(x,y,z), normal=(0,0,1), up=(0,1,0), mode=\"foil_sticker\")` — attach an OBB decal projection frame (auto-transforms with part & exports in glTF `extras` / `asset.extras.alchemesh_decals`).\n\
             - For three instances, use `scale=[(sx,sy,sz)]` for a shared scale or `scale=[(s,s,s), ...]` for individual sizes. A flat triple of unequal numbers is ambiguous.\n\
             - Automatic O(V) GLB deduplication also collapses identical/translated/rotated/scaled parts into 1 shared glTF mesh automatically.\n\
             - Engine-ready GLB nodes: bare `pivot(\"base\"|\"center\"|\"origin\")` sets every part's origin (geometry is stored relative to it; world placement unchanged); per part `| pivot(\"base\")` or a hinge point `| pivot((x,y,z))` (set last). A scene that uses part pivots keeps one mesh per part (no deduplication).\n\
             - Pass `scene: true` to MCP `export` (or `--scene` in `alchemesh eval` / `alchemesh render` / `alchemesh draw`) to export ALL named parts & instances together (`.glb`/`.blend` hierarchy, `.obj` `o <name>` groups, multi-`<object>` `.3mf`, multi-solid `.step`, combined `.stl`, and full-scene `.png`/`.svg` previews). Without `--scene`, only the last-modified part exports.\n\
             - `part | intent(\"seated\"|\"reveal\"|\"display\"|\"sheet\")` — declare intentional assembly contacts/reveals/thin backdrops so `lint` logs matching findings as `Info` while keeping `clean: true`.\n\
             - Prefix temporary/helper meshes with `_` (e.g. `_bar = ...`) so they stay local and do not appear in `scene.parts` or `scene: true` exports; remove an existing named part or instance set with `del(\"name\")`."
        ),
        ("stdlib",
            "Alchemesh-Pipe // Lazy Industrial-Design Standard Library (copy-paste `def` macros; all strict-watertight):\n\
             # 1. Counterbored fastener cutter (extends +/-eps to avoid coplanar caps):\n\
             def cbore_hole(r_thru, r_head, depth_head, h_total, eps=0.5) = cyl(r_thru, h_total + 2*eps, z0=-eps) | add(cyl(r_head, depth_head + 2*eps, z0=h_total - depth_head))\n\
             # 2. Heat-set threaded insert boss (e.g. M3: r_od=4.0, r_insert=2.0, h=8, depth_insert=5.5):\n\
             def heatset_boss(r_od, r_insert, h, depth_insert) = cyl(r_od, h, z0=0) | cut(cyl(r_insert, depth_insert + 1, z0=h - depth_insert))\n\
             # 3. Cantilever snap-fit latch (beam along +X, width w along Y, thickness+barb along +Z):\n\
             def snap_hook(len, w, t, barb, lip=1.5) = extrude2d([(0, 0), (len + lip, 0), (len + lip, t), (len, t + barb), (len, t), (0, t)], -w/2, w/2) | rot(90, 0, 0)\n\
             # 4. Right-triangular structural gusset rib (X=0..len, Z=0..h, thickness t on Y):\n\
             def gusset(len, h, t) = extrude2d([(0, 0), (len, 0), (0, h)], -t/2, t/2) | rot(90, 0, 0)\n\
             # 5. Print-in-place hinge knuckle + leaf (hinge axis along X, radial clearance `gap`):\n\
             def pip_hinge_leaf(r_pin, gap, wall, w_knuckle, l_leaf, t_leaf) = circle2d(r_pin + gap + wall) | union2d(rect2d(l_leaf, t_leaf, at=(r_pin + gap + wall*0.5 + l_leaf/2, 0))) | cut2d(circle2d(r_pin + gap)) | extrude2d(-w_knuckle/2, w_knuckle/2) | rot(0, 90, 0)\n\
             # 6. Living-hinge staggered kerf relief cut array (pass directly to `panel | cut(...)`):\n\
             def living_hinge_cuts(n_cols, pitch, slot_l, slot_w, h) = [box(slot_w, slot_l, h + 2, at=((i - (n_cols - 1)/2) * pitch, ((i % 2) - 0.5) * slot_l * 0.5, h/2)) for i in range(n_cols)]\n\
             # 7. Anti-rotation D-shaft (or D-bore cutter; flat of `flat_depth` cut off +X):\n\
             def d_shaft(r, flat_depth, h) = circle2d(r) | cut2d(rect2d(2*r, 2*r, at=(2*r - flat_depth, 0))) | extrude2d(0, h)\n\
             # 8. O-ring face/radial gland groove cutter (`z0=h - depth` with `depth + eps` for face gland):\n\
             def oring_groove(r_id, width, depth, z0=0) = pipe(r_id + width, r_id, depth, z0=z0)"
        ),
        ("limits", concat!(
            "Alchemesh-Pipe // Script, Geometry & Import Limits:\n\
             - Statements per eval: 4,096 default (1,024 in alchemesh-server); split across eval calls or use comprehensions/at=[]/inst()\n\
             - Faces per part / prototype: 4,000,000 max, and 8,000,000 in all parts of a scene together (`subsurf` at most 4 levels in a call: repeat it for more, as in `| subsurf(4) | subsurf(4) | subsurf(1)`; `icosphere` subdiv 0..5 = 20..20,480 faces)\n\
             - Work budget: ", limit!(work), " units per eval, 1 for each value calculated and each list item made or copied, about 7 for each face of the larger mesh that goes in or out of an operation. Loops, macro calls, joined lists, `scatter()` and `fn=` formulas have no limit of their own\n\
             - `at=[...]` and boolean batches: ", limit!(batch), " items max per call (multi-tool boolean: `tools * placements <= ", limit!(batch), "`)\n\
             - Patterns: `array()` / `radial()` max 256 copies (64 overlapping CSG unions); use `inst(proto, at=[...])` for larger counts\n\
             - Macros & nesting: ", limit!(macro_depth), " call depth, ", limit!(parse_depth), " parser levels (~63 nested parens/brackets), 16 MiB string joins/eval\n\
             - Segment ranges: `bevel` segs 1..8 (1..32 on vertical and rim edges); `revolve`/`pipe` segs 3..128; `loft` segs 8..128; `torus` segs 3..96, rings 3..48; `sphere` rings 3..48\n\
             - Imports (`load`/`load_scene`): 200 MB file size, 4,000,000 faces, 4,096 instances, 16,384 node visits; MCP frame limit 16 MiB"
        )),
];

/// Progressive on-demand domain specs (loaded only when requested).
pub fn spec_topic(topic: &str) -> Result<&'static str, String> {
    static TEXTS: LazyLock<Vec<(&str, String)>> = LazyLock::new(|| {
        TOPICS.iter().map(|(name, text)| (*name, operations::complete_topic(name, text))).collect()
    });
    let topic = topic.trim().to_lowercase();
    let name = match topic.as_str() {
        "normals" => "uv",
        "lib" | "library" | "hardware" | "macros" | "idioms" => "stdlib",
        name => name,
    };
    TEXTS.iter().find(|(known, _)| *known == name).map(|(_, text)| text.as_str()).ok_or_else(|| {
        let valid = TOPICS.map(|(known, _)| known).join(", ");
        format!("unknown spec topic '{topic}' (valid: {valid})")
    })
}

/// A text about the language, with the limits of this program. The texts themselves have the usual ones.
pub fn with_limits(text: &'static str) -> Cow<'static, str> {
    let now = limits();
    if now == USUAL {
        return text.into();
    }
    let with_commas = |number: usize| -> String {
        let digits = number.to_string();
        digits.char_indices().flat_map(|(i, digit)| [(i > 0 && (digits.len() - i) % 3 == 0).then_some(','), Some(digit)]).flatten().collect()
    };
    let short = match now.faces {
        faces if faces % 1_000_000 == 0 => format!("{}M", faces / 1_000_000),
        faces if faces % 1000 == 0 => format!("{}k", faces / 1000),
        faces => faces.to_string(),
    };
    text.replace("4M faces/", &format!("{short} faces/"))
        .replace("4,000,000", &with_commas(now.faces))
        .replace("8,000,000", &with_commas(now.scene_faces()))
        .replace("200 MB file size", &format!("{} MB file size", now.file_bytes >> 20))
        .into()
}

/// Concise reference and EBNF for Alchemesh-DSL (compact positional notation).
pub const SPEC_COMPACT: &str = r#"Alchemesh-DSL (Z-up, default meters, watertight 3D line DSL; last modified part exports):
# starts a comment.
EBNF:
  stmt := 'new' ID prim | ('add'|'sub'|'int') ID (ID|prim) ['@' x y z (',' x y z)*] | mod | tx
  prim := 'box' sx sy sz [opts] | 'cyl' r h [segs] [ax] [opts] | 'cone' r0 r1 h [segs] [ax] [opts]
        | 'sph' r [opts] | 'ico' r [subdiv] [opts] | 'tor' R r [opts] | 'rev' segs r0,z0 r1,z1 ...
        | 'arc' cx cy cz rx rz a0 a1 r [segs] | 'tube' r x0,y0,z0 ... | 'ext2' z0 z1 x0,y0 ...
  opts := ('@' x y z | 'z0' z | 'ax' x|y|z | 'rot' rx ry rz)*
  mod  := 'bev' ID vertical|top_rim|bottom_rim|outer_rim|sharp|all w [segs]
        | 'shl' ID t [open|closed] | 'ext' ID top|bottom|sides d | 'ins' ID top|bottom a [d]
        | 'subdiv' ID n | 'mov'|'rot'|'scl' ID a b c | 'z0' ID z | 'mir' ID x|y|z
  tx   := 'ckpt' ID | 'rb' ID | 'undo' | 'units' m|cm|mm|um|in|ft
Notes: centered unless `@ x y z` or `z0 z`. `cyl` 6 segs vertices at k*60deg. Open `rev` profiles close to r=0. Repeat the first r,z pair for a ring. `arc` is XZ ellipse (deg)."#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_unknown_kwargs_and_clamp_warnings() {
        let mut s = Scene::new();
        s.strict_manifold = true;
        // Unknown kwarg rejected
        let err = eval_script(&mut s, Dialect::Pipe, "p = box(1, 1, 1, foo=3)").unwrap_err();
        assert!(err.contains("unknown keyword argument 'foo'"), "err={err}");

        // Typo triggers "did you mean" suggestion
        let err2 = eval_script(&mut s, Dialect::Pipe, "p = box(1, 1, 1, widht=2)").unwrap_err();
        assert!(err2.contains("did you mean 'width'"), "err2={err2}");

        let err3 = eval_script(
            &mut s,
            Dialect::Pipe,
            "p = box(1, 1, 1) | bevel(vertical, 0.1, wdth=0.2)",
        )
        .unwrap_err();
        assert!(err3.contains("did you mean 'width'"), "err3={err3}");

        // Equal counts connect directly, so there is no resampling clamp.
        let obs = eval_script(
            &mut s,
            Dialect::Pipe,
            "p = loft([(0, [(-1,-1),(1,-1),(1,1),(-1,1)]), (2, [(-0.5,-0.5),(0.5,-0.5),(0.5,0.5),(-0.5,0.5)])], segs=200)",
        )
        .unwrap();
        assert!(obs.ok);
        assert!(obs.warnings.is_empty(), "{:?}", obs.warnings);

        // Mixed counts require resampling and must warn about the clamp.
        let obs = eval_script(
            &mut s,
            Dialect::Pipe,
            "p = loft([(0, [(-1,-1),(1,-1),(1,1),(-1,1)]), (2, [(-0.5,-0.5),(0.5,-0.5),(0,0.5)])], segs=200)",
        )
        .unwrap();
        assert!(obs.ok);
        assert!(
            obs.warnings
                .iter()
                .any(|w| w.contains("loft: segs=200 clamped to 128")),
            "expected clamp warning, got {:?}",
            obs.warnings
        );
        assert!(obs.text.contains("WARN:"));
    }

    #[test]
    fn test_units_statement_sets_scene_unit_and_exports() {
        for (dialect, script) in [
            (Dialect::Pipe, "units(\"mm\")\ncase = box(100, 50, 20)"),
            (Dialect::Pipe, "case = box(100, 50, 20)\nunits(unit=\"MM\")"),
            (Dialect::Compact, "units mm\nnew case box 100 50 20"),
        ] {
            let mut s = Scene::new();
            s.strict_manifold = true;
            let obs = eval_script(&mut s, dialect, script).unwrap();
            assert_eq!(s.unit, alchemesh_core::Unit::Millimeter, "script: {script}");
            assert!(obs.text.contains("unit=mm"), "obs={}", obs.text);
            let mesh = s.merged_mesh(None).unwrap();
            let step = String::from_utf8(s.export_mesh_bytes(&mesh, "step").unwrap()).unwrap();
            assert!(step.contains("SI_UNIT(.MILLI.,.METRE.)"));
            let zip = s.export_mesh_bytes(&mesh, "3mf").unwrap();
            assert!(String::from_utf8_lossy(&zip).contains("<model unit=\"millimeter\""));
        }
    }

    #[test]
    fn test_units_default_and_errors_roll_back() {
        let mut s = Scene::new();
        let obs = eval_script(&mut s, Dialect::Pipe, "p = box(1, 1, 1)").unwrap();
        assert_eq!(s.unit, alchemesh_core::Unit::Meter);
        assert!(
            !obs.text.contains("unit="),
            "default metre scenes omit the unit= suffix"
        );

        let err = eval_script(&mut s, Dialect::Pipe, "units(\"parsec\")").unwrap_err();
        assert!(err.contains("unknown unit 'parsec'"), "err={err}");
        assert!(eval_script(&mut s, Dialect::Pipe, "units()").is_err());
        assert!(eval_script(&mut s, Dialect::Compact, "units").is_err());

        // A later failure in the same script undoes the unit change too.
        assert!(eval_script(
            &mut s,
            Dialect::Pipe,
            "units(\"in\")\nq = box(1, 1, nope=2)"
        )
        .is_err());
        assert_eq!(s.unit, alchemesh_core::Unit::Meter);
    }

    #[test]
    fn test_multi_segment_general_and_seam_bevel() {
        let mut s = Scene::new();
        s.strict_manifold = true;
        let obs1 = eval_script(
            &mut s,
            Dialect::Pipe,
            "a = box(2, 2, 2) | bevel(all, 0.3, segs=1)",
        )
        .unwrap();
        assert!(obs1.ok);
        let f1 = s.get_part("a").unwrap().faces.len();

        let obs4 = eval_script(
            &mut s,
            Dialect::Pipe,
            "b = box(2, 2, 2) | bevel(all, 0.3, segs=4)\n\
             d = box(3, 3, 2) | bevel(between(top, sides), 0.2, segs=3)",
        )
        .unwrap();
        assert!(obs4.ok, "{}", obs4.text);
        assert!(
            obs4.warnings.is_empty(),
            "unexpected warnings: {:?}",
            obs4.warnings
        );
        assert!(s.get_part("b").unwrap().faces.len() > f1 * 4);

        let obs_seam = eval_script(
            &mut s,
            Dialect::Pipe,
            "c = box(4, 4, 1) | cut(cyl(0.8, 3)) | bevel(seam, 0.12, segs=3)",
        )
        .unwrap();
        assert!(obs_seam.ok, "{}", obs_seam.text);
        assert!(
            !obs_seam
                .warnings
                .iter()
                .any(|w| w.contains("fell back to 1-segment")),
            "seam bevel should emit multi-segment fillet, got {:?}",
            obs_seam.warnings
        );

        // segs > 8 still emits clamp warning cleanly
        let obs_clamp = eval_script(
            &mut s,
            Dialect::Pipe,
            "e = box(2, 2, 2) | bevel(all, 0.3, segs=12)",
        )
        .unwrap();
        assert!(
            obs_clamp
                .warnings
                .iter()
                .any(|w| w.contains("clamped to 8")),
            "expected segs clamp warning, got {:?}",
            obs_clamp.warnings
        );
    }

    #[test]
    fn test_deform_curve_positional_axis() {
        let mut s = Scene::new();
        s.strict_manifold = true;
        let obs = eval_script(
            &mut s,
            Dialect::Pipe,
            "p = box(2, 0.4, 0.4) | deform(\"curve\", [(0,0,0), (1,0.3,0), (2,0,0)], \"x\")",
        )
        .unwrap();
        assert!(obs.ok, "{}", obs.text);
        let p = s.get_part("p").unwrap();
        let bb = p.aabb();
        assert!(
            bb.max.y > 0.35,
            "expected X-axis curve warp to displace in Y, got bbox={bb:?}"
        );
    }

    #[test]
    fn test_features_query_in_pipe() {
        let mut s = Scene::new();
        s.strict_manifold = true;
        let obs = eval_script(
            &mut s,
            Dialect::Pipe,
            "units(\"mm\")\n\
             plate = box(40, 20, 4) | cut(cyl(5, 10))\n\
             n = features(plate)\n",
        )
        .unwrap();
        assert!(obs.ok, "{}", obs.text);
        assert!(obs.text.contains("features(plate):"), "{}", obs.text);
        assert!(obs.text.contains("planes(6):"), "{}", obs.text);
        assert!(obs.text.contains("cylinders(1):"), "{}", obs.text);
        assert!(obs.text.contains("bore axis=+z r=5.000"), "{}", obs.text);
        assert!(obs.text.contains("unit=mm"), "{}", obs.text);
        assert_eq!(s.get_scalar("n"), Some(7.0));
    }

    #[test]
    fn test_topic_usage_hints_on_error_and_spec_discovery() {
        for op in [
            "solidify", "deform", "bezier", "nurbs", "sweep", "unwrap", "decimate", "remesh",
            "bisect", "load",
        ] {
            assert!(
                SPEC_PIPE.contains(op),
                "SPEC_PIPE should advertise topic op '{op}'"
            );
        }
        let mut s = Scene::new();
        s.strict_manifold = true;

        let e_solidify =
            eval_script(&mut s, Dialect::Pipe, "a = box(1,1,1) | solidify()").unwrap_err();
        assert!(
            e_solidify.contains("(usage: solidify(t, offset=-1.0, open_top=false))"),
            "{e_solidify}"
        );

        let e_deform = eval_script(&mut s, Dialect::Pipe, "a = box(1,1,1) | deform()").unwrap_err();
        assert!(e_deform.contains("(usage: deform("), "{e_deform}");

        let e_sweep = eval_script(&mut s, Dialect::Pipe, "a = sweep()").unwrap_err();
        assert!(
            e_sweep.contains("(usage: sweep(profile2d, path3d"),
            "{e_sweep}"
        );

        let e_bisect =
            eval_script(&mut s, Dialect::Pipe, "a = box(1,1,1) | bisect(normal=123)").unwrap_err();
        assert!(
            e_bisect.contains("(usage: bisect(normal=(0,0,1), offset=0.0, clear_inner=false))"),
            "{e_bisect}"
        );

        let e_load = eval_script(&mut s, Dialect::Pipe, "a = load()").unwrap_err();
        assert!(
            e_load.contains("(usage: load(\"path.glb|obj|stl\"") && e_load.contains("union="),
            "{e_load}"
        );
    }

    #[test]
    fn test_documented_limits_and_actionable_limit_errors() {
        assert!(SPEC_PIPE.contains("Limits:"), "{SPEC_PIPE}");
        let lim = spec_topic("limits").expect("limits topic");
        assert!(lim.contains("4,096") && lim.contains("4,000,000") && lim.contains("512"), "{lim}");

        let mut s = Scene::new();
        s.max_statements = 2;
        let e_stmt = eval_script(&mut s, Dialect::Pipe, "a=1\nb=2\nc=3").unwrap_err();
        assert!(
            e_stmt.contains("maximum statement limit (2)") && e_stmt.contains("split across multiple eval calls"),
            "{e_stmt}"
        );

        let mut s2 = Scene::new();
        let e_arr = eval_script(&mut s2, Dialect::Pipe, "p = box(1,1,1) | array(257, step=(2,0,0))").unwrap_err();
        assert!(
            e_arr.contains("exceeds limit (256)") && e_arr.contains("inst(proto, at=[...])"),
            "{e_arr}"
        );

        let e_rad = eval_script(&mut s2, Dialect::Pipe, "p = box(1,1,1) | radial(257, r=5)").unwrap_err();
        assert!(
            e_rad.contains("exceeds limit (256)") && e_rad.contains("inst(proto, at=[...], rot=[...])"),
            "{e_rad}"
        );

        s2.max_faces_per_part = 500;
        let e_sub = eval_script(&mut s2, Dialect::Pipe, "p = sphere(1, segs=16, rings=12) | subsurf(2)")
            .unwrap_err();
        assert!(
            e_sub.contains("max_faces_per_part") && e_sub.contains("Lower levels"),
            "{e_sub}"
        );
    }
}
