//! The table says which operations exist. The ones with a file in `src/ops/` carry their own code, and
//! the matches in `src/pipeline.rs` run the others. A name on one side only is a defect: the program
//! hides an operation, or offers one that does not run.
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect, SPEC_PIPE_GBNF};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

fn error_of(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).err().unwrap_or_default()
}

/// What the program offers after an unknown name, in its own order.
fn offered(script: &str) -> Vec<String> {
    let error = error_of(script);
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

/// Every quoted word in the source of the language. The name of an operation is one of them,
/// because a match can only find it by its text.
fn quoted_words() -> BTreeSet<String> {
    let mut folders = vec![Path::new(env!("CARGO_MANIFEST_DIR")).join("src")];
    let mut words = BTreeSet::new();
    let is_name = |word: &&str| {
        word.starts_with(|c: char| c.is_ascii_alphabetic())
            && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    };
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(&folder).expect("read the source folder") {
            let path = entry.expect("read an entry").path();
            if path.is_dir() {
                folders.push(path);
                continue;
            }
            let source = fs::read_to_string(path).expect("read a source file");
            words.extend(source.split('"').filter(is_name).map(str::to_string));
        }
    }
    words
}

/// The words that the program runs in `script`, where NAME stands for the word.
fn that_run(script: &str, unknown: &str) -> BTreeSet<String> {
    quoted_words()
        .into_iter()
        // `not()` is the operator before an empty list.
        .filter(|word| word != "not")
        .filter(|word| {
            let error = error_of(&script.replace("NAME", word));
            // An operation without its arguments either works or complains about itself.
            (error.is_empty() || error.contains(&format!("{word}()"))) && !error.contains(unknown)
        })
        .collect()
}

/// Fails with the names that are on one side only.
fn assert_table_and_match_agree(script: &str, unknown: &str) {
    let run = that_run(script, unknown);
    let offered: BTreeSet<String> = offered(&script.replace("NAME", "no_such_name")).into_iter().collect();

    let hidden: Vec<_> = run.difference(&offered).collect();
    assert!(hidden.is_empty(), "these run, but the table does not have them: {hidden:?}");
    let dead: Vec<_> = offered.difference(&run).collect();
    assert!(dead.is_empty(), "the table has these, but they do not run: {dead:?}");
}

#[test]
fn the_table_has_every_function_that_runs_and_no_other() {
    assert_table_and_match_agree("v = NAME()", "unknown function");
}

#[test]
fn the_table_has_every_pipe_step_that_runs_and_no_other() {
    assert_table_and_match_agree("v = box(1, 1, 1) | NAME()", "unknown pipeline op");
}

#[test]
fn a_misspelled_name_gets_the_operation_it_meant() {
    for (script, name) in [
        ("v = elipsoid(1, 2, 3)", "ellipsoid"),
        ("v = capsul(1, 2)", "capsule"),
        ("v = linspce(0, 1, 5)", "linspace"),
        ("v = concatt([1], [2])", "concat"),
        ("v = box(1, 1, 1) | hul()", "hull"),
        ("v = box(1, 1, 1) | boxuv()", "box_uv"),
    ] {
        let error = error_of(script);
        assert!(error.contains(&format!("did you mean '{name}'?")), "{script}: {error}");
    }
}

#[test]
fn a_macro_cannot_hide_an_operation() {
    for name in ["hull", "merge", "light", "lerp", "log", "concat"] {
        let error = error_of(&format!("def {name}(q) = q"));
        assert_eq!(error, format!("line 1: cannot redefine built-in '{name}'"));
    }
}

#[test]
fn two_swapped_letters_count_as_one_mistake() {
    // One swap away from ellipsoid, two replaced letters away from ellipse2d.
    let error = error_of("v = ellipsiod(1, 2, 3)");
    assert!(error.contains("did you mean 'ellipsoid'?"), "{error}");
}

#[test]
fn a_two_dimensional_boolean_shows_its_own_name_in_the_usage_line() {
    for name in ["union2d", "cut2d", "intersect2d"] {
        for script in [format!("v = {name}(rect2d(2, 2))"), format!("v = rect2d(2, 2) | {name}()")] {
            let error = error_of(&script);
            assert!(error.contains(&format!("(usage: {name}(")), "{script}: {error}");
        }
    }
}

/// A constrained decoder can only write the steps that the grammar names. When this fails, copy the
/// names from the message to the `pipe-op` rule of `grammar/alchemesh_pipe.gbnf`.
#[test]
fn the_grammar_has_the_pipe_steps_of_the_table() {
    let (_, rule) = SPEC_PIPE_GBNF.split_once("pipe-op    ::=").expect("the grammar has the rule");
    let (rule, _) = rule.split_once("\n\n").expect("an empty line ends the rule");
    let in_grammar: BTreeSet<&str> = rule.split('"').skip(1).step_by(2).collect();
    let offered = offered("v = box(1, 1, 1) | no_such_name()");
    let in_table: BTreeSet<&str> = offered.iter().map(String::as_str).collect();

    let missing: Vec<_> = in_table.difference(&in_grammar).collect();
    assert!(missing.is_empty(), "the grammar does not have {missing:?}");
    let extra: Vec<_> = in_grammar.difference(&in_table).collect();
    assert!(extra.is_empty(), "the table does not have {extra:?}");
}
