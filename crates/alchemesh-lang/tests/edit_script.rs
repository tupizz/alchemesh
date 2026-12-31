//! A change of a part is a change of the text: the statement that makes the part says the new place,
//! colour or size, and every other character stays.

use alchemesh_core::{math::Vec3, Scene};
use alchemesh_lang::edit::{Change, Edited, Number};
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};

fn edit(script: &str, part: &str, change: &Change) -> Result<Edited, String> {
    Session::new(Scene::new(), DEFAULT_MEMORY).edit(script, part, change)
}

fn numbers(script: &str, part: &str) -> Vec<Number> {
    Session::new(Scene::new(), DEFAULT_MEMORY).numbers(script, part).expect("a part")
}

fn by(x: f64, y: f64, z: f64) -> Change {
    Change::Move([x, y, z])
}

fn turn(degrees: [f64; 3], around: [f64; 3]) -> Change {
    Change::Rotate { degrees, around: Some(around) }
}

fn grow(factors: [f64; 3], around: [f64; 3]) -> Change {
    Change::Scale { factors, around: Some(around) }
}

fn changed(script: &str, part: &str, changes: &[Change]) -> String {
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    changes.iter().fold(script.to_string(), |text, change| {
        session.edit(&text, part, change).unwrap_or_else(|error| panic!("{error}\n{text}")).script
    })
}

fn run(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|error| panic!("{error}\n{script}"));
    scene
}

fn corners(script: &str, part: &str) -> [[f64; 3]; 2] {
    let scene = run(script);
    let bounds = scene.get_part(part).expect("the part").aabb();
    [bounds.min.to_array(), bounds.max.to_array()]
}

fn assert_near(actual: [[f64; 3]; 2], expected: [[f64; 3]; 2], script: &str) {
    let far = actual.iter().flatten().zip(expected.iter().flatten()).any(|(a, b)| (a - b).abs() > 1e-6);
    assert!(!far, "{actual:?} is not {expected:?}\n{script}");
}

// -------------------------------------------------------------------------------------------
// Moves
// -------------------------------------------------------------------------------------------

#[test]
fn a_move_is_written_as_the_statement_is_written() {
    for (before, after) in [
        ("a = box(2, 2, 2)\nb = 1\n", "a = box(2, 2, 2) | move(5, 0, 0)\nb = 1\n"),
        ("a = box(2, 2, 2)  # the plate", "a = box(2, 2, 2) | move(5, 0, 0)  # the plate"),
        ("# é\nc = 1; a = box(2, 2, 2) ;b = 2", "# é\nc = 1; a = box(2, 2, 2) | move(5, 0, 0) ;b = 2"),
        // One operation in each line, and a comment that stays with its own.
        ("a = box(2, 2, 2)  # raw\n    | bevel(all, 0.2)  # soft | round\n", "a = box(2, 2, 2)  # raw\n    | bevel(all, 0.2)  # soft | round\n    | move(5, 0, 0)\n"),
        ("a = (box(2, 2, 2)\n  | bevel(all, 0.2))", "a = (box(2, 2, 2)\n  | bevel(all, 0.2)\n  | move(5, 0, 0))"),
        ("a = union([\n  box(1, 1, 1),\n])", "a = union([\n  box(1, 1, 1),\n]) | move(5, 0, 0)"),
        // The colour does not depend on the place, so it stays last.
        (
            "a = box(2, 2, 2)\n    | bevel(all, 0.2)  # soft\n    | mat(\"oak\", color=(1, 0, 0))\n",
            "a = box(2, 2, 2)\n    | bevel(all, 0.2)  # soft\n    | move(5, 0, 0)\n    | mat(\"oak\", color=(1, 0, 0))\n",
        ),
        // `|` binds before `if`.
        ("a = box(9, 9, 9) if 1 > 2 else box(2, 2, 2)", "a = (box(9, 9, 9) if 1 > 2 else box(2, 2, 2)) | move(5, 0, 0)"),
        ("a = (box(9, 9, 9) if 1 > 2 else box(2, 2, 2))", "a = (box(9, 9, 9) if 1 > 2 else box(2, 2, 2)) | move(5, 0, 0)"),
    ] {
        assert_eq!(changed(before, "a", &[by(5.0, 0.0, 0.0)]), after);
        run(after);
    }
}

#[test]
fn the_same_move_ten_times_is_one_step() {
    for (before, after) in [
        ("a = box(1, 1, 1)", "a = box(1, 1, 1) | move(1, 0, -2)"),
        ("a = box(1, 1, 1) | move(1, 2, 3)", "a = box(1, 1, 1) | move(2, 2, 1)"),
        ("a = box(1, 1, 1) | move((1, 2, 3))", "a = box(1, 1, 1) | move((2, 2, 1))"),
        ("a = box(1, 1, 1) | translate(1, 0)", "a = box(1, 1, 1) | translate(2, 0, -2)"),
        ("t = 4\na = box(1, 1, 1) | move(t, 0, t*2 - 1)", "t = 4\na = box(1, 1, 1) | move(t + 1, 0, t*2 - 3)"),
        ("p = (1, 2, 3)\na = box(1, 1, 1) | move(p)", "p = (1, 2, 3)\na = box(1, 1, 1) | move(p) | move(1, 0, -2)"),
        ("a = box(1, 1, 1) | move(1, 2, 3) | group(\"g\")", "a = box(1, 1, 1) | move(2, 2, 1) | group(\"g\")"),
    ] {
        let script = changed(before, "a", &vec![by(0.1, 0.0, -0.2); 10]);

        assert_eq!(script, after);
        run(&script);
    }
}

#[test]
fn a_move_keeps_the_variables_and_the_sums_of_the_person() {
    let before = "tall = 10\na = box(2, 2, 2) | move(tall, tall*2 - 5, 1 if tall > 5 else 2)";
    let after = changed(before, "a", &[by(3.0, 1.0, 1.0)]);

    assert_eq!(after, "tall = 10\na = box(2, 2, 2) | move(tall + 3, tall*2 - 4, (1 if tall > 5 else 2) + 1)");
    assert_near(corners(&after, "a"), [[12.0, 15.0, 1.0], [14.0, 17.0, 3.0]], &after);
    // The way back leaves no `+ 0`.
    assert_eq!(changed("t = 1\na = box(1, 1, 1) | move(t, t+2, 0)", "a", &[by(3.0, 1.0, 0.0), by(-3.0, -3.0, 0.0)]), "t = 1\na = box(1, 1, 1) | move(t, t, 0)");
}

#[test]
fn the_last_statement_that_makes_the_part_is_the_one_that_changes() {
    let script = "a = box(1, 1, 1)\nb = a\na = a | move(1, 0, 0)\nc = a\n";

    assert_eq!(changed(script, "a", &[by(1.0, 0.0, 0.0)]), "a = box(1, 1, 1)\nb = a\na = a | move(2, 0, 0)\nc = a\n");
}

