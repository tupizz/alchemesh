//! A hand that somebody drags stops before it goes into the body.
//!
//! What is inside is found here with a line from each point of the hand to the front: from inside of a closed
//! body it goes through the skin an odd number of times.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::Body;

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");
/// The skin of a hand gives way, and the script has whole centimetres.
const DEEPEST: f64 = 0.01;
const PEOPLE: [&str; 4] = ["height=1.7;pose=stand", "height=1.5;pose=stand;build=1", "height=1.95;pose=sit", "height=1.7;pose=stand;chest=1;waist=0.8"];

struct Seen {
    left_hand: Vec3,
    far: f64,
    verts: Vec<Vec3>,
}

fn see(body: &Body, asked: &str) -> Seen {
    let answer = body.answer(asked);
    assert!(answer.starts_with(b"PERSON\0"), "{asked}: {}", String::from_utf8_lossy(&answer));
    let word = |at: usize| u32::from_le_bytes([answer[at], answer[at + 1], answer[at + 2], answer[at + 3]]);
    let number = |at: usize| f64::from(f32::from_bits(word(at)));
    let point = |at: usize| Vec3::new(number(at), number(at + 4), number(at + 8));
    let (count, regions) = (word(8) as usize, word(16));
    let mut at = 20;
    for _ in 0..regions {
        at += 1 + usize::from(answer[at]);
    }
    let parts = answer[at];
    at += 1;
    let mut left_hand = None;
    for _ in 0..parts {
        let end = at + 1 + usize::from(answer[at]);
        if &answer[at + 1..end] == b"left_hand" {
            left_hand = Some((point(end), number(end + 12)));
        }
        at = end + 16;
    }
    let (left_hand, far) = left_hand.expect("a left hand");
    Seen { left_hand, far, verts: (0..count).map(|nth| point(at + 12 * nth)).collect() }
}

/// How deep the left hand is in the rest of the body: from its deepest point to the nearest skin.
fn depth(body: &Body, verts: &[Vec3]) -> f64 {
    let own = |v: usize| {
        let (bone, _) = body.weights()[v].into_iter().max_by_key(|(_, part)| *part).expect("a bone");
        body.joints().get(usize::from(bone)).map_or("", |joint| &joint.name)
    };
    let is_arm = |name: &str| ["hand", "elbow", "arm"].iter().any(|part| name.contains(part)) || name.is_empty();
    let rest: Vec<[Vec3; 4]> = body.quads().iter().filter(|quad| quad.iter().all(|v| !is_arm(own(*v as usize)))).map(|quad| quad.map(|v| verts[v as usize])).collect();
    let crosses = |p: Vec3, [a, b, c]: [Vec3; 3]| {
        let side = |a: Vec3, b: Vec3| (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
        let (u, v, w) = (side(b, c), side(c, a), side(a, b));
        let is_within = (u > 0.0) == (v > 0.0) && (v > 0.0) == (w > 0.0);
        is_within && (a.y * u + b.y * v + c.y * w) / (u + v + w) < p.y
    };
    let hand = (0..verts.len()).filter(|v| own(*v).starts_with("left_hand")).step_by(3).map(|v| verts[v]);
    let inside = hand.filter(|p| rest.iter().map(|[a, b, c, d]| usize::from(crosses(*p, [*a, *b, *c])) + usize::from(crosses(*p, [*a, *c, *d]))).sum::<usize>() % 2 == 1);
    inside.map(|p| rest.iter().map(|[a, b, c, d]| ((*a + *b + *c + *d) * 0.25 - p).len()).fold(f64::MAX, f64::min)).fold(0.0, f64::max)
}

fn asked(person: &str, at: Vec3, word: &str) -> String {
    let [x, y, z] = at.to_array().map(|side| (side * 100.0).round() / 100.0);
    format!("{person};left_hand={x} {y} {z}{word}")
}

/// On, in and behind the chest, the belly, the face and a thigh, for someone of 1.7 m who stands.
fn places() -> Vec<Vec3> {
    [(0.05, -0.13, 1.3), (0.05, -0.05, 1.3), (-0.08, -0.1, 1.25), (0.0, -0.1, 1.1), (0.1, -0.03, 1.05), (0.02, -0.1, 1.5), (0.1, -0.08, 0.8)].map(|(x, y, z)| Vec3::new(x, y, z)).to_vec()
}

#[test]
fn a_hand_that_is_dragged_stops_at_the_skin() {
    let body = Body::read(PACK).expect("the pack of the repository");
    let look = |person: &str| {
        let size = if person.contains("1.5;") { 1.5 / 1.7 } else { 1.0 };
        for place in places() {
            let place = place * size;
            let stopped = see(&body, &asked(person, place, " free"));
            let deep = depth(&body, &stopped.verts);
            assert!(deep < DEEPEST, "{person}: at {place:?} the hand is {deep:.3} m in the body");
            // The script gets the place where it stopped, in centimetres and without a word more.
            let deep = depth(&body, &see(&body, &asked(person, stopped.left_hand, "")).verts);
            assert!(deep < DEEPEST, "{person}: at {place:?} the script has the hand {deep:.3} m in the body");
        }
    };
    std::thread::scope(|all| PEOPLE.map(|person| all.spawn(move || look(person))).map(|one| one.join().expect("a hand outside")));
    // Without the word the hand goes in, so there was something to stop.
    let deep = depth(&body, &see(&body, &asked(PEOPLE[0], places()[0], "")).verts);
    assert!(deep > 0.03, "{deep}");
}

#[test]
fn a_hand_that_touches_nothing_goes_to_its_point() {
    let body = Body::read(PACK).expect("the pack of the repository");
    for person in PEOPLE {
        for place in [(0.3, -0.4, 1.1), (0.4, -0.1, 1.3), (0.1, -0.45, 1.2), (0.9, 0.0, 1.9)] {
            let place = Vec3::new(place.0, place.1, place.2);
            assert_eq!(body.answer(&asked(person, place, " free")), body.answer(&asked(person, place, "")), "{person}: {place:?}");
        }
    }
}

/// The hand goes over the chest while the pointer goes through it, and does not jump to the back.
#[test]
fn a_hand_slides_over_the_body() {
    let body = Body::read(PACK).expect("the pack of the repository");
    for (from, to) in [((0.35, -0.12, 1.25), (-0.1, -0.12, 1.25)), ((0.05, -0.35, 1.2), (0.05, -0.08, 1.2)), ((0.1, -0.12, 1.4), (0.1, -0.12, 0.9))] {
        let [from, to] = [from, to].map(|(x, y, z)| Vec3::new(x, y, z));
        let steps = ((to - from).len() / 0.02).round() as usize;
        let mut last: Option<Vec3> = None;
        for step in 0..=steps {
            let place = from + (to - from) * (step as f64 / steps as f64);
            let Seen { left_hand, far, .. } = see(&body, &asked(PEOPLE[0], place, " free"));
            assert!(left_hand.y < 0.0, "{place:?}: the hand is behind them");
            assert!(far > 0.0 || (left_hand - place).len() < 0.01, "{place:?}: the hand is at {left_hand:?} and does not say so");
            if let Some(last) = last {
                let jump = (left_hand - last).len();
                assert!(jump < 0.05, "{place:?}: the hand jumps {jump:.3} m");
            }
            last = Some(left_hand);
        }
    }
}
