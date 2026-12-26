//! A lamp in a script: `joint` and `aim`, and what happens to them when the model changes.
//!
//! The places come from right triangles, as in `alchemesh-rig/tests/aim.rs`.

use alchemesh_core::screen::{Screen, Shown};
use alchemesh_core::Scene;
use alchemesh_lang::edit::Change;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};

const LAMP: &str = r#"units("mm")
tall = 300
foot = cyl(60, 10, z0=0)
_path = [(0, 0, 0), (0, 0, tall/2), (0, 0, tall)]
stem = sweep(circle2d(5), _path)
shade = cone(60, 15, 50, at=_path[-1])
bulb = sphere(12, at=(0, 0, tall - 20))
joint("head", ["shade", "bulb"], at=_path[-1], limit=60)
aim("head", (300, 0, 0), along=(0, 0, -1))
"#;

fn session() -> Session {
    Session::new(Scene::new(), DEFAULT_MEMORY)
}

/// What a new page shows for a script.
fn opened(script: &str) -> Shown {
    let mut session = session();
    session.run(script).expect("the script works");
    Screen::default().show(session.scene())
}

/// Where a part takes a point of its mesh.
fn placed(shown: &Shown, part: &str, point: [f64; 3]) -> [f64; 3] {
    let node = shown.nodes.iter().find(|node| node.name == part).expect("the part is on the screen");
    let m = &node.matrix;
    [0, 1, 2].map(|k| m[k] * point[0] + m[k + 4] * point[1] + m[k + 8] * point[2] + m[k + 12])
}

fn assert_near(found: [f64; 3], expected: [f64; 3]) {
    let far = found.iter().zip(expected).map(|(a, b)| (a - b).abs()).fold(0., f64::max);
    assert!(far < 0.01, "{found:?} is not {expected:?}");
}

#[test]
fn the_shade_and_the_bulb_look_at_the_book_and_the_rest_stays() {
    let shown = opened(LAMP);

    assert_near(placed(&shown, "bulb", [0., 0., 280.]), [14.142136, 0., 285.857864]);
    assert_near(placed(&shown, "shade", [0., 0., 300.]), [0., 0., 300.]);
    for still in ["foot", "stem"] {
        assert_near(placed(&shown, still, [7., 8., 9.]), [7., 8., 9.]);
    }
}

#[test]
fn a_higher_stem_an_undo_and_a_new_page_keep_the_lamp_on_the_book() {
    let mut session = session();
    let mut screen = Screen::default();
    session.run(LAMP).expect("the lamp works");
    let first = screen.show(session.scene());
    let higher = LAMP.replace("tall = 300", "tall = 400");

    session.run(&higher).expect("a higher lamp works");
    let after = screen.show(session.scene());
    session.run(LAMP).expect("the undo works");
    let back = screen.show(session.scene());

    assert_near(placed(&after, "bulb", [0., 0., 380.]), [12., 0., 384.]);
    assert_eq!(back, first);
    assert_eq!(opened(&higher), after);
}

#[test]
fn another_target_makes_no_mesh_again() {
    let mut session = session();
    let mut screen = Screen::default();
    session.run(LAMP).expect("the lamp works");
    let before = screen.show(session.scene());

    session.run(&LAMP.replace("(300, 0, 0)", "(0, 300, 0)")).expect("another book works");

    let after = screen.show(session.scene());
    let meshes = |shown: &Shown| shown.nodes.iter().map(|node| node.mesh.clone()).collect::<Vec<_>>();
    assert_eq!(meshes(&after), meshes(&before));
    // The two lines that do something to the scene.
    assert_eq!(session.work().calculated, 3, "units, joint and aim");
    assert_near(placed(&after, "bulb", [0., 0., 280.]), [0., 14.142136, 285.857864]);
}

#[test]
fn a_script_with_a_target_out_of_reach_works_and_says_how_much_is_missing() {
    let mut session = session();

    let observation = session.run(&LAMP.replace("(300, 0, 0)", "(600, 0, 300)")).expect("the scene is still a scene");

    let shown = Screen::default().show(session.scene());
    assert_near(placed(&shown, "bulb", [0., 0., 280.]), [20. * 0.75_f64.sqrt(), 0., 290.]);
    let warning = observation.warnings.iter().find(|warning| warning.contains("'head'")).expect("a warning");
    assert!(warning.contains("90.0") && warning.contains("60"), "{warning}");
}

