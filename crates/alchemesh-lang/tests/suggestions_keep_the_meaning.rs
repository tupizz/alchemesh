//! An agent applies the `fix:` line of an error without a second look. So the line has to build
//! what the script meant, and the program offers none when it cannot know that.
//!
//! The tests compare results, not text: they run the line that the program offers and a script
//! that says the same in our own words.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

/// What `p` is after the script: its measures, or its value when it is a number.
fn result(script: &str) -> Result<String, String> {
    let mut scene = Scene::new();
    let seen = eval_script(&mut scene, Dialect::Pipe, script)?;
    // The first line carries the time that the evaluation took.
    let measures = seen.text.split_once('\n').map_or("", |(_, rest)| rest);
    Ok(format!("{measures} {:?}", scene.get_scalar("p")))
}

/// The line that the program offers in place of the script.
fn offered_fix(script: &str) -> Option<String> {
    let error = eval_script(&mut Scene::new(), Dialect::Pipe, script).err()?;
    error.split_once("; fix: ").map(|(_, line)| line.to_string())
}

/// Why the fix for `written` does not do what `meant` does. None when it does, or when there is none.
fn wrong_fix(written: &str, meant: &str) -> Option<String> {
    let fix = offered_fix(written)?;
    // `box([1,2,3])` has the right name and still needs a fix of its own.
    let wanted = result(meant).or_else(|error| offered_fix(meant).map_or(Err(error), |fix| result(&fix)));
    let built = result(&fix);
    (built != wanted || wanted.is_err())
        .then(|| format!("{written}\n  fix:   {fix}\n  built: {built:?}\n  meant: {meant}\n  that:  {wanted:?}"))
}

fn assert_none(problems: &[String]) {
    assert!(problems.is_empty(), "{} wrong answers:\n{}", problems.len(), problems.join("\n"));
}

