//! Someone who brings a hand to a point, by where their hands go and what the rest of them does.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Act, Body, Move, Part, Pose, Shape, Shaped};
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack of the repository"));

struct Film {
    shaped: Shaped,
    play: Vec<Pose>,
    /// The hand of each reach, and how far it stays from its point
    hands: Vec<(Part, f64)>,
}

fn film(height: f64, moves: &[Move]) -> Film {
    let shaped = BODY.shape(&Shape { height, ..Shape::default() }).expect("a body");
    let Act { play, hands, .. } = BODY.act(&shaped, moves).expect("moves that a body can do");
    Film { shaped, play, hands }
}

impl Film {
    fn at(&self, part: Part, second: f64) -> Vec3 {
        let nth = ((second * Body::MOMENTS) as usize).min(self.play.len() - 1);
        BODY.point(&self.shaped, &self.play[nth], part)
    }

    fn end(&self, part: Part) -> Vec3 {
        self.at(part, f64::MAX)
    }
}

const HANDS: [Part; 2] = [Part::LeftHand, Part::RightHand];

fn reach([x, y, z]: [f64; 3]) -> Move {
    Move::Reach([x, y, z])
}

/// A point before the left shoulder of someone 1.7 m tall, and the same one before the right.
const LEFT: [f64; 3] = [0.25, -0.4, 1.15];
const RIGHT: [f64; 3] = [-0.25, -0.4, 1.15];

#[test]
fn the_nearest_hand_goes_to_the_point_and_the_other_stays() {
    for height in [1.45, 1.7, 2.05] {
        for (pose, low) in [("stand", 0.0), ("sit", 0.25), ("kneel", 0.3)] {
            for (side, x) in [(0, 0.25), (1, -0.25)] {
                // Who sits or kneels has the hips behind the place where they stood.
                let ahead = [("sit", 0.1), ("kneel", 0.15)].into_iter().find(|(name, _)| *name == pose).map_or(0.4, |(_, ahead)| ahead);
                let point = [x * height / 1.7, -ahead * height / 1.7, (1.15 - low) * height / 1.7];
                let still = film(height, &[Move::Pose(pose, 1.0)]);
                let film = film(height, &[Move::Pose(pose, 0.1), reach(point), Move::Stop(0.5)]);
                let off = (film.end(HANDS[side]) - Vec3::from_array(point)).len();
                assert!(off < 0.005, "{height} m, {pose}, {point:?}: {off:.3} m from it");
                assert_eq!(film.hands.iter().map(|(hand, _)| *hand).collect::<Vec<_>>(), [HANDS[side]], "{pose}, {point:?}");
                assert!((film.end(HANDS[1 - side]) - still.end(HANDS[1 - side])).len() < 1e-6, "{pose}: the other hand moves");
                assert!((film.end(Part::Hips) - still.end(Part::Hips)).len() < 1e-6, "{pose}: the hips move");
            }
        }
    }
}

#[test]
fn a_point_in_the_middle_is_always_for_the_right_hand() {
    for z in [0.9, 1.0, 1.2, 1.4] {
        for y in [-0.3, -0.45] {
            assert_eq!(film(1.7, &[reach([0.0, y, z])]).hands[0].0, Part::RightHand, "{y} {z}");
        }
    }
}

#[test]
fn a_hand_stays_at_its_point_until_the_person_goes_away() {
    let point = Vec3::from_array(RIGHT);
    let film_of = |after: &[Move]| film(1.7, &[&[reach(RIGHT)], after].concat());
    for keeps in [Move::Stop(1.0), Move::Listen(1.0), Move::Talk(2.0), Move::Wave(2.0), Move::Look([1.0, -1.0, 1.6])] {
        let film = film_of(&[keeps]);
        for tenth in 10..=(film.play.len() as f64 / 3.0) as usize {
            let off = (film.at(Part::RightHand, tenth as f64 / 10.0) - point).len();
            assert!(off < 0.005, "{keeps:?}: {off:.3} m away after {tenth} tenths of a second");
        }
    }
    for goes in [Move::Walk([0.0, -1.0]), Move::Turn(1.0), Move::Pose("crouch", 0.1)] {
        let (film, plain) = (film_of(&[goes]), film(1.7, &[goes]));
        let off = (film.end(Part::RightHand) - plain.end(Part::RightHand)).len();
        assert!(off < 1e-6, "{goes:?}: the hand ends {off:.3} m from where it is without a reach");
    }
}

#[test]
fn who_waves_or_talks_with_one_hand_at_a_point_does_it_with_the_other() {
    let still = film(1.7, &[Move::Stop(1.0)]);
    for (point, held) in [(LEFT, 0), (RIGHT, 1)] {
        let free = HANDS[1 - held];
        let up = |gesture: Move| {
            let film = film(1.7, &[reach(point), gesture]);
            (8..28).map(|tenth| film.at(free, f64::from(tenth) / 10.0).z).fold(f64::MIN, f64::max) - still.end(free).z
        };
        assert!(up(Move::Wave(2.0)) > 0.6, "{free:?} waves {:.2} m up", up(Move::Wave(2.0)));
        assert!(up(Move::Talk(2.0)) > 0.1, "{free:?} talks {:.2} m up", up(Move::Talk(2.0)));
    }
}