#[test]
fn copies_go_with_the_joint_and_keep_their_place_in_the_set() {
    let script = LAMP.replace("joint(", "inst(sphere(3), at=[(10, 0, tall - 20), (-10, 0, tall - 20)], name=\"screw\")\njoint(").replace(r#""bulb"]"#, r#""bulb", "screw"]"#);

    let shown = opened(&script);

    // The first screw is 10 to the side of the bulb, and the side also turns by 45 degrees.
    assert_near(placed(&shown, "screw_0", [0.; 3]), [14.142136 + 7.071068, 0., 285.857864 + 7.071068]);
    assert_near(placed(&shown, "screw_1", [0.; 3]), [14.142136 - 7.071068, 0., 285.857864 - 7.071068]);
}

#[test]
fn a_lamp_in_metres_turns_by_the_same_angle() {
    let metres = r#"units("m")
bulb = sphere(0.012, at=(0, 0, 0.28))
joint("head", "bulb", at=(0, 0, 0.3), limit=60)
aim("head", (0.3, 0, 0), along=(0, 0, -1))
"#;

    let [x, y, z] = placed(&opened(metres), "bulb", [0., 0., 0.28]);

    assert_near([x * 1000., y * 1000., z * 1000.], [14.142136, 0., 285.857864]);
}

#[test]
fn a_mistake_names_the_line_and_the_last_lamp_stays() {
    for (good, wrong, expected) in [
        (r#"["shade", "bulb"]"#, r#"["shade", "bulbs"]"#, "bulbs"),
        (r#"aim("head""#, r#"aim("neck""#, "neck"),
        ("at=_path[-1], limit", "at=_curve[-1], limit", "_curve"),
        ("limit=60", "limit=-5", "limit"),
        ("along=(0, 0, -1)", "along=(0, 0, 0)", "along"),
        ("aim(", "joint(\"arm\", \"bulb\", at=(0, 0, 0))\naim(", "'head'"),
        ("aim(", "aim(\"head\", (1, 1, 1), along=(0, 0, -1))\naim(", "two"),
        ("aim(", "joint(\"head\", \"stem\", at=(0, 0, 0))\naim(", "already"),
    ] {
        let mut session = session();
        session.run(LAMP).expect("the lamp works");
        let before = Screen::default().show(session.scene());

        let error = session.run(&LAMP.replace(good, wrong)).expect_err(wrong).to_string();

        assert!(error.starts_with("line ") && error.contains(expected), "{wrong}: {error}");
        assert_eq!(Screen::default().show(session.scene()), before, "{wrong}");
    }
}

#[test]
fn a_script_with_its_own_joint_and_aim_does_what_it_did() {
    let script = "def joint(r, h=2) = cyl(r, h)\ndef aim(p) = p | move(5, 0, 0)\na = joint(1)\nb = a | aim()\nc = aim(a)\n";
    let mut session = session();

    let observation = session.run(script).expect("these names were free");

    assert_eq!(observation.parts["a"].size, [2., 2., 2.]);
    for moved in ["b", "c"] {
        assert_eq!(observation.parts[moved].bbox_min[0], 4.);
    }
    assert!(Screen::default().show(session.scene()).rig.is_none());
}

#[test]
fn the_def_of_a_script_explains_itself_and_not_ours() {
    let script = "def joint(r, h=2) = cyl(r, h)\na = joint(1, h=3)\n";
    let mut session = session();

    let numbers = session.numbers(script, "a").expect("the part has numbers");
    let error = session.run("def joint(r) = cyl(r, 2)\na = joint()\n").expect_err("r is missing").to_string();

    assert_eq!(numbers.iter().map(|number| number.argument.as_str()).collect::<Vec<_>>(), ["r", "h"]);
    assert!(!error.contains("at=(x,y,z)"), "{error}");
}

#[test]
fn a_gesture_changes_only_the_target_in_the_text() {
    let mut session = session();

    let edited = session.edit(LAMP, "head", &Change::Target([0., 300., 0.])).expect("45 degrees to the side");

    assert_eq!(edited.script, LAMP.replace("(300, 0, 0)", "(0, 300, 0)"));
    assert_eq!(edited.also, ["bulb", "shade"]);
}

#[test]
fn a_target_out_of_reach_is_refused_before_it_gets_into_the_script() {
    let error = session().edit(LAMP, "head", &Change::Target([600., 0., 300.])).expect_err("90 degrees");

    assert!(error.contains("90.0") && error.contains("60"), "{error}");
}

#[test]
fn a_lock_holds_the_target_and_not_the_model() {
    let mut session = session();
    let locked = session.edit(LAMP, "head", &Change::Lock(true)).expect("the lock goes in").script;
    assert_eq!(locked, LAMP.replace("along=(0, 0, -1))", "along=(0, 0, -1), lock=true)"));

    let refused = session.edit(&locked, "head", &Change::Target([0., 300., 0.])).expect_err("it is locked");
    let higher = locked.replace("tall = 300", "tall = 400");
    session.run(&higher).expect("the model changes");

    assert!(refused.contains("locked"), "{refused}");
    assert_near(placed(&Screen::default().show(session.scene()), "bulb", [0., 0., 380.]), [12., 0., 384.]);
    let free = session.edit(&locked, "head", &Change::Lock(false)).expect("the lock goes away").script;
    assert!(session.edit(&free, "head", &Change::Target([0., 300., 0.])).is_ok(), "{free}");
}

#[test]
fn a_file_has_the_lamp_as_the_screen_shows_it() {
    let mut session = session();
    session.run(LAMP).expect("the lamp works");

    let posed = session.scene().posed();

    let middle = posed.merged_mesh(Some("bulb")).expect("the bulb").middle();
    assert_near(middle.to_array(), [14.142136, 0., 285.857864]);
    let still = |part| (posed.merged_mesh(Some(part)).expect("a part").verts, session.scene().merged_mesh(Some(part)).expect("a part").verts);
    let (after, before) = still("foot");
    assert_eq!(after, before);
}