/// Scripts in the words of other tools, and the same in ours.
const FOREIGN: &[(&str, &str)] = &[
    // One axis in the name.
    ("p = box(1,2,4) | rotate_x(30)", "p = box(1,2,4) | rotate(30, 0, 0)"),
    ("p = box(1,2,4) | rotate_y(30)", "p = box(1,2,4) | rotate(0, 30, 0)"),
    ("p = box(1,2,4) | rotate_z(30)", "p = box(1,2,4) | rotate(0, 0, 30)"),
    ("p = box(1,2,4) | rotateZ(30)", "p = box(1,2,4) | rotate(0, 0, 30)"),
    ("p = box(1,2,4) | rot_y(30)", "p = box(1,2,4) | rotate(0, 30, 0)"),
    ("p = box(1,2,4) | rotz(-30)", "p = box(1,2,4) | rotate(0, 0, -30)"),
    ("p = box(1,2,4) | zrot(30)", "p = box(1,2,4) | rotate(0, 0, 30)"),
    ("p = rotate_z(box(1,2,4), 30)", "p = box(1,2,4) | rotate(0, 0, 30)"),
    ("p = box(1,2,4).rotate_z(30).rotate_x(20)", "p = box(1,2,4) | rotate(0, 0, 30) | rotate(20, 0, 0)"),
    ("p = box(1,2,4) | move_y(5)", "p = box(1,2,4) | move(0, 5, 0)"),
    ("p = box(1,2,4) | translate_z(2 + 3)", "p = box(1,2,4) | move(0, 0, 5)"),
    ("p = box(1,2,4) | scale_x(2)", "p = box(1,2,4) | scale(2, 1, 1)"),
    ("p = box(1,2,4) | scale_z(2)", "p = box(1,2,4) | scale(1, 1, 2)"),
    // Solids.
    ("p = cube(1,2,3)", "p = box(1,2,3)"),
    ("p = cuboid(1,2,3)", "p = box(1,2,3)"),
    ("p = block(1,2,3)", "p = box(1,2,3)"),
    ("p = ball(2)", "p = sphere(2)"),
    ("p = donut(3, 1)", "p = torus(3, 1)"),
    ("p = doughnut(3, 1)", "p = torus(3, 1)"),
    // The size of a round part, by its diameter.
    ("p = cylinder(d=10, h=5)", "p = cylinder(r=5, h=5)"),
    ("p = cylinder(h=5, diameter=10)", "p = cylinder(r=5, h=5)"),
    ("p = cylinder(d=4 + 6, h=5)", "p = cylinder(r=5, h=5)"),
    ("p = sphere(d=10)", "p = sphere(r=5)"),
    // Where the part rests.
    ("p = box(1,2,3, center=true)", "p = box(1,2,3)"),
    ("p = box(1,2,3, centered=True)", "p = box(1,2,3)"),
    ("p = cylinder(h=5, r=2, center=false)", "p = cylinder(h=5, r=2) | move(0, 0, 2.5)"),
    // Booleans.
    ("p = box(2,2,2) | difference(box(1,1,4))", "p = box(2,2,2) | cut(box(1,1,4))"),
    ("p = subtract(box(2,2,2), box(1,1,4))", "p = box(2,2,2) | cut(box(1,1,4))"),
    ("p = box(2,2,2) | minus(box(1,1,4))", "p = box(2,2,2) | cut(box(1,1,4))"),
    ("p = intersection(box(2,2,2), box(1,1,4))", "p = box(2,2,2) | intersect(box(1,1,4))"),
    ("p = box(2,2,2) | fuse(box(1,1,4))", "p = box(2,2,2) | add(box(1,1,4))"),
    ("p = join(box(2,2,2), box(1,1,4))", "p = box(2,2,2) | add(box(1,1,4))"),
    ("p = combine(box(2,2,2), box(1,1,4))", "p = box(2,2,2) | add(box(1,1,4))"),
    ("p = box(2,2,2) - box(1,1,4) + box(3,1,1)", "p = box(2,2,2) | cut(box(1,1,4)) | add(box(3,1,1))"),
    // Placement.
    ("p = box(1,2,4) | translated(1,2,3)", "p = box(1,2,4) | move(1,2,3)"),
    ("p = box(1,2,4) | moved(1,2,3)", "p = box(1,2,4) | move(1,2,3)"),
    ("p = box(1,2,4) | rotated(10,20,30)", "p = box(1,2,4) | rotate(10,20,30)"),
    ("p = box(1,2,4) | rotate([10,20,30])", "p = box(1,2,4) | rotate(10,20,30)"),
    ("p = box(1,2,4) | scaled(2)", "p = box(1,2,4) | scale(2)"),
    ("p = box(1,1,1) | linear_pattern(3, (2,0,0))", "p = box(1,1,1) | array(3, (2,0,0))"),
    ("p = box(1,1,1) | polar_pattern(4, r=5)", "p = box(1,1,1) | radial(4, r=5)"),
    ("p = box(1,1,1) | circular_pattern(4, r=5)", "p = box(1,1,1) | radial(4, r=5)"),
    ("p = box(1,1,1) | polar_array(4, r=5)", "p = box(1,1,1) | radial(4, r=5)"),
    // Edges: a fillet is round and a chamfer is flat, whatever edges they name.
    ("p = box(1,2,4) | fillet(0.1)", "p = box(1,2,4) | bevel(all, 0.1, segs=3)"),
    ("p = box(1,2,4) | fillet(vertical, 0.1)", "p = box(1,2,4) | bevel(vertical, 0.1, segs=3)"),
    ("p = box(1,2,4) | fillet(edges=vertical, r=0.1)", "p = box(1,2,4) | bevel(vertical, 0.1, segs=3)"),
    ("p = box(1,2,4) | fillet(r=0.1)", "p = box(1,2,4) | bevel(all, 0.1, segs=3)"),
    ("p = box(1,2,4) | fillet(0.1, segs=5)", "p = box(1,2,4) | bevel(all, 0.1, segs=5)"),
    ("p = box(1,2,4) | fillet(vertical, 0.1, 5)", "p = box(1,2,4) | bevel(vertical, 0.1, 5)"),
    ("p = fillet(box(1,2,4), 0.1)", "p = box(1,2,4) | bevel(all, 0.1, segs=3)"),
    ("p = fillet(box(w=1, d=2, h=4), 0.1)", "p = box(1,2,4) | bevel(all, 0.1, segs=3)"),
    ("p = box(1,2,4) | filet(0.1)", "p = box(1,2,4) | bevel(all, 0.1, segs=3)"),
    ("p = box(1,2,4) | chamfer(0.1)", "p = box(1,2,4) | bevel(all, 0.1)"),
    ("p = box(1,2,4) | chamfer(vertical, 0.1)", "p = box(1,2,4) | bevel(vertical, 0.1)"),
    ("p = box(1,2,4) | chamfr(0.1)", "p = box(1,2,4) | bevel(all, 0.1)"),
    // The rest.
    ("p = box(2,2,2) | hollow(0.1)", "p = box(2,2,2) | shell(0.1)"),
    ("p = box(2,2,2) | colour(1,0,0)", "p = box(2,2,2) | color(1,0,0)"),
    ("p = circle(2) | extrude2d(0, 1)", "p = circle2d(2) | extrude2d(0, 1)"),
    ("p = rect(1, 2) | extrude2d(0, 1)", "p = rect2d(1, 2) | extrude2d(0, 1)"),
    ("p = sphere(1, $fn=64)", "p = sphere(1, segs=64)"),
    ("p = cubes(1,2,3)", "p = box(1,2,3)"),
];

