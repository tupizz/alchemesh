//! `person(left_hand=(0.3, -0.4, 1.1))`: parts of a person that go to a point, as a scene shows them.

use std::sync::LazyLock;

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_person::{Body, Part, Pose, Shape};

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

fn run(script: &str) -> Result<Scene, String> {
    alchemesh_core::made::make_with(|name| Ok(BODY.answer(name.trim_start_matches("person:"))));
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).map(|_| scene)
}

fn verts(script: &str) -> Vec<Vec3> {
    run(script).expect("a scene").merged_mesh(Some("ana")).expect("the person").verts
}

/// The body alone, with the parts at these points.
fn body(pose: &str, goals: &[(Part, Vec3)]) -> Vec<Vec3> {
    let shaped = BODY.shape(&Shape::default()).expect("a body");
    let mut pose = Pose::named(&BODY, pose).expect("a pose");
    BODY.put_down(&shaped, &mut pose);
    BODY.bring(&shaped, &mut pose, goals);
    BODY.bend(&shaped, &BODY.motions(&shaped, &pose))
}

/// The middle of the vertices of a hand, which no expression moves.
fn hand(verts: &[Vec3]) -> Vec3 {
    let hand = BODY.joints().iter().position(|joint| joint.name == "left_hand").expect("a hand");
    let own: Vec<_> = verts.iter().zip(BODY.weights()).filter(|(_, bones)| usize::from(bones[0].0) == hand).map(|(p, _)| *p).collect();
    own.iter().fold(Vec3::ZERO, |sum, p| sum + *p) / own.len() as f64
}

#[test]
fn a_hand_goes_to_a_point_in_metres_from_the_person_in_every_unit() {
    let wants = hand(&body("stand", &[(Part::LeftHand, Vec3::new(0.3, -0.4, 1.1))]));
    for (unit, size) in [("m", 1.0), ("cm", 100.0), ("mm", 1000.0)] {
        let found = hand(&verts(&format!("units(\"{unit}\")\nana = person(left_hand=(0.3, -0.4, 1.1))")));
        assert!((found - wants * size).len() < 1e-4 * size, "{unit}: {found:?}");
        // Turned to their left and somewhere else, it is still the same point for the person.
        let found = hand(&verts(&format!("units(\"{unit}\")\nana = person(left_hand=(0.3, -0.4, 1.1), turn=90, at=({}, 0, 0))", 2.0 * size)));
        let turned = Vec3::new(2.0 - wants.y, wants.x, wants.z) * size;
        assert!((found - turned).len() < 1e-4 * size, "{unit}: {found:?} and not {turned:?}");
    }
}

#[test]
fn every_part_has_its_point_and_they_go_with_a_pose() {
    let goals = [
        (Part::LeftHand, Vec3::new(0.3, -0.5, 0.9)),
        (Part::RightHand, Vec3::new(-0.3, -0.4, 1.2)),
        (Part::LeftFoot, Vec3::new(0.2, -0.5, 0.1)),
        (Part::RightFoot, Vec3::new(-0.15, -0.3, 0.0)),
        (Part::Hips, Vec3::new(0.0, 0.0, 0.5)),
        (Part::Head, Vec3::new(0.05, -0.1, 1.2)),
    ];
    let words: Vec<_> = goals.iter().map(|(part, at)| format!("{}=({}, {}, {})", part.name(), at.x, at.y, at.z)).collect();
    let found = verts(&format!("units(\"m\")\nana = person(pose=\"sit\", {})", words.join(", ")));
    let wants = body("sit", &goals);
    // The face of a person in a scene has its own rest, so this looks at the limbs.
    let limbs: Vec<bool> = BODY.joints().iter().map(|joint| ["elbow", "hand", "knee", "foot"].iter().any(|part| joint.name.ends_with(part))).collect();
    let own = |bones: &[(u8, u8)]| limbs.get(usize::from(bones[0].0)).copied().unwrap_or(false);
    let far = found.iter().zip(&wants).zip(BODY.weights()).filter(|(_, bones)| own(&bones[..])).map(|((a, b), _)| (*a - *b).len()).fold(0.0, f64::max);
    assert!(far < 1e-4, "{far}");
}

#[test]
fn a_point_out_of_reach_gets_a_warning_with_the_distance() {
    let said = |script: &str| {
        alchemesh_core::made::make_with(|name| Ok(BODY.answer(name.trim_start_matches("person:"))));
        eval_script(&mut Scene::new(), Dialect::Pipe, script).expect("the nearest pose").warnings
    };
    // The shoulder is 2.0 m from there, and an arm has 0.6 m.
    let warnings = said("units(\"cm\")\nana = person(left_hand=(0.3, -2, 1.2))");
    assert!(matches!(&warnings[..], [one] if one.contains("left_hand") && one.contains("1.4") && one.contains(" m ")), "{warnings:?}");
    assert_eq!(said("units(\"m\")\nana = person(left_hand=(0.3, -0.4, 1.1))"), Vec::<String>::new());
}

#[test]
fn a_wrong_point_says_what_is_right() {
    for (script, wants) in [
        ("ana = person(left_hand=[(0, 0, 1), (0, 0, 2)])", "one point"),
        ("ana = person(left_hnd=(0, 0, 1))", "left_hand"),
        ("ana = person(left_hand=(0, -0.3, 1), moves=[(\"wave\", 1)])", "Take out left_hand= to keep the moves, or moves= to keep the pose"),
        ("ana = person(moves=[(\"wave\", 1)], head=(0, 0, 1.4), hips=(0, 0, 0.6))", "Take out hips= and head= to keep the moves, or moves= to keep the pose"),
    ] {
        let error = run(script).map(|_| ()).expect_err("an error");
        assert!(error.contains(wants), "{script}: {error}");
    }
}