#[test]
fn a_part_without_a_name_is_the_line_that_makes_it() {
    for before in ["units(\"mm\")", "smooth(40)", "pivot(\"base\")", "flat()", "volume(box(1, 1, 1))", "sqrt(4)", "def f(x) = x"] {
        let script = format!("{before}\nbox(1, 2, 3)");
        assert_eq!(changed(&script, "result", &[by(1.0, 0.0, 0.0)]), format!("{script} | move(1, 0, 0)"));
        assert_eq!(numbers(&script, "result").len(), 3);
    }
    let made_by_a_step = "smooth(box(1, 2, 3), 40)";
    assert_eq!(changed(made_by_a_step, "result", &[by(1.0, 0.0, 0.0)]), format!("{made_by_a_step} | move(1, 0, 0)"));
}

#[test]
fn a_gesture_that_changes_nothing_writes_nothing() {
    let zero = [0.0; 3];
    for change in [
        by(0.0, 0.0, 0.0),
        by(1e-13, 0.0, 0.0),
        turn(zero, zero),
        turn([360.0, 0.0, -720.0], zero),
        grow([1.0; 3], zero),
        Change::Number { index: 0, value: 1.0 },
    ] {
        for script in ["a = box(1, 2, 3)", "a = box(1.0, 2, 3) | move(0, 1, 0)"] {
            let edited = edit(script, "a", &change).expect("nothing to do");
            assert_eq!((edited.script.as_str(), edited.also.len()), (script, 0), "{change:?}");
        }
    }
    for script in ["a = box(1, 2, 3)", "a = box(1, 2, 3)\n  | color(1, 0, 0)"] {
        assert_eq!(changed(script, "a", &[by(1.0, 0.0, 0.5), by(-1.0, 0.0, -0.5)]), script);
    }
}

#[test]
fn lines_end_as_the_other_lines_of_the_file() {
    let turned = "a = box(1, 1, 1)\r\n  | rot(0, 0, -90)\r\n  | color(1, 0, 0)\r\nb = sphere(1)\r\n";
    let straight = "a = box(1, 1, 1)\r\n  | color(1, 0, 0)\r\nb = sphere(1)\r\n";
    let quarter = |degrees| turn([0.0, 0.0, degrees], [0.0; 3]);

    assert_eq!(changed(turned, "a", &[quarter(90.0)]), straight);
    assert_eq!(changed(straight, "a", &[quarter(-90.0)]), turned);
    for end in ["\n", "\r\n"] {
        let [turned, straight] = [turned, straight].map(|text| text.replace("\r\n  |", &format!(" \\{end}  |")));
        assert_eq!(changed(&turned, "a", &[quarter(90.0)]), straight);
        assert_eq!(changed(&straight, "a", &[quarter(-90.0)]), turned);
    }
}

#[test]
fn a_comment_inside_of_what_changes_stays() {
    let quarter = turn([0.0, 0.0, 90.0], [0.0; 3]);
    for (before, change, after) in [
        (
            "a = box(1, 2, 3) | color(\n    0.2,  # red\n    0.4,  # green\n    0.6)  # blue",
            Change::Color([0.0, 0.0, 1.0]),
            "a = box(1, 2, 3) | color(\n    0,  # red\n    0,  # green\n    1)  # blue",
        ),
        (
            "a = (box(1, 1, 1) |  # raw\n  rot(0, 0, -90) |  # turned\n  color(1, 0, 0))",
            quarter.clone(),
            "a = (box(1, 1, 1)  # raw\n   |  # turned\n  color(1, 0, 0))",
        ),
        (
            "a = box(1, 1, 1) | rot(0, 0,  # faces the door\n -90)",
            quarter,
            "a = box(1, 1, 1) | rot(0, 0,  # faces the door\n 0)",
        ),
        (
            "t = 1\na = box(1, 1, 1) | move(t  # far\n   + 1, 0, 0)",
            by(-1.0, 0.0, 0.0),
            "t = 1\na = box(1, 1, 1) | move(t  # far\n   + 0, 0, 0)",
        ),
        (
            "a = box(1, 1, 1) | move(1,  # far\n 2)",
            by(1.0, 0.0, 3.0),
            "a = box(1, 1, 1) | move(2,  # far\n 2, 3)",
        ),
    ] {
        let script = changed(before, "a", &[change]);
        assert_eq!(script, after);
        run(&script);
    }
    let error = edit("red = (1, 0, 0)\na = box(1, 1, 1) | mat(\"m\", color=(red if 1 > 0  # always\n else red))", "a", &Change::Color([0.0; 3]))
        .expect_err("the comment has no other place");
    assert!(error.contains("# always"), "{error}");
}

// -------------------------------------------------------------------------------------------
// The other parts
// -------------------------------------------------------------------------------------------

#[test]
fn the_parts_that_go_with_the_changed_one_are_named() {
    let script = "units(\"mm\")\npost = box(20, 20, 100, z0=0)\nshelf = box(80, 20, 5) | on(post)\n\
        left = box(5, 5, 30, at=(-30, 0, 15))\nright = left | mirror(x, union=false)\nlamp = sphere(4, at=(0, 0, 200))\n\
        inst(left, at=[(0, 40, 0), (0, 80, 0)], name=\"legs\")\nwide = 9\nfoot = box(wide, 2, 2)\ntoe = box(1, wide, 2)\n";
    let also = |part: &str, change: Change| edit(script, part, &change).expect("a change").also;

    assert_eq!(also("left", by(0.0, 0.0, 10.0)), ["right", "legs_0", "legs_1"]);
    assert_eq!(also("left", Change::Color([1.0, 0.0, 0.0])), ["right", "legs_0", "legs_1"]);
    assert_eq!(also("post", by(50.0, 0.0, 10.0)), ["shelf"]);
    assert_eq!(also("post", by(50.0, 0.0, 0.0)), [""; 0]);
    assert_eq!(also("post", Change::Color([1.0, 0.0, 0.0])), [""; 0]);
    assert_eq!(also("lamp", by(1.0, 0.0, 0.0)), [""; 0]);
    assert_eq!(also("foot", Change::Number { index: 0, value: 12.0 }), ["toe"]);
}

/// An edit runs the new text, and the run that follows it only gives the results back.
#[test]
fn the_run_after_an_edit_calculates_nothing() {
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    let script = "a = box(1, 2, 3)\nb = a | bevel(all, 0.1)\nc = sphere(1)\n";
    session.run(script).expect("a script");
    let edited = session.edit(script, "a", &by(1.0, 0.0, 0.0)).expect("a move");
    session.run(&edited.script).expect("a script");

    assert_eq!((edited.also, session.work().calculated), (vec!["b".to_string()], 0));
}
// -------------------------------------------------------------------------------------------
// Turns and sizes
// -------------------------------------------------------------------------------------------

#[test]
fn a_turn_is_around_the_part_and_ten_turns_are_one_step() {
    let place = [10.0, 4.0, 0.0];
    let ten = changed("a = box(2, 6, 2) | move(10, 4, 0)", "a", &vec![turn([0.0, 0.0, 9.0], place); 10]);

    assert_eq!(ten, "a = box(2, 6, 2) | rot(0, 0, 90) | move(10, 4, 0)");
    assert_near(corners(&ten, "a"), [[7.0, 3.0, -1.0], [13.0, 5.0, 1.0]], &ten);
    let back = changed(&ten, "a", &vec![turn([0.0, 0.0, 30.0], place); 9]);
    assert_eq!(back, "a = box(2, 6, 2) | move(10, 4, 0)");
}

