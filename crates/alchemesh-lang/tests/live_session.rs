//! A session that runs a script again gives the answer of a new scene that runs it once.
//!
//! Each case of `STALE` is a way in which a kept result can be wrong. The list was written before
//! the session, from everything that a statement can depend on besides its own text. The scripts of
//! a case run one after the other in one session, and each answer is compared with a new scene.

use alchemesh_core::invariants::LintOptions;
use alchemesh_core::mesh::{Face, PolyMesh};
use alchemesh_core::{Observation, Scene};
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script_typed, Dialect, LangError};
use std::collections::hash_map::DefaultHasher;
use std::fmt::Write;
use std::hash::Hasher;
use std::mem::size_of;
use std::path::Path;
use std::sync::Arc;

/// Writes everything that a script leaves: the meshes with their operation ids and certificates, the
/// measures, the warnings, the settings and the exported file.
fn describe(scene: &Scene, out: &mut impl Write) -> std::fmt::Result {
    for name in scene.part_names() {
        writeln!(out, "{name} = {:?}", scene.get_part(&name))?;
    }
    for node in scene.placed_nodes() {
        writeln!(out, "node {} {:?} {:?}", node.name, node.trs, node.group)?;
        // Copies share a shape, so the first one of each set says it.
        if node.name.ends_with("_0") {
            writeln!(out, "{:?}", node.mesh)?;
        }
    }
    writeln!(out, "{:?} {:?} {:?} {:?}", scene.unit, scene.export_settings, scene.chord_tol(), scene.scalars())?;
    writeln!(out, "{:?} {:?} {:?}", scene.cameras(), scene.lights(), scene.consumed_helper_names())?;
    writeln!(out, "{:?} revision {} operations {}", scene.last_part_name(), scene.revision(), scene.op_count())?;
    writeln!(out, "{:?}\n{:?}", scene.subsurf_seam_warnings, scene.lint(LintOptions::default()))?;
    if scene.last_part_name().is_some() {
        writeln!(out, "{:?}", scene.export_scene_glb_bytes(true))?;
    }
    Ok(())
}

fn state(scene: &Scene) -> String {
    let mut out = String::new();
    describe(scene, &mut out).expect("a text takes everything");
    out
}

/// The observation or the error, without the time that it took.
fn answer(result: Result<Observation, LangError>) -> Result<String, LangError> {
    result.map(|mut seen| {
        seen.text = seen.text.split_once("ms] ").map(|(_, rest)| rest.to_string()).unwrap_or(seen.text);
        seen.elapsed_ms = 0.0;
        format!("{seen:?}")
    })
}

/// What happens to a session between two runs, or in one.
enum Step<'a> {
    Run(&'a str),
    Attach(&'a str, &'a str),
    Configure(fn(&mut Scene)),
}
use Step::{Attach, Configure, Run};

/// Does the steps in a session, and runs each script also in a new scene with the same files.
fn follow(mut start: Scene, what: &str, steps: &[Step]) -> Session {
    let mut session = Session::new(start.clone(), DEFAULT_MEMORY);
    let mut last = state(session.scene());
    for (at, step) in steps.iter().enumerate() {
        let script = match step {
            Run(script) => script,
            Attach(name, text) => {
                start.insert_asset(*name, text.as_bytes().to_vec());
                session.insert_asset(*name, text.as_bytes().to_vec());
                continue;
            }
            Configure(change) => {
                change(&mut start);
                session.configure(change);
                continue;
            }
        };
        let mut fresh = start.clone();
        let expected = answer(eval_script_typed(&mut fresh, Dialect::Pipe, script));

        let given = answer(session.run(script));

        assert_eq!(given, expected, "{what}, step {at}:\n{script}");
        if expected.is_ok() {
            last = state(&fresh);
        }
        let now = state(session.scene());
        assert!(now == last, "{what}, step {at}:\n{script}\n{}", first_difference(&now, &last));
    }
    session
}

fn run_all(start: Scene, what: &str, scripts: &[&str]) {
    let steps: Vec<Step> = scripts.iter().copied().map(Run).collect();
    follow(start, what, &steps);
}

fn first_difference(a: &str, b: &str) -> String {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let at = a.iter().zip(&b).take_while(|(a, b)| a == b).count();
    let around = |text: &[char]| text[at.saturating_sub(200)..(at + 200).min(text.len())].iter().collect::<String>();
    format!("session: ...{}...\nnew:     ...{}...", around(&a), around(&b))
}

fn scene(strict: bool) -> Scene {
    let mut scene = Scene::new();
    scene.strict_manifold = strict;
    scene.allow_fs_import = false;
    scene
}

const PLATE: &str = "plate = box(4, 2, 1) | cut(cyl(0.3, 3))";

