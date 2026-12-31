//! `inst(...) | change(17, move=...)` and `| without(18)`: one copy of a set by hand, and what stays of that when the script changes.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// The copies are at x = 0, 3, 6 and 9.
const ROW: &str = "_leg = box(1, 1, 1)\nn = inst(_leg, at=[(3*i, 0, 0) for i in range(4)], name=\"legs\")";

fn run(script: &str) -> Result<Scene, String> {
    told(script).map(|(scene, _)| scene)
}

/// The scene, and the warnings that whoever ran the script reads.
fn told(script: &str) -> Result<(Scene, Vec<String>), String> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).map(|seen| (scene, seen.warnings))
}

/// Each copy with its number and its place, and what the script was told.
fn row(script: &str) -> (Vec<(usize, [f64; 3])>, Vec<String>) {
    let (scene, warnings) = told(script).unwrap_or_else(|error| panic!("{error}\n{script}"));
    let number = |name: &str| name.strip_prefix("legs_").and_then(|number| number.parse().ok()).expect("a number");
    let copies = scene.copies("legs").iter().map(|copy| (number(&copy.name), copy.trs.translation.map(|value| (value * 1e6).round() / 1e6))).collect();
    (copies, warnings)
}

fn at(places: &[(usize, f64)]) -> Vec<(usize, [f64; 3])> {
    places.iter().map(|&(number, x)| (number, [x, 0.0, 0.0])).collect()
}

#[test]
fn one_copy_moves_and_one_goes_and_the_others_keep_their_names() {
    let (copies, told) = row(&format!("{ROW} | change(1, move=(0, 0, 5)) | without(2)\nassert n == 3"));
    assert_eq!(copies, [(0, [0.0, 0.0, 0.0]), (1, [3.0, 0.0, 5.0]), (3, [9.0, 0.0, 0.0])]);
    assert_eq!(told, Vec::<String>::new());
    // The whole set still goes as one, before and after.
    let (copies, _) = row(&format!("{ROW} | move(1, 0, 0) | without(0) | change(3, move=(1, 0, 0)) | move(0, 2, 0)"));
    assert_eq!(copies, [(1, [4.0, 2.0, 0.0]), (2, [7.0, 2.0, 0.0]), (3, [11.0, 2.0, 0.0])]);
}

/// It turns and grows where it stands, and not around the middle of the world.
#[test]
fn one_copy_turns_and_grows_in_its_place() {
    let scene = run("_leg = box(2, 1, 1, z0=0)\ninst(_leg, at=[(0, 0, 0), (10, 0, 0)], rot=(0, 0, 90), name=\"legs\") | change(1, rot=(0, 0, 90), scale=(3, 1, 2))").expect("a script");
    let bounds = scene.resolve_instance_mesh("legs_1").expect("the copy").aabb();
    // It stands 1 wide, 2 deep and 1 high. That is 3, 2 and 2 with the size, and then 2, 3 and 2 with the turn.
    for (made, wanted) in [(bounds.min, [9.0, -1.5, 0.0]), (bounds.max, [11.0, 1.5, 2.0])] {
        assert!(made.to_array().iter().zip(wanted).all(|(made, wanted)| (made - wanted).abs() < 1e-9), "{bounds:?}");
    }
    assert_eq!(scene.copies("legs")[0].trs.translation, [0.0; 3]);
}

/// `was=` is the place where the copy stood when somebody took it.
#[test]
fn a_change_stays_with_its_copy_when_the_script_changes() {
    let set = |places: &str| format!("_leg = box(1, 1, 1)\ninst(_leg, at={places}, name=\"legs\") | change(1, move=(0, 5, 0), was=(3, 0, 0)) | without(2, was=(6, 0, 0))");
    let same = [(0, [0.0, 0.0, 0.0]), (1, [3.0, 5.0, 0.0]), (3, [9.0, 0.0, 0.0])];
    assert_eq!(row(&set("[(3*i, 0, 0) for i in range(4)]")), (same.to_vec(), Vec::new()));
    // More copies, and then another land under them.
    let (more, told) = row(&set("[(3*i, 0, 0) for i in range(6)]"));
    assert_eq!((&more[..3], more.len(), told), (&same[..], 5, Vec::new()));
    let (higher, told) = row(&set("[(3*i, 0, 2*i) for i in range(4)]"));
    assert_eq!((higher, told), (vec![(0, [0.0, 0.0, 0.0]), (1, [3.0, 5.0, 2.0]), (3, [9.0, 0.0, 6.0])], Vec::new()));
}