#[test]
fn a_point_out_of_reach_says_how_far_and_nobody_walks_there() {
    for (point, far) in [([-0.2, -2.0, 1.4], 1.3), ([-0.2, -0.4, 0.0], 0.4), ([0.3, 1.0, 1.2], 0.3)] {
        let film = film(1.7, &[reach(point), Move::Stop(0.5)]);
        let (hand, off) = film.hands[0];
        assert!(off > far, "{point:?}: {off:.2} m");
        assert!((off - (film.end(hand) - Vec3::from_array(point)).len()).abs() < 1e-6, "{point:?}: it says {off:.3}");
        assert!((film.end(Part::Hips) - film.at(Part::Hips, 0.0)).len() < 1e-6);
    }
}

#[test]
fn each_reach_has_its_own_hand_and_only_the_last_one_stays() {
    let film = film(1.7, &[reach(LEFT), Move::Stop(0.3), reach(RIGHT), Move::Stop(1.0)]);
    assert_eq!(film.hands.iter().map(|(hand, _)| *hand).collect::<Vec<_>>(), HANDS);
    assert!((film.end(Part::RightHand) - Vec3::from_array(RIGHT)).len() < 0.005);
    assert!((film.end(Part::LeftHand) - film.at(Part::LeftHand, 0.0)).len() < 1e-6, "the first hand comes down");
}

#[test]
fn a_hand_that_is_at_the_point_already_stays_there() {
    let film = film(1.7, &[reach(LEFT), reach(LEFT), Move::Look([1.0, -1.0, 1.6]), reach(LEFT)]);
    for (now, pose) in film.play.iter().enumerate().skip(25) {
        let off = (BODY.point(&film.shaped, pose, Part::LeftHand) - Vec3::from_array(LEFT)).len();
        assert!(off < 0.005, "{off:.3} m away at moment {now}");
    }
}

#[test]
fn the_hand_on_the_chin_is_refused_and_the_other_one_is_free() {
    let answer = |moves: &str| String::from_utf8_lossy(&BODY.answer(&format!("height=1.7;pose=stand;moves={moves}"))).into_owned();
    let why = answer("think 1,reach -0.25 -0.4 1.15");
    assert!(why.contains("think") && why.contains("right hand") && why.contains("chin"), "{}", &why[..why.len().min(200)]);
    assert!(answer("think 1,reach 0.25 -0.4 1.15").starts_with("PERSON"));
    assert!(answer("think 1,stop 1,look 0 -1 1.6,stop 1,reach -0.25 -0.4 1.15").contains("chin"));
    // Who gets up from it, or thinks after it, has both hands.
    assert!(answer("think 1,turn 30,reach -0.25 -0.4 1.15").starts_with("PERSON"));
    assert!(answer("reach -0.25 -0.4 1.15,think 1").starts_with("PERSON"));
}

/// The fastest that a hand goes, in m/s, and the hardest that it is pulled, in m/s2.
fn hardest(film: &Film, hand: Part) -> [f64; 2] {
    let path: Vec<Vec3> = film.play.iter().map(|pose| BODY.point(&film.shaped, pose, hand)).collect();
    path.windows(3).fold([0.0, 0.0], |[speed, pull], at| {
        [speed.max((at[1] - at[0]).len() * Body::MOMENTS), pull.max((at[2] - at[1] * 2.0 + at[0]).len() * Body::MOMENTS.powi(2))]
    })
}

#[test]
fn a_reach_joins_what_is_before_and_after_it_without_a_jump() {
    // Nothing here is faster than a quick wave, which is one of the moves.
    let [quick, _] = hardest(&film(1.7, &[Move::Wave(1.0)]), Part::RightHand);
    for moves in [
        vec![reach(LEFT), reach(RIGHT), reach([-0.3, -0.35, 0.9]), Move::Walk([0.0, -1.0])],
        vec![Move::Wave(1.0), reach(RIGHT), Move::Wave(1.0), Move::Talk(1.0), Move::Pose("sit", 0.4), reach([0.2, -0.2, 0.9]), Move::Turn(1.0)],
        vec![Move::Talk(1.0), reach(LEFT), Move::Talk(1.0), Move::Pose("think", 0.5), reach(LEFT), Move::Pose("think", 0.5), Move::Stop(0.5)],
    ] {
        let film = film(1.7, &moves);
        for hand in HANDS {
            let [speed, pull] = hardest(&film, hand);
            assert!(speed < 1.1 * quick && pull < 60.0, "{moves:?}: {hand:?} goes {speed:.2} m/s, a wave {quick:.2}, and gets {pull:.0} m/s2");
        }
    }
}
