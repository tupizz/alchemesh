//! Without strict, as the page runs, a solid that passed is not checked from zero at each place. The warnings are
//! the ones of a new scene, also for a part with a defect.

use alchemesh_core::boolean::full_checks;
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};

fn session(is_strict: bool) -> Session {
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    session.set_strict(is_strict);
    session
}

/// What somebody reads: the warnings in their order, or the error.
fn said(session: &mut Session, script: &str) -> Result<Vec<String>, String> {
    session.run(script).map(|seen| seen.warnings).map_err(|error| error.to_string())
}

const TWO: &str = "_a = box(1, 1, 1) | subsurf(4, crease=true)\n_two = merge([_a, box(1, 1, 1) | move(GAP, 0, 0)])\n";

#[test]
fn a_solid_that_passed_is_not_checked_again_when_it_moves() {
    let steps = [
        "p = _two | move(X, 2, 5)",
        "p = _two | move(X, 2, 5) | mat(\"ink\", color=(0.1, 0.2, 0.6))",
        "p = _two | rot(0, 0, X) | move(1, 2, 3)",
        "p = _two | color(1, 0, 0) | scale(X) | flat()",
        "def stood(a, x) = a | move(x, 0, 0)\np = stood(_two, X)",
    ];
    for step in steps {
        let script = |x: &str| format!("{}{}", TWO.replace("GAP", "3"), step.replace('X', x));
        let mut live = session(false);
        assert_eq!(said(&mut live, &script("5.13")), Ok(vec![]), "{step}");
        for x in ["6.29", "7.5"] {
            let before = full_checks();
            assert_eq!(said(&mut live, &script(x)), Ok(vec![]), "{step}");
            assert_eq!(full_checks() - before, 0, "checks from zero after {step} with {x}");
        }
    }
}

#[test]
fn a_part_with_a_defect_says_the_same_as_in_a_new_scene_at_every_place() {
    let shapes = [
        ("shells that cross", TWO.replace("GAP", "0.5")),
        ("shells that touch", TWO.replace("GAP", "1")),
        ("a gap that a turn closes", TWO.replace("GAP", "1.00000001")),
        ("a gap of a few last digits", TWO.replace("GAP", "1.000000000001")),
        ("one inside the other", "_a = box(1, 1, 1) | subsurf(4, crease=true)\n_two = merge([_a, box(0.5, 0.5, 0.5)])\n".into()),
        ("an open one", "_two = sheet([[(x*0.1, y*0.1, 0.2*sin(40*x)) for x in range(40)] for y in range(40)], open=true)\n".into()),
        ("a tube that crosses itself", "_two = tube([(0, 0, 0), (4, 0, 0), (4, 3, 0), (2, 3, 0), (2, -3, 0)], 0.4, segs=48)\n".into()),
    ];
    let places = ["rot(0, 0, 0)", "rot(0, 0, 45)", "move(7, 0, 0)", "rot(17, 31, 77)", "rot(0, 0, 90)", "scale(0.37)", "rot(0, 0, 30) | move(900, 0, 0)", "rot(0, 0, 45)"];
    let mut has_warned = 0;
    for (name, shape) in &shapes {
        // The same session goes from one mode to the other, so a proof of one meets the question of the other.
        for modes in [[false, false], [false, true]] {
            let mut live = session(modes[0]);
            for (at, place) in places.iter().enumerate() {
                let is_strict = modes[at % 2];
                live.set_strict(is_strict);
                let script = format!("{shape}good = box(1, 1, 1) | move(0, 9, 0)\np = _two | {place}\nq = _two | color(1, 0, 0) | {place} | move(0, 0, 30)");
                let expected = said(&mut session(is_strict), &script);
                has_warned += usize::from(expected != Ok(vec![]));
                assert_eq!(said(&mut live, &script), expected, "{name}, {place}, strict: {is_strict}");
            }
        }
    }
    assert!(has_warned > 30, "only {has_warned} of the answers have something to say");
}