/// What can make a kept result wrong, and scripts that show it.
const STALE: &[(&str, &[&str])] = &[
    (
        "a number that the statement reads",
        &["w = 2\na = box(w, 1, 1)", "w = 3\na = box(w, 1, 1)", "w = 1 + 2\na = box(w, 1, 1)", "a = box(w, 1, 1)"],
    ),
    (
        "a variable that the statement reads through others",
        &[
            "w = 2\nd = w * 2\nps = [(0, 0), (d, 0), (0, d)]\na = extrude2d(ps, 0, 1)",
            "w = 1\nd = w * 2\nps = [(0, 0), (d, 0), (0, d)]\na = extrude2d(ps, 0, 1)",
        ],
    ),
    (
        "a name that the body of a macro takes from the caller",
        &[
            "w = 2\ndef slab(h) = box(w, w, h)\na = slab(1)",
            "w = 3\ndef slab(h) = box(w, w, h)\na = slab(1)",
            "w = 3\ndef slab(h=w) = box(1, 1, h)\na = slab()",
            "w = 1\ndef slab(h=w) = box(1, 1, h)\na = slab()",
        ],
    ),
    (
        "a macro that changes, or that a macro calls",
        &[
            "def one() = 1\ndef two() = one() * 2\na = box(two(), 1, 1)",
            "def one() = 2\ndef two() = one() * 2\na = box(two(), 1, 1)",
            "def two() = 3\na = box(two(), 1, 1)",
        ],
    ),
    (
        "a macro that takes the name of an operation of the step form",
        &[
            "a = box(1, 1, 1) | lift(2)",
            "def lift(m, z) = m | move(0, 0, z)\na = box(1, 1, 1) | lift(2)",
            "def lift(m, z) = m | move(z, 0, 0)\na = box(1, 1, 1) | lift(2)",
        ],
    ),
    (
        "a word that becomes a name",
        &[
            "a = box(1, 1, 1) | mirror(x)\nb = cyl(1, 2, axis=x)",
            "x = \"y\"\na = box(1, 1, 1) | mirror(x)\nb = cyl(1, 2, axis=x)",
            "top = \"bottom\"\nc = box(1, 1, 1) | extrude(top, 1)",
            "c = box(1, 1, 1) | extrude(top, 1)",
        ],
    ),
    (
        "a function kept in a variable, and a macro given by its name",
        &[
            "f = (p, n) -> (p, 0, 0)\ng = f\na = box(1, 1, 1) | unwrap() | vcolor(fn=(p, n) -> (1, 0, 0))",
            "k = 1\nf = (p, n) -> (k, 0, 0)\na = box(1, 1, 1) | vcolor(fn=f)",
            "k = 0\nf = (p, n) -> (k, 0, 0)\na = box(1, 1, 1) | vcolor(fn=f)",
            "k = 0\ndef f(p, n) = (0, 1, k)\na = box(1, 1, 1) | vcolor(fn=\"f\")",
            "k = 0\ndef f(p, n) = (0, 0, 1)\na = box(1, 1, 1) | vcolor(fn=\"f\")",
        ],
    ),
    (
        "a loop that hides a name for a while",
        &[
            "i = 5\nps = [box(1, 1, 1, at=(i * 2, 0, 0)) for i in range(3)]\na = union(ps)\nb = box(i, 1, 1)",
            "i = 6\nps = [box(1, 1, 1, at=(i * 2, 0, 0)) for i in range(3)]\na = union(ps)\nb = box(i, 1, 1)",
            "n = 4\nps = [box(1, 1, 1, at=(i * 2, 0, 0)) for i in range(n)]\na = union(ps)",
        ],
    ),
    (
        "a part that another statement replaces, deletes or refines",
        &[
            "a = box(1, 1, 1)\nb = a | move(3, 0, 0)\na = box(2, 2, 2)\nc = a | add(b)",
            "a = box(1, 1, 1)\nb = a | move(4, 0, 0)\na = box(2, 2, 2)\nc = a | add(b)",
            "a = box(1, 1, 1)\nb = a | move(4, 0, 0)\nc = a | add(b)",
            "a = box(1, 1, 1)\nb = a | move(4, 0, 0)\ndel(\"b\")\nc = a",
            "a = box(1, 1, 1)\na = a | bevel(all, 0.1)\nb = a | move(4, 0, 0)",
            "a = box(1, 1, 1)\nb = a | move(4, 0, 0)",
        ],
    ),
    (
        "a statement that is no longer there, or that changes places",
        &[
            "a = box(1, 1, 1)\nb = box(2, 2, 2, at=(5, 0, 0))\nc = cyl(1, 1, at=(9, 0, 0))",
            "a = box(1, 1, 1)\nc = cyl(1, 1, at=(9, 0, 0))",
            "c = cyl(1, 1, at=(9, 0, 0))\na = box(1, 1, 1)",
            "",
            "c = cyl(1, 1, at=(9, 0, 0))\na = box(1, 1, 1)",
        ],
    ),
    (
        "the operation ids, which grow with every statement before",
        &[
            "a = box(1, 1, 1)\nb = a | add(box(1, 1, 1, at=(0.5, 0.5, 0.5)))\nc = b | bevel(seam, 0.05)",
            "z = box(1, 1, 1, at=(9, 0, 0)) | move(1, 0, 0) | rot(0, 0, 5)\na = box(1, 1, 1)\nb = a | add(box(1, 1, 1, at=(0.5, 0.5, 0.5)))\nc = b | bevel(seam, 0.05)",
            "a = box(1, 1, 1)\nb = a | add(box(1, 1, 1, at=(0.5, 0.5, 0.5)))\nc = b | bevel(seam, 0.06)",
        ],
    ),
    (
        "the order of the operands, which the operation ids tell",
        &[
            "_a = box(1, 1, 1)\n_b = box(1, 1, 1, at=(0.5, 0.5, 0.5))\nc = _a | add(_b)\nd = c | bevel(seam, 0.05)",
            "_b = box(1, 1, 1, at=(0.5, 0.5, 0.5))\n_a = box(1, 1, 1)\nc = _a | add(_b)\nd = c | bevel(seam, 0.05)",
        ],
    ),
    (
        "the newest operation in a part, which is another one when two lines change places",
        &[
            "_p = box(2, 2, 1) | cut(cyl(0.3, 3))\n_q = box(2, 2, 1, at=(5, 0, 0)) | cut(cyl(0.6, 3, segs=12, at=(5, 0, 0)))\nc = merge([_p, _q]) | bevel(seam, 0.05)",
            "_q = box(2, 2, 1, at=(5, 0, 0)) | cut(cyl(0.6, 3, segs=12, at=(5, 0, 0)))\n_p = box(2, 2, 1) | cut(cyl(0.3, 3))\nc = merge([_p, _q]) | bevel(seam, 0.05)",
        ],
    ),
    (
        "the unit and the tolerance of the arcs",
        &[
            "units(\"mm\")\na = cyl(1, 1)\nn = features(a)",
            "units(\"in\")\na = cyl(1, 1)\nn = features(a)",
            "chord_tol(0.01)\na = cyl(1, 1)\nb = circle2d(3) | extrude2d(0, 1)",
            "chord_tol(0.0001)\na = cyl(1, 1)\nb = circle2d(3) | extrude2d(0, 1)",
            "a = cyl(1, 1)\nb = circle2d(3) | extrude2d(0, 1)",
            "a = cyl(1, 1)\nunits(\"mm\")\nb = circle2d(3) | extrude2d(0, 1)",
        ],
    ),
    (
        "the defaults of the whole scene",
        &[
            "smooth(50)\npivot(\"base\")\na = cyl(1, 1)",
            "smooth(20)\na = cyl(1, 1)",
            "flat()\na = cyl(1, 1)\nsmooth(20)\nsmooth(20)",
            "a = cyl(1, 1)",
        ],
    ),
    (
        "cameras, lights, groups and instances, which change the scene and not a value",
        &[
            "a = box(1, 1, 1)\ncamera(eye=(5, 5, 5))\nlight(\"point\", at=(1, 2, 3))\ngroup(\"g/h\", [\"a\"])",
            "a = box(1, 1, 1)\nb = a | move(2, 0, 0) | group(\"k\", pivot=\"base\")\ncamera(eye=(5, 5, 5))\ncamera(eye=(5, 5, 5))",
            "_p = box(1, 1, 1)\ninst(_p, at=[(0, 0, 0), (2, 0, 0)], name=\"peg\")\na = box(1, 1, 1, at=(0, 5, 0))",
            "_p = box(1, 2, 1)\ninst(_p, at=[(0, 0, 0), (2, 0, 0)], name=\"peg\")\na = box(1, 1, 1, at=(0, 5, 0))",
            "a = box(1, 1, 1, at=(0, 5, 0))",
        ],
    ),
    (
        "a part with the name of an instance that came later",
        &[
            "peg_0 = box(1, 1, 1)",
            "_p = box(1, 1, 1)\ninst(_p, at=[(0, 0, 0), (2, 0, 0)], name=\"peg\")\npeg_0 = box(1, 1, 1)",
            "peg_0 = box(1, 1, 1)\n_p = box(1, 1, 1)\ninst(_p, at=[(0, 0, 0), (2, 0, 0)], name=\"peg\")",
        ],
    ),
    (
        "a checkpoint and the return to it",
        &[
            "w = 1\na = box(w, 1, 1)\ncheckpoint(\"s\")\na = box(2, 2, 2)\nb = a | move(3, 0, 0)\nrollback(\"s\")\nc = a | move(5, 0, 0)",
            "w = 2\na = box(w, 1, 1)\ncheckpoint(\"s\")\na = box(2, 2, 2)\nb = a | move(3, 0, 0)\nrollback(\"s\")\nc = a | move(5, 0, 0)",
            "a = box(1, 1, 1)\ncheckpoint(\"s\")\na = box(2, 2, 2)\ncheckpoint(\"s\")\na = box(3, 3, 3)\nrollback(\"s\")\nc = a | move(5, 0, 0)",
            "a = box(1, 1, 1)\ncheckpoint(\"s\")\na = box(3, 3, 3)\nrollback(\"s\")\nc = a | move(5, 0, 0)",
        ],
    ),
    (
        "a question about the whole scene",
        &[
            "a = box(1, 1, 1)\nb = box(1, 1, 1, at=(1, 0, 0))\nok = connected()",
            "a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))\nok = connected()",
            "a = box(1, 1, 1)\nassert connected()",
            "a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))\nassert connected()",
        ],
    ),
    (
        "a measure and an assertion about parts that move",
        &[
            "a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))\ng = clearance(a, b)\nassert g > 1, \"far\"\nsection(a, 0)",
            "a = box(1, 1, 1)\nb = box(1, 1, 1, at=(4, 0, 0))\ng = clearance(a, b)\nassert g > 1, \"far\"\nsection(a, 0)",
            "a = box(1, 1, 1)\nb = box(1, 1, 1, at=(1.5, 0, 0))\ng = clearance(a, b)\nassert g > 1, \"far\"\nsection(a, 0)",
        ],
    ),
    (
        "the line that a warning names",
        &[
            "a = box(1, 1, 1) | color(2, 0, 0)\nb = sphere(1, segs=400, at=(5, 0, 0))",
            "\n\na = box(1, 1, 1) | color(2, 0, 0)\nb = sphere(1, segs=400, at=(5, 0, 0))",
            "def red(m) = m | color(2, 0, 0)\na = red(box(1, 1, 1))",
            "\ndef red(m) = m | color(2, 0, 0)\na = red(box(1, 1, 1))",
            "def red(m) = m | color(2, 0, 0)\n\na = red(box(1, 1, 1))",
            "f = m -> 1\n\ndef red(m) = m | color(2, 0, 0)\na = red(box(1, 1, 1))",
        ],
    ),
    (
        "a material that has only a name, which looks at the materials of the other parts",
        &[
            "a = box(1, 1, 1) | mat(\"oak\", color=(1, 0, 0))\nb = box(1, 1, 1, at=(3, 0, 0)) | mat(\"oak\")",
            "a = box(1, 1, 1) | mat(\"pine\", color=(1, 0, 0))\nb = box(1, 1, 1, at=(3, 0, 0)) | mat(\"oak\")",
            "a = box(1, 1, 1) | mat(\"oak\", color=(1, 0, 0))\nc = box(1, 1, 1, at=(6, 0, 0)) | mat(\"oak\")\nb = box(1, 1, 1, at=(3, 0, 0)) | mat(\"oak\")",
            "a = box(1, 1, 1) | mat(\"oak\", color=(1, 0, 0))\n\nb = box(1, 1, 1, at=(3, 0, 0)) | mat(\"oak\")",
        ],
    ),
    (
        "a scalar and a part that take the name of each other",
        &["a = 1\na = box(1, 1, 1)\nb = a", "a = box(1, 1, 1)\na = 1\nb = a", "a = 1\nb = a", "a = top", "a = top\na = box(1, 1, 1)"],
    ),
    (
        "the operands that a part uses up",
        &[
            "pin = cyl(0.2, 3)\nplate = box(4, 2, 1) | cut(pin)",
            "pin = cyl(0.2, 3)\nplate = box(4, 2, 1)",
            "pin = cyl(0.2, 3)\nplate = box(4, 2, 1) | cut(pin)\npin = cyl(0.3, 3)",
            "a = box(1, 1, 1)\nb = a | bevel(all, 0.1)",
        ],
    ),
    (
        "an error, which is never kept, and the script after it",
        &[
            PLATE,
            "plate = box(4, 2, 1) | cut(cyl(0.3, 3)) | bevle(all, 0.1)",
            "plate = box(4, 2, 1) | cut(cyl(0.3, 3)",
            "plate = box(4, 2, 1) | cut(cyl(0.3, 3))\nb = plat | move(1, 0, 0)\nc = box(1, 1, 1, colour=3)",
            PLATE,
            "plate = box(4, 2, 1) | cut(cyl(0.3, 3))\nassert volume(plate) > 100",
            "plate = box(4, 2, 1) | cut(cyl(0.3, 3))\nassert volume(plate) > 1",
        ],
    ),
    (
        "the same text more than once",
        &[
            "_t = box(1, 1, 1)\na = _t | move(1, 0, 0)\n_t = box(1, 1, 1)\nb = _t | move(5, 0, 0)\n_t = box(1, 1, 1)",
            "_t = box(1, 1, 1)\n_t = box(1, 1, 1)\nb = _t | move(5, 0, 0)\na = _t | move(1, 0, 0)",
            "n = 1\nn = n + 1\nn = n + 1\na = box(n, 1, 1)",
            "n = 2\nn = n + 1\nn = n + 1\na = box(n, 1, 1)",
        ],
    ),
    (
        "two parts from the same text, joined, when the operation ids change",
        &[
            "_t = box(1, 1, 1)\n_a = _t\n_t = box(1, 1, 1)\nc = merge([_a | move(3, 0, 0), _t])",
            "_t = box(1, 1, 1)\n_a = _t\n_t = box(1, 1, 1)\nc = merge([_a | move(3, 0, 0), _t])",
            "z = box(1, 1, 1, at=(9, 0, 0))\n_t = box(1, 1, 1)\n_a = _t\n_t = box(1, 1, 1)\nc = merge([_a | move(3, 0, 0), _t])",
        ],
    ),
    (
        "one mesh with several names, when its operation ids change",
        &[
            "a = box(1, 1, 1)\nb = a\nc = b\nl = [a, b]",
            "z = box(1, 1, 1, at=(9, 0, 0))\na = box(1, 1, 1)\nb = a\nc = b\nl = [a, b]",
            "a = box(1, 1, 1)\nb = a\nc = b\nl = [a, b]",
        ],
    ),
    (
        "the group of a part that stays, and its pivot",
        &[
            "a = box(1, 2, 3, at=(5, 0, 0)) | group(\"g\", pivot=\"center\")\nn = 1",
            "a = box(1, 2, 3, at=(5, 0, 0)) | group(\"g\", pivot=\"center\")\nn = 2",
            "z = box(1, 1, 1)\na = box(1, 2, 3, at=(5, 0, 0)) | group(\"g\", pivot=\"center\")\nn = 2",
            "box(1, 2, 3) | group(\"g\", pivot=\"base\")",
            "n = 2\nbox(1, 2, 3) | group(\"g\", pivot=\"base\")",
        ],
    ),
    (
        "the line of a function that fails after it moved",
        &[
            "k = 1\nf = (p, n) -> (k * 2, 0, 0)\na = box(1, 1, 1) | vcolor(fn=f)",
            "k = \"red\"\n\n\nf = (p, n) -> (k * 2, 0, 0)\na = box(1, 1, 1) | vcolor(fn=f)",
        ],
    ),
    (
        "the certificates and checks of a part, which grow when the scene is observed",
        &[
            "a = box(1, 1, 1) | add(box(1, 1, 1, at=(5, 0, 0)))\nb = a | rot(0, 0, 30)",
            "a = box(1, 1, 1) | add(box(1, 1, 1, at=(5, 0, 0)))\nb = a | rot(0, 0, 31)\nc = b | move(0, 9, 0) | scale(2)",
        ],
    ),
    (
        "a second set of copies with the name of one that stays, or of one that changes its name",
        &[
            "_p = box(1, 1, 1)\ninst(_p, at=[(2, 0, 0)], name=\"peg\")\ninst(_p, at=[(5, 0, 0)], name=\"pin\")",
            "_p = box(1, 1, 1)\ninst(_p, at=[(2, 0, 0)], name=\"peg\")\ninst(_p, at=[(5, 0, 0)], name=\"peg\")",
            "_p = box(1, 1, 1)\ninst(_p, at=[(2, 0, 0)], name=\"pin\")\ninst(_p, at=[(5, 0, 0)], name=\"pin\")",
            "_p = box(1, 1, 1)\ninst(_p, at=[(5, 0, 0)], name=\"pin\")",
        ],
    ),
    (
        "copies that stay while something else in the scene changes",
        &[
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], rot=[(0, 0, 9), (0, 0, 5)], name="peg") | move(0, 1, 0)
a = box(1, 1, 1, at=(0, 5, 0))"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], rot=[(0, 0, 9), (0, 0, 5)], name="peg") | move(0, 1, 0)
a = box(1, 2, 1, at=(0, 5, 0))"#,
            r#"_p = box(1, 1, 1)
a = box(1, 2, 1, at=(0, 5, 0))
inst(_p, at=[(0, 0, 0), (2, 0, 0)], rot=[(0, 0, 9), (0, 0, 5)], name="peg") | move(0, 1, 0)"#,
            r#"_p = box(1, 1, 1)
a = box(1, 2, 1, at=(0, 5, 0))"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], rot=[(0, 0, 9), (0, 0, 5)], name="peg") | move(0, 1, 0)
camera(eye=(5, 5, 5))"#,
        ],
    ),
    (
        "operations above the shape of the copies, which give it other operation ids",
        &[
            r#"_p = box(1, 1, 1) | cut(cyl(0.2, 3))
pegs = inst(_p, at=[(0, 0, 0), (2, 0, 0)])"#,
            r#"a = box(4, 4, 1, at=(9, 0, 0)) | cut(cyl(0.2, 3, at=(9, 0, 0)))
_p = box(1, 1, 1) | cut(cyl(0.2, 3))
pegs = inst(_p, at=[(0, 0, 0), (2, 0, 0)])"#,
            r#"_p = box(1, 1, 1) | cut(cyl(0.2, 3))
pegs = inst(_p, at=[(0, 0, 0), (2, 0, 0)])
b = _p | move(0, 9, 0)"#,
        ],
    ),
    (
        "names that a set of copies reads: its shape, its places, their number and a word",
        &[
            r#"n = 3
w = "peg"
ps = [(2*i, 0, 0) for i in range(n)]
_p = box(1, 1, 1)
inst(_p, at=ps, name=w, group="g")"#,
            r#"n = 4
w = "peg"
ps = [(2*i, 0, 0) for i in range(n)]
_p = box(1, 1, 1)
inst(_p, at=ps, name=w, group="g")"#,
            r#"n = 4
w = "pin"
ps = [(2*i, 0, 0) for i in range(n)]
_p = box(1, 1, 1)
inst(_p, at=ps, name=w, group="g")"#,
            r#"n = 4
w = "pin"
ps = [(2*i, 0, 0) for i in range(n)]
_p = box(1, 1, 1) | color(0.9, 0, 0)
inst(_p, at=ps, name=w, group="g")"#,
            r#"n = 4
w = "pin"
ps = [(3*i, 0, 0) for i in range(n)]
_p = box(1, 1, 1) | color(0.9, 0, 0)
inst(_p, at=ps, name=w, group="g")"#,
            r#"n = 4
w = "pin"
_p = box(1, 1, 1) | color(0.9, 0, 0)
inst(_p, at=ps, name=w, group="g")"#,
        ],
    ),
    (
        "a name that a set of copies reads and that gets another value below it",
        &[
            r#"d = 2
_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (d, 0, 0)], name="peg")
d = 5
_p = box(2, 2, 2)
inst(_p, at=[(0, 9, 0), (d, 9, 0)], name="pin")"#,
            r#"d = 2