#[test]
fn turns_around_different_axes_do_not_pile_up() {
    let turns: Vec<Change> = (0..12)
        .map(|i| {
            let mut degrees = [0.0; 3];
            degrees[i % 3] = 7.0 * (i + 1) as f64;
            turn(degrees, [1.0, 2.0, 3.0])
        })
        .collect();
    let script = changed("a = box(2, 6, 4) | move(1, 2, 3)", "a", &turns);

    assert_eq!(script.matches("rot(").count(), 1, "{script}");
    assert!(script.ends_with("| move(1, 2, 3)"), "{script}");
}

/// The middle of the box around a part is another point of it after a turn. The middle of its solid is not.
#[test]
fn a_turn_and_its_opposite_give_the_script_back() {
    for script in [
        "a = cone(2, 0.2, 5, segs=24)",
        "a = extrude2d([(0, 0), (4, 0), (1, 2)], 0, 1)",
        "a = cone(2, 0.2, 5, segs=24) | move(100, -50, 0.25)",
        "a = sheet([[(0, 0, 0), (4, 0, 0)], [(0, 1, 0), (4, 1, 3)]], open=true)",
        "a = box(1, 2, 3)\n  | color(1, 0, 0)",
    ] {
        for axis in 0..3 {
            for angle in [30.0, 60.0, 90.0, 137.0] {
                let mut degrees = [0.0; 3];
                degrees[axis] = angle;
                let turned = changed(script, "a", &[Change::Rotate { degrees, around: None }]);
                assert_ne!(turned, script);
                let back = changed(&turned, "a", &[Change::Rotate { degrees: degrees.map(|angle| -angle), around: None }]);
                assert_eq!(back, script, "after {turned}");
            }
        }
        let sizes = [[2.0, 1.0, 0.5], [0.5, 1.0, 2.0]].map(|factors| Change::Scale { factors, around: None });
        assert_eq!(changed(script, "a", &sizes), script);
    }
}

#[test]
fn a_turn_uses_the_part_of_the_text_that_it_gets() {
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    session.run("a = box(4, 1, 1)").expect("a script");
    let turn = Change::Rotate { degrees: [0.0, 0.0, 90.0], around: None };
    let turned = session.edit("a = box(4, 1, 1) | move(10, 0, 0)", "a", &turn).expect("a turn").script;

    assert_eq!(turned, "a = box(4, 1, 1) | rot(0, 0, 90) | move(10, 0, 0)");
    assert_eq!(corners("a = box(4, 1, 1)", "a"), {
        let bounds = session.scene().get_part("a").expect("the part").aabb();
        [bounds.min.to_array(), bounds.max.to_array()]
    });
}

#[test]
fn the_point_of_a_pivot_goes_with_the_part() {
    let turn = turn([0.0, 0.0, 90.0], [0.0; 3]);
    for (before, change, after) in [
        ("move(1, 0, 0) | pivot((1.5, 0, 0))", by(1.0, 2.0, 3.0), "move(2, 2, 3) | pivot((2.5, 2, 3))"),
        ("pivot(at=(1.5, 0, 0)) | color(1, 0, 0)", by(1.0, 0.0, 0.0), "move(1, 0, 0) | pivot(at=(2.5, 0, 0)) | color(1, 0, 0)"),
        ("pivot((0.5, 0, 0)) | move(1, 0, 0)", by(1.0, 0.0, 0.0), "pivot((1.5, 0, 0)) | move(2, 0, 0)"),
        ("pivot((0.5, 0, 0))", turn.clone(), "rot(0, 0, 90) | pivot((0, 0.5, 0))"),
        ("pivot((0.5, 0, 0))", grow([2.0; 3], [0.0; 3]), "scale(2) | pivot((1, 0, 0))"),
        ("pivot(\"base\")", by(1.0, 0.0, 0.0), "move(1, 0, 0) | pivot(\"base\")"),
        ("pivot((h, 0, 0))", by(1.0, 0.0, 0.0), "move(1, 0, 0) | pivot((h + 1, 0, 0))"),
        ("pivot((h, 0, 0))", turn, "rot(0, 0, 90) | pivot((0, 0.5, 0))"),
        ("pivot(corner)", by(1.0, 0.0, 0.0), "move(1, 0, 0) | pivot((1.5, 1, 0))"),
    ] {
        let start = "h = 0.5\ncorner = (0.5, 1, 0)\na = box(1, 2, 3) | ";
        assert_eq!(changed(&format!("{start}{before}"), "a", &[change]), format!("{start}{after}"));
    }
    // The pivot of the part that it comes from
    let door = "door = box(1, 2, 3) | pivot((0.5, 0, 0))\na = door";
    assert_eq!(changed(door, "a", &[by(1.0, 0.0, 0.0)]), format!("{door} | move(1, 0, 0) | pivot((1.5, 0, 0))"));
}

#[test]
fn a_turn_does_not_go_under_a_colour_that_looks_for_the_top() {
    let script = "a = box(2, 2, 2) | mat(\"lid\", color=(1, 0, 0), faces=top)";
    let turned = changed(script, "a", &[turn([180.0, 0.0, 0.0], [0.0; 3])]);

    assert_eq!(turned, "a = box(2, 2, 2) | mat(\"lid\", color=(1, 0, 0), faces=top) | rot(180, 0, 0)");
}

#[test]
fn a_size_is_around_a_point_and_ten_sizes_are_one_step() {
    let half = changed("a = box(8, 8, 8, z0=0)", "a", &vec![grow([0.5; 3], [0.0; 3]); 3]);
    assert_eq!(half, "a = box(8, 8, 8, z0=0) | scale(0.125)");

    let place = [10.0, 0.0, 0.0];
    let long = changed("a = box(2, 2, 2) | move(10, 0, 0)", "a", &[grow([2.0, 1.0, 1.0], place), grow([2.0, 1.0, 0.5], place)]);
    assert_eq!(long, "a = box(2, 2, 2) | scale(4, 1, 0.5) | move(10, 0, 0)");

    // The same size in every axis goes past a turn, so a turn and a size again and again are two steps.
    let mixed = [grow([2.0; 3], place), turn([0.0, 0.0, 30.0], place), grow([2.0; 3], place), turn([0.0, 0.0, 15.0], place)];
    assert_eq!(changed("a = box(2, 2, 2) | move(10, 0, 0)", "a", &mixed), "a = box(2, 2, 2) | scale(4) | rot(0, 0, 45) | move(10, 0, 0)");
}

#[test]
fn a_part_with_a_place_that_is_not_a_number_can_still_turn() {
    let script = changed("far = 10\na = box(2, 6, 2) | move(far, 0, 0)", "a", &[turn([0.0, 0.0, 90.0], [10.0, 0.0, 0.0])]);

    assert!(script.contains("| move(far, 0, 0) | rot(0, 0, 90)"), "{script}");
    assert_near(corners(&script, "a"), [[7.0, -1.0, -1.0], [13.0, 1.0, 1.0]], &script);
}

