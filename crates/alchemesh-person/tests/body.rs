//! The packed body, against the answers of Google's own code and against what a person can see.

use std::collections::HashMap;

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Pose, Shape, Shaped, Side};
use serde::Deserialize;

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");

/// 64 joints and 24 that share out a twist.
const GOOGLES_BONES: usize = 88;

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
    proportions: HashMap<String, f64>,
    /// The number of the face
    looks: f64,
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
        let named = |shares: &HashMap<String, f64>| shares.iter().map(|(name, share)| (name.clone(), *share)).collect();
        let shape = Shape { height: google.height * grown * grown, proportions: named(&case.proportions), face: case.looks, expression: named(&case.face), haircut: None };
        let shaped = body.shape(&shape).expect("a body");
        let mut pose = Pose::rest(&body);
        pose.shift = ours(case.shift) * grown;
        for (name, [x, y, z, w]) in &case.turns {
            let joint = body.joints().iter().position(|joint| joint.name == *name).expect("a joint of the body");
            let turn = ours([*x, *y, *z]);
            pose.turns[joint] = [turn.x, turn.y, turn.z, *w];
        }

        let bent = body.bend(&shaped, &body.motions(&shaped, &pose));

        // Google has no bone in the middle of a fold, so a vertex that follows one is not for this test.
        let google_knows = |(vertex, _): &(&usize, &[f64; 3])| body.weights()[**vertex].iter().all(|(bone, part)| *part == 0 || usize::from(*bone) < GOOGLES_BONES);
        let known: Vec<_> = google.vertices.iter().zip(&case.verts).filter(google_knows).collect();
        assert!(known.len() > 90, "only {} vertices are left to compare", known.len());
        let far = |(vertex, there): (&usize, &[f64; 3])| (bent[*vertex] - ours(*there) * grown).len();
        let (sum, worst) = known.iter().copied().map(far).fold((0.0, 0.0), |(sum, worst), far| (sum + far, f64::max(worst, far)));
        println!("{}: {} vertices, mean {:.6} mm, worst {:.6} mm", case.name, known.len(), 1e3 * sum / known.len() as f64, 1e3 * worst);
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
fn the_two_sides_are_mirror_images_and_every_surface_is_closed() {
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
    let open = sides.keys().filter(|(a, b)| !sides.contains_key(&(*b, *a))).count();
    assert_eq!(open, 0, "open edges");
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

fn joint(body: &Body, name: &str) -> usize {
    body.joints().iter().position(|joint| joint.name == name).expect("a joint of the body")
}

/// A turn around an axis, in degrees.
fn turn(axis: Vec3, degrees: f64) -> [f64; 4] {
    let (sin, cos) = (0.5 * degrees.to_radians()).sin_cos();
    let axis = axis.normalized() * sin;
    [axis.x, axis.y, axis.z, cos]
}

/// The rows of a turn.
fn matrix([x, y, z, w]: [f64; 4]) -> [[f64; 3]; 3] {
    [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)],
        [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)],
        [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)],
    ]
}

/// How much of the volume between a joint and the skin around it is left. Around is twice as far as the
/// nearest skin.
fn flesh(body: &Body, shaped: &Shaped, bent: &[Vec3], at: Vec3) -> f64 {
    let far = 2.0 * shaped.verts.iter().map(|p| (*p - at).len()).fold(f64::MAX, f64::min);
    let volume = |verts: &[Vec3], corners: [u32; 3]| {
        let [a, b, c] = corners.map(|v| verts[v as usize] - at);
        a.dot(b.cross(c))
    };
    let near = |v: &u32| (shaped.verts[*v as usize] - at).len() < far;
    let around = body.quads().iter().filter(|quad| quad.iter().all(near)).flat_map(|[a, b, c, d]| [[*a, *b, *c], [*a, *c, *d]]);
    let (before, after) = around.fold((0.0, 0.0), |(before, after), corners| (before + volume(&shaped.verts, corners), after + volume(bent, corners)));
    after / before
}

