//! The names that the program offers after an unknown one.
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// What the program offers after an unknown name, in its own order.
fn offered(script: &str) -> Vec<String> {
    let error = eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err("the name does not exist");
    let (_, names) = error.split_once("; accepted: ").expect("the error lists the accepted names");
    names.split(", ").map(str::to_string).collect()
}

#[test]
fn the_accepted_names_come_in_alphabetical_order() {
    for script in ["v = no_such_name()", "v = box(1, 1, 1) | no_such_name()"] {
        let names = offered(script);
        assert!(names.is_sorted(), "{script}: {names:?}");
    }
}
