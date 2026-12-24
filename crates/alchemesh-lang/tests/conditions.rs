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

#[test]
fn an_assert_reads_the_whole_condition() {
    for (condition, holds) in [
        ("1 > 2 or 3 > 2", true),
        ("1 > 0 and 3 > 2", true),
        ("1 > 0 and 3 > 4", false),
        ("1 > 2 or 3 > 4", false),
        ("false or 3 > 2 and 1 > 0", true),
        ("1 > 2 if false else 3 > 2", true),
        ("not false and 2 > 1", true),
        ("not 2 > 1", false),
        ("max(1, 2) > 1 or [1, 2] == [3]", true),
    ] {
        let plain = eval(&format!("assert {condition}"));
        let with_message = eval(&format!("assert {condition}, \"check the wall\""));

        assert_eq!(plain.is_ok(), holds, "{condition}: {plain:?}");
        assert_eq!(with_message.is_ok(), holds, "{condition}: {with_message:?}");
        if !holds {
            let error = with_message.expect_err(condition);
            assert!(error.contains("invariant violation on 'assert': check the wall"), "{condition}: {error}");
        }
    }
}

#[test]
fn a_simple_comparison_that_fails_still_shows_both_values() {
    let error = eval("assert 1 > 2").expect_err("1 is not above 2");

    assert!(error.contains("expected 1.000000 > 2.000000 (delta=-1.000000)"), "{error}");
}
