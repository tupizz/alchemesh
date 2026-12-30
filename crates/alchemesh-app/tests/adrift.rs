//! The line about parts that nothing holds: what it names, when it stays silent, and that it comes once.

use alchemesh_app::adrift::Told;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|error| panic!("{error}\n{script}"));
    scene
}

/// The names in the line, or nothing. The words around them can change.
fn named(line: Option<String>) -> Option<String> {
    let line = line?;
    assert_eq!(line.lines().count(), 1, "{line}");
    let names = line.split_once("nothing holds ").and_then(|(_, rest)| rest.split_once(". "));
    Some(names.unwrap_or_else(|| panic!("no names in: {line}")).0.to_owned())
}

/// What a reader who knows nothing hears about a scene.
fn first(script: &str) -> Option<String> {
    named(Told::default().news(&scene(script), None))
}

/// A chair and a table with a mug, as a model wrote them: the parts of the table have no place, so it stands in the
/// chair, and the mug is where the table should be.
const CHAIR: &str = r#"units("mm")
floor = box(2000, 1600, 10, z0=-10)
legs = union([cyl(14, 70, z0=0, at=(x, y, 0)) for (x, y) in [(-340, -330), (340, -330), (-340, 330), (340, 330)]])
frame = box(800, 820, 120, z0=60)
back = box(800, 180, 470, z0=180, at=(0, 320, 0))
seat_cushion = box(640, 600, 110, z0=180, at=(0, -40, 0))
table_top = cyl(260, 25, z0=500)
pedestal = cyl(35, 500, z0=0)
table_foot = cyl(150, 20, z0=0)
mug = cyl(40, 95, z0=525, at=(660, -40, 0)) | cut(cyl(34, 95, z0=540, at=(660, -40, 0)))
mug_handle = torus(22, 5, at=(702, -40, 572), rot=(90, 0, 0))
"#;

fn with_the_table_in_its_place(script: &str) -> String {
    script.replace("z0=500)", "z0=500, at=(660, -40, 0))").replace("cyl(35, 500, z0=0)", "cyl(35, 500, z0=0, at=(660, -40, 0))").replace("cyl(150, 20, z0=0)", "cyl(150, 20, z0=0, at=(660, -40, 0))")
}

#[test]
fn a_mug_whose_table_is_elsewhere_is_named_with_its_handle_until_the_table_is_back() {
    assert_eq!(first(CHAIR).as_deref(), Some("mug + mug_handle"));
    assert_eq!(first(&with_the_table_in_its_place(CHAIR)), None);
}

#[test]
fn each_group_is_named_apart() {
    let script = format!("{CHAIR}leaves = sphere(60, at=(-600, -250, 380))\n");
    assert_eq!(first(&script).as_deref(), Some("leaves, mug + mug_handle"));
}

#[test]
fn what_stands_hangs_from_something_or_is_alone_is_no_news() {
    for (why, script) in [
        ("two things on the ground, without a floor", "chair = box(1, 1, 1, z0=0)\ntable = box(1, 1, 1, z0=0, at=(3, 0, 0))"),
        ("a leg that sinks a little", "leg = cyl(0.1, 1, z0=-0.02)\nother = cyl(0.1, 1, z0=0, at=(2, 0, 0))"),
        ("one thing alone in the air", "moon = sphere(1, at=(0, 0, 9))"),
        ("words that float alone", "sign = text3d(\"OPEN\", 1, 0.2) | move(0, 0, 4)"),
        ("a scene that is centred on z=0", "plate = box(4, 4, 0.4)\npin = cyl(0.2, 1)"),
        ("a scene that is high in the air as a whole", "floor = box(4, 4, 0.2, z0=9)\nchair = box(1, 1, 1, z0=9.2)"),
        ("a lamp on a ceiling that walls hold", "floor = box(4, 4, 0.1, z0=-0.1)\nwall = box(0.1, 4, 3, z0=0, at=(-2, 0, 0))\nceiling = box(4.1, 4, 0.1, z0=3)\ncord = cyl(0.01, 1, z0=2)\nshade = cone(0.3, 0.1, 0.2, z0=1.8)"),
        ("a chain of parts that ends on the ground", "a = box(1, 1, 1, z0=0)\nb = box(1, 1, 1, z0=1)\nc = box(1, 1, 1, z0=2)\nd = box(1, 1, 1, z0=3)"),
        ("something inside a solid part", "block = box(4, 4, 4, z0=0)\ncore = sphere(0.5, at=(0, 0, 2))"),
        ("a part that holds another one and cut a third", "post = cyl(0.2, 2, z0=0)\nring = cyl(1, 0.2, z0=1) | cut(post)\nknob = sphere(0.2, at=(0, 0, 2.1))"),
        ("copies on a shelf", "side = box(0.1, 1, 2, z0=0)\nshelf = box(3, 1, 0.1, z0=2, at=(1, 0, 0))\nbook = inst(box(0.1, 0.6, 0.8), at=[(0.3 * i, 0, 2.5) for i in range(6)])"),
        ("nothing", "size = 3"),
    ] {
        assert_eq!(first(script), None, "{why}");
    }
}

