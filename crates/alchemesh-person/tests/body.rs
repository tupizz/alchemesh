//! The packed body, against the answers of Google's own code and against what a person can see.

use std::collections::HashMap;

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Pose, Shape};
use serde::Deserialize;

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");

fn body() -> Body {
    Body::read(PACK).expect("the pack of the repository")
}

/// Written by `scripts/person_reference.py`, in the axes of GNM: x to the left, y up and z forward.
#[derive(Deserialize)]
struct Google {
    /// Of the body as drawn
    height: f64,
    vertices: Vec<usize>,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    /// Metres of longer bones
    taller: f64,
    face: HashMap<String, f64>,
    turns: HashMap<String, [f64; 4]>,
    shift: [f64; 3],
    verts: Vec<[f64; 3]>,
}

fn ours([x, y, z]: [f64; 3]) -> Vec3 {
    Vec3::new(x, -z, y)
}

#[test]
fn a_body_goes_where_googles_own_code_takes_it() {
    let path = std::env::var("PERSON_REFERENCE").unwrap_or(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data/google.json").into());
    let google: Google = serde_json::from_str(&std::fs::read_to_string(path).expect("the answers")).expect("their JSON");
    let body = body();

    for case in &google.cases {
        // Half of the growth is longer bones, which Google's code knows, and half is size.
        let grown = (google.height + case.taller) / google.height;
        let shape = Shape { height: google.height * grown * grown, face: case.face.iter().map(|(name, share)| (name.clone(), *share)).collect() };
        let shaped = body.shape(&shape).expect("a body");
        let mut pose = Pose::rest(&body);
        pose.shift = ours(case.shift) * grown;
        for (name, [x, y, z, w]) in &case.turns {
            let joint = body.joints().iter().position(|joint| joint.name == *name).expect("a joint of the body");
            let turn = ours([*x, *y, *z]);
            pose.turns[joint] = [turn.x, turn.y, turn.z, *w];
        }

        let bent = body.bend(&shaped, &body.motions(&shaped, &pose));

        let far = |(vertex, there): (&usize, &[f64; 3])| (bent[*vertex] - ours(*there) * grown).len();
        let (sum, worst) = google.vertices.iter().zip(&case.verts).map(far).fold((0.0, 0.0), |(sum, worst), far| (sum + far, f64::max(worst, far)));
        println!("{}: {} vertices, mean {:.6} mm, worst {:.6} mm", case.name, case.verts.len(), 1e3 * sum / case.verts.len() as f64, 1e3 * worst);
        assert!(worst < 5e-6, "'{}' is {} mm away", case.name, 1e3 * worst);
    }
}

#[test]
fn a_person_stands_on_the_floor_at_the_height_that_was_asked() {
    let body = body();
    for height in [Shape::SHORTEST, 1.6, 1.7, 1.85, Shape::TALLEST] {
        let shaped = body.shape(&Shape { height, ..Shape::default() }).expect("a body");
        let (low, high) = shaped.verts.iter().fold((f64::MAX, f64::MIN), |(low, high), p| (low.min(p.z), high.max(p.z)));

        assert!((high - height).abs() < 1e-3, "{height} m asked, the top is at {high}");
        assert!(low.abs() < 2e-3, "at {height} m the sole is at {low}");
    }
}

#[test]
fn a_height_outside_the_adult_range_says_the_range() {
    let body = body();
    for height in [0.9, 1.44, 2.06, f64::NAN] {
        let why = body.shape(&Shape { height, ..Shape::default() }).expect_err("no such adult");
        assert!(why.contains("1.45") && why.contains("2.05"), "{why}");
    }
}

#[test]
fn a_person_looks_at_the_front_view_with_the_left_hand_on_the_right_of_the_picture() {
    let body = body();
    let at = |name: &str| body.joints().iter().find(|joint| joint.name == name).expect("a joint").at;

    assert!(at("left_eye").y < at("head").y - 0.05);
    assert!(at("left_hand").x > 0.4 && at("right_hand").x < -0.4);
    assert!(at("head").z > 1.4);
}

#[test]
fn the_two_sides_are_mirror_images_and_the_skin_is_closed() {
    let body = body();
    let shaped = body.shape(&Shape::default()).expect("a body");
    let key = |p: Vec3| (p * 1e6).to_array().map(|c| c.round() as i64);
    let mut there: Vec<_> = shaped.verts.iter().map(|p| key(*p)).collect();
    let mut mirrored: Vec<_> = shaped.verts.iter().map(|p| key(Vec3::new(-p.x, p.y, p.z))).collect();
    there.sort_unstable();
    mirrored.sort_unstable();
    assert_eq!(there, mirrored);

    let mut sides: HashMap<(u32, u32), i32> = HashMap::new();
    let mut volume = 0.0;
    for quad in body.quads() {
        for k in 0..4 {
            *sides.entry((quad[k], quad[(k + 1) % 4])).or_default() += 1;
        }
        let [a, b, c, d] = quad.map(|v| shaped.verts[v as usize]);
        volume += (a.dot(b.cross(c)) + a.dot(c.cross(d))) / 6.0;
    }
    assert!(sides.values().all(|times| *times == 1), "a face looks the other way than the one beside it");
    let skin = |at: usize| ["skin", "top", "trousers", "shoes"].contains(&body.region(at));
    let open = (0..body.quads().len()).filter(|at| skin(*at)).flat_map(|at| (0..4).map(move |k| (at, k)));
    let open = open.filter(|(at, k)| !sides.contains_key(&(body.quads()[*at][(k + 1) % 4], body.quads()[*at][*k]))).count();
    assert_eq!(open, 0, "open edges in the skin");
    assert!((0.05..0.10).contains(&volume), "an adult has 50 to 100 litres, and this one {volume} m3");
}

#[test]
fn clothes_end_in_lines_without_steps() {
    let body = body();
    let verts = body.shape(&Shape::default()).expect("a body").verts;
    let mut beside: HashMap<(u32, u32), usize> = HashMap::new();
    for (at, quad) in body.quads().iter().enumerate() {
        for k in 0..4 {
            beside.insert((quad[k], quad[(k + 1) % 4]), at);
        }
    }

    for (cloth, borders) in [("top", 4), ("trousers", 3), ("shoes", 2)] {
        let next: HashMap<u32, u32> = beside
            .iter()
            .filter(|((a, b), at)| body.region(**at) == cloth && beside.get(&(*b, *a)).is_none_or(|other| body.region(*other) != cloth))
            .map(|((a, b), _)| (*a, *b))
            .collect();
        let mut left: Vec<u32> = next.keys().copied().collect();
        let mut lines = 0;
        while let Some(&start) = left.first() {
            lines += 1;
            let mut at = start;
            loop {
                left.retain(|v| *v != at);
                let (b, c) = (next[&at], next[&next[&at]]);
                let [p, q, r] = [at, b, c].map(|v| verts[v as usize]);
                let straight = (q - p).normalized().dot((r - q).normalized());
                assert!(straight > 0.7, "the border of the {cloth} turns {:.0} degrees at {q:?}", straight.acos().to_degrees());
                at = b;
                if at == start {
                    break;
                }
            }
        }
        assert_eq!(lines, borders, "borders of the {cloth}");
    }
}

#[test]
fn a_wink_moves_one_eye_and_the_other_wink_is_its_mirror_image() {
    let body = body();
    let still = body.shape(&Shape::default()).expect("a body").verts;
    let face = |name: &str| body.shape(&Shape { face: vec![(name.into(), 1.0)], ..Shape::default() }).expect("a face").verts;
    let (left, right) = (face("wink_left"), face("wink_right"));

    let farthest = |verts: &[Vec3], side: f64| still.iter().zip(verts).filter(|(p, _)| p.x * side > 0.004).map(|(p, q)| (*q - *p).len()).fold(0.0, f64::max);
    assert!(farthest(&left, 1.0) > 0.004 && farthest(&left, -1.0) == 0.0);
    assert!(farthest(&right, -1.0) > 0.004 && farthest(&right, 1.0) == 0.0);
}

#[test]
fn an_unknown_expression_names_every_one_there_is() {
    let body = body();
    let why = body.shape(&Shape { face: vec![("smlie".into(), 1.0)], ..Shape::default() }).expect_err("a typing mistake");

    assert!(why.contains("smlie"));
    for name in body.expressions() {
        assert!(why.contains(name), "'{name}' is not in: {why}");
    }
}

#[test]
fn an_expression_goes_from_0_to_1() {
    let body = body();
    for share in [-0.1, 1.1, f64::NAN] {
        let why = body.shape(&Shape { face: vec![("smile".into(), share)], ..Shape::default() }).expect_err("too much");
        assert!(why.contains("smile") && why.contains("0 to 1"), "{why}");
    }
}

#[test]
fn a_damaged_pack_is_refused() {
    let whole = PACK.to_vec();
    for size in [0, 7, 15, 16, 1000, whole.len() - 1] {
        assert!(Body::read(&whole[..size]).is_err(), "{size} bytes were enough");
    }
    for at in [0, 8, 12, 100, whole.len() / 2, whole.len() - 9] {
        let mut bad = whole.clone();
        bad[at] ^= 0x10;
        assert!(Body::read(&bad).is_err(), "byte {at} was changed and nobody noticed");
    }
}
