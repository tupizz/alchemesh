//! A person whose hand, foot, hips or head somebody drags in the scene: the script gets the point.

use std::sync::LazyLock;

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::edit::Change;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_person::{Body, Part, Pose, Shape};

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

fn session() -> Session {
    alchemesh_core::made::make_with(|name| Ok(BODY.answer(name.trim_start_matches("person:"))));
    Session::new(Scene::new(), DEFAULT_MEMORY)
}

fn put(part: &str, at: Vec3) -> Change {
    Change::Point { part: part.into(), at: at.to_array() }
}

fn point(session: &mut Session, script: &str, part: &str) -> Vec3 {
    let points = session.points(script, "ana").expect("the points of a person").points();
    Vec3::from_array(points.iter().find(|(name, _)| name == part).expect("a part").1)
}

/// Where a part is for the person, in metres.
fn own(pose: &str, part: Part) -> Vec3 {
    let shaped = BODY.shape(&Shape::default()).expect("a body");
    let mut pose = Pose::named(&BODY, pose).expect("a pose");
    BODY.put_down(&shaped, &mut pose);
    BODY.point(&shaped, &pose, part)
}

/// Turned to their left, and then larger and somewhere else.
fn seen(p: Vec3, turn: f64, size: f64, at: Vec3) -> Vec3 {
    let (sin, cos) = turn.to_radians().sin_cos();
    Vec3::new(p.x * cos - p.y * sin, p.x * sin + p.y * cos, p.z) * size + at
}