_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (d, 0, 0)], name="peg")
d = 6
_p = box(2, 3, 2)
inst(_p, at=[(0, 9, 0), (d, 9, 0)], name="pin")"#,
            r#"d = 2
_p = box(1, 1, 1)
d = 6
_p = box(2, 3, 2)
inst(_p, at=[(0, 0, 0), (d, 0, 0)], name="peg")
inst(_p, at=[(0, 9, 0), (d, 9, 0)], name="pin")"#,
        ],
    ),
    (
        "copies that a macro places, called twice, with a name of the caller in it",
        &[
            r#"h = 1
_p = box(1, 1, 1)
def row(y, n) = inst(_p, at=[(2*i, y, h) for i in range(3)], name=n)
row(0, "a")
row(5, "b")"#,
            r#"h = 2
_p = box(1, 1, 1)
def row(y, n) = inst(_p, at=[(2*i, y, h) for i in range(3)], name=n)
row(0, "a")
row(5, "b")"#,
            r#"h = 2
_p = box(1, 1, 1)
def row(y, n) = inst(_p, at=[(3*i, y, h) for i in range(3)], name=n)
row(0, "a")
row(5, "b")"#,
            r#"h = 2
_p = box(1, 1, 1)
def row(y, n) = inst(_p, at=[(3*i, y, h) for i in range(3)], name=n)
row(0, "a")
row(5, "a")"#,
            r#"h = 2
_p = box(1, 1, 1)
def row(y, n) = inst(_p, at=[(3*i, y, h) for i in range(3)], name=n)
row(0, "a")
row(0, "a")"#,
        ],
    ),
    (
        "joints that turn copies and aim at a point, over a set that stays",
        &[
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 2), (0, 0, 4)], name="peg")
joint("neck", ["peg"], at=(0, 0, 1))
aim("neck", (5, 0, 5), along=(0, 0, 1))"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 2), (0, 0, 4)], name="peg")
joint("neck", ["peg"], at=(0, 0, 1))
aim("neck", (0, 5, 5), along=(0, 0, 1))"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 2), (0, 0, 4)], name="peg")
joint("neck", ["peg"], at=(0, 0, 0))
aim("neck", (0, 5, 5), along=(0, 0, 1))"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 2), (0, 0, 4)], name="peg")"#,
        ],
    ),
    (
        "a part, or another set, that takes the name of a copy above it",
        &[
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")
b = box(1, 1, 1, at=(0, 5, 0))"#,
            r#"_p = box(1, 1, 1)
peg_1 = box(1, 1, 1, at=(0, 5, 0))
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 7, 0)], name="peg_1")
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")"#,
        ],
    ),
    (
        "copies of a shape that is open or inside out, which a strict scene refuses",
        &[
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")"#,
            r#"_p = sheet([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)])
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")"#,
            r#"_p = box(1, 1, 1)
inst(_p, at=[(0, 0, 0), (2, 0, 0)], name="peg")
a = box(1, 1, 1, at=(0, 9, 0))"#,
        ],
    ),
    (
        "copies with a warning, one line lower",
        &[
            r#"_p = box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0)))
inst(box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0))), at=[(0, 0, 0), (5, 0, 0)], name="peg")"#,
            r#"