/// The expected corners are the old ones, moved here without the engine.
#[test]
fn any_gestures_put_the_part_where_they_say_and_change_only_its_statement() {
    let around = "# é\nt = 2\nother = sphere(1)  # keep\n";
    let after = "\nlast = other | move(t, 0, 0) # a = 3\n";
    let statements = [
        "a = box(2, 3, 4)",
        "a = box(2, 3, 4) | move(t, t*3 - 1, 5)",
        "a = box(2, 3, 4)  # raw\n  | bevel(top, 0.2)  # soft\n  | rot(10, 20, 30)\n  | move(1, 2, 3)\n  | color(1, 0, 0)",
        "a = (cyl(1, 2, segs=8) if t > 1 else box(1, 1, 1))",
        "a = cyl(1, 2, segs=8) if t > 1 else box(1, 1, 1)",
        "a = (box(1, 2, 3) | scale(2, 1, 1)) | mat(\"m\", color=(1, 0, 0), faces=top) | smooth(30)",
        "a = box(1, 2, 3) | scale(2) | rot(0, 0, 45) | move((1, 0, 0)) | group(\"g\")",
        "a = box(1, 2, 3) | rot(0, 90, 0) | move(1, 0)",
    ];
    let mut random = Random(0x5EED);
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    let points_of = |session: &mut Session, script: &str| -> Vec<Vec3> {
        session.run(script).unwrap_or_else(|error| panic!("{error}\n{script}"));
        session.scene().get_part("a").expect("the part").verts.to_vec()
    };
    for round in 0..400 {
        let mut script = format!("{around}{}{after}", statements[round % statements.len()]);
        let mut points = points_of(&mut session, &script);
        for _ in 0..4 {
            let point = [random.whole(-20, 20), random.whole(-20, 20) / 4.0, random.whole(-3, 3)];
            let change = match random.next() % 4 {
                0 => by(random.whole(-50, 50) / 8.0, 0.0, random.whole(-9, 9)),
                1 => {
                    let mut degrees = [0.0; 3];
                    degrees[random.next() as usize % 3] = random.whole(-36, 36) * 5.0;
                    turn(degrees, point)
                }
                2 => grow([random.whole(1, 8) / 4.0; 3], point),
                _ => grow([random.whole(1, 8) / 4.0, 1.0, random.whole(1, 4)], point),
            };
            let next = session.edit(&script, "a", &change).unwrap_or_else(|error| panic!("{error}\n{script}")).script;
            assert!(next.starts_with(around) && next.ends_with(after), "{next}");
            points.iter_mut().for_each(|p| *p = placed(&change, *p));
            for (made, wanted) in points_of(&mut session, &next).iter().zip(&points) {
                assert!((*made - *wanted).len() < 2e-3, "{made:?} is not {wanted:?} after {change:?}\n{script}\n{next}");
            }
            script = next;
        }
    }
}

struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }

    fn whole(&mut self, low: i64, high: i64) -> f64 {
        (low + (self.next() % (high - low + 1) as u64) as i64) as f64
    }
}

fn placed(change: &Change, p: Vec3) -> Vec3 {
    let vec = |v: [f64; 3]| Vec3::new(v[0], v[1], v[2]);
    match change {
        Change::Move(by) => p + vec(*by),
        Change::Rotate { degrees, around: Some(around) } => {
            let axis = degrees.iter().position(|d| *d != 0.0).unwrap_or(0);
            let (sin, cos) = degrees[axis].to_radians().sin_cos();
            let from = (p - vec(*around)).to_array();
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            let mut to = from;
            to[u] = from[u] * cos - from[v] * sin;
            to[v] = from[u] * sin + from[v] * cos;
            vec(to) + vec(*around)
        }
        Change::Scale { factors, around: Some(around) } => {
            let from = p - vec(*around);
            Vec3::new(from.x * factors[0], from.y * factors[1], from.z * factors[2]) + vec(*around)
        }
        other => unreachable!("{other:?} moves nothing"),
    }
}

// -------------------------------------------------------------------------------------------
// Colours
// -------------------------------------------------------------------------------------------

/// The colour that each corner of each triangle shows: the one of the material by the one of the corner.
fn assert_has_color(script: &str, color: [f32; 3]) {
    let scene = run(script);
    let part = scene.get_part("a").expect("the part");
    for face in &part.faces {
        let material = part.materials[usize::from(face.mat_id)].color;
        let corners = if face.colors.is_empty() { &[[1.0; 4]][..] } else { &face.colors };
        for corner in corners {
            for channel in 0..3 {
                assert!((material[channel] * corner[channel] - color[channel]).abs() < 1e-6, "{material:?} by {corner:?} in {script}");
            }
        }
    }
}

#[test]
fn a_colour_replaces_the_one_that_is_there_and_keeps_the_material() {
    for (before, after) in [
        ("mat(\"oak\", color=(1, 0, 0), roughness=0.5)", "mat(\"oak\", color=(0.1, 0.2, 0.3), roughness=0.5)"),
        ("mat(\"oak\", (1, 0, 0), 0.5)", "mat(\"oak\", (0.1, 0.2, 0.3), 0.5)"),
        ("mat(\"oak\", color=(1, 0, 0, 0.5))", "mat(\"oak\", color=(0.1, 0.2, 0.3, 0.5))"),
        ("mat(\"oak\", roughness=0.5)", "mat(\"oak\", roughness=0.5, color=(0.1, 0.2, 0.3), texture=\"oak\")"),
        ("mat(\"oak\")", "mat(\"oak\", color=(0.1, 0.2, 0.3))"),
        ("color(1, 0, 0)", "color(0.1, 0.2, 0.3)"),
        ("color(1, 0, 0, 0.5)", "color(0.1, 0.2, 0.3, 0.5)"),
        ("color((1, 0, 0), alpha=0.5)", "color((0.1, 0.2, 0.3), alpha=0.5)"),
        ("color(1, 0, 0) | move(1, 0, 0)", "color(0.1, 0.2, 0.3) | move(1, 0, 0)"),
        ("move(1, 0, 0)", "move(1, 0, 0) | color(0.1, 0.2, 0.3)"),
        // What comes after it can bring another colour, so the part gets the new one last, with the
        // same finish.
        (
            "mat(\"oak\", color=(1, 0, 0), roughness=0.9) | add(sphere(1) | color(0, 1, 0))",
            "mat(\"oak\", color=(1, 0, 0), roughness=0.9) | add(sphere(1) | color(0, 1, 0)) | mat(\"oak\", color=(0.1, 0.2, 0.3), roughness=0.9)",
        ),
        ("color(1, 0, 0) | add(sphere(1))", "color(1, 0, 0) | add(sphere(1)) | color(0.1, 0.2, 0.3)"),
        ("mat(\"top\", color=(0, 1, 0), faces=top)", "mat(\"top\", color=(0, 1, 0), faces=top) | color(0.1, 0.2, 0.3)"),
        // Colours of the corners multiply the one of the part.
        ("vcolor(low=(0.9, 0.8, 0.1), high=(0.1, 0.7, 0.1), axis=z)", "color(0.1, 0.2, 0.3)"),
        ("color(1, 0, 0) | vcolor((0, 1, 0)) | move(1, 0, 0)", "color(0.1, 0.2, 0.3) | move(1, 0, 0)"),
        ("add(sphere(1) | vcolor((0, 1, 0)))", "add(sphere(1) | vcolor((0, 1, 0))) | vcolor((1, 1, 1)) | color(0.1, 0.2, 0.3)"),
        ("color(1, 0, 0) | vcolor(ao=0.5)", "color(0.1, 0.2, 0.3)"),
        ("leather((0.4, 0.2, 0.1))", "leather((0.4, 0.2, 0.1)) | vcolor((1, 1, 1)) | color(0.1, 0.2, 0.3)"),
        ("mat(\"oak\", color=(1, 0, 0)) | aged()", "mat(\"oak\", color=(1, 0, 0)) | aged() | mat(\"oak\", color=(0.1, 0.2, 0.3))"),
    ] {
        let start = "def leather(m, c) = m | vcolor(color=c) | mat(\"leather\", color=(1, 1, 1))\n\
            def aged(m) = m | mat(\"aged\", color=(0.3, 0.2, 0.1))\na = box(1, 1, 1) | ";
        let script = changed(&format!("{start}{before}"), "a", &[Change::Color([0.1, 0.2, 0.3])]);

        assert_eq!(script, format!("{start}{after}"));
        assert_has_color(&script, [0.1, 0.2, 0.3]);
        // The next colour changes the same step.
        let again = changed(&script, "a", &[Change::Color([0.4, 0.5, 0.6])]);
        assert_eq!(again.len(), script.len(), "{again}");
        assert_has_color(&again, [0.4, 0.5, 0.6]);
    }
}

