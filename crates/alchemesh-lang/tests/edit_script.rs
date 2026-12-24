//! A change of a part is a change of the text: the statement that makes the part says the new place,
//! colour or size, and every other character stays.

use alchemesh_core::{math::Vec3, Scene};
use alchemesh_lang::edit::{edit, numbers, Change};
use alchemesh_lang::{eval_script, Dialect};

fn by(x: f64, y: f64, z: f64) -> Change {
    Change::Move([x, y, z])
}

fn turn(degrees: [f64; 3], around: [f64; 3]) -> Change {
    Change::Rotate { degrees, around }
}

fn grow(factors: [f64; 3], around: [f64; 3]) -> Change {
    Change::Scale { factors, around }
}

fn changed(script: &str, part: &str, changes: &[Change]) -> String {
    changes.iter().fold(script.to_string(), |text, change| {
        edit(&text, part, change).unwrap_or_else(|error| panic!("{error}\n{text}"))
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
    assert_eq!(changed("units(\"mm\")\nbox(1, 1, 1)", "result", &[by(1.0, 0.0, 0.0)]), "units(\"mm\")\nbox(1, 1, 1) | move(1, 0, 0)");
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
    for round in 0..400 {
        let mut script = format!("{around}{}{after}", statements[round % statements.len()]);
        let mut points = points_of(&script);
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
            let next = changed(&script, "a", std::slice::from_ref(&change));
            assert!(next.starts_with(around) && next.ends_with(after), "{next}");
            points.iter_mut().for_each(|p| *p = placed(&change, *p));
            for (made, wanted) in points_of(&next).iter().zip(&points) {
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

fn points_of(script: &str) -> Vec<Vec3> {
    run(script).get_part("a").expect("the part").verts.to_vec()
}

fn placed(change: &Change, p: Vec3) -> Vec3 {
    let vec = |v: [f64; 3]| Vec3::new(v[0], v[1], v[2]);
    match change {
        Change::Move(by) => p + vec(*by),
        Change::Rotate { degrees, around } => {
            let axis = degrees.iter().position(|d| *d != 0.0).unwrap_or(0);
            let (sin, cos) = degrees[axis].to_radians().sin_cos();
            let from = (p - vec(*around)).to_array();
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            let mut to = from;
            to[u] = from[u] * cos - from[v] * sin;
            to[v] = from[u] * sin + from[v] * cos;
            vec(to) + vec(*around)
        }
        Change::Scale { factors, around } => {
            let from = p - vec(*around);
            Vec3::new(from.x * factors[0], from.y * factors[1], from.z * factors[2]) + vec(*around)
        }
        other => unreachable!("{other:?} moves nothing"),
    }
}

// -------------------------------------------------------------------------------------------
// Colours
// -------------------------------------------------------------------------------------------

#[test]
fn a_colour_replaces_the_one_that_is_there_and_keeps_the_material() {
    for (before, after) in [
        ("mat(\"oak\", color=(1, 0, 0), roughness=0.5)", "mat(\"oak\", color=(0.1, 0.2, 0.3), roughness=0.5)"),
        ("mat(\"oak\", (1, 0, 0), 0.5)", "mat(\"oak\", (0.1, 0.2, 0.3), 0.5)"),
        ("mat(\"oak\", color=(1, 0, 0, 0.5))", "mat(\"oak\", color=(0.1, 0.2, 0.3, 0.5))"),
        ("mat(\"oak\", roughness=0.5)", "mat(\"oak\", roughness=0.5, color=(0.1, 0.2, 0.3))"),
        ("mat(\"oak\")", "mat(\"oak\", color=(0.1, 0.2, 0.3))"),
        ("color(1, 0, 0)", "color(0.1, 0.2, 0.3)"),
        ("color(1, 0, 0, 0.5)", "color(0.1, 0.2, 0.3, 0.5)"),
        ("color((1, 0, 0), alpha=0.5)", "color((0.1, 0.2, 0.3), alpha=0.5)"),
        ("color(1, 0, 0) | move(1, 0, 0)", "color(0.1, 0.2, 0.3) | move(1, 0, 0)"),
        ("move(1, 0, 0)", "move(1, 0, 0) | color(0.1, 0.2, 0.3)"),
        // Only some faces have the second one.
        (
            "mat(\"oak\", color=(1, 0, 0)) | mat(\"top\", color=(0, 1, 0), faces=top)",
            "mat(\"oak\", color=(0.1, 0.2, 0.3)) | mat(\"top\", color=(0, 1, 0), faces=top)",
        ),
    ] {
        let script = changed(&format!("a = box(1, 1, 1) | {before}"), "a", &[Change::Color([0.1, 0.2, 0.3])]);

        assert_eq!(script, format!("a = box(1, 1, 1) | {after}"));
        run(&script);
    }
}

// -------------------------------------------------------------------------------------------
// Numbers
// -------------------------------------------------------------------------------------------

fn listed(script: &str) -> Vec<(String, String, f64)> {
    let found = numbers(script, "a").expect("a part");
    found.into_iter().map(|number| (number.operation, number.argument, number.value)).collect()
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

    assert_eq!(set(0, 7.5), "height = 40 # tall\na = box(7.5, -6, height)\n");
    assert_eq!(set(1, 6.0), "height = 40 # tall\na = box(5, 6, height)\n");
    assert_eq!(set(2, 0.1 + 0.2), "height = 0.3 # tall\na = box(5, -6, height)\n");
}

/// Changing a number to itself, one by one, gives back a script with the same part.
#[test]
fn every_listed_number_is_a_number_of_the_text() {
    let script = "s = 3\na = box(1, 2, s) | cut(cyl(.25, 5e0), at=[(0.25, 0, 0)]) | move(+1, -0.5, 0)";
    for (index, number) in numbers(script, "a").expect("a part").iter().enumerate() {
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
    let copies = error("peg = box(1, 1, 1)\ninst(peg, at=[(1, 0, 0)], name=\"pegs\")", "pegs", by(1.0, 0.0, 0.0));
    assert!(copies.contains("line 2") && copies.contains("inst"), "{copies}");
    let included = error("include(\"feet.alchemesh\")", "foot", by(1.0, 0.0, 0.0));
    assert!(included.contains("feet.alchemesh"), "{included}");
    let unread = error("a = box(1, 1, 1", "a", by(1.0, 0.0, 0.0));
    assert!(unread.starts_with("line 1: "), "{unread}");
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