#[test]
fn a_small_gap_counts_as_contact_and_a_gap_that_one_sees_does_not() {
    for (why, script) in [
        ("a gear with 0.2 mm of air around its shaft", "shaft = cyl(4, 30, z0=0)\ngear = cyl(15, 8, z0=10) | cut(cyl(4.2, 30, z0=0))"),
        ("a lid with 0.2 mm of air around the rim it goes over", "box_7 = box(60, 40, 30, z0=0) | cut(box(56, 36, 30, z0=2))\nlid = box(64.4, 44.4, 10, z0=22) | cut(box(60.4, 40.4, 8, z0=22))"),
        ("a wheel 3 mm beside the body of a toy car", "wheel = cyl(19, 14, axis=y, at=(0, 0, 19))\nbody = box(120, 60, 40, z0=12, at=(0, 40, 0))"),
    ] {
        assert_eq!(first(&format!("units(\"mm\")\n{script}")), None, "{why}");
    }
    // A roof is large, and still shows the light under it: 0.3 m over walls of 6 m.
    let house = |z: f64| format!("walls = box(8, 6, 3, z0=0) | cut(box(7.6, 5.6, 3, z0=0.2))\nroof = box(9, 7, 0.3, z0={z})");
    assert_eq!(first(&house(3.0)), None);
    assert_eq!(first(&house(3.3)).as_deref(), Some("roof"));
    // A mug over a table, 10 mm in the air.
    let table = |z: f64| format!("units(\"mm\")\ntable = box(500, 500, 700, z0=0)\nmug = cyl(40, 95, z0={z})");
    assert_eq!(first(&table(700.0)), None);
    assert_eq!(first(&table(710.0)).as_deref(), Some("mug"));
}

#[test]
fn parts_that_joints_put_together_are_together() {
    let arm = |tip: f64| format!("post = box(1, 1, 5, z0=0)\nbar = box(1, 1, 4, z0=5)\nhand = box(1, 1, 1, at=({tip}, 0, 5))\njoint(\"elbow\", \"bar\", at=(0, 0, 5))\naim(\"elbow\", (9, 0, 5), along=(0, 0, 1))");
    // The bar is written from z=5 to z=9. Turned to its target, it goes from x=0 to x=4.
    assert_eq!(first(&arm(4.4)), None);
    assert_eq!(first(&arm(8.0)).as_deref(), Some("hand"));
}

#[test]
fn copies_are_one_name_with_their_number_and_a_long_list_is_cut() {
    let ground = "ground = box(40, 40, 1, z0=-1)\n";
    assert_eq!(first(&format!("{ground}bird = inst(sphere(0.3), at=[(3 * i, 0, 9) for i in range(5)], name=\"bird\")")).as_deref(), Some("bird (5 copies)"));
    let many: String = (0..30).map(|i| format!("ball_{i:02} = sphere(0.2, at=({}, 0, 5))\n", i - 15)).collect();
    let line = first(&format!("{ground}{many}")).expect("thirty balls in the air");
    assert!(line.starts_with("ball_00, ball_01, ") && line.ends_with(" and 18 more"), "{line}");
}

