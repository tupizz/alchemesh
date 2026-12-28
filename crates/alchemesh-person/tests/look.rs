//! Someone who looks at a point, by where their eyes and their face go.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Move, Shape};
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack of the repository"));

/// Where every joint is at one moment, and what is ahead of it.
type Now = Vec<(Vec3, Vec3)>;

fn film(height: f64, moves: &[Move]) -> Vec<Now> {
    let shaped = BODY.shape(&Shape { height, ..Shape::default() }).expect("a body");
    let now = |pose| {
        let motions = BODY.motions(&shaped, &pose);
        shaped.joints.iter().zip(motions).map(|(at, by)| (at.mul_mat3(&by.turn) + Vec3::from_array(by.shift), Vec3::new(0.0, -1.0, 0.0).mul_mat3(&by.turn))).collect()
    };
    BODY.play(&shaped, moves).into_iter().map(now).collect()
}

fn of(now: &Now, name: &str) -> (Vec3, Vec3) {
    now[BODY.joints().iter().position(|joint| joint.name == name).expect("a joint")]
}

fn angle(a: Vec3, b: Vec3) -> f64 {
    a.normalized().dot(b.normalized()).clamp(-1.0, 1.0).acos().to_degrees()
}

/// How far both eyes together look past a point, in degrees.
fn off(now: &Now, point: [f64; 3]) -> f64 {
    let [(left, ahead), (right, _)] = ["left_eye", "right_eye"].map(|eye| of(now, eye));
    angle(Vec3::from_array(point) - (left + right) * 0.5, ahead)
}

/// How far the face is from what is ahead of the hips, seen from above.
fn aside(now: &Now) -> f64 {
    let flat = |joint: &str| {
        let ahead = of(now, joint).1;
        Vec3::new(ahead.x, ahead.y, 0.0)
    };
    angle(flat("head"), flat("hips"))
}

fn look([x, y, z]: [f64; 3]) -> Move {
    Move::Look([x, y, z])
}

#[test]
fn the_eyes_go_to_the_point_from_every_pose_and_height() {
    // Ahead, to each side, up at a lamp, down at a table and at something small on the floor.
    let points = [[0.0, -2.0, 1.6], [1.0, -1.0, 1.2], [-1.5, -0.4, 1.7], [0.6, -1.0, 2.6], [-0.2, -0.7, 0.8], [0.4, -1.5, 0.0]];
    for height in [1.45, 1.7, 2.05] {
        for pose in ["stand", "sit", "crouch", "kneel", "point", "cheer"] {
            for point in points {
                let film = film(height, &[Move::Pose(pose, 0.2), look(point), Move::Stop(0.5)]);
                let end = film.last().expect("an end");
                // A point can be 0.3 m from the face, where the head goes aside a little as it turns.
                assert!(off(end, point) < 6.0, "{height} m, {pose}, {point:?}: {:.1} degrees past it", off(end, point));
                assert!(aside(end) < 71.0, "{height} m, {pose}, {point:?}: the head turns {:.0} degrees", aside(end));
            }
        }
    }
}

#[test]
fn the_head_turns_with_the_eyes_and_the_body_stays() {
    let still = film(1.7, &[Move::Stop(1.0)]);
    let film = film(1.7, &[look([1.0, -1.0, 1.6]), Move::Stop(1.0)]);
    let end = film.last().expect("an end");
    assert!((25.0..45.0).contains(&aside(end)), "the head turns {:.0} degrees", aside(end));
    for joint in ["hips", "spine_3", "left_hand", "right_hand", "left_foot"] {
        assert!((of(end, joint).0 - of(&still[0], joint).0).len() < 1e-9, "{joint} moves");
    }
}

#[test]
fn someone_on_a_bench_looks_at_who_sits_beside_them_and_stays_seated() {
    for side in [-1.0, 1.0] {
        let point = [0.6 * side, 0.4, 1.2];
        let film = film(1.7, &[Move::Pose("sit", 0.5), look(point), Move::Talk(2.0)]);
        let end = film.last().expect("an end");
        assert!(of(end, "hips").0.z < 0.6, "they got up");
        assert!(off(end, point) < 5.0, "{:.1} degrees past it", off(end, point));
        assert!(aside(end) < 71.0, "the head turns {:.0} degrees", aside(end));
    }
}

#[test]
fn the_body_turns_too_for_what_is_behind() {
    for (point, way) in [([0.3, 2.0, 1.5], 171.5), ([-1.5, 1.5, 1.5], -135.0), ([0.0, 2.0, 1.5], 180.0)] {
        let film = film(1.7, &[look(point), Move::Stop(0.5)]);
        let end = film.last().expect("an end");
        assert!(off(end, point) < 4.0, "{point:?}: {:.1} degrees past it", off(end, point));
        let hips = of(end, "hips").1;
        let turned: f64 = hips.x.atan2(-hips.y).to_degrees();
        assert!(((turned - way + 540.0).rem_euclid(360.0) - 180.0).abs() < 3.0, "{point:?}: the body turned {turned:.0} degrees");
    }
}