/// The scripts with a person, and where that person is in the scene.
fn places() -> [(&'static str, f64, f64, Vec3); 4] {
    [
        ("units(\"m\")\nana = person()", 0.0, 1.0, Vec3::ZERO),
        ("units(\"m\")\nana = person(at=(1.5, -0.7, 0.2), turn=40)", 40.0, 1.0, Vec3::new(1.5, -0.7, 0.2)),
        ("units(\"cm\")\nana = person(turn=40, at=(150, -70, 0))", 40.0, 100.0, Vec3::new(150.0, -70.0, 0.0)),
        ("units(\"m\")\nana = person(at=(1, 0, 0)) | rot(0, 0, 90) | move(0, 2, 0)", 90.0, 1.0, Vec3::new(0.0, 3.0, 0.0)),
    ]
}

#[test]
fn every_part_says_where_it_is_in_the_scene() {
    for (script, turn, size, at) in places() {
        let points = session().points(script, "ana").expect("points").points();
        assert_eq!(points.len(), Part::ALL.len(), "{script}");
        for part in Part::ALL {
            let (_, found) = points.iter().find(|(name, _)| name == part.name()).expect("a part");
            let wants = seen(own("stand", part), turn, size, at);
            assert!((Vec3::from_array(*found) - wants).len() < 1e-3 * size, "{script}: {part:?} is at {found:?} and not {wants:?}");
        }
    }
}

#[test]
fn a_hand_goes_under_the_pointer_and_the_script_gets_centimetres() {
    for (script, turn, size, at) in places() {
        let mut session = session();
        // The same place for the person, in each scene.
        let goal = seen(Vec3::new(0.3127, -0.3971, 1.1049), turn, size, at);
        let edited = session.edit(script, "ana", &put("left_hand", goal)).expect("a hand");
        assert!(edited.script.contains("left_hand=(0.31, -0.4, 1.1)"), "{}", edited.script);
        assert_eq!(edited.script.replace("left_hand=(0.31, -0.4, 1.1)", "").replace(", )", ")"), script, "the rest of the text stays");
        assert!((point(&mut session, &edited.script, "left_hand") - goal).len() < 0.01 * size, "{script}");
        assert_eq!(edited.also, Vec::<String>::new());
        assert!(!edited.is_far);
        // The second one corrects the same point.
        let next = goal + Vec3::new(0.0, 0.0, 0.2 * size);
        let again = session.edit(&edited.script, "ana", &put("left_hand", next)).expect("a hand");
        assert_eq!(again.script.matches("left_hand").count(), 1, "{}", again.script);
        assert!((point(&mut session, &again.script, "left_hand") - next).len() < 0.01 * size, "{script}");
    }
}

#[test]
fn a_part_out_of_reach_stops_there_and_the_script_has_that_place() {
    for (script, turn, size, at) in places() {
        let mut session = session();
        let goal = seen(Vec3::new(0.4, -2.0, 1.5), turn, size, at);
        let edited = session.edit(script, "ana", &put("left_hand", goal)).expect("the nearest place");
        assert!(edited.is_far, "{script}");
        assert_eq!(session.run(&edited.script).expect("a scene").warnings, Vec::<String>::new(), "{}", edited.script);
        // The arm is straight, and not pulled back by more than what is rounded.
        let shoulder = seen(Vec3::new(0.17, 0.0, 1.38), turn, size, at);
        let reach = (point(&mut session, &edited.script, "left_hand") - shoulder).len() / size;
        assert!((0.5..0.8).contains(&reach), "{script}: {reach}");
        let further = session.edit(script, "ana", &put("left_hand", goal + (goal - shoulder))).expect("the nearest place");
        assert!((point(&mut session, &further.script, "left_hand") - point(&mut session, &edited.script, "left_hand")).len() < 0.02 * size, "{script}");
    }
}

#[test]
fn a_hand_that_is_dragged_into_the_chest_stops_before_it() {
    for (script, turn, size, at) in places() {
        let mut session = session();
        let goal = seen(Vec3::new(0.05, -0.05, 1.3), turn, size, at);
        let edited = session.edit(script, "ana", &put("left_hand", goal)).expect("the nearest place");
        assert!(edited.is_far, "{script}");
        assert_eq!(session.run(&edited.script).expect("a scene").warnings, Vec::<String>::new(), "{}", edited.script);
        // The chest is 10 cm before the middle there, and a hand has a palm.
        let before = seen(Vec3::new(0.05, -0.12, 1.3), turn, size, at) - goal;
        let there = point(&mut session, &edited.script, "left_hand") - goal;
        assert!(there.dot(before.normalized()) > before.len(), "{}", edited.script);
        // Whoever writes a point in the script has the hand there.
        let written = script.replacen("person(", "person(left_hand=(0.05, -0.05, 1.3), ", 1).replace(", )", ")");
        assert!((point(&mut session, &written, "left_hand") - goal).len() < 0.01 * size, "{written}");
    }
}

#[test]
fn every_part_goes_where_it_is_put() {
    let script = "units(\"m\")\nana = person(turn=40, smile=0.5, at=(1, 2, 0))";
    let mut session = session();
    for (part, by) in [("left_hand", (0.1, -0.2, 0.3)), ("right_hand", (-0.1, -0.2, 0.3)), ("left_foot", (0.05, -0.2, 0.1)), ("right_foot", (-0.05, -0.2, 0.1)), ("hips", (0.0, 0.0, -0.2)), ("head", (0.0, -0.1, -0.1))] {
        let goal = point(&mut session, script, part) + Vec3::new(by.0, by.1, by.2);
        let edited = session.edit(script, "ana", &put(part, goal)).expect("a point");
        assert!((point(&mut session, &edited.script, part) - goal).len() < 0.01, "{part}: {}", edited.script);
    }
}

#[test]
fn what_has_no_point_says_why() {
    for (script, name, part, why) in [
        ("ana = person(moves=[(\"wave\", 1)])", "ana", "left_hand", "moves"),
        ("ana = person()", "ana", "elbow", "left_hand"),
        ("box = box(1, 1, 1)", "box", "left_hand", "person"),
        ("ana = person() | cut(box(1, 1, 1))", "ana", "left_hand", "another shape"),
    ] {
        let error = session().edit(script, name, &put(part, Vec3::new(0.3, -0.3, 1.0))).expect_err("an error");
        assert!(error.contains(why), "{script}: {error}");
    }
    assert!(session().points("ana = person(moves=[(\"wave\", 1)])", "ana").is_err());
}
