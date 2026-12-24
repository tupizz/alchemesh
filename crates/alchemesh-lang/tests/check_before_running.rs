//! A script is read from the first line to the last before anything is calculated. A mistake of
//! writing is refused wherever it is, and the scene stays as it was.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn error_of(scene: &mut Scene, script: &str) -> String {
    match eval_script(scene, Dialect::Pipe, script) {
        Ok(observation) => panic!("{script:?} ran: {}", observation.text),
        Err(error) => error,
    }
}

fn answer(script: &str) -> Result<String, String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).map(|observation| observation.text)
}

#[test]
fn a_mistake_in_a_part_that_is_not_calculated_is_refused_on_its_line() {
    for (script, line, found) in [
        // Without a mistake of writing, each of these ends well: the part is never calculated.
        ("v = 1 if true else 1 2", 1, "'2'"),
        ("xs = [x if x > 0 else for x in [1]]", 1, "'for'"),
        ("v = 1 if true else max(1,, 2)", 1, "','"),
        ("v = 1 2 if false else 3", 1, "'if'"),
        ("v = 1 + if false else 2", 1, "'if'"),
        ("v = 1 if true else 2 if 3 4 else 5", 1, "'else'"),
        ("v = 1 or 2 3", 1, "'3'"),
        ("v = 0 and max(1 2)", 1, "'2'"),
        ("v = 1 or (2, 3]", 1, "']'"),
        ("xs = [i 2 if i else 3 for i in []]", 1, "'if'"),
        ("def f(x) = x 2", 1, "'2'"),
        ("def f(x, y=1 2) = x", 1, "'2'"),
        ("f = x -> x x", 1, "'x'"),
        ("a = 1\nb = 2\nv = 1 if true else\\\n  1 2\nc = 3", 4, "'2'"),
        ("a = 1\nv = 1 or max(2,\n  3,, 4)\nc = 3", 3, "','"),
        ("a = 1\nv = 1 if true else 1 +\n\n# a comment\nc = 3", 2, "end of line"),
    ] {
        let error = answer(script).expect_err(script);
        assert!(error.starts_with(&format!("line {line}: ")), "{script:?}: {error}");
        assert!(error.contains(found), "{script:?}: {error}");
    }
}

#[test]
fn a_line_that_ends_too_soon_is_reported_on_that_line() {
    for (script, line) in [("a = 1 +\nb = 2", 1), ("a = 1\nb = max(a, 2) *\n\n# a comment\n\nc = 3", 2)] {
        let error = answer(script).expect_err(script);
        assert!(error.starts_with(&format!("line {line}: unexpected end of line")), "{script:?}: {error}");
    }
}

#[test]
fn a_refused_script_calculates_none_of_its_lines() {
    for strict in [true, false] {
        let mut scene = Scene::new();
        scene.strict_manifold = strict;
        eval_script(&mut scene, Dialect::Pipe, "base = box(2, 2, 1)\nw = 3").expect("the first script runs");
        let before = (scene.part_names(), scene.scalars().clone(), scene.unit, scene.revision());

        // `nothing.obj` does not exist, so an error about it would show that line 3 was calculated.
        let error = error_of(
            &mut scene,
            "units(\"mm\")\nw = 5\nm = load(\"nothing.obj\")\nbase = box(9, 9, 9)\nnew = box(1, 1, 1)\nv = 1 if true else 1 2",
        );

        assert!(error.starts_with("line 6: "), "strict {strict}: {error}");
        assert_eq!((scene.part_names(), scene.scalars().clone(), scene.unit, scene.revision()), before, "strict {strict}");
        let base = scene.get_part("base").expect("the part is still there");
        assert_eq!(base.signed_volume(), 4.0, "strict {strict}");
    }
}

#[test]
fn a_mistake_in_an_included_file_is_refused_before_its_first_line_runs() {
    let mut scene = Scene::new();
    scene.insert_asset("bolts", b"r = 1\nm = load(\"nothing.obj\")\nv = 1 if true else 1 2".to_vec());

    let error = error_of(&mut scene, "a = 1\ninclude(\"bolts\")");

    assert!(error.starts_with("line 2: include(): in 'bolts': line 3: unexpected number '2'"), "{error}");
    assert!(scene.scalars().is_empty(), "{:?}", scene.scalars());
}

/// The mistake of line 2 comes first now, and the unknown name of line 1 is found after it.
#[test]
fn the_fixes_of_the_lines_before_a_mistake_of_writing_are_still_shown() {
    let error = error_of(&mut Scene::new(), "a = cube(1, 1, 1)\nb = box(1, 1, 1) // the base plate");

    assert!(error.starts_with("line 2: "), "{error}");
    assert!(error.contains("; fix line 1: a = box(1, 1, 1)"), "{error}");
    assert!(error.contains("; fix line 2: b = box(1, 1, 1) # the base plate"), "{error}");
}

#[test]
fn a_line_with_both_kinds_of_mistake_gets_one_fix_for_both() {
    let error = error_of(&mut Scene::new(), "a = cube(1, 1, 1) // the base plate\nb = shpere(1) // a ball on top");

    assert!(error.contains("; fix line 1: a = box(1, 1, 1) # the base plate"), "{error}");
    assert!(error.contains("; fix line 2: b = sphere(1) # a ball on top"), "{error}");
}

/// Line 3 has no fix, and line 2 is only half a statement without it.
#[test]
fn a_fix_above_a_line_that_has_none_is_still_shown() {
    let error = error_of(&mut Scene::new(), "a = box(1, 1, 1).cut(cyl(0.2, 2))\nb = max(1,\n  2 {3})");

    assert!(error.contains("; fix: a = box(1, 1, 1) | cut(cyl(0.2, 2))"), "{error}");
    assert!(error.contains("; next: line 3: unexpected character '{'"), "{error}");
}

/// Reading is not enough: the line above stops the first script, and there is no `hole` in the second.
#[test]
fn a_fix_that_was_never_calculated_is_not_shown() {
    let error = error_of(&mut Scene::new(), "a = frobnicate(1)\nb = box(1, 1, 1).cut(cyl(0.2, 2))");
    assert!(error.starts_with("line 2: "), "{error}");
    assert!(!error.contains("fix"), "{error}");

    let error = error_of(&mut Scene::new(), "a = box(1, 1, 1).hole(0.2)\nb = {1}");
    assert!(error.starts_with("line 1: "), "{error}");
    assert!(!error.contains("fix"), "{error}");
}

#[test]
fn a_word_can_still_be_the_name_of_a_part() {
    for script in [
        "not = 3\na = not - 1\nassert a == 2",
        "not = [1, 2, 3]\na = not[0:2]\nassert len(a) == 2",
        "not = box(1, 1, 1)\na = not | move(1, 0, 0)",
        "a = not 0\nassert a",
        "else = 1\na = not else or 2\nassert a",
        "for = box(1, 1, 1)\nif = 1\nelse = 2\na = for | move(if, else, 0)",
    ] {
        assert_eq!(answer(script).err(), None, "{script:?}");
    }
}

/// Each `not` used to take one more call inside the last one.
#[test]
fn a_long_run_of_not_does_not_take_the_program_down() {
    let script = format!("a = {}1\nassert a", "not ".repeat(200_000));

    assert_eq!(answer(&script).err(), None);
}