#[test]
fn a_look_stays_until_a_walk_or_a_turn_and_the_gestures_go_on() {
    let point = [1.0, -1.0, 1.6];
    let film = film(1.7, &[look(point), Move::Stop(2.0), Move::Wave(2.0), Move::Listen(5.0), Move::Pose("think", 1.0)]);
    let from = (Body::MOMENTS * 1.0) as usize;
    assert!(film[from..].iter().all(|now| off(now, point) < 18.0), "the eyes leave the point");
    let listen = &film[(Body::MOMENTS * 5.0) as usize..(Body::MOMENTS * 9.0) as usize];
    let down: Vec<f64> = listen.iter().map(|now| -of(now, "head").1.z.asin().to_degrees()).collect();
    let nod = down.iter().copied().fold(f64::MIN, f64::max) - down.iter().copied().fold(f64::MAX, f64::min);
    assert!(nod > 4.0, "a nod of {nod:.1} degrees");

    for next in [Move::Walk([0.0, -1.5]), Move::Turn(0.5)] {
        let after = self::film(1.7, &[look(point), next]);
        assert!(aside(after.last().expect("an end")) < 1.0, "{next:?} leaves the face to the side");
    }
}

#[test]
fn the_same_point_again_is_still_looked_at_when_the_body_has_to_turn() {
    // Who starts to think no longer sees it, and the second look turns the body.
    let point = [1.5, -0.8, 0.4];
    let film = film(1.7, &[look(point), Move::Pose("think", 0.1), look(point), Move::Listen(1.0)]);
    let end = film.last().expect("an end");
    assert!(off(end, point) < 4.0 && aside(end) < 5.0, "{:.1} degrees past it, {:.0} aside", off(end, point), aside(end));
}

#[test]
fn a_look_joins_what_is_before_and_after_it_without_a_jump() {
    let behind = |x: f64| look([x, 2.0, 1.5]);
    for moves in [
        vec![look([1.0, -1.0, 1.6]), look([-1.0, -1.0, 0.8]), Move::Walk([0.0, -2.0]), look([0.5, -3.0, 1.5]), Move::Turn(1.0)],
        vec![behind(0.0), behind(0.01), Move::Turn(3.1), behind(-0.01), Move::Pose("sit", 0.3), look([0.0, -1.0, 0.2]), behind(0.4)],
        vec![Move::Pose("think", 0.5), look([-0.4, -1.0, 1.2]), look([1.0, 0.0, 1.6]), Move::Pose("think", 0.5), Move::Stop(1.0)],
        vec![Move::Pose("sit", 0.5), look([1.0, -0.2, 1.2]), Move::Talk(1.0), Move::Walk([0.0, 1.0])],
    ] {
        let film = film(1.7, &moves);
        for name in ["head", "left_eye", "neck"] {
            for (now, at) in film.windows(3).enumerate() {
                let [a, b, c] = [&at[0], &at[1], &at[2]].map(|now| of(now, name).1);
                let (speed, pull) = (angle(a, b) * Body::MOMENTS, ((c - b * 2.0 + a).len() * Body::MOMENTS.powi(2)));
                assert!(speed < 700.0 && pull < 160.0, "{moves:?}, moment {now}: {name} turns {speed:.0} degrees in a second, and pulls {pull:.0}");
            }
        }
    }
}

#[test]
fn a_finger_on_the_chin_stays_there_while_the_eyes_go_to_the_point() {
    let shaped = BODY.shape(&Shape::default()).expect("a body");
    let place = |name: &str| shaped.joints[BODY.joints().iter().position(|joint| joint.name == name).expect("a joint")];
    let (hand, head) = (place("right_hand"), place("head"));
    let of = |keep: &dyn Fn(Vec3) -> bool| (0..shaped.verts.len()).filter(|v| keep(shaped.verts[*v])).collect::<Vec<_>>();
    let fingers: Vec<usize> = of(&|p| p.x < hand.x - 0.03).into_iter().step_by(3).collect();
    let jaw = of(&|p| (head.z - 0.07..head.z + 0.05).contains(&p.z) && p.y < head.y - 0.02);
    // The last two are to a side by 60 degrees and more, before they start to think.
    for (moves, point) in [
        (vec![Move::Pose("think", 0.1), look([0.5, -1.0, 1.6])], Some([0.5, -1.0, 1.6])),
        (vec![Move::Pose("think", 0.1), look([-0.5, -1.0, 1.3])], Some([-0.5, -1.0, 1.3])),
        (vec![look([1.5, -0.8, 1.6]), Move::Pose("think", 0.1)], None),
        (vec![look([-1.5, 0.0, 1.0]), Move::Pose("think", 0.1)], None),
    ] {
        let play = BODY.play(&shaped, &moves);
        let verts = BODY.bend(&shaped, &BODY.motions(&shaped, &play[play.len() - 1]));
        let gap = fingers.iter().flat_map(|a| jaw.iter().map(|b| (verts[*a] - verts[*b]).len())).fold(f64::MAX, f64::min);
        assert!(gap < 0.006, "{moves:?}: the finger is {gap:.4} m from the chin");
        let end = film(1.7, &moves).pop().expect("an end");
        if let Some(point) = point {
            assert!(off(&end, point) < 4.0, "{moves:?}: {:.1} degrees past it", off(&end, point));
        }
        let [face, eyes] = ["head", "left_eye"].map(|joint| self::of(&end, joint).1);
        assert!(angle(face, eyes) < 40.0, "{moves:?}: the eyes turn {:.0} degrees in the head", angle(face, eyes));
    }

    // Further than that the body turns, as it does for what is behind somebody who stands.
    for point in [[1.0, -1.0, 1.6], [-1.0, 0.0, 1.6]] {
        let end = film(1.7, &[Move::Pose("think", 0.1), look(point)]).pop().expect("an end");
        assert!(off(&end, point) < 4.0 && aside(&end) < 5.0, "{point:?}: {:.1} degrees past it, {:.0} aside", off(&end, point), aside(&end));
    }
}
