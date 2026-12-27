//! An arm in a script: `reach`, and what happens to it when the target or the shoulder moves.
//!
//! The bones are 3 and 4, and the hand goes 5 away from the shoulder, so every place comes from the
//! triangle 3-4-5, as in `alchemesh-rig/tests/limb.rs`.

use alchemesh_core::screen::{Screen, Shown};
use alchemesh_core::Scene;
use alchemesh_lang::edit::Change;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};

const ARM: &str = r#"units("m")
tall = 10
post = box(1, 1, tall, at=(-2, 0, tall/2))
upper = box(0.4, 0.4, 3, at=(0, 0, tall - 1.5))
fore = box(0.3, 0.3, 4, at=(0, 0, tall - 5))
joint("shoulder", "upper", at=(0, 0, tall))
joint("elbow", "fore", at=(0, 0, tall - 3))
reach("elbow", (3, 0, 6), from="shoulder", tip=(0, 0, tall - 7), bend=(-1, 0, 0))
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

/// Where a part takes a point of the script. A mesh of the screen has its own origin.
fn placed(shown: &Shown, part: &str, point: [f64; 3]) -> [f64; 3] {
    let node = shown.nodes.iter().find(|node| node.name == part).expect("the part is on the screen");
    let m = &node.matrix;
    [0, 1, 2].map(|k| m[k] * point[0] + m[k + 4] * point[1] + m[k + 8] * point[2] + m[k + 12])
}

/// The two bones, for a shoulder at this height: they meet in the elbow, and the forearm ends in the hand.
fn assert_arm(shown: &Shown, tall: f64, elbow: [f64; 3], hand: [f64; 3]) {
    for (part, z, expected) in [("upper", tall, [0., 0., tall]), ("upper", tall - 3., elbow), ("fore", tall - 3., elbow), ("fore", tall - 7., hand)] {
        let found = placed(shown, part, [0., 0., z]);
        let far = found.iter().zip(expected).map(|(a, b)| (a - b).abs()).fold(0., f64::max);
        assert!(far < 1e-9, "{part} at {z}: {found:?} is not {expected:?}");
    }
}

#[test]
fn the_hand_is_on_the_target_and_the_rest_stays() {
    let shown = opened(ARM);

    assert_arm(&shown, 10., [-0.84, 0., 7.12], [3., 0., 6.]);
    assert_eq!(placed(&shown, "post", [7., 8., 9.]), [7., 8., 9.]);
}

#[test]
fn another_shoulder_an_undo_and_a_new_page_keep_the_hand_on_the_target() {
    let mut session = session();
    let mut screen = Screen::default();
    session.run(ARM).expect("the arm works");
    let first = screen.show(session.scene());
    let lower = ARM.replace("tall = 10", "tall = 2");

    session.run(&lower).expect("a lower shoulder works");
    let after = screen.show(session.scene());
    session.run(ARM).expect("the undo works");
    let back = screen.show(session.scene());

    assert_arm(&after, 2., [3., 0., 2.], [3., 0., 6.]);
    assert_eq!(back, first);
    assert_eq!(opened(&lower), after);
}

#[test]
fn another_target_makes_no_mesh_again() {
    let mut session = session();
    let mut screen = Screen::default();
    session.run(ARM).expect("the arm works");
    let meshes = |shown: &Shown| shown.nodes.iter().map(|node| node.mesh.clone()).collect::<Vec<_>>();
    let before = meshes(&screen.show(session.scene()));

    session.run(&ARM.replace("(3, 0, 6)", "(5, 0, 10)")).expect("another target works");

    let after = screen.show(session.scene());
    assert_eq!(meshes(&after), before);
    assert_arm(&after, 10., [1.8, 0., 7.6], [5., 0., 10.]);
}

#[test]
fn a_target_out_of_reach_works_and_says_how_far_the_hand_stops() {
    let mut session = session();

    let observation = session.run(&ARM.replace("(3, 0, 6)", "(10, 0, 10)")).expect("the scene is still a scene");

    assert_arm(&Screen::default().show(session.scene()), 10., [3., 0., 10.], [7., 0., 10.]);
    let warning = observation.warnings.iter().find(|warning| warning.contains("'elbow'")).expect("a warning");
    assert!(warning.contains("3.000"), "{warning}");
}

#[test]
fn an_arm_that_is_bent_at_rest_needs_no_bend() {
    let bent = r#"upper = cyl(0.2, 3)
fore = cyl(0.2, 4)
joint("shoulder", "upper", at=(0, 0, 0))
joint("elbow", "fore", at=(1.8, 0, -2.4))
reach("elbow", (-5, 0, 0), from="shoulder", tip=(5, 0, 0))
"#;

    let shown = opened(bent);

    let hand = placed(&shown, "fore", [5., 0., 0.]);
    assert!(hand.iter().zip([-5., 0., 0.]).all(|(a, b)| (a - b).abs() < 1e-9), "{hand:?}");
}