#[test]
fn another_colour_changes_nothing_else_of_a_known_material() {
    let look = |script: &str| {
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|error| panic!("{script}: {error}"));
        let material = scene.get_part("a").expect("the part is there").materials[0].clone();
        (material.metallic, material.roughness, material.transmission, material.pattern.is_some())
    };
    for step in ["steel\", roughness=0.2", "Brushed_Steel\", alpha=0.5", "glass\", roughness=0.2", "oak\", metallic=0.1", "brick\", alpha=0.5", "oak", "seat\", roughness=0.2"] {
        let script = format!("a = box(1, 1, 1) | mat(\"{step}{})", if step.contains('"') { "" } else { "\"" });
        let painted = changed(&script, "a", &[Change::Color([0.1, 0.2, 0.3])]);
        assert_eq!(look(&painted), look(&script), "{painted}");
        assert_has_color(&painted, [0.1, 0.2, 0.3]);
    }
}

// -------------------------------------------------------------------------------------------
// Numbers
// -------------------------------------------------------------------------------------------

fn listed(script: &str) -> Vec<(String, String, f64)> {
    numbers(script, "a").into_iter().map(|number| (number.operation, number.argument, number.value)).collect()
}

#[test]
fn the_numbers_of_a_part_have_the_names_of_the_language() {
    let script = "r = 12\nheight = 40\ndef hole(d, deep) = cyl(d / 2, deep)\n\
        a = cyl(r, height, z0=2, at=(1, height*2, -3), segs=48) # 7\n  | bevel(top_rim, 1.5)\n  \
        | cut(hole(3, height), at=[(4, 0, 0)]) | rot(0, 0, 9)\n";
    let expected = [
        ("cyl", "r", 12.0),
        ("cyl", "h", 40.0),
        ("cyl", "z0", 2.0),
        ("cyl", "at x", 1.0),
        ("cyl", "at z", -3.0),
        ("cyl", "segs", 48.0),
        ("bevel", "w", 1.5),
        ("hole", "d", 3.0),
        ("cut", "at x", 4.0),
        ("cut", "at y", 0.0),
        ("cut", "at z", 0.0),
        ("rot", "x", 0.0),
        ("rot", "y", 0.0),
        ("rot", "z", 9.0),
    ];

    assert_eq!(listed(script), expected.map(|(operation, argument, value)| (operation.into(), argument.into(), value)));
}

#[test]
fn a_colour_is_red_green_and_blue() {
    let script = "a = box(1, 2, 3, at=(4, 5, 6)) | mat(\"m\", (0.1, 0.2, 0.3), emissive=(1, 1, 0)) | vcolor((1, 1, 1, 0.5)) | color(0, 0, 1) | move((7, 8, 9))";
    let names: Vec<String> = numbers(script, "a").into_iter().skip(3).map(|number| number.argument).collect();
    let expected = [
        "at x", "at y", "at z", "color red", "color green", "color blue", "emissive red", "emissive green", "emissive blue",
        "color red", "color green", "color blue", "color alpha", "red", "green", "blue", "x", "y", "z",
    ];

    assert_eq!(names, expected);
    // Three values of a loop are not a point.
    let loop_values = numbers("a = union([box(1, 1, 1, at=(x, 0, 0)) for x in [5, 6, 7]])", "a");
    assert!(loop_values[5..].iter().all(|number| number.argument.is_empty()), "{loop_values:?}");
}

#[test]
fn a_name_that_is_not_a_plain_number_is_not_listed() {
    for script in [
        "w = 1 + 1\na = box(w, w, w)",
        "a = box(w, w, w)\nw = 2",
        "w = 1\nw = w * 2\na = box(w, w, w)",
        "w = 1\na = union([box(w, w, w) for w in xs])",
    ] {
        assert_eq!(listed(script), [], "{script}");
    }
}

#[test]
fn a_number_changes_where_it_is_written_also_when_that_is_a_variable() {
    let script = "height = 40 # tall\na = box(5, -6, height)\n";
    let set = |index, value| changed(script, "a", &[Change::Number { index, value }]);

    // The script stops because of a number, and another number is what helps.
    assert_eq!(set(1, 6.0), "height = 40 # tall\na = box(5, 6, height)\n");
    let script = "height = 40 # tall\na = box(5, 6, height)\n";
    let edited = edit(script, "a", &Change::Number { index: 2, value: 0.1 + 0.2 }).expect("a number");
    assert_eq!(edited.script, "height = 0.3 # tall\na = box(5, 6, height)\n");
}

#[test]
fn a_number_says_what_the_operation_accepts() {
    let limits = |script: &str| -> Vec<(bool, Option<f64>, Option<f64>)> {
        numbers(script, "a").iter().map(|number| (number.whole, number.min, number.max)).collect()
    };
    let free = (false, None, None);
    let above_zero = (false, Some(0.0), None);
    let count = (true, Some(0.0), None);

    assert_eq!(limits("a = cyl(1, 2, segs=8) | rot(0, 0, 9)"), [above_zero, above_zero, count, free, free, free]);
    // One number for a size and for a count has to be good for both.
    assert_eq!(limits("n = 6\na = cyl(n, 2, segs=n)"), [(true, Some(0.0), None), above_zero]);
}

