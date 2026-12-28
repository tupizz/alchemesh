//! Someone who takes a thing, goes away with it and puts it down, by where their hands are.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Act, Body, Move, Part, Pose, Shape, Shaped};
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack of the repository"));

/// Half of how wide the cup is, in metres
const HALF: f64 = 0.04;
/// From the middle of a palm to its skin, and what a palm can be away from a thing that it holds
const NEAR: f64 = 0.04;
const HANDS: [Part; 2] = [Part::LeftHand, Part::RightHand];
/// On a table before their left hand, and before their right one
const LEFT: [f64; 3] = [0.2, -0.34, 0.95];
const RIGHT: [f64; 3] = [-0.2, -0.34, 0.95];

struct Film {
    shaped: Shaped,
    act: Act,
}

fn film(height: f64, moves: &[Move]) -> Film {
    let shaped = BODY.shape(&Shape { height, ..Shape::default() }).expect("a body");
    let act = BODY.act(&shaped, moves).expect("moves that a body can do");
    Film { shaped, act }
}

fn why(moves: &[Move]) -> String {
    let shaped = BODY.shape(&Shape { height: 1.7, ..Shape::default() }).expect("a body");
    BODY.act(&shaped, moves).err().expect("an error")
}

impl Film {
    fn at(&self, part: Part, moment: usize) -> Vec3 {
        BODY.point(&self.shaped, &self.act.play[moment.min(self.act.play.len() - 1)], part)
    }

    fn end(&self, part: Part) -> Vec3 {
        self.at(part, usize::MAX)
    }

    fn hips_to(&self, part: Part, moment: usize) -> f64 {
        (self.at(part, moment) - self.at(Part::Hips, moment)).len()
    }
}

fn take(at: [f64; 3]) -> Move {
    Move::Take(at, HALF)
}

fn put(at: [f64; 3]) -> Move {
    Move::Put(at, HALF)
}

#[test]
fn the_nearest_hand_is_beside_the_thing_when_it_takes_it() {
    for height in [1.45, 1.7, 2.05] {
        for (pose, back) in [("stand", 0.0), ("sit", 0.25)] {
            for (side, x) in [(0, 0.2), (1, -0.2)] {
                let point = [x, -0.34 * height / 1.7 + back, 0.56 * height + if pose == "sit" { -0.12 } else { 0.0 }];
                let film = film(height, &[Move::Pose(pose, 0.1), take(point), Move::Stop(0.5)]);
                let [(hand, taken)] = film.act.grips[..] else { panic!("one take") };
                let taken = taken.expect("a point that they reach");
                assert_eq!(hand, HANDS[side], "{height} {pose}");
                let off = film.at(hand, taken) - Vec3::from_array(point);
                assert!((off.len() - HALF).abs() < NEAR, "{height} m, {pose}: the palm is {:.3} m from the middle", off.len());
                assert!(off.z.abs() < 0.01, "{height} m, {pose}: the palm is {:.3} m over it", off.z);
            }
        }
    }
}

#[test]
fn the_hand_keeps_the_thing_before_the_body_until_it_is_put_down() {
    let to = [1.8, -0.34, 0.95];
    let film = film(1.7, &[take(RIGHT), Move::Turn(1.0), Move::Walk([1.8, 0.0]), Move::Turn(-1.5), Move::Stop(0.5), put(to), Move::Stop(1.0)]);
    let [(hand, Some(taken)), (same, Some(left))] = film.act.grips[..] else { panic!("a take and a put: {:?}", film.act.grips) };
    assert_eq!([hand, same], [Part::RightHand; 2]);
    // Once it is up it stays at one place of the body, also in the steps.
    for now in taken + 20..left - 22 {
        let far = film.hips_to(hand, now);
        assert!((0.3..0.62).contains(&far) && film.at(hand, now).z > film.at(Part::Hips, now).z, "moment {now}: {far:.2} m from the hips");
    }
    assert!(((film.at(hand, left) - Vec3::from_array(to)).len() - HALF).abs() < NEAR);
    let still = self::film(1.7, &[Move::Turn(1.0), Move::Walk([1.8, 0.0]), Move::Turn(-1.5), Move::Stop(1.0)]);
    assert!((film.end(hand) - still.end(hand)).len() < 1e-6, "the arm hangs again after the put");
}