#[test]
fn a_fix_builds_what_the_script_meant() {
    let problems: Vec<_> = FOREIGN
        .iter()
        .filter_map(|(written, meant)| match offered_fix(written) {
            None => Some(format!("{written}\n  has no fix, and means {meant}")),
            Some(_) => wrong_fix(written, meant),
        })
        .collect();
    assert_none(&problems);
}

#[test]
fn a_script_that_can_mean_something_else_gets_no_fix() {
    let problems: Vec<_> = [
        // Both `x` and `w` are the first side of a box, so `l` is not a spelling of either.
        "p = box(l=4, w=2, h=1)",
        // A corner on the origin, which a box of ours cannot say in one word.
        "p = box(1,2,3, center=false)",
        "p = cube([1,2,3], center=false)",
        "p = cylinder(5, 2, centered=false)",
        // The radius of the ring or the one of the tube.
        "p = torus(d=10, r=1)",
        // mirror() keeps the original half too.
        "p = box(1,2,4) | move(3,0,0) | mirrored(x)",
        // Splitting faces keeps the shape, and subsurf() rounds it.
        "p = box(2,2,2) | subdivide(1)",
        // Other words that look like an operation.
        "p = clone(1, 2, 3)",
        "p = wall(4, 0.2, 3)",
        "p = black(1, 2, 3)",
        "p = spin(3)",
        "p = lamp(2)",
        "p = box(1,2,4) | load(0.1)",
        "p = bolt(5, 20)",
        "p = ring(3, 1)",
        "p = box2d(1, 2)",
        "p = box(1,2,4) | up(5)",
        // Degrees or radians.
        "p = box(1,2,4) | rotateZ(pi / 2)",
        // One number for a name that says one axis.
        "p = box(1,2,4) | rotate_z(10, 20)",
    ]
    .iter()
    .filter_map(|script| offered_fix(script).map(|fix| format!("{script}\n  fix: {fix}")))
    .collect();
    assert_none(&problems);
}

/// Arguments that fit most operations, with NAME as a step and as a function.
const USES: &[&str] = &[
    "p = box(1,2,4) | NAME()",
    "p = box(1,2,4) | NAME(2)",
    "p = box(1,2,4) | NAME(0.1)",
    "p = box(1,2,4) | NAME(1,2,3)",
    "p = box(1,2,4) | NAME(x)",
    "p = box(1,2,4) | NAME(box(1,1,9))",
    "p = box(1,2,4) | NAME(vertical, 0.1)",
    "p = box(1,2,4) | NAME(3, (2,0,0))",
    "p = NAME(2)",
    "p = NAME(3, 1)",
    "p = NAME(1, 2, 3)",
    "p = NAME(box(1,2,4))",
    "p = NAME(box(1,2,4), box(1,1,9))",
    "p = NAME([1, 2, 3])",
    "p = rect2d(1,2) | NAME(0.1)",
];

