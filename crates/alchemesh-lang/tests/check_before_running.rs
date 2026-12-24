//! Mistakes of writing: the line they are reported on.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn answer(script: &str) -> Result<String, String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).map(|observation| observation.text)
}

#[test]
fn a_line_that_ends_too_soon_is_reported_on_that_line() {
    for (script, line) in [("a = 1 +\nb = 2", 1), ("a = 1\nb = max(a, 2) *\n\n# a comment\n\nc = 3", 2)] {
        let error = answer(script).expect_err(script);
        assert!(error.starts_with(&format!("line {line}: unexpected end of line")), "{script:?}: {error}");
    }
}

#[test]
fn a_long_run_of_not_does_not_take_the_program_down() {
    let script = format!("a = {}1\nassert a", "not ".repeat(200_000));

    assert_eq!(answer(&script).err(), None);
}