#[test]
fn a_deep_bend_keeps_its_flesh() {
    let body = body();
    let shaped = body.shape(&Shape::default()).expect("a body");
    let left = Vec3::new(1.0, 0.0, 0.0);
    let forearm = shaped.joints[joint(&body, "left_hand")] - shaped.joints[joint(&body, "left_elbow")];
    let to_the_front = forearm.cross(Vec3::new(0.0, -1.0, 0.0));
    for (name, axis, degrees) in [("left_elbow", to_the_front, 140.0), ("left_knee", left, 140.0), ("left_leg", left, -110.0)] {
        let at = joint(&body, name);
        let mut pose = Pose::rest(&body);
        pose.turns[at] = turn(axis, degrees);
        let bent = body.bend(&shaped, &body.motions(&shaped, &pose));

        let kept = flesh(&body, &shaped, &bent, shaped.joints[at]);
        println!("{name}: {kept:.3}");
        assert!((0.57..1.15).contains(&kept), "{name} at {degrees} degrees has {:.0}% of its flesh", 100.0 * kept);
    }
}

/// The two sides of a fold meet on the plane in the middle, and no skin goes through there. In the deepest bends they
/// press into each other a little, inside of the fold.
#[test]
fn the_skin_of_a_fold_stays_on_its_side() {
    let body = body();
    let shaped = body.shape(&Shape::default()).expect("a body");
    let front = Vec3::new(0.0, -1.0, 0.0);
    // An elbow folds to every side here, as the shoulder does not roll the arm under it.
    let ways = [("elbow", front), ("elbow", front * -1.0), ("elbow", Vec3::X), ("elbow", Vec3::X * -1.0), ("knee", front * -1.0)];
    for (side, (name, way)) in ["left", "right"].into_iter().flat_map(|side| ways.map(|way| (side, way))) {
        let [before, at, next] = if name == "elbow" { ["arm", "elbow", "hand"] } else { ["leg", "knee", "foot"] }.map(|end| joint(&body, &format!("{side}_{end}")));
        let [before, root, next] = [before, at, next].map(|joint| shaped.joints[joint]);
        let along = ((root - before).normalized() + (next - root).normalized()).normalized();
        for (degrees, pressed) in [(20.0, 0.001), (50.0, 0.001), (80.0, 0.001), (110.0, 0.001), (130.0, 0.01)] {
            let mut pose = Pose::rest(&body);
            pose.turns[at] = turn(along.cross(way), degrees);
            let bent = body.bend(&shaped, &body.motions(&shaped, &pose));
            let middle = along.mul_mat3(&matrix(turn(along.cross(way), 0.5 * degrees)));
            let through = shaped.verts.iter().zip(&bent).filter(|(p, _)| (**p - root).len() < 0.12).map(|(p, now)| {
                let was = (*p - root).dot(along);
                -(*now - root).dot(middle) * was.signum()
            });
            let most = through.fold(0.0, f64::max);
            assert!(most < pressed, "at {degrees} degrees the {side} {name} has skin {:.1} mm through the fold", 1000.0 * most);
        }
    }
}