#[test]
fn a_mistake_names_the_line_and_the_last_arm_stays() {
    for (good, wrong, expected) in [
        (r#"reach("elbow""#, r#"reach("wrist""#, "wrist"),
        (r#"from="shoulder""#, r#"from="chest""#, "chest"),
        (r#"from="shoulder""#, r#"from="elbow""#, "two joints"),
        (r#"from="shoulder", "#, "", "from"),
        ("tip=(0, 0, tall - 7), ", "", "tip"),
        (", bend=(-1, 0, 0)", "", "bend=(x, y, z)"),
        ("bend=(-1, 0, 0)", "bend=(0, 0, 1)", "bend"),
        ("bend=(-1, 0, 0)", "side=(-1, 0, 0)", "side"),
        ("(3, 0, 6)", "(1.5e308, 1.5e308, 6)", "too large"),
        ("tip=(0, 0, tall - 7)", "tip=(0, 0, tall - 3)", "length"),
        ("at=(0, 0, tall - 3))", "at=(0, 0, tall - 3), limit=90)", "limit"),
        ("reach(", "aim(\"elbow\", (1, 1, 1), along=(0, 0, -1))\nreach(", "two"),
        ("reach(", "aim(\"shoulder\", (1, 1, 1), along=(0, 0, -1))\nreach(", "two"),
        ("reach(", "reach(\"elbow\", (5, 0, 10), from=\"shoulder\", tip=(0, 0, 3), bend=(-1, 0, 0))\nreach(", "two"),
    ] {
        let mut session = session();
        session.run(ARM).expect("the arm works");
        let before = Screen::default().show(session.scene());

        let error = session.run(&ARM.replace(good, wrong)).expect_err(wrong).to_string();

        assert!(error.starts_with("line ") && error.contains(expected), "{wrong}: {error}");
        assert_eq!(Screen::default().show(session.scene()), before, "{wrong}");
    }
}

#[test]
fn a_script_with_its_own_reach_does_what_it_did() {
    let script = "def reach(r, h=2) = cyl(r, h)\na = reach(1)\nb = a | move(5, 0, 0)\n";
    let mut session = session();

    let observation = session.run(script).expect("the name was free");
    session.run("reach = 3\na = box(reach, 1, 1)\n").expect("a number can have the name too");

    assert_eq!(observation.parts["a"].size, [2., 2., 2.]);
    assert_eq!(session.scene().get_invariants("a").expect("a part").bbox_max[0], 1.5);
}

#[test]
fn a_gesture_changes_only_the_target_in_the_text() {
    let edited = session().edit(ARM, "elbow", &Change::Target([5., 0., 10.])).expect("in reach");

    assert_eq!(edited.script, ARM.replace("(3, 0, 6)", "(5, 0, 10)"));
    assert_eq!(edited.also, ["fore", "upper"]);
}

#[test]
fn a_gesture_out_of_reach_is_refused_and_the_next_one_works() {
    let mut session = session();

    let error = session.edit(ARM, "elbow", &Change::Target([10., 0., 10.])).expect_err("3 too far");

    assert!(error.contains("'elbow'") && error.contains("3.000"), "{error}");
    assert!(session.edit(ARM, "elbow", &Change::Target([5., 0., 10.])).is_ok());
}

#[test]
fn a_lock_holds_the_target_and_not_the_shoulder() {
    let mut session = session();
    let locked = session.edit(ARM, "elbow", &Change::Lock(true)).expect("the lock goes in").script;
    assert_eq!(locked, ARM.replace("bend=(-1, 0, 0))", "bend=(-1, 0, 0), lock=true)"));

    let refused = session.edit(&locked, "elbow", &Change::Target([5., 0., 10.])).expect_err("it is locked");

    assert!(refused.contains("locked"), "{refused}");
    assert_arm(&opened(&locked.replace("tall = 10", "tall = 2")), 2., [3., 0., 2.], [3., 0., 6.]);
}

/// An agent sends one statement at a time to a scene that stays, and the last order wins.
#[test]
fn a_later_order_takes_the_joints_from_the_one_before() {
    let shows = |later: &str| {
        let mut scene = Scene::new();
        for script in [ARM, later] {
            alchemesh_lang::eval_script(&mut scene, alchemesh_lang::Dialect::Pipe, script).expect(script);
        }
        Screen::default().show(&scene)
    };

    let moved = shows(r#"reach("elbow", (5, 0, 10), from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))"#);
    let aimed = shows(r#"aim("shoulder", (5, 0, 10), along=(0, 0, -1))"#);

    assert_arm(&moved, 10., [1.8, 0., 7.6], [5., 0., 10.]);
    // The upper arm looks at the target, and nothing asks for the forearm any more.
    let elbow = placed(&aimed, "upper", [0., 0., 7.]);
    assert!((elbow[0] - 3.).abs() < 1e-9, "{elbow:?}");
    assert_eq!(placed(&aimed, "fore", [0., 0., 3.]), [0., 0., 3.]);
}

/// The hand holds a ball: both are where `goal` says, and a shelf is where it was before.
const HOLDING: &str = r#"units("m")
goal = (0, 9, 1)
shelf = box(1, 1, 1, at=goal)
goal = (3, 0, 6)  # where the ball is
ball = sphere(0.3, at=goal)
upper = box(0.4, 0.4, 3, at=(0, 0, 8.5))
fore = box(0.3, 0.3, 4, at=(0, 0, 5))
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", "fore", at=(0, 0, 7))
reach("elbow", goal, from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))
goal = (7, 7, 7)
"#;

#[test]
fn a_target_in_a_variable_takes_what_is_there_with_it() {
    let edited = session().edit(HOLDING, "elbow", &Change::Target([5., 0., 10.])).expect("in reach");

    assert_eq!(edited.script, HOLDING.replace("(3, 0, 6)", "(5, 0, 10)"));
    assert_eq!(edited.also, ["ball", "fore", "upper"]);
    let mut after = session();
    after.run(&edited.script).expect("the new script works");
    assert_arm(&Screen::default().show(after.scene()), 10., [1.8, 0., 7.6], [5., 0., 10.]);
    let ball = after.scene().get_invariants("ball").expect("the ball").bbox_max;
    assert!((ball[0] - 5.3).abs() < 0.01 && (ball[2] - 10.3).abs() < 0.01, "{ball:?}");
}

#[test]
fn an_aim_changes_its_variable_too() {
    let script = "goal = [3, 0, 0]\nball = sphere(0.3, at=goal)\nlamp = cone(1, 0, 2)\njoint(\"head\", \"lamp\", at=(0, 0, 0))\naim(\"head\", target=goal, along=(0, 0, 1))\n";

    let edited = session().edit(script, "head", &Change::Target([0., 3., 0.])).expect("it can look there");

    assert_eq!(edited.script, script.replace("[3, 0, 0]", "(0, 3, 0)"));
    assert_eq!(edited.also, ["ball", "lamp"]);
}

#[test]
fn a_target_that_is_not_three_written_numbers_gets_them_in_its_own_line() {
    for (before, target) in [
        ("goal = (3, 0, 5)\n", "(goal[0], goal[1], goal[2] + 1)"),
        ("x = 3\ngoal = (x, 0, 6)\n", "goal"),
        ("start = (3, 0, 6)\ngoal = start\n", "goal"),
        ("goals = [(3, 0, 6), (5, 0, 10)]\n", "goals[0]"),
    ] {
        let script = format!("{before}{}", ARM.replace("(3, 0, 6)", target));

        let edited = session().edit(&script, "elbow", &Change::Target([5., 0., 10.])).expect(target);

        assert_eq!(edited.script, format!("{before}{}", ARM.replace("(3, 0, 6)", "(5, 0, 10)")), "{before}");
    }
}

/// The names of a `def` and of a `for` hide the ones of the script, and a file has names of its own.
#[test]
fn a_name_that_is_not_the_variable_of_the_script_leaves_the_variable_alone() {
    let hidden = ARM.replace("(3, 0, 6)", "[goal for goal in [(3, 0, 6)]][0]");
    let script = format!("goal = (3, 0, 6)\n{hidden}");
    let edited = session().edit(&script, "elbow", &Change::Target([5., 0., 10.])).expect("in reach");
    assert_eq!(edited.script, format!("goal = (3, 0, 6)\n{}", ARM.replace("(3, 0, 6)", "(5, 0, 10)")));

    let (rest, reach) = ARM.split_once("reach(").expect("the arm reaches");
    let script = format!("{rest}goal = (3, 0, 6)\ndef hold(goal) = reach({}hold((3, 0, 6))\n", reach.replace("(3, 0, 6)", "goal"));
    session().run(&script).expect("a def can reach");
    let error = session().edit(&script, "elbow", &Change::Target([5., 0., 10.])).expect_err("no line of its own");
    assert!(error.contains("no line of this script"), "{error}");

    let mut from_file = session();
    from_file.insert_asset("goal.alchemesh", b"goal = (3, 0, 6)\n".to_vec());
    let script = format!("goal = (0, 0, 4)\ninclude(\"goal.alchemesh\")\n{}", ARM.replace("(3, 0, 6)", "goal"));
    let edited = from_file.edit(&script, "elbow", &Change::Target([5., 0., 10.])).expect("in reach");
    assert_eq!(edited.script, format!("goal = (0, 0, 4)\ninclude(\"goal.alchemesh\")\n{}", ARM.replace("(3, 0, 6)", "(5, 0, 10)")));
}

#[test]
fn a_part_that_the_new_place_breaks_keeps_the_text_and_says_which_line() {
    let script = HOLDING.replace("upper =", "rod = cyl(4 - goal[0], 1)\nupper =");
    let mut session = session();

    let error = session.edit(&script, "elbow", &Change::Target([5., 0., 10.])).expect_err("a radius below 0");

    assert!(error.starts_with("the script would stop with this change: line 6"), "{error}");
    assert!(session.edit(&script, "elbow", &Change::Target([3.5, 0., 6.])).is_ok());
}

#[test]
fn a_shared_target_out_of_reach_moves_nothing() {
    let error = session().edit(HOLDING, "elbow", &Change::Target([10., 0., 10.])).expect_err("3 too far");

    assert!(error.contains("'elbow'") && error.contains("3.000"), "{error}");
}