#[test]
fn the_free_hand_swings_waves_and_talks() {
    for (point, held) in [(LEFT, 0), (RIGHT, 1)] {
        let free = HANDS[1 - held];
        let up = |gesture: Move| {
            let film = film(1.7, &[take(point), gesture]);
            let from = film.act.play.len() - 60;
            assert!((film.hips_to(HANDS[held], from + 25) - film.hips_to(HANDS[held], from + 40)).abs() < 0.01, "{gesture:?} moves the hand with the thing");
            (from..from + 60).map(|now| film.at(free, now).z).fold(f64::MIN, f64::max) - film.at(free, 0).z
        };
        assert!(up(Move::Wave(2.0)) > 0.6);
        assert!(up(Move::Talk(2.0)) > 0.1);
        let film = film(1.7, &[take(point), Move::Reach([0.0, -0.45, 1.2])]);
        assert_eq!(film.act.hands.iter().map(|(hand, _)| *hand).collect::<Vec<_>>(), [HANDS[held], free]);
    }
}

#[test]
fn a_hand_is_over_the_table_all_the_way_to_the_thing_and_back() {
    // The edge of the table is 0.22 m before them, and its top 5 cm under the middle of the cup.
    let film = film(1.7, &[take(RIGHT), Move::Stop(0.3), put(RIGHT), Move::Stop(0.5)]);
    for now in 0..film.act.play.len() {
        let hand = film.at(Part::RightHand, now);
        assert!(hand.y > -0.22 || hand.z > 0.93, "moment {now}: the hand is in the table at {hand:?}");
    }
}

#[test]
fn what_is_too_far_is_not_taken_and_not_put_down() {
    let film = self::film(1.7, &[take([-0.2, -1.5, 1.0]), Move::Stop(1.0)]);
    assert!(matches!(film.act.grips[..], [(Part::RightHand, None)]) && film.act.hands[0].1 > 0.6, "{:?}", film.act.hands);
    assert!((film.end(Part::RightHand) - film.at(Part::RightHand, 0)).len() < 1e-6, "the hand comes back");

    let film = self::film(1.7, &[take(RIGHT), put([-0.2, -1.5, 1.0]), Move::Stop(1.0)]);
    assert!(matches!(film.act.grips[..], [(_, Some(_)), (_, None)]) && film.act.hands[1].1 > 0.6);
    assert!(film.end(Part::RightHand).z > film.end(Part::Hips).z + 0.1, "the hand still has it");
}

#[test]
fn they_look_at_the_thing_unless_a_look_says_another_point() {
    let turned = |moves: &[Move]| {
        let film = film(1.7, moves);
        let taken = film.act.grips[0].1.expect("a take");
        let looks = |now: usize| BODY.motions(&film.shaped, &film.act.play[now])[BODY.joints().iter().position(|joint| joint.name == "head").expect("a head")].turn;
        let (first, then, end) = (looks(0), looks(taken), looks(film.act.play.len() - 1));
        let far = |a: [[f64; 3]; 3], b: [[f64; 3]; 3]| a.iter().flatten().zip(b.iter().flatten()).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
        (far(first, then), far(then, end))
    };
    let (there, back) = turned(&[take(RIGHT), Move::Stop(1.0)]);
    assert!(there > 0.3 && back > 0.3, "{there:.2} {back:.2}");
    let (_, back) = turned(&[Move::Look([2.0, -2.0, 1.6]), take(RIGHT), Move::Stop(1.0)]);
    assert!(back < 1e-6, "the look stays: {back:.2}");
}

