//! `person(ground=land)`: somebody who stands and walks on the parts that the script names. The heights come
//! from the formula of each land.

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_person::Body;
use std::cell::Cell;
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

thread_local! {
    /// How long the longest question to the host was
    static LONGEST: Cell<usize> = const { Cell::new(0) };
}

fn run(script: &str) -> Result<Scene, String> {
    alchemesh_core::made::make_with(|name| {
        LONGEST.set(LONGEST.get().max(name.len()));
        Ok(BODY.answer(name.trim_start_matches("person:")))
    });
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).map(|_| scene)
}

fn refused(script: &str) -> String {
    run(script).err().unwrap_or_else(|| panic!("nobody can do this: {script}"))
}

/// The lowest point of a person over the ground, from the first moment to the last one.
fn lowest(scene: &Scene, name: &str, seconds: f64, land: impl Fn(f64, f64) -> f64) -> [f64; 2] {
    let moments = (seconds * 10.0) as usize;
    (0..=moments).fold([f64::MAX, f64::MIN], |[least, most], at| {
        let person = scene.at(at as f64 / 10.0).merged_mesh(Some(name)).expect("the person");
        let low = person.verts.iter().map(|p| p.z - land(p.x, p.y)).fold(f64::MAX, f64::min);
        [least.min(low), most.max(low)]
    })
}

fn end(scene: &Scene, name: &str) -> Vec3 {
    let bounds = scene.at(1000.0).merged_mesh(Some(name)).expect("the person").aabb();
    (bounds.min + bounds.max) * 0.5
}

/// From z = 0 at x = -6 up by so much for each metre.
fn ramp(slope: f64) -> String {
    format!("land = heightfield([[0, {0}], [0, {0}]], cell=12)\n", slope * 12.0)
}

/// Eight steps of 17 cm. The first one starts at x = 0.
const STAIRS: &str = "floor = box(4, 2, 0.1, at=(-2, 0, 0), z0=-0.1)\n\
    stairs = union([box(0.28*(8 - i) + 1.5, 2, 0.17, at=(0.28*i + 0.5*(0.28*(8 - i) + 1.5), 0, 0), z0=0.17*i) for i in range(8)])\n";

#[test]
fn a_person_walks_up_and_down_a_hill_and_stairs() {
    for slope in [0.0, 0.15, 0.3] {
        let scene = run(&format!("{}ana = person(at=(-2, 0, 0), ground=land, moves=[(\"walk\", (1.5, 0.5, 0)), (\"walk\", (-1, 0))])", ramp(slope))).expect("a walk");
        let [least, most] = lowest(&scene, "ana", 9.0, |x, _| slope * (x + 6.0));
        assert!(least > -0.01 && most < 0.01, "on a slope of {slope}: from {least} to {most} m over the ground");
        assert!((end(&scene, "ana").x + 1.0).abs() < 0.1, "it ends at {:?}", end(&scene, "ana"));
    }
    let scene = run(&format!("{STAIRS}ana = person(at=(-1, 0, 0), ground=[floor, stairs], moves=[(\"walk\", (3, 0)), (\"walk\", (-1, 0))])")).expect("a walk");
    let [least, most] = lowest(&scene, "ana", 13.0, |x, _| 0.17 * (x / 0.28 + 1.0).floor().clamp(0.0, 8.0));
    assert!(least > -0.01 && most < 0.01, "on stairs: from {least} to {most} m over the ground");
}

#[test]
fn the_ground_works_in_every_unit_and_for_someone_who_is_turned() {
    let land = "units(\"cm\")\nland = heightfield([[0, 240], [0, 240]], cell=1200)\n";
    let scene = run(&format!("{land}ana = person(height=1.6, at=(100, 50, 7), turn=60, ground=land, moves=[(\"walk\", (-120, 80)), (\"sit\", 1), (\"turn\", 90)])")).expect("a walk");
    let [least, most] = lowest(&scene, "ana", 8.0, |x, _| 0.2 * (x + 600.0));
    assert!(least > -1.0 && most < 1.0, "from {least} to {most} cm over the ground");
}

#[test]
fn someone_who_stays_has_both_feet_on_the_ground() {
    for how in ["", "pose=\"sit\", ", "turn=70, ", "left_hand=(0.3, -0.4, 1.1), "] {
        let scene = run(&format!("{}ana = person({how}at=(1, 0, 0), ground=land)", ramp(0.2))).expect("a person");
        let person = scene.merged_mesh(Some("ana")).expect("the person");
        let gap = |p: &Vec3| p.z - 0.2 * (p.x + 6.0);
        let low = person.verts.iter().map(gap).fold(f64::MAX, f64::min);
        assert!(low.abs() < if how.contains("hand") { 0.05 } else { 0.01 }, "{how}: {low}");
    }
}

#[test]
fn another_land_changes_the_walk_and_nothing_else() {
    let scenes = [0.1, 0.3].map(|slope| {
        run(&format!("{}cup = cyl(0.04, 0.1)\nana = person(top=(0.7, 0.2, 0.1), at=(-2, 0, 0), ground=land, moves=[(\"walk\", (1, 0))])", ramp(slope))).expect("a walk")
    });
    let of = |name: &str| scenes.each_ref().map(|scene| scene.merged_mesh(Some(name)).expect("a part"));
    let ([cup, other_cup], [ana, other_ana]) = (of("cup"), of("ana"));
    assert_eq!(cup.verts, other_cup.verts);
    assert_ne!(ana.verts, other_ana.verts);
    let looks = |mesh: &alchemesh_core::PolyMesh| (mesh.materials.iter().map(|material| format!("{material:?}")).collect::<Vec<_>>(), mesh.faces.iter().map(|face| face.mat_id).collect::<Vec<_>>());
    assert_eq!(looks(&ana), looks(&other_ana));
}