_p = box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0)))
inst(box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0))), at=[(0, 0, 0), (5, 0, 0)], name="peg")"#,
        ],
    ),
    (
        "the warning of an operation that does nothing, or not what it says",
        &[
            "a = box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0)))\nb = box(2, 2, 2) | deform(\"noise\", amount=0.1, scale=2)\nc = box(1, 1, 1) | subsurf(1, crease=0.5)",
            "a = box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0))) | move(1, 0, 0)\nb = box(2, 2, 2) | deform(\"noise\", amount=0.1, scale=2) | move(1, 0, 0)\nc = box(1, 1, 1) | subsurf(1, crease=0.5) | move(1, 0, 0)",
            "\na = box(2, 2, 2) | cut(cyl(0.3, 3, at=(9, 0, 0)))\nb = box(2, 2, 2) | deform(\"noise\", amount=0.1, scale=2)\nc = box(1, 1, 1) | subsurf(1, crease=0.5)",
            "x = 9\na = box(2, 2, 2) | cut(cyl(0.3, 3, at=(x, 0, 0)))",
            "x = 0\na = box(2, 2, 2) | cut(cyl(0.3, 3, at=(x, 0, 0)))",
        ],
    ),
    (
        "a face selection that matches nothing after the part changes",
        &[
            "_p = box(2, 2, 2)\na = _p | mat(\"red\", color=(1, 0, 0), faces=\"z>0.5\")",
            "_p = box(2, 2, 0.2)\na = _p | mat(\"red\", color=(1, 0, 0), faces=\"z>0.5\")",
            "_p = box(2, 2, 2)\na = _p | mat(\"red\", color=(1, 0, 0), faces=\"z>0.5\")",
        ],
    ),
    (
        "the word `not`, which is a name in the whole script when something is called that",
        &[
            "b = 2 if not - 1 else 5\na = box(b, 1, 1)",
            "not = 9\nb = 2 if not - 1 else 5\na = box(b, 1, 1)",
            "b = 2 if not - 1 else 5\na = box(b, 1, 1)",
            "n = 0\nc = 3 if not (n) else 5",
            "n = 0\nc = 3 if not (n) else 5\nnot = 4",
            "def f(n) = 3 if not (n) else 5\nc = f(0)",
            "def f(n) = 3 if not (n) else 5\nc = f(0)\ndef g(not) = not",
        ],
    ),
    (
        "comments and spaces between statements, which change nothing",
        &["a = box(1, 1, 1)", "# a box\n\n  a = box(1, 1, 1)  # here\n", "a = box(1, 1, 1); b = 2", "a =  box(1, 1, 1)"],
    ),
];