#[test]
fn the_fingers_close_around_the_thing_and_open_again() {
    let film = film(1.7, &[take(RIGHT), Move::Stop(0.5), put(RIGHT), Move::Stop(0.5)]);
    let tip = BODY.joints().iter().position(|joint| joint.name == "right_hand_middle_3").expect("a finger");
    let bent = |pose: &Pose| {
        let motion = &BODY.motions(&film.shaped, pose)[tip];
        let end = film.shaped.joints[tip].mul_mat3(&motion.turn) + Vec3::from_array(motion.shift);
        (end - BODY.point(&film.shaped, pose, Part::RightHand)).len()
    };
    let [(_, Some(taken)), (_, Some(left))] = film.act.grips[..] else { panic!("a take and a put") };
    let (first, open, held, end) = (bent(&film.act.play[0]), bent(&film.act.play[taken]), bent(&film.act.play[(taken + left) / 2]), bent(&film.act.play[film.act.play.len() - 1]));
    assert!(held < open - 0.004 && (end - first).abs() < 1e-6, "{first:.3} {open:.3} {held:.3} {end:.3}");
}

#[test]
fn the_skin_stays_out_of_the_thing_and_goes_around_it() {
    for height in [1.45, 1.7, 2.05] {
        for (half, x) in [(0.02, -0.2), (0.04, -0.2), (0.04, 0.2), (0.06, -0.2)] {
            let at = Vec3::new(x, -0.34, 0.95) * (height / 1.7);
            let film = film(height, &[Move::Take(at.to_array(), half), Move::Stop(0.3)]);
            let (hand, taken) = film.act.grips[0];
            let taken = taken.expect("a thing in reach");
            // Before the hand closes, as it closes, and closed: the arm waits for the fingers.
            for moment in [taken - 2, taken, taken + 2, taken + 4] {
                let skin = BODY.bend(&film.shaped, &BODY.motions(&film.shaped, &film.act.play[moment]));
                let around: Vec<Vec3> = skin.into_iter().map(|p| p - at).filter(|p| p.z.abs() < 0.05).collect();
                let deep = around.iter().map(|p| half - p.x.hypot(p.y)).fold(f64::MIN, f64::max);
                assert!(deep < 0.012, "{height} m, {half} m, {hand:?}, {} moments later: {deep:.3} m inside", moment as i64 - taken as i64);
                if moment == taken + 4 && half < 0.05 {
                    // Skin on the thing in every direction but one gap, which is less than half a turn. No hand goes
                    // so far around what is 12 cm wide.
                    let mut ways: Vec<f64> = around.iter().filter(|p| p.x.hypot(p.y) < half + 0.02).map(|p| p.y.atan2(p.x)).collect();
                    ways.sort_by(f64::total_cmp);
                    let gap = ways.windows(2).map(|two| two[1] - two[0]).fold(ways[0] + std::f64::consts::TAU - ways[ways.len() - 1], f64::max);
                    assert!(gap < std::f64::consts::PI, "{height} m, {half} m, {hand:?}: open over {:.0} degrees", gap.to_degrees());
                }
            }
        }
    }
}

#[test]
fn nothing_jumps() {
    for moves in [
        vec![take(RIGHT), put([0.0, -0.36, 0.95]), take(LEFT), Move::Walk([0.0, -1.0]), Move::Wave(1.0)],
        vec![Move::Reach(RIGHT), take(RIGHT), Move::Reach(LEFT), Move::Pose("sit", 0.4), Move::Talk(1.0), Move::Turn(1.0)],
        vec![Move::Wave(1.0), take([-0.2, -1.5, 1.0]), take(LEFT), put([0.2, -1.5, 1.0]), Move::Stop(0.5)],
    ] {
        let film = film(1.7, &moves);
        for hand in HANDS {
            let path: Vec<Vec3> = (0..film.act.play.len()).map(|now| film.at(hand, now)).collect();
            for (now, at) in path.windows(3).enumerate() {
                let (speed, pull) = ((at[1] - at[0]).len() * Body::MOMENTS, (at[2] - at[1] * 2.0 + at[0]).len() * Body::MOMENTS.powi(2));
                assert!(speed < 5.0 && pull < 70.0, "{moves:?}, moment {now}: {hand:?} goes {speed:.1} m/s and gets {pull:.0} m/s2");
            }
        }
    }
}