#[test]
fn a_raised_arm_points_where_it_was_asked_and_brings_its_shoulder() {
    let body = body();
    let shaped = body.shape(&Shape::default()).expect("a body");
    let up = Vec3::new(0.0, 0.0, 1.0);
    for (side, name, out) in [(Side::Left, "left", 1.0), (Side::Right, "right", -1.0)] {
        let [arm, elbow] = ["arm", "elbow"].map(|end| joint(&body, &format!("{name}_{end}")));
        let drawn = (shaped.joints[elbow] - shaped.joints[arm]).normalized();
        let goal = (up * 80f64.to_radians().sin() + Vec3::new(out, 0.0, 0.0) * 80f64.to_radians().cos()).normalized();
        let raise = turn(drawn.cross(goal), drawn.dot(goal).acos().to_degrees());

        let ends = |pose: &Pose| {
            let motions = body.motions(&shaped, pose);
            [arm, elbow].map(|at| shaped.joints[at].mul_mat3(&motions[at].turn) + Vec3::from_array(motions[at].shift))
        };
        let mut pose = Pose::rest(&body);
        pose.arm(&body, side, raise);
        let [shoulder, hand] = ends(&pose);

        assert!(((hand - shoulder).normalized() - goal).len() < 1e-9, "the {name} arm points to {:?}", hand - shoulder);
        let lifted = shoulder.z - shaped.joints[arm].z;
        assert!((0.03..0.12).contains(&lifted), "the {name} shoulder went up {lifted} m");

        // A hand that only goes a little away from the body leaves the shoulder where it is.
        pose.arm(&body, side, turn(drawn.cross(goal), 20.0));
        assert!((ends(&pose)[0] - shaped.joints[arm]).len() < 1e-9);
    }
}

#[test]
fn clothes_are_plain_between_the_legs_and_on_the_chest() {
    let body = body();
    let verts = body.shape(&Shape::default()).expect("a body").verts;
    let normal = |quad: &[u32; 4]| {
        let [a, b, c, d] = quad.map(|v| verts[v as usize]);
        (c - a).cross(d - b).normalized()
    };
    let mut beside: HashMap<(u32, u32), usize> = HashMap::new();
    for (at, quad) in body.quads().iter().enumerate() {
        for k in 0..4 {
            beside.insert((quad[k], quad[(k + 1) % 4]), at);
        }
    }
    let hips = body.joints()[joint(&body, "hips")].at.z;
    // The groin of clothes is a wide arch, and a chest or a back has no line that turns at once.
    for (cloth, low, high, most) in [("trousers", hips - 0.17, hips + 0.05, 30.0), ("top", hips, hips + 0.4, 15.0)] {
        let mut worst = (0.0, Vec3::ZERO);
        for ((a, b), at) in &beside {
            let p = verts[*a as usize];
            let Some(other) = beside.get(&(*b, *a)) else { continue };
            if body.region(*at) != cloth || body.region(*other) != cloth || !(low..high).contains(&p.z) || p.x.abs() > 0.06 {
                continue;
            }
            let angle = normal(&body.quads()[*at]).dot(normal(&body.quads()[*other])).clamp(-1.0, 1.0).acos().to_degrees();
            if angle > worst.0 {
                worst = (angle, p);
            }
        }
        println!("{cloth}: {:.1} degrees at {:?}", worst.0, worst.1);
        assert!(worst.0 < most, "the {cloth} have a fold of {:.0} degrees at {:?}", worst.0, worst.1);
    }
}

#[test]
fn a_wink_moves_one_eye_and_the_other_wink_is_its_mirror_image() {
    let body = body();
    let still = body.shape(&Shape::default()).expect("a body").verts;
    let face = |name: &str| body.shape(&Shape { expression: vec![(name.into(), 1.0)], ..Shape::default() }).expect("a face").verts;
    let (left, right) = (face("wink_left"), face("wink_right"));

    let farthest = |verts: &[Vec3], side: f64| still.iter().zip(verts).filter(|(p, _)| p.x * side > 0.004).map(|(p, q)| (*q - *p).len()).fold(0.0, f64::max);
    assert!(farthest(&left, 1.0) > 0.004 && farthest(&left, -1.0) == 0.0);
    assert!(farthest(&right, -1.0) > 0.004 && farthest(&right, 1.0) == 0.0);
}

#[test]
fn an_unknown_expression_names_every_one_there_is() {
    let body = body();
    let why = body.shape(&Shape { expression: vec![("smlie".into(), 1.0)], ..Shape::default() }).expect_err("a typing mistake");

    assert!(why.contains("smlie"));
    for name in body.expressions() {
        assert!(why.contains(name), "'{name}' is not in: {why}");
    }
}