/// The names that the program accepts, as functions and as steps.
fn operations() -> BTreeSet<String> {
    ["p = no_such_name()", "p = box(1,1,1) | no_such_name()"]
        .iter()
        .flat_map(|script| {
            let error = eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err(script);
            let (_, names) = error.split_once("; accepted: ").expect("the error lists the names");
            names.split(", ").map(str::to_string).collect::<Vec<_>>()
        })
        .collect()
}

/// The names from other tools that `src/repair.rs` translates.
fn translated_names() -> BTreeSet<String> {
    let names = operations();
    let source = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/repair.rs")).expect("read repair.rs");
    let (_, table) = source.split_once("const FOREIGN").expect("repair.rs has the table of translations");
    let (table, _) = table.split_once("\n};").expect("the table ends");
    table
        .split('"')
        .filter(|word| word.len() > 1 && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        .map(str::to_string)
        .filter(|word| !names.contains(word))
        .collect()
}

/// A letter too many, one missing, one wrong and two swapped, at the middle of the name.
fn misspellings(name: &str) -> Vec<String> {
    let at = name.len() / 2;
    let (start, end) = name.split_at(at);
    let mut swapped: Vec<char> = name.chars().collect();
    swapped.swap(at - 1, at);
    vec![
        format!("{start}x{end}"),
        format!("{start}{}", &end[1..]),
        format!("{start}q{}", &end[1..]),
        swapped.into_iter().collect(),
    ]
}

#[test]
fn a_misspelled_operation_keeps_its_meaning() {
    let names = operations();
    let mut problems = Vec::new();
    let mut fixes = 0;
    for name in names.iter().filter(|name| name.len() > 2) {
        for wrong in misspellings(name).iter().filter(|wrong| !names.contains(*wrong)) {
            for usage in USES {
                let written = usage.replace("NAME", wrong);
                fixes += usize::from(offered_fix(&written).is_some());
                problems.extend(wrong_fix(&written, &usage.replace("NAME", name)));
            }
        }
    }
    assert!(fixes > 500, "only {fixes} scripts got a fix, so this test checks too little");
    assert_none(&problems);
}

/// `did you mean` and the list of accepted names are in the same message, so they have to agree.
#[test]
fn a_misspelled_step_is_never_told_to_be_a_function() {
    let ours = operations();
    let foreign = translated_names();
    let problems: Vec<_> = ours
        .union(&foreign)
        .filter(|name| name.len() > 2)
        .flat_map(|name| misspellings(name))
        .filter(|wrong| !foreign.contains(wrong))
        .filter_map(|wrong| {
            let script = format!("p = box(1,2,4) | {wrong}()");
            let error = eval_script(&mut Scene::new(), Dialect::Pipe, &script).err()?;
            let (question, accepted) = error.split_once("; accepted: ")?;
            let (_, name) = question.split_once("did you mean '")?;
            let (name, _) = name.split_once('\'')?;
            (!accepted.split([',', ' ']).any(|step| step == name)).then(|| format!("{script}\n  asks for: {name}"))
        })
        .collect();
    assert_none(&problems);
}

/// A new translation in `src/repair.rs` needs a line in FOREIGN that says what it means.
#[test]
fn every_translated_name_has_a_meaning_here() {
    let said: BTreeSet<String> = FOREIGN
        .iter()
        .flat_map(|(written, _)| written.split(|c: char| !c.is_ascii_alphanumeric() && c != '_'))
        .map(str::to_string)
        .collect();
    let words = translated_names();
    assert!(words.len() > 30, "only {} names in the table: {words:?}", words.len());
    let problems: Vec<_> = words
        .difference(&said)
        .flat_map(|word| USES.iter().map(|usage| usage.replace("NAME", word)))
        .filter_map(|script| offered_fix(&script).map(|fix| format!("{script}\n  fix: {fix}")))
        .collect();
    assert_none(&problems);
}