/// Every count that a fraction would stop says that it is whole.
#[test]
fn a_number_that_takes_no_fraction_is_whole() {
    let scripts = [
        "a = cyl(1, 2, segs=8) | array(3, (4, 0, 0)) | bevel(all, 0.1, segs=2)",
        "a = sphere(1, segs=8, rings=6) | subsurf(1)",
        "a = icosphere(1, 2) | radial(5, r=4)",
        "a = torus(3, 1, 12, 8) | deform(\"noise\", amount=0.1, octaves=3)",
        "a = gear(12, 1, 2, helix=15, helix_steps=4)",
        "a = worm(1, 2, 20)",
        "a = revolve([(1, 0), (2, 0), (2, 1)], 12) | deform(\"twist\", angle=10, subdivs=1)",
        "a = tube(spline([(0, 0, 0), (1, 0, 1), (2, 0, 0)], 6), 0.2, 8)",
        "a = extrude2d(regpoly2d(5, 2) | fillet2d(0.2, 3), 0, 1)",
        "a = extrude2d(rect2d(4, 2, 0.5, 4), 0, 1)",
        "a = tube(nurbs([(0, 0, 0), (1, 0, 1), (2, 0, 0), (3, 0, 1)], 3, 8), 0.2)",
        "a = union([box(1, 1, 1, at=(3 * i, 0, 0)) for i in range(4)])",
        "a = union([box(1, 1, 1, at=(x, 0, 0)) for x in linspace(0, 9, 4)])",
        "a = pipe(2, 1, 3, 12) | decimate(faces=40)",
        "a = cone(2, 1, 3, 12) | vcolor(steps=3)",
        "a = capsule(1, 2, 12)",
        "a = thread(3, 4, 1, 2, 12)",
    ];
    for script in scripts {
        for (index, number) in numbers(script, "a").iter().enumerate() {
            let fraction = edit(script, "a", &Change::Number { index, value: number.value + 0.25 });
            let refused = fraction.as_ref().is_err_and(|error| error.contains("whole"));
            assert!(!refused || number.whole, "{} {} of {script}", number.operation, number.argument);
            assert!(!number.whole || fraction.is_err(), "{} {} of {script} takes a fraction", number.operation, number.argument);
        }
    }
}

/// Changing a number to itself, one by one, gives back a script with the same part.
#[test]
fn every_listed_number_is_a_number_of_the_text() {
    let script = "s = 3\na = box(1, 2, s) | cut(cyl(.25, 5e0), at=[(0.25, 0, 0)]) | move(+1, -0.5, 0)";
    for (index, number) in numbers(script, "a").iter().enumerate() {
        let text = &script[number.span.start..number.span.end];
        assert_eq!(text.parse::<f64>().expect("a number"), number.value, "{text}");
        let same = changed(script, "a", &[Change::Number { index, value: number.value }]);
        assert_eq!(corners(&same, "a"), corners(script, "a"), "{same}");
    }
}

// -------------------------------------------------------------------------------------------
// What cannot change
// -------------------------------------------------------------------------------------------

#[test]
fn an_error_says_where_the_part_comes_from() {
    let error = |script: &str, part: &str, change: Change| edit(script, part, &change).expect_err(script);
    let missing = error("a = box(1, 1, 1)", "b", by(1.0, 0.0, 0.0));
    assert!(missing.contains("no statement makes 'b'"), "{missing}");
    let included = error("include(\"feet.alchemesh\")", "foot", by(1.0, 0.0, 0.0));
    assert!(included.contains("feet.alchemesh"), "{included}");
    let unread = error("a = box(1, 1, 1", "a", by(1.0, 0.0, 0.0));
    assert!(unread.starts_with("line 1: "), "{unread}");
}

// -------------------------------------------------------------------------------------------
// Sets of copies
// -------------------------------------------------------------------------------------------

/// The corners of every copy, one after the other.
fn copies(script: &str, set: &str) -> Vec<Vec3> {
    let scene = run(script);
    let placed = |copy: &alchemesh_core::scene::SceneInstance| copy.mesh.verts.iter().map(|corner| copy.trs.apply_point(*corner)).collect::<Vec<_>>();
    scene.copies(set).iter().flat_map(placed).collect()
}

const FOUR: &str = "at=[(3, 0, 0), (6, 0, 0), (6, 4, 0), (3, 4, 0)]";

#[test]
fn a_set_of_copies_changes_like_a_part() {
    let quarter = Change::Rotate { degrees: [0.0, 0.0, 90.0], around: None };
    for (line, set) in [
        (format!("inst(_leg, {FOUR})"), "leg"),
        (format!("inst(_leg, {FOUR}, name=\"legs\")"), "legs"),
        (format!("n = inst(_leg, {FOUR}, name=\"legs\")"), "legs"),
        (format!("n = inst(_leg, {FOUR}, name=\"legs\")"), "n"),
        (format!("inst(box(1, 1, 1), {FOUR})"), "inst"),
        ("def row(part) = inst(part, at=[(3, 0, 0), (6, 0, 0), (6, 4, 0), (3, 4, 0)], name=\"legs\")\nrow(_leg)".to_string(), "legs"),
    ] {
        let script = format!("_leg = box(1, 1, 1)\n{line}\ntop = _leg | move(0, 0, 9)\n");
        let shown = if set == "n" { "legs" } else { set };
        let old = copies(&script, shown);
        // The middle of the four legs is (4.5, 2, 0).
        type Goes<'a> = &'a dyn Fn(Vec3) -> Vec3;
        let cases: [(Change, &str, Goes); 3] = [
            (by(1.0, 2.0, 3.0), " | move(1, 2, 3)", &|p| p + Vec3::new(1.0, 2.0, 3.0)),
            (quarter.clone(), " | rot(0, 0, 90) | move(6.5, -2.5, 0)", &|p| Vec3::new(4.5 - (p.y - 2.0), 2.0 + (p.x - 4.5), p.z)),
            (grow([2.0; 3], [0.0; 3]), " | scale(2)", &|p| p * 2.0),
        ];
        for (change, step, place) in cases {
            let new = edit(&script, set, &change).unwrap_or_else(|error| panic!("{error}\n{script}"));
            assert_eq!(new.script, script.replace("\ntop", &format!("{step}\ntop")), "{set}");
            assert_eq!(new.also, Vec::<String>::new());
            for (made, wanted) in copies(&new.script, shown).iter().zip(&old) {
                assert!((*made - place(*wanted)).len() < 1e-6, "{made:?} is not {:?}\n{}", place(*wanted), new.script);
            }
        }
    }
}

/// Every gesture lands in the steps that are there, also when the copies have turns and sizes of their own.
#[test]
fn many_changes_of_a_set_are_a_few_steps() {
    let script = "_leg = box(1, 2, 3)\ninst(_leg, at=[(3, 0, 0), (6, 0, 5)], rot=[(0, 0, 30), (40, 0, 0)], scale=[(1, 2, 3), (2, 2, 2)], name=\"legs\")";
    let mut gestures = Vec::new();
    for step in 0..12 {
        let angle = f64::from(step) * 7.0;
        gestures.extend([by(1.0, angle, -2.0), turn([angle, 0.0, 15.0], [1.0, 2.0, 3.0]), grow([1.1; 3], [3.0, 0.0, 1.0])]);
    }
    let new = changed(script, "legs", &gestures);
    assert_eq!(new.matches('|').count(), 3, "{new}");
    let volume = |script: &str| run(script).copies("legs").iter().map(|copy| copy.trs.scale.iter().product::<f64>()).sum::<f64>();
    assert!((volume(&new) / volume(script) - 1.1_f64.powi(36)).abs() < 1e-3, "{new}");
}