#[test]
fn an_expression_goes_from_0_to_1() {
    let body = body();
    for share in [-0.1, 1.1, f64::NAN] {
        let why = body.shape(&Shape { expression: vec![("smile".into(), share)], ..Shape::default() }).expect_err("too much");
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

/// The vertices of an answer, in a standing person.
fn answered(body: &Body, asked: &str) -> Vec<Vec3> {
    let answer = body.answer(asked);
    let word = |at: usize| [answer[at], answer[at + 1], answer[at + 2], answer[at + 3]];
    let regions = u32::from_le_bytes(word(16));
    let end = (0..regions).fold(20, |at, _| at + 1 + usize::from(answer[at]));
    // For each part its name, its place and how far it is from its point.
    let start = (0..answer[end]).fold(end + 1, |at, _| at + 1 + usize::from(answer[at]) + 16);
    let place = |at: usize| Vec3::from_array([0, 4, 8].map(|side| f64::from(f32::from_le_bytes(word(start + 12 * at + side)))));
    (0..u32::from_le_bytes(word(8)) as usize).map(place).collect()
}

/// The body as Google has it frowns a little, and it is the first face that anybody sees.
#[test]
fn a_person_at_rest_looks_friendly_and_an_expression_replaces_that() {
    let body = Body::read(PACK).expect("the pack of the repository");
    let drawn = |face: &[(&str, f64)]| {
        let shape = Shape { expression: face.iter().map(|(name, share)| ((*name).into(), *share)).collect(), ..Shape::default() };
        let shaped = body.shape(&shape).expect("a body");
        let verts = body.bend(&shaped, &body.motions(&shaped, &Pose::named(&body, "stand").expect("a pose")));
        let floor = verts.iter().map(|p| p.z).fold(f64::MAX, f64::min);
        verts.into_iter().map(|p| p - Vec3::new(0.0, 0.0, floor)).collect::<Vec<_>>()
    };
    let (plain, smiling) = (drawn(&[]), drawn(&[("smile", 1.0)]));
    let asked = answered(&body, "height=1.7;pose=stand");

    // The corners of the mouth are what a smile lifts most.
    let mut corners: Vec<usize> = (0..plain.len()).collect();
    corners.sort_by(|a, b| (smiling[*b].z - plain[*b].z).total_cmp(&(smiling[*a].z - plain[*a].z)));
    let lift = |to: &[Vec3]| corners[..100].iter().map(|at| to[*at].z - plain[*at].z).sum::<f64>() / 100.0;
    assert!((0.15..0.7).contains(&(lift(&asked) / lift(&smiling))), "{} of a smile", lift(&asked) / lift(&smiling));
    assert!(asked.iter().zip(&plain).all(|(p, q)| p.z > 1.4 || (*p - *q).len() < 1e-5), "only the face changes");

    let whole = answered(&body, "height=1.7;pose=stand;frown=1");
    assert!(whole.iter().zip(&drawn(&[("frown", 1.0)])).all(|(p, q)| (*p - *q).len() < 1e-5), "a whole expression is the one that was asked for");

    // A smile of the mouth alone looks like a grimace, so the cheeks and the lids come along.
    let (squint, smile) = (drawn(&[("squint", 1.0)]), answered(&body, "height=1.7;pose=stand;smile=1"));
    let mut lids: Vec<usize> = (0..plain.len()).collect();
    lids.sort_by(|a, b| (squint[*b].z - plain[*b].z).total_cmp(&(squint[*a].z - plain[*a].z)));
    let rise = |to: &[Vec3], from: &[Vec3]| lids[..60].iter().map(|at| to[*at].z - from[*at].z).sum::<f64>() / 60.0;
    let share = rise(&smile, &smiling) / rise(&squint, &plain);
    assert!((0.2..0.6).contains(&share), "{share} of a squint");
}