#[test]
fn a_cup_stays_in_the_hand_on_a_hill() {
    // At x = -2 the land is at 0.8, and the cup is a metre over it.
    let scene = run(&format!(
        "{}cup = cyl(0.04, 0.1) | move(-1.6, 0.2, 1.8)\nana = person(at=(-2, 0, 0), turn=90, ground=land, moves=[(\"take\", \"cup\"), (\"walk\", (1, 0)), (\"stop\", 1)])",
        ramp(0.2)
    ))
    .expect("a cup");
    let now = scene.at(1000.0);
    let cup = now.merged_mesh(Some("cup")).expect("the cup").aabb();
    let middle = (cup.min + cup.max) * 0.5;
    let near = now.merged_mesh(Some("ana")).expect("the person").verts.iter().map(|p| (*p - middle).len()).fold(f64::MAX, f64::min);
    assert!(near < 0.08, "the cup is {near} m from the person, at {middle:?}");
    assert!(middle.z > 0.2 * 7.0 + 0.6, "it is at {middle:?}");
}

#[test]
fn what_nobody_can_walk_on_says_what_to_do() {
    let ramp = ramp(0.2);
    for (script, words) in [
        (format!("{ramp}ana = person(at=(20, 0, 0), ground=land)"), vec!["ground has nothing at (20, 0)", "x from -6 to 6"]),
        // A computer has 22.700000000000003 for the first and 3.3000000000000003 for the second.
        (format!("{ramp}ana = person(at=(1.1*7 - 5 + 20, 0, 0), ground=land)"), vec!["nothing at (22.7, 0)"]),
        ("ana = person(moves=[(\"walk\", (2, 0, 1.1*3))])".to_string(), vec!["z = 3.3 and not 0."]),
        (format!("{ramp}ana = person(ground=land, moves=[(\"walk\", (9, 0))])"), vec!["m along a \"walk\"", "nothing more", "End it before"]),
        ("land = box(8, 8, 0.1, z0=-0.1) | add(box(0.2, 8, 2, at=(2, 0, 0), z0=0))\nana = person(ground=land, moves=[(\"walk\", (4, 0))])".to_string(), vec!["goes up 2 m", "too steep for a step", "walk around it"]),
        ("land = box(8, 8, 0.1, z0=-0.1) | cut(cyl(1, 1, at=(2, 0, 0)))\nana = person(ground=land, moves=[(\"walk\", (4, 0))])".to_string(), vec!["nothing more"]),
        (format!("{ramp}ana = person(at=[(0, 0, 0), (1, 0, 0)], ground=land)"), vec!["a line of their own"]),
        (format!("{ramp}ana = person(at=(0, 0, 0), z0=1, ground=land)"), vec!["z0"]),
        ("ana = person(moves=[(\"walk\", (2, 0, 1))])".to_string(), vec!["ground=land"]),
        ("ana = person(ground=3)".to_string(), vec!["ground"]),
    ] {
        let error = refused(&script);
        println!("{error}\n");
        assert!(words.iter().all(|word| error.contains(word)), "{script}\n{error}");
    }
}

/// The page has little memory, and the heights along a walk take some for each metre.
#[test]
fn a_walk_that_takes_too_long_is_refused_before_its_heights_are_worked_out() {
    let land = "land = box(100000, 10, 1, z0=-1)\n";
    let walks = |walks: &str| format!("{land}ana = person(height=2.05, at=(-49000, 0, 0), ground=land, moves={walks})");
    let asked = |script: &str| {
        LONGEST.set(0);
        (run(script).err().unwrap_or_default(), LONGEST.get())
    };
    for script in [
        walks("[(\"walk\", (-45000, 0))]"),
        // Together they are as long, and nobody walks 1,500 times in two minutes.
        walks("[(\"walk\", (-49000 + 100*(i % 2), 0)) for i in range(1, 40)]"),
        walks("[(\"walk\", (-49000 + 0.1*(i % 2), 0)) for i in range(1, 1500)]"),
    ] {
        let (said, longest) = asked(&script);
        assert!(said.contains("the moves of a person take at most 120 seconds together"), "{script}\n{said}");
        assert_eq!(longest, 0, "{script}\nthe host was asked with {longest} bytes");
    }
    // A place where they already are needs no more heights.
    let [once, often] = [1, 1000].map(|count| asked(&walks(&format!("[(\"walk\", (-49000, 0)) for i in range({count})]"))));
    assert!(once.0.is_empty() && often.0.is_empty(), "{} {}", once.0, often.0);
    assert!(often.1 < once.1 + 30_000, "{} bytes for one and {} for a thousand", once.1, often.1);
    // The longest walk that somebody finishes in the time
    let (said, _) = asked(&walks("[(\"walk\", (-48850, 0))]"));
    assert!(said.is_empty(), "{said}");
}