#[test]
fn a_session_gives_the_answer_of_a_new_scene_whatever_can_be_stale() {
    for (what, scripts) in STALE {
        for strict in [false, true] {
            run_all(scene(strict), what, scripts);
        }
    }
}

#[test]
fn a_file_that_changes_is_read_again() {
    let read = "size = load_csv(\"sizes.csv\")[0][0]\na = box(size, 1, 1)\nb = a | move(9, 0, 0)";
    let include = "include(\"lib.alchemesh\")\na = slab(2)\nb = box(1, 1, thick, at=(9, 0, 0))";
    let session = follow(
        scene(false),
        "an attached file",
        &[
            Attach("sizes.csv", "1"),
            Run(read),
            Attach("sizes.csv", "2"),
            Run(read),
            Attach("lib.alchemesh", "thick = 1\ndef slab(w) = box(w, w, thick)"),
            Run(include),
            Attach("lib.alchemesh", "thick = 3\ndef slab(w) = box(w, w, thick)"),
            Run(include),
            Attach("lib.alchemesh", "thick = 3\n\ndef slab(w) = box(w, 1, thick) | color(2, 0, 0)"),
            Run(include),
            Run(include),
        ],
    );
    assert_eq!(session.work().calculated, 1, "only include() itself runs again");
}

#[test]
fn copies_of_a_file_that_changes_are_placed_again() {
    let shape = "_p = load(\"tile.obj\")\ninst(_p, at=[(0, 0, 0), (5, 0, 0)], name=\"tile\")\na = box(1, 1, 1, at=(0, 9, 0))";
    let inside = "inst(load(\"tile.obj\"), at=[(0, 0, 0), (5, 0, 0)], name=\"tile\")";
    let tile = |x: u32| format!("v 0 0 0\nv {x} 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n");
    let places = "inst(box(1, 1, 1), at=[(x, y, 0) for x, y in load_csv(\"places.csv\")], name=\"peg\")";
    let (small, large) = (tile(1), tile(2));
    follow(
        scene(false),
        "copies of an attached file",
        &[
            Attach("tile.obj", &small),
            Run(shape),
            Run(inside),
            Attach("tile.obj", &large),
            Run(shape),
            Run(inside),
            Attach("places.csv", "0,0\n2,0"),
            Run(places),
            Attach("places.csv", "0,0\n3,0"),
            Run(places),
        ],
    );
}