#[test]
fn a_size_that_would_lean_the_copies_is_refused() {
    let script = "_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0), (6, 0, 0)], rot=[(0, 0, 30)])";
    let error = edit(script, "leg", &grow([2.0, 1.0, 1.0], [0.0; 3])).expect_err("a copy leans");
    assert!(error.contains("line 2") && error.contains("same size in every axis"), "{error}");
}

/// The others that are made of `_leg` keep their colour, and the set keeps its name.
#[test]
fn the_colour_of_a_set_goes_into_what_it_copies() {
    let red = Change::Color([1.0, 0.0, 0.0]);
    let leg = "_leg = box(1, 1, 1) | color(0, 1, 0)";
    for (line, set, after) in [
        ("inst(_leg, at=[(3, 0, 0), (6, 0, 0)])", "leg", "inst(_leg | color(1, 0, 0), at=[(3, 0, 0), (6, 0, 0)], name=\"leg\")"),
        ("inst(_leg, at=[(3, 0, 0)], name=\"legs\") | move(1, 0, 0)", "legs", "inst(_leg | color(1, 0, 0), at=[(3, 0, 0)], name=\"legs\") | move(1, 0, 0)"),
        ("inst(at=[(3, 0, 0), (6, 0, 0)], part=_leg)", "leg", "inst(at=[(3, 0, 0), (6, 0, 0)], part=_leg | color(1, 0, 0), name=\"leg\")"),
        ("inst(_leg | color(0, 0, 1), at=[(3, 0, 0)])", "inst", "inst(_leg | color(1, 0, 0), at=[(3, 0, 0)])"),
        ("inst(_leg | vcolor((0.5, 1, 1)), at=[(3, 0, 0)])", "inst", "inst(_leg | color(1, 0, 0), at=[(3, 0, 0)])"),
    ] {
        let [script, wanted] = [line, after].map(|line| format!("{leg}\n{line}\ntop = _leg | move(0, 0, 9)"));
        let new = edit(&script, set, &red).unwrap_or_else(|error| panic!("{error}\n{script}"));
        assert_eq!((new.script.as_str(), new.also), (wanted.as_str(), Vec::new()));
        let scene = run(&new.script);
        let copy = &scene.copies(set)[0].mesh;
        assert!(copy.faces.iter().all(|face| copy.materials[usize::from(face.mat_id)].color[..3] == [1.0, 0.0, 0.0]));
    }
    let hidden = format!("{leg}\ndef row(part) = inst(part, at=[(3, 0, 0), (6, 0, 0)], name=\"legs\")\nrow(_leg)");
    let error = edit(&hidden, "legs", &red).expect_err("the call is in the function");
    assert!(error.contains("which part 'legs' copies"), "{error}");
}

#[test]
fn a_set_has_the_numbers_of_its_line() {
    let script = "_leg = cyl(0.1, 2)\ninst(_leg, at=[(3, 0, 0), (6, 0, 0)], rot=[(0, 0, 30)]) | move(1, 2, 3)";
    let known = numbers(script, "leg");
    assert_eq!(known.iter().map(|number| number.value).collect::<Vec<_>>(), [3.0, 0.0, 0.0, 6.0, 0.0, 0.0, 0.0, 0.0, 30.0, 1.0, 2.0, 3.0]);
    let new = edit(script, "leg", &Change::Number { index: 3, value: 8.0 }).expect("a place");
    assert_eq!(new.script, script.replace("(6, 0, 0)", "(8, 0, 0)"));
    let broken = script.replace("rot=", "rat=");
    let error = edit(&broken, "leg", &by(1.0, 0.0, 0.0)).expect_err("a line that stops");
    assert!(error.contains("line 2") && error.contains("rat"), "{error}");
}

#[test]
fn what_is_not_a_whole_set_says_so() {
    let error = |script: &str, part: &str| edit(script, part, &by(1.0, 0.0, 0.0)).expect_err("not one set");
    let one = error("_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0), (6, 0, 0)])", "leg_1");
    assert!(one.contains("'leg_1' is one of the copies in 'leg' of line 2") && one.contains("Change 'leg'"), "{one}");
    // Whoever writes the step that it gives changes that copy alone.
    let step = &one[one.find("| change(").expect("a step")..=one.rfind(')').expect("the end of the step")];
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0), (6, 0, 0)]) {step}")).expect("the step runs");
    assert_eq!(scene.copies("leg")[0].trs.translation, [3.0, 0.0, 0.0]);
    assert_ne!(scene.copies("leg")[1].trs.translation, [6.0, 0.0, 0.0]);
    let rows = error("_leg = box(1, 1, 1)\nrows = [inst(_leg, at=[(3, y, 0), (6, y, 0)], name=\"row_\" + y) for y in range(2)]", "row_1");
    assert!(rows.contains("line 2 makes 2 sets of copies"), "{rows}");
    // The line that includes a file makes none of the copies in it.
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    session.insert_asset("feet.alchemesh", b"_foot = box(1, 1, 1)\ninst(_foot, at=[(3, 0, 0), (6, 0, 0)])".to_vec());
    let script = "include(\"feet.alchemesh\")\n_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 3), (6, 0, 3)])";
    session.run(script).expect("a script");
    let foot = session.edit(script, "foot", &by(1.0, 0.0, 0.0)).expect_err("another file");
    assert!(foot.contains("feet.alchemesh"), "{foot}");
    let leg = session.edit(script, "leg", &by(1.0, 0.0, 0.0)).expect("a set");
    assert_eq!(leg.script, format!("{script} | move(1, 0, 0)"));
    // The part that is copied has the name first, and its copies change with it.
    let both = "leg = box(1, 1, 1)\ninst(leg, at=[(3, 0, 0), (6, 0, 0)])";
    let new = edit(both, "leg", &by(1.0, 0.0, 0.0)).expect("a part");
    assert_eq!((new.script.lines().next(), new.also), (Some("leg = box(1, 1, 1) | move(1, 0, 0)"), vec!["leg_0".to_string(), "leg_1".to_string()]));
    assert!(error(both, "leg_0").contains("name=\"leg_copies\""));
}

