//! A step that does not exist is refused before anything is calculated, with the same fixes as after it.

use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};

fn error_of(script: &str) -> String {
    match eval_script(&mut Scene::new(), Dialect::Pipe, script) {
        Ok(observation) => panic!("{script:?} ran: {}", observation.text),
        Err(error) => error,
    }
}

/// `nothing.obj` does not exist, so an error about it shows that its line was calculated.
const FILE: &str = "m = load(\"nothing.obj\")\n";

#[test]
fn a_step_that_does_not_exist_is_refused_before_the_lines_above_it_run() {
    for (script, step) in [
        ("b = box(1, 1, 1) | fillet(0.1)", "fillet"),
        ("b = box(1, 1, 1) | move(0, 0, 1) | zorble(2) | bevel(all, 0.1)", "zorble"),
        ("b = cut(box(1, 1, 1), sphere(1) | zorble())", "zorble"),
        ("b = box(1, 1, 1) | cut([sphere(1) | zorble()])", "zorble"),
        ("b = [box(1, 1, 1) | zorble(), box(2, 2, 2)][1]", "zorble"),
        ("b = box(1, 1, 1) if vol(box(1, 1, 1) | zorble()) > 1 else sphere(1)", "zorble"),
        ("b = union([x | move(1, 0, 0) for x in [box(1, 1, 1) | zorble()]])", "zorble"),
    ] {
        let error = error_of(&format!("{FILE}{script}"));
        assert!(error.starts_with(&format!("line 2: | {step}(): unknown pipeline op '{step}'")), "{script:?}: {error}");
    }
}

#[test]
fn a_step_that_may_have_a_meaning_or_never_run_waits_for_the_run() {
    for script in [
        "def soft(p, r=0.1) = p | bevel(all, r)\nb = box(1, 1, 1) | soft(0.2)",
        "b = box(1, 1, 1) | soft(0.2)\ndef soft(p, r=0.1) = p | bevel(all, r)",
        "soft = (p) -> p\nb = box(1, 1, 1) | soft()",
        "def twice(p, soft) = p | move(soft, 0, 0)\nb = box(1, 1, 1) | soft()",
        "def never(p) = p | zorble()\nb = box(1, 1, 1)",
        "b = box(1, 1, 1) if true else box(1, 1, 1) | zorble()",
        "b = [box(1, 1, 1) | zorble() for i in range(0)]",
        "b = [soft for soft in [1, 2]]\nc = box(1, 1, 1) | soft()",
        "v = 1 or vol(box(1, 1, 1) | zorble())",
        "include(\"lib.alchemesh\")\nb = box(1, 1, 1) | soft()",
    ] {
        let error = error_of(&format!("{FILE}{script}"));
        assert!(error.starts_with("line 1: "), "{script:?}: {error}");
    }
}

#[test]
fn scripts_with_steps_of_their_own_still_run() {
    let mut scene = Scene::new();
    scene.insert_asset("lib", b"def soft(p) = p | bevel(all, 0.1)".to_vec());
    for script in [
        "def soft(p, r=0.1) = p | bevel(all, r)\nb = box(1, 1, 1) | soft(0.2)",
        "def never(p) = p | zorble()\nb = box(1, 1, 1)",
        "b = box(1, 1, 1) if true else box(1, 1, 1) | zorble()",
        "include(\"lib\")\nb = box(1, 1, 1) | soft()",
    ] {
        eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|error| panic!("{script:?}: {error}"));
    }
}

#[test]
fn the_fixes_of_the_other_lines_are_still_shown() {
    for (script, first, fixes) in [
        // The mistake above it is only found when the script runs.
        ("a = cube(1, 1, 1)\nb = a | fillet(0.1)", 2, &["fix line 1: a = box(1, 1, 1)", "fix line 2: b = a | bevel(all, 0.1, segs=3)"][..]),
        ("a = cube(1, 1, 1)\nb = a | hole(0.1)", 2, &["fix line 1: a = box(1, 1, 1)"]),
        ("a = box(1, 1, 1) | fillet(0.1)\nb = shpere(1)\nc = b | chamfer(0.1)", 1, &["fix line 1: ", "fix line 2: b = sphere(1)", "fix line 3: c = b | bevel(all, 0.1)"]),
        // A mistake of writing below is found first.
        ("a = box(1, 1, 1) | fillet(0.1)\nb = box(1, 1, 1).move(1, 0, 0)", 2, &["fix line 1: a = box(1, 1, 1) | bevel(all, 0.1, segs=3)", "fix line 2: b = box(1, 1, 1) | move(1, 0, 0)"]),
    ] {
        let error = error_of(script);
        assert!(error.starts_with(&format!("line {first}: ")), "{script:?}: {error}");
        for fix in fixes {
            assert!(error.contains(fix), "{script:?} without {fix:?}: {error}");
        }
    }
}

/// The page runs a script while it arrives, without the strict mode, and shows the last scene that worked.
#[test]
fn a_page_keeps_the_last_scene_and_gets_the_same_one_from_the_corrected_script() {
    for strict in [true, false] {
        let mut start = Scene::new();
        start.strict_manifold = strict;
        let mut session = Session::new(start.clone(), DEFAULT_MEMORY);
        let above = "w = 2\nbase = box(w, 2, 1) | subsurf(1)\nlid = base | move(0, 0, w)\n";
        session.run(above).expect("the lines that arrived run");

        let error = session.run(&format!("{above}top = lid | cut(cyl(0.3, 9)) | fillet(0.05)\n")).expect_err("no such step").to_string();

        assert!(error.starts_with("line 4: | fillet(): "), "strict {strict}: {error}");
        assert_eq!(session.scene().part_names(), ["base", "lid"], "strict {strict}");

        let corrected = format!("{above}top = lid | cut(cyl(0.3, 9)) | bevel(all, 0.05, segs=3)\n");
        let kept = session.run(&corrected).map(|seen| seen.text).map_err(|error| error.to_string());
        let mut fresh = start.clone();
        let new = eval_script(&mut fresh, Dialect::Pipe, &corrected).map(|seen| seen.text);
        assert_eq!(kept.is_ok(), new.is_ok(), "strict {strict}: {kept:?} {new:?}");
        for name in session.scene().part_names() {
            let (a, b) = (session.scene().get_part(&name).expect("kept"), fresh.get_part(&name).expect("new"));
            let places = |mesh: &alchemesh_core::PolyMesh| mesh.verts.iter().map(|v| [v.x.to_bits(), v.y.to_bits(), v.z.to_bits()]).collect::<Vec<_>>();
            assert_eq!(places(a), places(b), "strict {strict}: {name}");
        }
    }
}