/// The page asks for one second at each step of a hand, and it compares only the sets that are not the same one.
#[test]
fn copies_that_nothing_changed_are_the_same_ones() {
    let script = |eye: f64| format!(
        "_p = box(1, 1, 1)\ndef bed(k) = [(2*i, k, 0) for i in range(50)]\nred = inst(_p, at=bed(0), name=\"red\")\ninst(_p, at=bed(5)) | move(0, 0, 1)\ncamera(eye=({eye}, 5, 5))"
    );
    let mut session = Session::new(scene(false), DEFAULT_MEMORY);
    session.run(&script(4.0)).expect("a good script");
    let before = ["red", "p"].map(|set| session.scene().shared_copies(set).expect("a set"));

    session.run(&script(4.1)).expect("a good script");

    for (set, before) in ["red", "p"].iter().zip(&before) {
        assert!(Arc::ptr_eq(before, &session.scene().shared_copies(set).expect("a set")), "{set}");
    }
    assert_eq!(session.work().calculated, 1, "only the camera");
}

/// Sets that no scene has any more count, and the oldest ones go.
#[test]
fn old_sets_of_copies_stay_inside_the_memory_of_the_session() {
    let budget = 2_000_000;
    let mut session = Session::new(scene(false), budget);
    let mut most = 0;
    for step in 0..40 {
        session.run(&format!("_p = box(1, 1, 1)\ninst(_p, at=[(2*i, {step}, 0) for i in range(500)], name=\"peg\")")).expect("a good script");
        most = most.max(session.bytes());
    }
    assert!(most > budget / 4 && most <= budget / 2, "{most} bytes");
}

#[test]
fn a_file_of_the_disk_is_read_in_every_run() {
    let folder = std::env::temp_dir().join(format!("alchemesh-live-{}", std::process::id()));
    std::fs::create_dir_all(&folder).expect("make a folder");
    let file = folder.join("sizes.csv");
    let script = format!("size = load_csv({:?})[0][0]\na = box(size, 1, 1)", file.to_string_lossy());
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    let widths = ["1", "2", "2"].map(|size| {
        std::fs::write(&file, size).expect("write the file");
        session.run(&script).expect("the file is there").parts["a"].size[0]
    });
    std::fs::remove_dir_all(&folder).expect("remove the folder");
    assert_eq!(widths, [1.0, 2.0, 2.0]);
    assert_eq!(session.work().reused, 1, "the box, because the size is the same");
}

#[test]
fn a_change_of_the_session_reaches_every_statement() {
    let folded = "a = extrude2d([(0, 0), (1, 1), (1, 0), (0, 1)], 0, 1)\nb = sphere(1, segs=90)";
    follow(
        scene(false),
        "the settings of the session",
        &[
            Run(folded),
            Configure(|scene| scene.strict_manifold = true),
            Run(folded),
            Configure(|scene| scene.max_faces_per_part = 500),
            Run("b = sphere(1, segs=90)"),
            Configure(|scene| scene.max_statements = 2),
            Run("a = 1\nb = 2\nc = 3"),
        ],
    );
}

/// The limits count what the whole script does, also in the statements that were not calculated again.
#[test]
fn a_kept_result_still_counts_for_the_limits() {
    let lists = |first: usize| format!("n = {first}\na = sum([len(range(100000)) for i in range(n)])\nb = sum([len(range(100000)) for i in range(300)])");
    let calls = |first: usize| format!("def one(x) = len(range(100000))\nn = {first}\na = sum([one(i) for i in range(n)])\nb = sum([one(i) for i in range(300)])");
    let joins = |first: usize| format!("t = \"{}\"\nn = {first}\na = [t + t for i in range(n)]\nb = [t + t for i in range(500)]", "x".repeat(10_000));
    for (what, script, many, limit) in
        [("lists", &lists as &dyn Fn(usize) -> String, 600, "work budget"), ("macro calls", &calls, 600, "work budget"), ("joined texts", &joins, 400, "exceed")]
    {
        let mut fresh = scene(false);
        let error = eval_script_typed(&mut fresh, Dialect::Pipe, &script(many)).expect_err("over the limit").to_string();
        assert!(error.contains(limit), "{error}");
        run_all(scene(false), what, &[&script(10), &script(many), &script(10)]);
    }
}

/// The macros around an `include()` count for the macros inside the file.
#[test]
fn an_included_script_counts_the_depth_of_where_it_is_included() {
    let shallow = "include(\"deep.alchemesh\")\na = box(n, 1, 1)";
    let deep = "def down(i) = include(\"deep.alchemesh\") if i < 1 else down(i - 1)\nok = down(8)\na = box(n, 1, 1)";
    let mut fresh = scene(false);
    let file = "def count(i) = 1 if i < 1 else count(i - 1)\nn = count(12)";
    fresh.insert_asset("deep.alchemesh", file.as_bytes().to_vec());
    let error = eval_script_typed(&mut fresh, Dialect::Pipe, deep).expect_err("too deep").to_string();
    assert!(error.contains("depth"), "{error}");
    follow(scene(false), "a file at two depths", &[Attach("deep.alchemesh", file), Run(shallow), Run(deep), Run(shallow)]);
}

#[test]
fn a_statement_that_is_there_many_times_is_kept_every_time() {
    let script = format!("a = box(1, 1, 1)\n{}", "a = a | move(1, 0, 0)\n".repeat(50));
    let mut session = Session::new(scene(false), DEFAULT_MEMORY);
    session.run(&script).expect("a good script");
    session.run(&script).expect("a good script");
    assert_eq!(session.work().calculated, 0);
}

/// A list is joined one piece at a time, and each join gives the faces that it makes a number of its own.
/// A result with a number that the scene did not count cannot be renamed, so it was calculated again.
#[test]
fn a_joined_list_is_kept_when_an_operation_is_added_above_it() {
    let script = |turn: &str| {
        format!(
            "a = box(1, 1, 1){turn}\n\
             rows = [box(4, 1, 1) | move(i*3, 0, 0) for i in range(6)] | mat(\"red\")\n\
             steps = box(4, 1, 1, at=[(i*3, 9, 0) for i in range(6)])\n\
             both = rows | add(steps) | add(box(1, 12, 1, at=(1, 4, 0)))"
        )
    };
    let mut session = follow(scene(false), "a joined list", &[Run(&script("")), Run(&script(" | rot(0, 0, 9)"))]);
    assert_eq!(session.work().calculated, 1);
    session.run(&script(" | rot(0, 0, 9) | move(1, 0, 0)")).expect("a good script");
    assert_eq!(session.work().calculated, 1);

    let given = session.scene().op_count();
    for name in session.scene().part_names() {
        let mesh = session.scene().get_part(&name).expect("a part with this name");
        assert!(mesh.faces.iter().all(|face| face.op_id <= given), "{name} has a number that was not given");
    }
}

