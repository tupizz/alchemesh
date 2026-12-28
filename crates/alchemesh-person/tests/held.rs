//! A person who takes a pose in the middle of what they do, and goes on from there: what one would see in a
//! film of the widest, the thinnest, the shortest and the tallest of them.

use std::sync::LazyLock;

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Move, Pose, Shape, Shaped};

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

type Skin = Vec<Vec3>;

fn owned(shares: &[(&str, f64)]) -> Vec<(String, f64)> {
    shares.iter().map(|(name, share)| ((*name).into(), *share)).collect()
}

fn everybody() -> [Shape; 5] {
    let person = |height: f64, shares: &[(&str, f64)]| Shape { height, proportions: owned(shares), expression: owned(&SMILE), ..Shape::default() };
    [
        person(1.7, &[]),
        person(1.7, &[("build", 1.0), ("waist", 1.0), ("hip_width", 1.0), ("chest", 1.0), ("arms", -1.0)]),
        person(Shape::SHORTEST, &[("build", 1.0), ("shoulders", -1.0), ("waist", 1.0), ("legs", -1.0), ("arms", 1.0)]),
        person(1.7, &[("build", -1.0), ("shoulders", -1.0), ("waist", -1.0), ("legs", 1.0), ("arms", -1.0)]),
        person(Shape::TALLEST, &[("build", -1.0), ("hip_width", 1.0), ("legs", 1.0), ("arms", 1.0)]),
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

fn held(name: &str, seconds: f64) -> Move {
    let name = Pose::names().find(|known| *known == name).expect("a pose");
    Move::Pose(name, seconds)
}

/// The poses that a move can have. `walk` and `wave` are moves of their own.
fn poses() -> impl Iterator<Item = &'static str> {
    Pose::names().filter(|name| !["walk", "wave"].contains(name))
}

fn joint(name: &str) -> usize {
    BODY.joints().iter().position(|there| there.name == name).expect("a joint")
}

fn joints(shaped: &Shaped, pose: &Pose) -> Vec<Vec3> {
    shaped.joints.iter().zip(BODY.motions(shaped, pose)).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift)).collect()
}

fn film(shaped: &Shaped, moves: &[Move]) -> Vec<Skin> {
    BODY.play(shaped, moves).iter().map(|pose| BODY.bend(shaped, &BODY.motions(shaped, pose))).collect()
}

/// A whole smile, with its cheeks, leaves nothing of the face at rest that a question gets.
const SMILE: [(&str, f64); 2] = [("smile", 1.0), ("squint", 0.4)];

/// The vertices of someone who holds a pose all the time, as `person(pose=...)` has them.
fn still(shape: &Shape, pose: &str) -> Skin {
    let shares: String = shape.proportions.iter().map(|(name, share)| format!(";{name}={share}")).collect();
    let answer = BODY.answer(&format!("height={};pose={pose};smile=1{shares}", shape.height));
    let word = |at: usize| answer[at..at + 4].try_into().expect("four bytes");
    let [verts, regions] = [8, 16].map(|at| u32::from_le_bytes(word(at)) as usize);
    let names = (0..regions).fold(20, |at, _| at + 1 + usize::from(answer[at]));
    // For each part its name, its place and how far it is from its point.
    let start = (0..answer[names]).fold(names + 1, |at, _| at + 1 + usize::from(answer[at]) + 16);
    let side = |at: usize| f64::from(f32::from_le_bytes(word(start + 4 * at)));
    (0..verts).map(|at| Vec3::new(side(3 * at), side(3 * at + 1), side(3 * at + 2))).collect()
}

#[test]
fn a_person_at_the_end_of_a_move_is_the_one_who_stands_still_in_that_pose() {
    each(|shape, shaped| {
        for name in poses() {
            let (theirs, ours) = (still(shape, name), film(shaped, &[held(name, 0.1)]).pop().expect("an end"));
            let apart = |at: usize| ours[at] - theirs[at];
            let all = 0..ours.len();
            let way = all.clone().fold(Vec3::ZERO, |sum, at| sum + apart(at)) * (1.0 / ours.len() as f64);
            assert!(way.z.abs() < 5e-4, "{shape:?}: {name} is {:.4} m higher", way.z);
            let off = all.map(|at| (apart(at) - way).len()).fold(0.0, f64::max);
            // The knees of someone who stands to walk are a little straighter.
            assert!(off < if name == "stand" { 6e-3 } else { 1e-3 }, "{shape:?}: {name} is {off:.4} m off");
        }
    });
}

#[test]
fn a_foot_that_carries_stays_and_nothing_goes_into_the_floor() {
    each(|shape, shaped| {
        for name in poses() {
            let film = film(shaped, &[held(name, 0.2), Move::Walk([0.3, -0.9])]);
            for (now, verts) in film.windows(3).enumerate() {
                let low = verts[1].iter().map(|p| p.z).fold(f64::MAX, f64::min);
                // Someone who runs has both feet off the floor for a moment, and some knees are a little lower than the foot beside them.
                assert!((-0.012..if name == "run" { 0.06 } else { 0.015 }).contains(&low), "{shape:?}, {name}, moment {now}: the lowest point is at {low:.4}");
                let carries = (0..verts[0].len()).filter(|at| verts.iter().all(|verts| verts[*at].z < 0.003));
                let slid = carries.map(|at| verts[1][at] - verts[0][at]).map(|way| way.x.hypot(way.y)).fold(0.0, f64::max);
                assert!(slid < 0.004, "{shape:?}, {name}, moment {now}: a foot slid {slid:.4}");
            }
        }
    });
}

