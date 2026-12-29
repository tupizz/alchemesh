//! Bare axis selectors have a specific diagnostic in numeric contexts.
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn pipe_err(src: &str) -> String {
    let mut s = Scene::new();
    match eval_script(&mut s, Dialect::Pipe, src) {
        Ok(_) => panic!("expected an error for: {src}"),
        Err(e) => e,
    }
}

#[test]
fn a_bare_axis_name_where_a_number_goes_says_it_is_the_axis_name() {
    for (src, want) in [
        (
            "c = box(z, 1, 1)",
            "line 1: box(): expected number, got axis name 'z' (assign a number to 'z' before use)",
        ),
        (
            "c = sphere(y)",
            "line 1: sphere(): expected number, got axis name 'y' (assign a number to 'y' before use)",
        ),
        (
            "c = box(1, 1, 1) | move(x, 0, 0)",
            "line 1: | move(): expected number, got axis name 'x' (assign a number to 'x' before use)",
        ),
        (
            "v = z * 2",
            "line 1: arithmetic: expected number, got axis name 'z' (assign a number to 'z' before use)",
        ),
        (
            "c = box(1, 1, 1, at=(0, x, 0))",
            "line 1: box(): expected number, got axis name 'x' (assign a number to 'x' before use)",
        ),
    ] {
        assert_eq!(pipe_err(src), want, "{src}");
    }
}

#[test]
fn a_defined_axis_letter_and_other_wrong_types_keep_their_behaviour() {
    let mut s = Scene::new();
    eval_script(&mut s, Dialect::Pipe, "z = 2\nc = box(z, 1, 1)").unwrap();
    assert_eq!(
        pipe_err("c = box(\"a\", 1, 1)"),
        "line 1: box(): expected number"
    );
    assert_eq!(
        pipe_err("z = 2\nc = box(\"z\", 1, 1)"),
        "line 2: box(): expected number"
    );
    assert_eq!(
        pipe_err("c = box(q, 1, 1)"),
        "line 1: unknown identifier 'q'"
    );
}

#[test]
fn a_selector_word_where_a_number_goes_is_in_the_message() {
    for (src, want) in [
        ("c = box(top, 1, 1)", "line 1: box(): expected number, got selector keyword 'top'"),
        ("c = box(1, 1, 1) | move(0, bottom, 0)", "line 1: | move(): expected number, got selector keyword 'bottom'"),
        ("v = center * 2", "line 1: arithmetic: expected number, got selector keyword 'center'"),
        ("c = box(1, 1, 1, at=(0, all, 0))", "line 1: box(): expected number, got selector keyword 'all'"),
    ] {
        assert_eq!(pipe_err(src), want, "{src}");
    }
    // It is still a name that a script can use, and still a selector.
    for src in ["top = 2\nc = box(top, 1, 1)", "c = box(1, 1, 1) | bevel(top, 0.05)"] {
        eval_script(&mut Scene::new(), Dialect::Pipe, src).expect(src);
    }
}
