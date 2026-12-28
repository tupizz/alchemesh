//! What a person can do holds for the widest, the thinnest, the shortest and the tallest of them.

use std::sync::LazyLock;

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Move, Part, Pose, Shape, Shaped};

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

fn person(height: f64, haircut: &str, face: usize, shares: &[(&str, f64)]) -> Shape {
    Shape { height, face: face as f64, haircut: Some(haircut.into()), proportions: shares.iter().map(|(name, share)| ((*name).into(), *share)).collect(), ..Shape::default() }
}

fn everybody() -> [Shape; 5] {
    [
        person(1.7, "bob", 3, &[("build", 1.0), ("waist", 1.0), ("hip_width", 1.0), ("chest", 1.0), ("arms", -1.0)]),
        person(Shape::SHORTEST, "full", 9, &[("build", 1.0), ("shoulders", -1.0), ("waist", 1.0), ("legs", -1.0), ("arms", 1.0)]),
        person(1.7, "close", 17, &[("build", -1.0), ("shoulders", -1.0), ("chest", -1.0), ("waist", -1.0), ("legs", 1.0), ("arms", -1.0)]),
        person(Shape::TALLEST, "none", 24, &[("build", -1.0), ("waist", -1.0), ("hip_width", 1.0), ("legs", 1.0), ("arms", 1.0)]),
        person(1.9, "short", 32, &[("build", 0.6), ("shoulders", 1.0), ("hip_width", -1.0), ("legs", -1.0), ("arms", 1.0)]),
    ]
}

/// Does the same for each of them at once.
fn each(check: impl Fn(&Shape, &Shaped) + Sync) {
    std::thread::scope(|scope| {
        for shape in everybody() {
            let check = &check;
            scope.spawn(move || check(&shape, &BODY.shape(&shape).expect("a body")));
        }
    });
}

fn joint(name: &str) -> usize {
    BODY.joints().iter().position(|there| there.name == name).expect("a joint")
}

fn joints(shaped: &Shaped, pose: &Pose) -> Vec<Vec3> {
    shaped.joints.iter().zip(BODY.motions(shaped, pose)).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift)).collect()
}

fn skin(shaped: &Shaped, pose: &Pose) -> Vec<Vec3> {
    BODY.bend(shaped, &BODY.motions(shaped, pose))
}

#[test]
fn everybody_walks_without_a_foot_that_slides() {
    each(|shape, shaped| {
        let play = BODY.play(shaped, &[Move::Walk([1.6, -1.4]), Move::Turn(-1.2), Move::Wave(1.0), Move::Walk([0.6, -0.4])]);
        let film: Vec<_> = play.iter().map(|pose| skin(shaped, pose)).collect();
        for (now, verts) in film.windows(3).enumerate() {
            let low = verts[1].iter().map(|p| p.z).fold(f64::MAX, f64::min);
            assert!(low.abs() < 0.008, "{shape:?}, moment {now}: the lowest point is at {low:.4}");
            let carries = (0..verts[0].len()).filter(|at| verts.iter().all(|verts| verts[*at].z < 0.003));
            let slid = carries.map(|at| verts[1][at] - verts[0][at]).map(|way| way.x.hypot(way.y)).fold(0.0, f64::max);
            assert!(slid < 0.004, "{shape:?}, moment {now}: a foot slid {slid:.4}");
        }
        let end = joints(shaped, play.last().expect("an end"));
        let feet = (end[joint("left_foot")] + end[joint("right_foot")]) * 0.5;
        assert!((feet.x - 0.6).hypot(feet.y + 0.4) < 0.1, "{shape:?}: they end at {feet:?}");
    });
}

#[test]
fn everybody_brings_a_part_to_its_point() {
    each(|shape, shaped| {
        let size = shape.height / 1.7;
        for (part, at) in [
            (Part::LeftHand, Vec3::new(0.35, -0.4, 1.2)),
            (Part::RightHand, Vec3::new(-0.3, -0.35, 1.5)),
            (Part::LeftFoot, Vec3::new(0.15, -0.35, 0.3)),
            (Part::Hips, Vec3::new(0.0, 0.05, 0.75)),
        ] {
            let mut pose = Pose::named(&BODY, "stand").expect("a pose");
            BODY.put_down(shaped, &mut pose);
            let before = joints(shaped, &pose);
            // The legs of a body can be long or short, so the hips go down from where they are.
            let goal = if part == Part::Hips { BODY.point(shaped, &pose, part) - Vec3::Z * (0.2 * size) } else { at * size };
            let missed = BODY.bring(shaped, &mut pose, &[(part, goal)]);
            assert!(missed.is_empty(), "{shape:?}: {missed:?}");
            let far = (BODY.point(shaped, &pose, part) - goal).len();
            assert!(far < 0.01, "{shape:?}: {part:?} is {far:.3} m from its point");
            if part != Part::LeftFoot {
                let after = joints(shaped, &pose);
                for foot in ["left_foot", "right_foot"].map(joint) {
                    assert!((after[foot] - before[foot]).len() < 0.01, "{shape:?}: {part:?} moves a foot");
                }
            }
        }
    });
}

#[test]
fn every_expression_is_the_same_on_every_face_and_leaves_the_hair() {
    let plain = BODY.shape(&Shape::default()).expect("a body").verts;
    let every: Vec<_> = BODY.expressions().map(|name| {
        let made = BODY.shape(&Shape { expression: vec![(name.into(), 1.0)], ..Shape::default() }).expect("a body").verts;
        (name, plain.iter().zip(&made).map(|(p, q)| *q - *p).collect::<Vec<_>>())
    }).collect();
    each(|shape, shaped| {
        let size = shape.height / 1.7;
        for (name, moves) in &every {
            let with = BODY.shape(&Shape { expression: vec![((*name).into(), 1.0)], ..shape.clone() }).expect("a body");
            let off = (0..moves.len()).map(|at| (with.verts[at] - shaped.verts[at] - moves[at] * size.sqrt()).len()).fold(0.0, f64::max);
            // Hair over an ear is made even after the face moved.
            let most = if shape.haircut.as_deref() == Some("bob") { 1e-3 } else { 1e-9 };
            assert!(off < most, "{shape:?}: {name} is {off} m off");
        }
    });
}
