//! Copies placed with `inst()` stay in the scene until the script says otherwise.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

const TWO_ROWS: &str = "_tile = box(1, 1, 0.1)\ninst(_tile, at=[(0, 0, 0), (2, 0, 0), (4, 0, 0)])\ninst(_tile, at=[(0, 5, 0), (2, 5, 0)]";

#[test]
fn a_second_set_with_the_same_name_is_refused_with_the_way_out() {
    for second in [format!("{TWO_ROWS})"), "_a = box(1, 1, 1)\n_b = box(2, 2, 2)\ninst(_a, at=(0, 0, 0), name=\"x\")\ninst(_b, at=(5, 0, 0), name=\"x\")".into()] {
        let mut scene = Scene::new();
        let refusal = match eval_script(&mut scene, Dialect::Pipe, &second) {
            Ok(seen) => panic!("{second} was accepted: {}", seen.text),
            Err(e) => e,
        };
        let last_line = format!("line {}", second.lines().count());
        for word in [last_line.as_str(), "inst()", "name="] {
            assert!(refusal.contains(word), "no '{word}' in '{refusal}'");
        }
        assert_eq!(scene.total_instance_count(), 0, "a refused script leaves no copies");
    }
}

#[test]
fn a_call_in_a_macro_is_a_set_each_time() {
    let mut scene = Scene::new();
    let script = "_p = box(1, 1, 1)\ndef row(y) = inst(_p, at=[(0, y, 0), (2, y, 0)])\nrow(0)\nrow(5)";
    assert!(eval_script(&mut scene, Dialect::Pipe, script).is_err());
}

#[test]
fn sets_with_their_own_names_are_all_kept() {
    let mut scene = Scene::new();
    let script = format!("{TWO_ROWS}, name=\"back\")");
    let seen = eval_script(&mut scene, Dialect::Pipe, &script).unwrap();
    assert_eq!(scene.total_instance_count(), 5);
    assert!(seen.text.contains("tile x3") && seen.text.contains("back x2"), "{}", seen.text);
}

/// In a session, a later script changes what an earlier one placed.
#[test]
fn a_later_script_places_the_same_set_again() {
    let mut scene = Scene::new();
    for (count, at) in [(2, "[(0, 0, 0), (2, 0, 0)]"), (1, "[(9, 0, 0)]")] {
        eval_script(&mut scene, Dialect::Pipe, &format!("_p = box(1, 1, 1)\ninst(_p, at={at})")).unwrap();
        assert_eq!(scene.total_instance_count(), count);
    }
    let again = "_p = box(1, 1, 1)\ninst(_p, at=(0, 0, 0), name=\"x\")\ndel(\"x\")\ninst(_p, at=(3, 0, 0), name=\"x\")";
    eval_script(&mut scene, Dialect::Pipe, again).unwrap();
}