/// After an error the evaluator tries corrections, but only when the script is quick to run. What a
/// kept result took counts, or the session would suggest a correction that a new scene does not.
#[test]
fn a_heavy_script_gets_the_same_error_when_its_parts_are_kept() {
    // 300 steps of a part with 512 faces go through over 150,000 faces.
    let heavy = format!("a = sphere(1, segs=32)\n{}", "a = a | move(1, 0, 0)\n".repeat(300));
    let wrong = format!("{heavy}c = shpere(1)\nd = cylindr(1, 2)");
    let error = eval_script_typed(&mut scene(false), Dialect::Pipe, &wrong).expect_err("no shpere()").to_string();
    assert!(error.contains("next: line 303:"), "it stops after the first fix: {error}");
    run_all(scene(false), "a heavy script with an error", &[&heavy, &wrong, &wrong]);
}

/// A Boolean that only works with a tool that is moved a little says so, and spoils a strict scene.
#[test]
fn a_boolean_with_a_moved_tool_is_reported_again() {
    let touching = "box(1, 1, 1) | rot(0, 0, 0.0000001) | move(1.499999, 1.5, 1.5)";
    let scripts = [
        format!("z = 1\np = box(2, 2, 2) | add({touching})\nq = union([box(2, 2, 2), {touching}])\nr = box(1, 1, 1, at=(9, 0, 0))"),
        format!("z = 2\np = box(2, 2, 2) | add({touching})\nq = union([box(2, 2, 2), {touching}])\nr = box(1, 1, 1, at=(9, 0, 0))"),
        format!("z = 2\nq = union([box(2, 2, 2), {touching}])\nr = box(1, 1, 1, at=(9, 0, 0))"),
        "z = 2\nr = box(1, 1, 1, at=(9, 0, 0))".to_string(),
    ];
    let mut fresh = scene(false);
    let seen = eval_script_typed(&mut fresh, Dialect::Pipe, &scripts[0]).expect("a scene that is not strict takes it");
    assert!(seen.boolean_approximate && seen.warnings.len() > 1, "{:?}", seen.warnings);
    for strict in [false, true] {
        run_all(scene(strict), "a moved tool", &scripts.each_ref().map(String::as_str));
    }
}

#[test]
fn the_results_stay_inside_the_memory_of_the_session() {
    let budget = 2_000_000;
    let mut session = Session::new(scene(false), budget);
    let mut most = 0;
    for step in 0..60 {
        let script = format!("a = sphere(1, segs={})\nb = a | move({step}, 0, 0)\nc = b | add(box(1, 1, 1))", 24 + step % 7);
        session.run(&script).expect("a good script");
        most = most.max(session.bytes());
    }
    assert!(most > budget / 4 && most <= budget / 2, "{most} bytes");
}

/// The scene holds its meshes anyway, so keeping them takes no more memory. If they counted, a scene
/// larger than the limit would calculate everything in every run.
#[test]
fn a_scene_that_is_larger_than_the_limit_still_changes_one_part_at_a_time() {
    let script = |moved: usize| {
        let place = |i: usize| i * 3 + usize::from(i == 4) * moved;
        (0..12).map(|i| format!("p{i} = sphere(1, segs={}) | move({}, 0, 0)\n", 64 + i, place(i))).collect::<String>()
    };
    let mut session = Session::new(scene(false), 1_000_000);
    session.run(&script(0)).expect("a good script");
    for moved in 1..5 {
        session.run(&script(moved)).expect("a good script");
        assert_eq!(session.work().calculated, 1, "move {moved}");
    }
    // A mistake for a moment, while someone writes, does not make it forget the scene.
    session.run(&format!("p0 = nothing\n{}", script(4))).expect_err("a name that is not there");
    session.run(&script(5)).expect("a good script");
    assert_eq!(session.work().calculated, 1, "after a mistake");
}

/// Without it, a change of the last step of a part calculates the expensive ones before it again.
#[test]
fn the_expensive_operations_are_kept_also_after_a_reset() {
    let new = Session::new(scene(false), DEFAULT_MEMORY);
    let mut reset = Session::new(scene(false), DEFAULT_MEMORY);
    reset.restart(|scene| *scene = scene.fresh_with_same_cache());
    for (what, mut session) in [("new", new), ("reset", reset)] {
        session.run(PLATE).expect("a good script");
        assert!(session.scene().has_op_cache(), "{what}");
    }
}

/// A Boolean reserves room for more faces than it leaves, and that room is memory too.
#[test]
fn the_room_that_a_mesh_reserves_counts() {
    let mut mesh = PolyMesh::new();
    let before = mesh.heap_bytes();
    mesh.faces.reserve_exact(1000);
    mesh.verts.reserve_exact(1000);
    assert!(mesh.heap_bytes() - before >= 1000 * (size_of::<Face>() + 3 * size_of::<f64>()));
}

/// Takes a text and keeps only its hash, because a scene in words has megabytes.
struct Hashed(DefaultHasher);

impl Write for Hashed {
    fn write_str(&mut self, text: &str) -> std::fmt::Result {
        self.0.write(text.as_bytes());
        Ok(())
    }
}

fn hash(scene: &Scene) -> u64 {
    let mut out = Hashed(DefaultHasher::new());
    describe(scene, &mut out).expect("a hash takes everything");
    out.0.finish()
}

/// Random numbers that are the same on every machine (xorshift64*).
struct Dice(u64);

impl Dice {
    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % limit.max(1)
    }

    fn pick<'a, T: ?Sized>(&mut self, items: &[&'a T]) -> &'a T {
        items[self.below(items.len())]
    }
}

/// Every script file of the repository, and the scripts of `STALE`.
fn repository_scripts() -> Vec<String> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut folders = ["bench", "examples", "tests"].map(|folder| root.join(folder)).to_vec();
    let mut files = Vec::new();
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(&folder).expect("read a folder of the repository") {
            let path = entry.expect("read an entry").path();
            if path.is_dir() && !path.ends_with("node_modules") {
                folders.push(path);
            } else if path.extension().is_some_and(|extension| extension == "alchemesh") {
                files.push(path);
            }
        }
    }
    files.sort();
    assert!(files.len() > 25, "the repository has its scripts: {files:?}");
    let files = files.iter().map(|file| std::fs::read_to_string(file).expect("read a script"));
    files.chain(STALE.iter().flat_map(|(_, scripts)| scripts.iter().map(|script| script.to_string()))).collect()
}