#[test]
fn the_hand_on_the_chin_is_refused() {
    assert!(why(&[Move::Pose("think", 1.0), take(RIGHT)]).contains("chin"));
    assert!(why(&[take(RIGHT), Move::Pose("think", 1.0)]).contains("chin"));
    film(1.7, &[take(LEFT), Move::Pose("think", 1.0)]);
    // A put that was too far leaves the thing in the hand.
    assert!(why(&[take(RIGHT), put([-0.2, -1.5, 1.0]), take(LEFT)]).contains("still"));
}

#[test]
fn the_thing_stays_out_of_the_belly_and_the_thighs() {
    let all = |share: f64| ["build", "waist", "hip_width", "chest"].map(|name| (name.to_string(), share)).to_vec();
    for (height, proportions) in [(1.7, vec![]), (1.7, all(1.0)), (1.45, all(1.0)), (2.05, all(-1.0))] {
        let shaped = BODY.shape(&Shape { height, proportions, ..Shape::default() }).expect("a body");
        let arms: Vec<bool> = BODY.joints().iter().map(|joint| ["arm", "elbow", "hand", "shoulder"].iter().any(|part| joint.name.contains(part))).collect();
        // The bones after the joints share out the twist of a limb, so a vertex also counts by its other ones.
        let on = |vert: usize| BODY.weights()[vert].iter().filter(|(bone, part)| *part > 0 && usize::from(*bone) < arms.len()).map(|(bone, _)| arms[usize::from(*bone)]);
        let trunk: Vec<usize> = (0..shaped.verts.len()).filter(|vert| on(*vert).count() > 0 && !on(*vert).any(|arm| arm)).collect();
        let size = height / 1.7;
        for (what, moves) in [
            ("walks", vec![Move::Walk([0.0, -1.0]), Move::Turn(1.5)]),
            ("sits", vec![Move::Pose("sit", 1.0)]),
            ("kneels", vec![Move::Pose("kneel", 1.0)]),
            ("crouches", vec![Move::Pose("crouch", 1.0)]),
        ] {
            let act = BODY.act(&shaped, &[vec![take([-0.2 * size, -0.36 * size, 0.95 * size])], moves].concat()).expect("moves");
            let from = act.grips[0].1.expect("a thing in reach");
            let hand = BODY.joints().iter().position(|joint| joint.name == "right_hand").expect("a hand");
            let at = Vec3::new(-0.2, -0.36, 0.95) * size;
            let first = &BODY.motions(&shaped, &act.play[from])[hand];
            // Where the middle of the thing is in the hand
            let inside = {
                let off = at - Vec3::from_array(first.shift);
                let [a, b, c] = [0, 1, 2].map(|column| Vec3::new(first.turn[0][column], first.turn[1][column], first.turn[2][column]));
                Vec3::new(off.dot(a), off.dot(b), off.dot(c))
            };
            assert!((inside.mul_mat3(&first.turn) + Vec3::from_array(first.shift) - at).len() < 1e-9);
            for moment in (from..act.play.len()).step_by(3) {
                let motions = BODY.motions(&shaped, &act.play[moment]);
                let middle = inside.mul_mat3(&motions[hand].turn) + Vec3::from_array(motions[hand].shift);
                let skin = BODY.bend(&shaped, &motions);
                let near = trunk.iter().map(|vert| skin[*vert] - middle).filter(|p| p.z.abs() < 0.05).map(|p| p.x.hypot(p.y) - HALF).fold(f64::MAX, f64::min);
                assert!(near > 0.005, "{height} m, {what}, moment {moment}: the thing is {near:.3} m from the body");
            }
        }
    }
}