#[test]
fn a_copy_with_another_number_keeps_the_change_and_the_script_is_told() {
    // One more in front: the copy at x = 3 is number 2 now, and the one at x = 6 is number 3.
    let (copies, told) = row("_leg = box(1, 1, 1)\ninst(_leg, at=[(3*i - 3, 0, 0) for i in range(5)], name=\"legs\") | change(1, move=(0, 5, 0), was=(3, 0, 0)) | without(2, was=(6, 0, 0))");
    assert_eq!(copies, [(0, [-3.0, 0.0, 0.0]), (1, [0.0, 0.0, 0.0]), (2, [3.0, 5.0, 0.0]), (4, [9.0, 0.0, 0.0])]);
    assert_eq!(told.len(), 2, "{told:?}");
    assert!(told[0].contains("line 2") && told[0].contains("change(1)") && told[0].contains("legs_2"), "{told:?}");
    assert!(told[1].contains("without(2)") && told[1].contains("legs_3"), "{told:?}");
}

#[test]
fn a_copy_that_is_not_there_any_more_changes_nothing_and_the_script_is_told() {
    let steps = "change(1, move=(0, 5, 0), was=(3, 0, 0)) | without(2, was=(6, 0, 0))";
    let (copies, told) = row(&format!("_leg = box(1, 1, 1)\ninst(_leg, at=[(4*i, 1, 0) for i in range(4)], name=\"legs\") | {steps}"));
    assert_eq!(copies, [(0, [0.0, 1.0, 0.0]), (1, [4.0, 1.0, 0.0]), (2, [8.0, 1.0, 0.0]), (3, [12.0, 1.0, 0.0])]);
    assert_eq!(told.len(), 2, "{told:?}");
    // It says where that number is now, so that whoever reads it can write the line again.
    assert!(told[0].contains("change(1)") && told[0].contains("(4, 1, 0)"), "{told:?}");
    // Without a place, only the number can be gone.
    let (copies, told) = row(&format!("{ROW} | without(9)"));
    assert_eq!((copies, told.len()), (at(&[(0, 0.0), (1, 3.0), (2, 6.0), (3, 9.0)]), 1));
    // One that is out already is not there for the next step.
    let (_, told) = row(&format!("{ROW} | without(1) | change(1, move=(1, 0, 0))"));
    assert_eq!(told.len(), 1, "{told:?}");
}

/// 1.1 * 7 - 5 is 2.700000000000001 for a computer.
#[test]
fn the_place_in_the_warning_is_short_and_works_in_the_script() {
    let row_with = |was: &str| row(&format!("_leg = box(1, 1, 1)\ninst(_leg, at=[(1.1*i - 5, -1.8, 0) for i in range(9)], name=\"legs\") | change(7, move=(0, 0, 2), was={was})"));
    let (_, told) = row_with("(2.7, -1.5, 0)");
    assert!(told.len() == 1 && told[0].contains("(2.7, -1.8, 0)"), "{told:?}");
    let (copies, told) = row_with("(2.7, -1.8, 0)");
    assert_eq!((copies[7], told.len()), ((7, [2.7, -1.8, 2.0]), 0));
}

