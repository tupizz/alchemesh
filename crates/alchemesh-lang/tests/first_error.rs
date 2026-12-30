//! A call with two mistakes names one of them. Which one is part of the answer: whoever repairs a script,
//! a person or a model, goes by it. First come the names that the operation does not have, and then its
//! arguments in the order of the operation, not in the order of the script.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// What `call` says after its name, without the usage that some operations add.
fn error_of(call: &str) -> String {
    let script = format!("q = box(2, 2, 2)\np = {call}");
    let error = eval_script(&mut Scene::new(), Dialect::Pipe, &script).err().unwrap_or_else(|| panic!("{call} is accepted")).to_string();
    let said = error.split_once("(): ").map_or(error.as_str(), |(_, said)| said);
    said.split(" (usage: ").next().unwrap_or(said).to_string()
}

fn assert_says(cases: &[(&str, &str)]) {
    for (call, says) in cases {
        let error = error_of(call);
        assert!(error.starts_with(says), "{call}\n  says: {error}\n  not:  {says}");
    }
}

#[test]
fn an_unknown_name_comes_before_a_missing_value() {
    assert_says(&[
        ("q | shell(depth=1)", "unknown keyword argument 'depth'"),
        ("q | bevel(size=1)", "unknown keyword argument 'size'"),
        ("q | extrude(top, length=2)", "unknown keyword argument 'length'"),
        ("q | radial(times=6)", "unknown keyword argument 'times'"),
        ("bezier(steps=4)", "unknown keyword argument 'steps'"),
        ("rect2d(width=2, depth=1)", "unknown keyword argument 'depth'"),
        ("swing_clear(q, turn=90)", "unknown keyword argument 'turn'"),
        // The name comes first also when a value beside it has the wrong type.
        ("q | shell(t=\"thin\", depth=1)", "unknown keyword argument 'depth'"),
    ]);
}

#[test]
fn of_two_mistakes_the_first_argument_of_the_operation_is_named() {
    assert_says(&[
        // Missing, and a wrong value after it.
        ("q | bevel(width=\"wide\", segs=\"many\")", "missing edges selector"),
        ("q | solidify(offset=\"out\")", "missing thickness"),
        ("bezier(segs=\"many\")", "missing control points"),
        ("rect2d(h=\"tall\")", "missing argument 'w'"),
        ("hypot(\"a\")", "expected number"),
        ("hypot(1)", "missing argument 'b' (pos 1)"),
        // Two wrong values, in the order of the operation and in the other one.
        ("q | bevel(edges=\"sideways\", w=\"wide\")", "unknown edge selector 'sideways'"),
        ("q | bevel(w=\"wide\", edges=\"sideways\")", "unknown edge selector 'sideways'"),
        ("q | extrude(faces=4, dist=\"far\")", "expected string"),
        ("q | extrude(dist=\"far\", faces=4)", "expected string"),
        ("camera(eye=1, fov=\"wide\")", "expected 3-tuple (x, y, z)"),
        ("camera(fov=\"wide\", eye=1)", "expected 3-tuple (x, y, z)"),
        ("light(color=1, kind=\"lamp\")", "unknown light kind 'lamp'"),
        ("q | mat(metallic=\"yes\", color=\"red\")", "expected RGB (r, g, b) or RGBA (r, g, b, a) tuple"),
        ("q | bisect(offset=\"far\", normal=1)", "expected 3-tuple (x, y, z)"),
    ]);
}

#[test]
fn a_wrong_type_says_the_same_by_place_and_by_name() {
    for (by_place, by_name, says) in [
        ("q | shell(\"thin\")", "q | shell(t=\"thin\")", "expected number"),
        ("q | extrude(4, 1)", "q | extrude(faces=4, dist=1)", "expected string"),
        ("q | extrude(top, \"far\")", "q | extrude(top, dist=\"far\")", "expected number"),
        ("q | mat(\"red\", 5)", "q | mat(\"red\", color=5)", "expected RGB"),
        ("q | solidify(0.1, 0, \"open\")", "q | solidify(0.1, open_top=\"open\")", "expected bool"),
        ("camera((3, 3, 3), 1)", "camera((3, 3, 3), target=1)", "expected 3-tuple (x, y, z)"),
        ("circle2d(\"wide\")", "circle2d(r=\"wide\")", "expected number"),
        ("spline([(0, 0), (1, 1), (2, 0)], 4, \"yes\")", "spline([(0, 0), (1, 1), (2, 0)], 4, closed=\"yes\")", "expected bool"),
    ] {
        assert_says(&[(by_place, says), (by_name, says)]);
        assert_eq!(error_of(by_place), error_of(by_name));
    }
}