/// Someone else is still writing a line, or the chat is.
#[test]
fn a_line_that_does_not_work_yet_stops_only_its_own_part() {
    let shelf = "shelf = box(1, 1, 1)\n";
    for (unfinished, after) in [
        ("b = cyl(0.5,", ""),
        ("wall = ", "\nc = sphere(1)\nd = c | move(0, 0, 3)\n"),
        ("name = \"oak", "\nc = sphere(1)"),
        ("b = box(1, 1, 1) | mov(2)", "\nc = b | move(0, 0, 3)\ne = union([c, b])\n"),
        ("b = é", "\nassert volume(b) > 1"),
    ] {
        for script in [format!("{shelf}a = box(4, 1, 1, at=(10, 0, 0))\n{unfinished}{after}"), format!("{shelf}{unfinished}\na = box(4, 1, 1, at=(10, 0, 0)){after}")] {
            let turn = Change::Rotate { degrees: [0.0, 0.0, 90.0], around: None };
            let turned = edit(&script, "a", &turn).unwrap_or_else(|error| panic!("{error}\n{script}"));
            assert_eq!(turned.script, script.replace("at=(10, 0, 0))", "at=(10, 0, 0)) | rot(0, 0, 90) | move(10, -10, 0)"));
            assert_eq!(turned.also, [""; 0]);
        }
    }
    // The part itself has to work, and so does the change.
    let script = "a = box(1, 1, 1)\nb = cyl(0.5, 0)\nc = cyl(0.5,";
    assert!(edit(script, "b", &by(1.0, 0.0, 0.0)).expect_err("b stops").contains("line 2"));
    assert!(edit(script, "c", &by(1.0, 0.0, 0.0)).is_err());
    let error = edit(script, "a", &Change::Number { index: 0, value: 0.0 }).expect_err("no size");
    assert!(error.contains("line 1"), "{error}");
    assert_eq!(edit(script, "b", &Change::Number { index: 1, value: 2.0 }).expect("it helps").script, script.replace("0.5, 0)", "0.5, 2)"));
    assert_eq!(numbers(script, "a").len(), 3);
}

#[test]
fn a_change_that_stops_the_script_is_refused_with_the_reason() {
    for (script, change, reason) in [
        ("a = cyl(1, 2, segs=32)", Change::Number { index: 2, value: 32.4 }, "whole"),
        ("a = cyl(1, 2)", Change::Number { index: 1, value: 0.0 }, "size"),
        ("a = 5\nb = box(a, 1, 1)", by(1.0, 0.0, 0.0), "'a' is not a part"),
        ("a = rect2d(3, 2)\nb = extrude2d(a, 0, 1)", Change::Color([1.0, 0.0, 0.0]), "'a' is not a part"),
        ("a = box(1, 1, 1, z0=0)\nassert grounded(a), \"on the floor\"", by(0.0, 0.0, 1.0), "on the floor"),
        ("a = \"oak\"\nb = box(1, 1, 1)", by(1.0, 0.0, 0.0), "'a' is not a part"),
    ] {
        let error = edit(script, "a", &change).expect_err(script);
        assert!(error.contains(reason), "{error}");
    }
}

#[test]
fn a_part_that_a_later_line_makes_again_says_which() {
    let script = "a = box(1, 2, 3)\ncheckpoint(\"x\")\na = a | move(5, 0, 0)\nrollback(\"x\")\n";
    let error = edit(script, "a", &by(1.0, 2.0, 3.0)).expect_err("the part stays");

    assert!(error.contains("line 4") && error.contains("rollback"), "{error}");
}

#[test]
fn a_change_that_makes_no_sense_is_refused() {
    for change in [
        by(f64::NAN, 0.0, 0.0),
        turn([f64::INFINITY, 0.0, 0.0], [0.0; 3]),
        grow([0.0, 1.0, 1.0], [0.0; 3]),
        Change::Color([255.0, 0.0, 0.0]),
        Change::Number { index: 3, value: 1.0 },
        Change::Number { index: 0, value: f64::NAN },
    ] {
        assert!(edit("a = box(1, 1, 1)", "a", &change).is_err(), "{change:?}");
    }
}

/// A person writes `legs = inst(..., name="front")`, and the scene shows `front`. Another set can be `legs`.
#[test]
fn the_name_of_a_set_wins_from_a_variable() {
    let script = "_leg = box(1, 2, 3)\nlegs = inst(_leg, at=[(3, 0, 0), (0, 5, 0)], name=\"front\")\ninst(_leg, at=[(0, 0, 9), (3, 3, 9)], name=\"legs\")";
    let moved = edit(script, "legs", &by(1.0, 0.0, 0.0)).expect("a move");
    assert_eq!(moved.script, format!("{script} | move(1, 0, 0)"));
    let painted = edit(script, "legs", &Change::Color([1.0, 0.0, 0.0])).expect("a colour").script;
    assert!(painted.ends_with("inst(_leg | color(1, 0, 0), at=[(0, 0, 9), (3, 3, 9)], name=\"legs\")"), "{painted}");
    let script = "_b = box(1, 1, 1)\n_arm = box(1, 2, 3)\narm = inst(_b, at=[(3, 0, 0)])\ninst(_arm, at=[(0, 0, 9)])";
    assert_eq!(edit(script, "arm", &by(1.0, 0.0, 0.0)).expect("a move").script, format!("{script} | move(1, 0, 0)"));
}

/// Somebody is writing another line. `leg` has no `name =`, as in one of six sets that people and models write.
#[test]
fn a_set_without_a_name_changes_near_a_line_that_is_not_finished() {
    let set = "inst(_leg, at=[(3, 0, 0), (0, 5, 1)])";
    for unfinished in ["top = box(1, ", "top = box(1, 1", "top = [box(1, 1, 1),", "top = box(1, 1, 1) |", "top = ", "top = \"wood", "inst(_leg, at=", "row(", "camera(eye=(1, 2"] {
        for script in [format!("_leg = box(1, 1, 1)\n{unfinished}\n{set}"), format!("_leg = box(1, 1, 1)\n{set}\n{unfinished}")] {
            let new = edit(&script, "leg", &by(1.0, 0.0, 0.0)).unwrap_or_else(|error| panic!("{error}\n{script}"));
            assert_eq!(new.script, script.replace(set, &format!("{set} | move(1, 0, 0)")));
        }
    }
    // A set that is made by a function of the script, too.
    let script = "_leg = box(1, 1, 1)\ndef row(part) = inst(part, at=[(3, 0, 0)], name=\"legs\")\ntop = box(1, \nrow(_leg)";
    assert_eq!(edit(script, "legs", &by(1.0, 0.0, 0.0)).expect("a move").script, format!("{script} | move(1, 0, 0)"));
    // The line of the set itself says what is missing in it.
    for name in ["leg", "leg_1"] {
        let error = edit("_leg = box(1, 1, 1)\ntop = _leg | move(0, 0, 9)\ninst(_leg, at=[(3, 0, 0)", name, &by(1.0, 0.0, 0.0)).expect_err("not finished");
        assert!(error.starts_with("line 3: "), "{error}");
    }
}

/// Lines of one statement can start at the left, and a good statement stays whole.
#[test]
fn a_list_of_copies_over_many_lines_stays_one_statement() {
    let script = "_leg = box(1, 1, 1)\nn = [\ninst(_leg, at=[(3, 0, 0)]),\n5\n]\ntop = box(1, ";
    let new = edit(script, "leg", &by(1.0, 0.0, 0.0));
    assert!(new.as_ref().is_err_and(|error| !error.contains("no statement makes")), "{new:?}");
}

#[test]
fn the_new_copies_of_a_set_are_no_other_parts() {
    let script = "n = 4\n_leg = box(1, 1, 1)\nlegs = inst(_leg, at=[(3*i, 0, 0) for i in range(n)])\ntop = box(n, 1, 1)";
    let index = numbers(script, "leg").iter().position(|number| number.variable.as_deref() == Some("n")).expect("the number of legs");
    for value in [6.0, 1.0] {
        assert_eq!(edit(script, "leg", &Change::Number { index, value }).expect("a number").also, ["top"], "{value}");
    }
}