/// Statements that change what the others see.
const DISTURBING: &[&str] = &[
    "units(\"mm\")", "chord_tol(0.02)", "x = \"y\"", "top = \"bottom\"", "i = 7", "w = 2.5", "smooth(40)", "flat()",
    "undo()", "checkpoint(\"c\")", "rollback(\"c\")", "def slab(h) = box(2, h, 1)", "del(\"a\")", "a = 3", "p = 0.5",
    "_t = box(1, 1, 1)", "a = box(1, 1, 1) | mat(\"steel\")", "b = cyl(1, 2) | mat(\"steel\", metallic=1)", "assert w > 1",
    "a = a | move(1, 0, 0)", "c = a | add(b)", "inst(_t, at=[(9, 0, 0), (12, 0, 0)], name=\"a\")", "camera(eye=(9, 9, 9))",
    "z = [box(1, 1, 1, at=(3 * i, 0, 0)) for i in range(3)]", "a = union(z)", "clearance(a, b)", "ok = connected()",
];

/// Changes a script as somebody who edits it: a number, a line, a step, the order.
fn edited(script: &str, others: &[String], dice: &mut Dice) -> String {
    let mut lines: Vec<String> = script.lines().map(str::to_string).collect();
    let at = dice.below(lines.len());
    match dice.below(10) {
        0..=3 => {
            let starts: Vec<usize> = script
                .char_indices()
                .filter(|(at, c)| {
                    let before = script[..*at].chars().next_back().unwrap_or(' ');
                    c.is_ascii_digit() && !before.is_alphanumeric() && !matches!(before, '.' | '_')
                })
                .map(|(at, _)| at)
                .collect();
            if starts.is_empty() {
                return script.to_string();
            }
            let start = starts[dice.below(starts.len())];
            let length = script[start..].find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(script.len() - start);
            let number = dice.pick(&["0", "1", "2", "3", "0.5", "0.25", "1.5", "4", "7", "0.1", "12"]);
            return format!("{}{number}{}", &script[..start], &script[start + length..]);
        }
        4 => lines.insert(at.min(lines.len()), dice.pick(DISTURBING).to_string()),
        5 if !lines.is_empty() => drop(lines.remove(at)),
        6 if !lines.is_empty() => {
            let other = dice.below(lines.len());
            lines.swap(at, other);
        }
        7 => lines.insert(at.min(lines.len()), dice.pick(&["", "# a note", "\n"]).to_string()),
        8 if !lines.is_empty() => {
            lines[at] += dice.pick(&[" | move(1, 0, 0)", " | rot(0, 0, 15)", " | color(0.2, 0.4, 2)", " | bevel(all, 0.05)", "  # ok"]);
        }
        _ => {
            let other = &others[dice.below(others.len())];
            let other: Vec<&str> = other.lines().collect();
            if !other.is_empty() {
                lines.insert(at.min(lines.len()), dice.pick(&other).to_string());
            }
        }
    }
    lines.join("\n")
}

/// `ALCHEMESH_LIVE_EDITS` and `ALCHEMESH_LIVE_SEED` run more of them, or others.
#[test]
fn thousands_of_random_edits_give_the_answer_of_a_new_scene() {
    let setting = |name: &str, usual: u64| std::env::var(name).map_or(usual, |value| value.parse().expect("a number"));
    let edits = setting("ALCHEMESH_LIVE_EDITS", 2000) as usize;
    let seed = setting("ALCHEMESH_LIVE_SEED", 20261224);
    let scripts = repository_scripts();
    let workers = 4;
    let run = |worker: usize| {
        let mut dice = Dice(seed + 1 + worker as u64);
        let (mut without_error, mut reused, mut calculated, mut done) = (0, 0, 0, 0);
        while done < edits / workers {
            let start = scene(dice.below(2) == 0);
            // A small memory makes the session forget results in the middle of the edits.
            let mut session = Session::new(start.clone(), [DEFAULT_MEMORY, 200_000][dice.below(2)]);
            let mut last = hash(session.scene());
            let mut versions = vec![scripts[dice.below(scripts.len())].clone()];
            for _ in 0..30 {
                let script = versions[versions.len() - 1].clone();
                let mut fresh = start.clone();
                let expected = answer(eval_script_typed(&mut fresh, Dialect::Pipe, &script));

                let given = answer(session.run(&script));

                let story = || format!("seed {seed}, worker {worker}, edit {done}:\n{}", versions.join("\n--- then\n"));
                assert_eq!(given, expected, "{}", story());
                if expected.is_ok() {
                    last = hash(&fresh);
                    without_error += 1;
                }
                assert!(hash(session.scene()) == last, "another scene, {}", story());
                reused += session.work().reused;
                calculated += session.work().calculated;
                done += 1;
                // After an error, and sometimes without one, the script goes back.
                let back = if expected.is_err() || dice.below(6) == 0 { versions.len().saturating_sub(2) } else { versions.len() - 1 };
                versions.push(edited(&versions[back].clone(), &scripts, &mut dice));
            }
        }
        [done, without_error, reused, calculated]
    };
    let totals = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..workers).map(|worker| scope.spawn(move || run(worker))).collect();
        threads.into_iter().map(|thread| thread.join().expect("a worker ends")).fold([0; 4], |mut sum, one| {
            sum.iter_mut().zip(one).for_each(|(sum, one)| *sum += one);
            sum
        })
    });
    let [done, without_error, reused, calculated] = totals;
    println!("{done} edits, {without_error} without an error, {reused} statements reused, {calculated} calculated");
    assert!(without_error * 3 > done, "most edits would compare only errors");
    assert!(reused * 2 > calculated, "the edits would say little about kept results");
}

/// `seam` is the edges between the faces of two operations. A joined list counts all of its joins, so a face
/// that comes later never has the number of one of them.
#[test]
fn the_seam_after_a_joined_list_is_the_one_of_the_last_operation() {
    let list = "a = [box(2, 2, 1, at=(1.5*i, 0.3*i, 0.1*i)) for i in range(4)]";
    let faces = |steps: &str| {
        let mut scene = Scene::new();
        eval_script_typed(&mut scene, Dialect::Pipe, &format!("{list}{steps} | extrude(top, 0.5) | bevel(seam, 0.05)")).expect("a good script");
        scene.get_part("a").expect("a part").faces.iter().map(|face| face.verts.len() - 2).sum::<usize>()
    };
    // Steps that change nothing only take numbers.
    assert_eq!(faces(""), faces(&" | move(0, 0, 0)".repeat(8)));
}