/// What one reader hears about scenes that follow each other.
fn story(scripts: &[&str]) -> Vec<Option<String>> {
    let mut told = Told::default();
    scripts.iter().map(|script| named(told.news(&scene(script), None))).collect()
}
const SAID: fn(&str) -> Option<String> = |names| Some(names.to_owned());

#[test]
fn a_problem_is_said_once_and_again_only_when_something_touches_it() {
    let mug = |x: i32| CHAIR.replace("(660, -40, 0)", &format!("({x}, -40, 0)")).replace("(702, -40, 572)", &format!("({}, -40, 572)", x + 42));
    let rug = format!("{CHAIR}rug = box(300, 300, 2, z0=0, at=(-700, 0, 0))\n");
    let red = rug.replace("rot=(90, 0, 0))", "rot=(90, 0, 0)) | mat(\"red\", color=(0.9, 0.1, 0.1))");
    let fixed = with_the_table_in_its_place(CHAIR);
    let heard = story(&[CHAIR, &rug, &red, &mug(700), &mug(700), &fixed, CHAIR]);
    // Moved, and still in the air: the repair did not work. Fixed, and then broken again: it is another problem.
    assert_eq!(heard, [SAID("mug + mug_handle"), None, None, SAID("mug + mug_handle"), None, None, SAID("mug + mug_handle")]);
}

#[test]
fn what_is_left_behind_by_half_a_repair_is_said() {
    let half = CHAIR.replace("at=(660, -40, 0)", "at=(0, -40, 0)");
    assert_eq!(story(&[CHAIR, &half]), [SAID("mug + mug_handle"), SAID("mug_handle")]);
}

#[test]
fn a_bird_that_grows_part_by_part_is_said_once() {
    let steps = [
        "ground = box(9, 9, 1, z0=-1)\nbody = ellipsoid(1, 0.5, 0.5, at=(0, 0, 6))\n",
        "wing = box(0.6, 3, 0.1, at=(0, 0, 6.2))\n",
        "head = sphere(0.4, at=(1, 0, 6.3))\n",
        "tree = cyl(0.3, 3, z0=0, at=(3, 3, 0))\n",
    ];
    let scripts: Vec<String> = (1..=steps.len()).map(|n| steps[..n].concat()).collect();
    let heard = story(&scripts.iter().map(String::as_str).collect::<Vec<_>>());
    assert_eq!(heard, [SAID("body"), None, None, None]);
}

#[test]
fn the_line_leaves_room_for_what_floats_on_purpose() {
    let line = Told::default().news(&scene("ground = box(9, 9, 1, z0=-1)\nbird = sphere(1, at=(0, 0, 6))"), None).expect("a bird in the air");
    assert!(line.contains("bird") && line.contains("leave it"), "{line}");
    assert!(line.len() < 200, "{} bytes: {line}", line.len());
}

#[test]
fn thousands_of_copies_have_their_line_and_a_scene_too_large_to_tell_has_none() {
    // The ground is large, and what counts as near is measured on the small ones.
    let snow = "ground = box(200, 200, 1, z0=-1)\nflake = inst(sphere(0.1, segs=8), at=[(i % 100, floor(i / 100), 5 + rand(i) * 20) for i in range(6000)], name=\"flake\")";
    assert_eq!(first(snow).as_deref(), Some("flake (6000 copies)"));
    let field = |count: usize, gap: f64| {
        let places = |z: f64| format!("at=[(i % 100, floor(i / 100), {z}) for i in range({count})]");
        format!("stem = inst(cyl(0.02, 1, segs=6), {}, name=\"stem\")\nhead = inst(sphere(0.1, segs=8), {}, name=\"head\")", places(0.5), places(1.05 + gap))
    };
    assert_eq!(first(&field(2000, 0.0)), None);
    assert_eq!(first(&field(2000, 1.0)).as_deref(), Some("head (2000 copies)"));
    assert_eq!(first(&field(6000, 1.0)), None, "36 million pairs");
}