/// The chair of the documents, for whoever stops in front of it: from 0.16 to 0.35 of their height behind them.
#[test]
fn a_person_comes_to_a_chair_with_a_back_and_leaves_it_without_going_through_it() {
    use std::f64::consts::{FRAC_PI_2, PI};
    each(|shape, shaped| {
        // They look along +y in the end, and the chair is on the way to -y.
        for (stop, turn) in [([1.2, 0.0], FRAC_PI_2), ([-1.2, 0.0], -FRAC_PI_2), ([0.0, -1.2], PI)] {
            let film = film(shaped, &[Move::Walk(stop), Move::Turn(turn), held("sit", 0.5), Move::Walk([stop[0], stop[1] + 1.0])]);
            let height = |verts: &Skin| verts.iter().map(|p| p.z).fold(f64::MIN, f64::max);
            let seated = film.iter().min_by(|a, b| height(a).total_cmp(&height(b))).expect("a moment");
            let [front, back] = [0.16, 0.35].map(|share| share * shape.height);
            let behind = |p: &Vec3| stop[1] - p.y;
            let wide = |p: &Vec3| (p.x - stop[0]).abs() < 0.15 * shape.height;
            let top = seated.iter().filter(|p| behind(p) > front).map(|p| p.z).fold(f64::MAX, f64::min);
            assert!((0.2..0.26).contains(&(top / shape.height)), "{shape:?}: they sit at {top:.3}");
            for (now, verts) in film.iter().enumerate() {
                let seat = verts.iter().filter(|p| wide(p)).map(|p| (top - p.z).min(behind(p) - front)).fold(0.0, f64::max);
                assert!(seat < 0.002, "{shape:?}, moment {now}: {seat:.3} m in the seat");
                let through = verts.iter().map(|p| behind(p) - back).fold(0.0, f64::max);
                assert!(through < 0.002, "{shape:?}, moment {now}: {through:.3} m in the back");
            }
        }
    });
}

#[test]
fn what_comes_after_a_pose_starts_in_it_and_ends_where_it_would_without_it() {
    each(|shape, shaped| {
        let walk = [Move::Turn(0.8), Move::Walk([0.7, -1.1])];
        for name in ["sit", "kneel", "think"] {
            let (plain, after) = (BODY.play(shaped, &walk), BODY.play(shaped, &[&[held(name, 0.3)][..], &walk].concat()));
            let [plain, after] = [plain, after].map(|play| joints(shaped, play.last().expect("an end")));
            let off = plain.iter().zip(&after).map(|(a, b)| (*a - *b).len()).fold(0.0, f64::max);
            // Hips that come down for a long step do so in moments that are not at the same time in both films.
            assert!(off < 4e-3, "{shape:?}: after {name} they end {off:.6} m from there");
        }
    });
}

#[test]
fn a_pose_joins_the_moves_around_it_without_a_jump() {
    each(|shape, shaped| {
        for name in poses() {
            let play = BODY.play(shaped, &[Move::Walk([0.0, -0.8]), held(name, 0.4), Move::Turn(0.6)]);
            let path: Vec<_> = play.iter().map(|pose| joints(shaped, pose)).collect();
            for (now, at) in path.windows(3).enumerate() {
                for (nth, part) in BODY.joints().iter().enumerate() {
                    let pull = (at[2][nth] - at[1][nth] * 2.0 + at[0][nth]).len() * Body::MOMENTS * Body::MOMENTS;
                    assert!(pull < 75.0 * shape.height.max(1.7) / 1.7, "{shape:?}, {name}, moment {now}: {} gets {pull:.0} m/s2", part.name);
                }
            }
        }
    });
}

#[test]
fn someone_who_sits_stays_there_to_wait_and_to_wave_and_until_the_end() {
    let shaped = BODY.shape(&Shape::default()).expect("a body");
    let hips = |moves: &[Move]| -> Vec<f64> { BODY.play(&shaped, moves).iter().map(|pose| joints(&shaped, pose)[joint("hips")].z).collect() };
    let sat = hips(&[held("sit", 0.1)]);
    let low = sat[sat.len() - 1];
    assert!(low < 0.65 * sat[0], "from {} to {low}", sat[0]);
    let more = [held("sit", 0.1), Move::Stop(0.5), Move::Wave(1.5), held("sit", 0.5)];
    assert!(hips(&more)[sat.len()..].iter().all(|z| (z - low).abs() < 1e-6), "they get up in between");
    let play = BODY.play(&shaped, &more);
    let high = play.iter().map(|pose| joints(&shaped, pose)).map(|at| at[joint("right_hand")].z - at[joint("head")].z).fold(f64::MIN, f64::max);
    assert!(high > 0.0, "a hand that waves is over the shoulder");
    // Another pose, and `stand`, start on both feet.
    let up = hips(&[held("sit", 0.1), held("stand", 0.1)]);
    assert!((up[up.len() - 1] - up[0]).abs() < 1e-6);
}