/// On a shelf the copies are above each other, and only the height tells one from the next.
#[test]
fn of_copies_above_each_other_the_one_at_that_height_changes() {
    let shelf = |rows: usize| format!("_leg = box(1, 1, 1)\ninst(_leg, at=[(3*x, 0, 2*z) for x in range(2) for z in range({rows})], name=\"legs\") | without(4, was=(3, 0, 2))");
    let (copies, told) = row(&shelf(3));
    assert_eq!((copies.iter().map(|(number, _)| *number).collect::<Vec<_>>(), told.len()), (vec![0, 1, 2, 3, 5], 0));
    let (copies, told) = row(&shelf(4));
    assert_eq!((copies.iter().map(|(number, _)| *number).collect::<Vec<_>>(), told.len()), (vec![0, 1, 2, 3, 4, 6, 7], 1));
}

#[test]
fn a_wrong_step_says_what_to_write() {
    for (step, words) in [
        ("change()", "copy"),
        ("change(1.5, move=(1, 0, 0))", "1.5"),
        ("change(-1, move=(1, 0, 0))", "-1"),
        ("change(1, scale=0)", "scale"),
        ("change(1, scale=(1, -1, 1))", "positive"),
        ("change(1, by=(1, 0, 0))", "by"),
        ("without(1, move=(1, 0, 0))", "move"),
        ("without(0) | without(1) | without(2) | without(3)", "no copy"),
    ] {
        let error = run(&format!("{ROW} | {step}")).expect_err(step);
        assert!(error.contains("line 2") && error.contains(words), "{step}: {error}");
    }
    for step in ["change(1, move=(1, 0, 0))", "without(1)"] {
        let error = run(&format!("a = box(1, 1, 1) | {step}")).expect_err(step);
        assert!(error.contains("inst("), "{error}");
    }
}

/// A script from before these words can have a function with the same name.
#[test]
fn a_function_of_the_script_with_the_same_name_counts() {
    let scene = run("def change(part, by) = part | move(by, 0, 0)\na = box(1, 1, 1) | change(4)\nwithout = 3\nb = box(without, 1, 1)").expect("a script");
    assert!((scene.find_part("a").expect("a part").aabb().center().x - 4.0).abs() < 1e-9);
}

/// A set of one has no number in its name.
#[test]
fn the_only_copy_is_number_0() {
    let scene = run("_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0)], name=\"legs\") | change(0, move=(1, 0, 0))").expect("a script");
    assert_eq!((scene.copies("legs")[0].name.as_str(), scene.copies("legs")[0].trs.translation[0]), ("legs", 4.0));
    // And what is left of two keeps the one that it had.
    let scene = run("_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0), (6, 0, 0)], name=\"legs\") | without(0)").expect("a script");
    assert_eq!(scene.resolve_instance_mesh("legs_1").expect("the copy").aabb().center().x, 6.0);
    assert!(scene.resolve_instance_mesh("legs").is_none());
}

/// The script runs again for every moment, and the copy is at the place of `was=` in only one of them. Another
/// copy goes through that place a second later.
#[test]
fn a_copy_that_moves_with_time_keeps_its_change_at_every_moment() {
    let (scene, warnings) = told("t = animate(0, 6, 2)\n_leg = box(1, 1, 1)\ninst(_leg, at=[(3*i + t, 0, 0) for i in range(4)], name=\"legs\") | change(1, move=(0, 5, 0), was=(3, 0, 0)) | without(2, was=(6, 0, 0))").expect("a script");
    assert_eq!(warnings, Vec::<String>::new());
    for (second, by) in [(0.0, 0.0), (1.0, 3.0), (1.5, 4.5)] {
        let now = scene.at(second);
        let copies: Vec<_> = now.placed_nodes().map(|node| (node.name.to_string(), node.world_mesh().aabb().center().to_array().map(|value| (value * 1e4).round() / 1e4))).collect();
        let at = |number: usize, x: f64, y: f64| (format!("legs_{number}"), [x + by, y, 0.0]);
        assert_eq!(copies, [at(0, 0.0, 0.0), at(1, 3.0, 5.0), at(3, 9.0, 0.0)], "at {second} s");
    }
}
