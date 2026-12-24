//! A conditional and an `assert` give the same result whatever part of them the evaluator skips.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn eval(src: &str) -> Result<String, String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, src).map(|obs| obs.text)
}

/// The expected values come from the conditional expression of Python, whose grammar this one follows.
#[test]
fn a_chained_conditional_gives_the_value_of_the_branch_that_holds() {
    for (first, second, value) in [("true", "true", 1), ("true", "false", 1), ("false", "true", 2), ("false", "false", 3)] {
        for script in [
            format!("a = 1 if {first} else 2 if {second} else 3\nassert a == {value}"),
            format!("a = max(1 if {first} else 2 if {second} else 3, 0)\nassert a == {value}"),
            format!("a = [1 if {first} else 2 if {second} else 3 for i in [7]]\nassert a == [{value}]"),
            format!("a = 1 if {first} else (9 if true else 8) if false else 2 if {second} else 3\nassert a == {value}"),
        ] {
            assert_eq!(eval(&script).err(), None, "{script}");
        }
    }
}

/// An `if` without its `else` is wrong, and the value of the first condition does not change that.
#[test]
fn a_chained_conditional_without_its_last_value_is_refused_on_both_sides() {
    for first in ["true", "false"] {
        for script in [format!("a = 1 if {first} else 2 if false"), format!("a = 1 if {first} else 2 else 3")] {
            let error = eval(&script).expect_err(&script);
            assert!(error.starts_with("line 1: "), "{script}: {error}");
        }
    }
}
