//! Bodies and faces that differ: each number changes what it says, and somebody without numbers stays who they were.

use std::collections::HashMap;
use std::sync::LazyLock;

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Move, Shape, Shaped};

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

const NAMES: [&str; 7] = ["build", "shoulders", "waist", "hip_width", "legs", "arms", "chest"];

fn with(proportions: &[(&str, f64)]) -> Shape {
    Shape { proportions: proportions.iter().map(|(name, share)| ((*name).into(), *share)).collect(), ..Shape::default() }
}

fn shaped(shape: &Shape) -> Shaped {
    BODY.shape(shape).expect("a body")
}

fn face(face: usize) -> Shape {
    Shape { face: face as f64, ..Shape::default() }
}

/// Every proportion at one end, in all 128 ways.
fn corners() -> impl Iterator<Item = Vec<(&'static str, f64)>> {
    (0..128).map(|bits| NAMES.iter().enumerate().map(|(at, name)| (*name, if bits >> at & 1 == 0 { -1.0 } else { 1.0 })).collect())
}

/// From the sole to the top of the head.
fn height(body: &Shaped) -> f64 {
    let (low, high) = body.verts.iter().fold((f64::MAX, f64::MIN), |(low, high), v| (low.min(v.z), high.max(v.z)));
    high - low
}

/// Litres of a closed surface.
fn litres(verts: &[Vec3]) -> f64 {
    let six: f64 = BODY.quads().iter().map(|quad| quad.map(|v| verts[v as usize])).map(|[a, b, c, d]| a.dot(b.cross(c)) + a.dot(c.cross(d))).sum();
    six / 6.0 * 1000.0
}

/// How far around the trunk is between the hips and the chest, in metres: around its hull at the narrowest level.
fn girth(verts: &[Vec3], low: f64, high: f64) -> Vec<f64> {
    let trunk = |v: &Vec3| v.x.abs() < 0.32;
    let at = |z: f64| {
        let level: Vec<Vec3> = verts.iter().copied().filter(|v| (v.z - z).abs() < 0.012 && trunk(v)).collect();
        // The width of a shape from all sides gives the way around it.
        let widths = (0..180).map(|degrees| {
            let (sin, cos) = f64::from(degrees).to_radians().sin_cos();
            let (least, most) = level.iter().map(|v| v.x * cos + v.y * sin).fold((f64::MAX, f64::MIN), |(least, most), at| (least.min(at), most.max(at)));
            most - least
        });
        widths.sum::<f64>() * std::f64::consts::PI / 180.0
    };
    (0..12).map(|step| at(low + (high - low) * f64::from(step) / 11.0)).collect()
}

fn joint(shaped: &Shaped, name: &str) -> Vec3 {
    shaped.joints[BODY.joints().iter().position(|joint| joint.name == name).expect("a joint")]
}

/// How far the front of the chest is before what is over and under it, beside the middle.
fn bust(shaped: &Shaped) -> f64 {
    let level = joint(shaped, "spine_3").z + 0.05;
    let front = |z: f64| shaped.verts.iter().filter(|p| (p.x - 0.09).abs() < 0.03 && (p.z - z).abs() < 0.02).map(|p| -p.y).fold(f64::MIN, f64::max);
    front(level) - (front(level + 0.1) + front(level - 0.09)) / 2.0
}

/// What a tailor and a doctor would write down, in the order of `NAMES`.
fn measured(shaped: &Shaped) -> [f64; 7] {
    let (hips, waist, chest) = (joint(shaped, "left_leg").z, joint(shaped, "spine_1").z, joint(shaped, "spine_3").z);
    [
        litres(&shaped.verts) / 100.0,
        2.0 * joint(shaped, "left_arm").x,
        girth(&shaped.verts, waist, chest).into_iter().fold(f64::MAX, f64::min),
        girth(&shaped.verts, hips - 0.03, waist).into_iter().fold(0.0, f64::max),
        hips,
        (joint(shaped, "left_elbow") - joint(shaped, "left_arm")).len() + (joint(shaped, "left_hand") - joint(shaped, "left_elbow")).len(),
        bust(shaped),
    ]
}

/// Numbers of the answers from before bodies could differ, by the byte where they start: some vertices, and for the walk
/// also where the body is and how it turns. Sines differ in their last bit from one system to the next, so a native build
/// is only this close. `tests/npm_person.mjs` compares every byte in the module that people use.
#[test]
fn somebody_without_new_numbers_is_the_same_as_before() {
    const CLOSE: f64 = 1e-6;
    type Known<'a> = (&'a str, usize, &'a [(usize, f64)]);
    let known: [Known; 4] = [
        (
            "height=1.7;pose=stand",
            1_053_534,
            &[
                (6081, 0.1650903), (6085, 0.0583504), (6089, 1.2043959), (144081, 0.0195820), (144085, -0.1346771), (144089, 1.5649298),
                (288081, -0.2415429), (288085, -0.0754095), (288089, 0.7514038), (432081, -0.0265349), (432085, -0.0778257), (432089, 1.5369651),
            ],
        ),
        (
            "height=1.85;pose=sit;frown=0.6",
            1_053_534,
            &[
                (6081, 0.1779759), (6085, 0.0142532), (6089, 0.9215261), (144081, 0.0201904), (144085, -0.1409094), (144089, 1.3246183),
                (288081, -0.1722205), (288085, -0.4015959), (288089, 0.6213881), (432081, -0.0276808), (432085, -0.0817993), (432089, 1.2968372),
            ],
        ),
        (
            "height=1.6;pose=stand;left_hand=0.3 -0.4 1.1",
            1_053_534,
            &[
                (6081, 0.2239788), (6085, -0.0305138), (6089, 1.1444380), (144081, 0.0189973), (144085, -0.1302718), (144089, 1.4694315),
                (288081, -0.2254044), (288085, -0.0720804), (288089, 0.7046866), (432081, -0.0257426), (432085, -0.0751080), (432089, 1.4422623),
            ],
        ),
        (
            "height=1.7;pose=stand;moves=walk 1 -1,wave 1",
            1_530_189,
            &[
                (6081, 0.1653591), (6085, 0.0582594), (6089, 1.2077613), (144081, 0.0195820), (144085, -0.1346771), (144089, 1.5633367),
                (288081, -0.2418117), (288085, -0.0755004), (288089, 0.7547693), (432081, -0.0265349), (432085, -0.0778257), (432089, 1.5353720),
                (1392729, 0.1617223), (1392733, -0.1092402), (1392737, 0.8765767), (1392741, 0.0042613), (1392757, 0.0059531), (1393381, -0.0274523),
                (1393385, 0.1028002), (1393709, 0.0080441), (1438549, 0.7136036), (1438553, -0.7211835), (1438557, 0.8909215), (1438561, 0.0071697),
                (1438577, 0.0062406), (1439201, -0.0274523), (1439205, 0.1028002), (1439529, -0.0059318), (1528609, 1.0088732), (1528613, -1.0088732),
                (1528617, 0.8983247), (1528621, 0.0000000), (1528637, 0.0000000), (1529261, -0.0274523), (1529265, 0.1028002), (1529589, -0.0025892),
            ],
        ),
    ];
    for (asked, size, numbers) in known {
        let answer = BODY.answer(asked);
        // Since these were taken, the places of six parts come before the vertices of someone who stands still.
        let places = if asked.contains("moves") { 0 } else { 148 };
        assert_eq!(answer.len(), size + places, "{asked}");
        for (at, before) in numbers {
            let now = f64::from(f32::from_le_bytes(answer[at + places..at + places + 4].try_into().expect("four bytes")));
            assert!((now - before).abs() < CLOSE, "{asked}: {now} and not {before} at {at}");
        }
    }
}

#[test]
fn each_proportion_changes_its_own_measure_and_not_the_height() {
    let middle = measured(&shaped(&Shape::default()));
    for (at, name) in NAMES.into_iter().enumerate() {
        let [less, more] = [-1.0, 1.0].map(|share| shaped(&with(&[(name, share)])));
        let (less, more, tall) = (measured(&less), measured(&more), [&less, &more].map(height));
        let change = |of: usize| (more[of] - less[of]) / middle[of];
        println!("{name}: {:?}", std::array::from_fn::<_, 7, _>(|of| (change(of) * 100.0).round()));
        assert!(less[at] < middle[at] && middle[at] < more[at], "{name}: {} {} {}", less[at], middle[at], more[at]);
        assert!(change(at) > 0.06, "{name} changes by {:.3}", change(at));
        assert!(tall.iter().all(|tall| (tall - 1.7).abs() < 3e-3), "{name}: from {tall:?} m");
        // What a body weighs goes with all the others, and a heavier body is wider everywhere.
        for other in (1..7).filter(|other| *other != at && name != "build") {
            assert!(change(other).abs() < if other == 6 { 0.25 } else { 0.03 }, "{name} also changes {} by {:.3}", NAMES[other], change(other));
        }
    }
}

#[test]
fn every_mix_is_a_body_of_an_adult() {
    for height in [Shape::SHORTEST, 1.7, Shape::TALLEST] {
        for corner in corners() {
            let body = shaped(&Shape { height, ..with(&corner) });
            assert!((self::height(&body) - height).abs() < 3e-3, "{corner:?} at {height}: {} m", self::height(&body));
            let [volume, shoulders, waist, hips, legs, arms, _] = measured(&body);
            // Kilograms for each square metre of height: water is close enough to a body.
            let heavy = volume * 100.0 / (height * height);
            assert!((15.0..45.0).contains(&heavy), "{corner:?} at {height}: {heavy:.1} kg/m2");
            let part = [shoulders, waist, hips, legs, arms].map(|part| part / height);
            for ((part, name), range) in part.into_iter().zip(&NAMES[1..]).zip([0.16..0.26, 0.29..0.82, 0.45..0.82, 0.46..0.56, 0.26..0.34]) {
                assert!(range.contains(&part), "{corner:?} at {height}: {name} is {part:.3} of the height");
            }
        }
    }
}

#[test]
fn no_two_faces_are_alike() {
    let seen: Vec<usize> = {
        let middle = shaped(&Shape::default());
        let (eyes, chin) = (joint(&middle, "left_eye"), joint(&middle, "head").z - 0.08);
        (0..middle.verts.len()).filter(|at| middle.verts[*at].y < eyes.y + 0.03 && middle.verts[*at].z > chin).collect()
    };
    assert!(seen.len() > 2000);
    let faces: Vec<Shaped> = (0..=BODY.faces()).map(|at| shaped(&face(at))).collect();
    assert!(faces.len() > 15);
    let mut least = f64::MAX;
    for (at, one) in faces.iter().enumerate() {
        assert!((height(one) - 1.7).abs() < 0.008, "face {at} makes a person of {} m", height(one));
        for (other, two) in faces.iter().enumerate().take(at) {
            let mean = (seen.iter().map(|v| (one.verts[*v] - two.verts[*v]).dot(one.verts[*v] - two.verts[*v])).sum::<f64>() / seen.len() as f64).sqrt();
            least = least.min(mean);
            assert!(mean > 1.2e-3, "faces {at} and {other} are {:.2} mm from each other", mean * 1e3);
        }
    }
    println!("the nearest two are {:.2} mm from each other", least * 1e3);
}

#[test]
fn a_face_stays_on_the_head_and_a_proportion_goes_with_it() {
    let (middle, other) = (shaped(&Shape::default()), shaped(&face(3)));
    let far = |at: usize| (middle.verts[at] - other.verts[at]).len();
    let neck = joint(&middle, "neck").z;
    assert!((0..middle.verts.len()).filter(|at| middle.verts[*at].z < neck - 0.05).all(|at| far(at) < 1e-3));
    // Together they are the sum of both.
    let (heavy, both) = (shaped(&with(&[("build", 1.0)])), shaped(&Shape { face: 3.0, ..with(&[("build", 1.0)]) }));
    assert!((0..middle.verts.len()).all(|at| (both.verts[at] - heavy.verts[at] - other.verts[at] + middle.verts[at]).len() < 1e-9));
}

/// The region of each face, by its name.
fn regions(asked: &str) -> Vec<String> {
    let answer = BODY.answer(asked);
    let count = |at: usize| u32::from_le_bytes(answer[at..at + 4].try_into().expect("a count")) as usize;
    let (faces, mut at) = (count(12), 20);
    let names: Vec<_> = (0..count(16)).map(|_| {
        let from = at + 1;
        at = from + usize::from(answer[at]);
        String::from_utf8_lossy(&answer[from..at]).into_owned()
    }).collect();
    answer[answer.len() - faces..].iter().map(|region| names[usize::from(*region)].clone()).collect()
}

#[test]
fn each_haircut_is_hair_and_brows_on_the_same_head() {
    let bare = shaped(&Shape::default());
    let without = regions("height=1.7;pose=stand");
    assert!(without.iter().all(|region| region != "hair" && region != "brows"));
    let (eyes, neck) = (joint(&bare, "left_eye"), joint(&bare, "neck"));
    let mut seen = Vec::new();
    for name in BODY.haircuts() {
        let grown = shaped(&Shape { haircut: Some(name.into()), ..Shape::default() });
        let with = regions(&format!("height=1.7;pose=stand;haircut={name}"));
        let of = |region: &str| (0..with.len()).filter(|quad| with[*quad] == region).collect::<Vec<_>>();
        let (hair, brows) = (of("hair"), of("brows"));
        assert!((0..with.len()).all(|quad| with[quad] == without[quad] || without[quad] == "skin"), "{name} takes more than skin");
        let corners = |quads: &[usize]| quads.iter().flat_map(|quad| BODY.quads()[*quad]).map(|v| (bare.verts[v as usize], grown.verts[v as usize])).collect::<Vec<_>>();
        assert!(brows.len() > 40, "{name}: {} faces", brows.len());
        for (skin, _) in corners(&brows) {
            assert!(skin.y < eyes.y + 0.02 && (0.012..0.034).contains(&(skin.z - eyes.z)) && (0.004..0.066).contains(&skin.x.abs()), "{name}: a brow at {skin:?}");
        }
        for (skin, _) in corners(&hair) {
            assert!(skin.z > neck.z, "{name}: hair on the back at {skin:?}");
            assert!(skin.z > eyes.z + 0.015 || skin.y > eyes.y + 0.03 || skin.x.abs() > 0.055, "{name}: hair before an eye at {skin:?}");
        }
        for (at, (was, is)) in bare.verts.iter().zip(&grown.verts).enumerate() {
            assert!((*was - *is).len() < 0.045, "{name}: vertex {at} goes {} m", (*was - *is).len());
        }
        assert!(bare.joints == grown.joints);
        let taller = height(&grown) - height(&bare);
        println!("{name}: {} faces, {:.1} mm on top", hair.len(), taller * 1e3);
        seen.push((name, hair.len(), taller));
    }
    let names: Vec<_> = seen.iter().map(|(name, ..)| *name).collect();
    assert_eq!(names, ["none", "close", "short", "full", "bob"]);
    assert!(seen[0].1 == 0 && seen[0].2.abs() < 1e-3, "only brows");
    assert!(seen[1..].iter().all(|(_, faces, _)| *faces > 1500));
    assert!(seen[1].2 < 0.007 && seen[2].2 > 0.02, "one is close to the head, and one stands up");
    assert!(seen[4].1 > seen[2].1 + 1000, "one covers the ears");
}

#[test]
fn a_wrong_number_or_name_says_what_is_right() {
    let why = |shape: Shape| BODY.shape(&shape).expect_err("not a person");
    assert!(why(with(&[("waist", 1.2)])).contains("'waist' goes from -1 to 1"));
    assert!(why(with(&[("build", f64::NAN)])).contains("'build' goes from -1 to 1"));
    let names = why(with(&[("weight", 0.5)]));
    assert!(NAMES.iter().all(|name| names.contains(name)), "{names}");
    for wrong in [-1.0, 1.5, BODY.faces() as f64 + 1.0, f64::NAN] {
        let said = why(Shape { face: wrong, ..Shape::default() });
        assert!(said.contains(&format!("from 0 to {}", BODY.faces())), "{said}");
    }
    let text = |asked: &str| String::from_utf8(BODY.answer(asked)).expect("a reason");
    assert!(text("height=1.7;pose=stand;haircut=wig").ends_with("There are none, close, short, full, bob"));
    assert!(text("height=1.7;pose=stand;face=99").contains("faces of a person"));
    assert!(text("height=1.7;pose=stand;hip_width=-2").contains("'hip_width' goes from -1 to 1"));
}

/// Bodies that are far from the middle in ways that a pose feels.
const FAR: [[f64; 7]; 5] = [
    [1.0, 0.0, 1.0, 1.0, 0.0, -1.0, 1.0],
    [1.0, -1.0, 1.0, 1.0, -1.0, 1.0, -1.0],
    [-1.0, -1.0, -1.0, -1.0, 1.0, -1.0, 1.0],
    [0.0, -1.0, -1.0, 1.0, 1.0, 0.0, -1.0],
    [0.4, 1.0, 0.0, -1.0, -1.0, 1.0, 0.5],
];

fn far(body: usize) -> Vec<(&'static str, f64)> {
    NAMES.into_iter().zip(FAR[body]).collect()
}

/// The vertices of an answer.
fn drawn(asked: &str) -> Vec<Vec3> {
    let answer = BODY.answer(asked);
    assert!(answer.starts_with(b"PERSON"), "{asked}: {}", String::from_utf8_lossy(&answer));
    let count = u32::from_le_bytes(answer[8..12].try_into().expect("a count")) as usize;
    let faces = u32::from_le_bytes(answer[12..16].try_into().expect("a count")) as usize;
    let from = answer.len() - 17 * faces - 12 * count;
    let number = |at: usize| f64::from(f32::from_le_bytes(answer[at..at + 4].try_into().expect("a number")));
    (0..count).map(|v| from + 12 * v).map(|at| Vec3::new(number(at), number(at + 4), number(at + 8))).collect()
}

/// How deep the skin of the left forearm and hand is in the rest of the body, in metres: the way out, straight
/// to the side of the person, to the front or up, whichever is shortest.
fn sunk(verts: &[Vec3], arm: &[usize], body: &[[u32; 4]]) -> f64 {
    // The line goes along the first number, and the two others are across it.
    let flat = |v: Vec3, way: usize| [[v.x, v.y, v.z], [-v.y, v.x, v.z], [v.z, v.x, v.y]][way];
    let cell = |across: f64| (across / 0.02).floor() as i32;
    // The faces that a line can meet, by where they are across it.
    let faces = [0, 1, 2].map(|way| {
        let mut cells: HashMap<[i32; 2], Vec<[[f64; 3]; 4]>> = HashMap::new();
        for quad in body {
            let corners = quad.map(|v| flat(verts[v as usize], way));
            let [from, to] = [f64::min, f64::max].map(|end| [1, 2].map(|at| cell(corners.iter().map(|corner| corner[at]).reduce(end).expect("a corner"))));
            for (a, b) in (from[0]..=to[0]).flat_map(|a| (from[1]..=to[1]).map(move |b| (a, b))) {
                cells.entry([a, b]).or_default().push(corners);
            }
        }
        cells
    });
    let out = |p: Vec3, way: usize| {
        let [u, a, b] = flat(p, way);
        let mut exits: Vec<f64> = Vec::new();
        for corners in faces[way].get(&[cell(a), cell(b)]).into_iter().flatten() {
            for [i, j, k] in [[0, 1, 2], [0, 2, 3]] {
                let side = |p: [f64; 3], q: [f64; 3]| (q[1] - p[1]) * (b - p[2]) - (q[2] - p[2]) * (a - p[1]);
                let shares = [side(corners[j], corners[k]), side(corners[k], corners[i]), side(corners[i], corners[j])];
                if shares.iter().all(|share| *share > 0.0) || shares.iter().all(|share| *share < 0.0) {
                    let at = (shares[0] * corners[i][0] + shares[1] * corners[j][0] + shares[2] * corners[k][0]) / shares.iter().sum::<f64>();
                    exits.extend(Some(at - u).filter(|way| *way > 0.0));
                }
            }
        }
        if exits.len() % 2 == 0 { 0.0 } else { exits.into_iter().fold(f64::MAX, f64::min) }
    };
    arm.iter().map(|v| [0, 1, 2].map(|way| out(verts[*v], way)).into_iter().fold(f64::MAX, f64::min)).fold(0.0, f64::max)
}

/// The vertices of the left forearm and hand, and the faces of the trunk and the legs.
fn arm_and_body() -> (Vec<usize>, Vec<[u32; 4]>) {
    // As drawn, the arms are away from everything else.
    let drawn_first = shaped(&Shape::default());
    let (elbow, chest) = (joint(&drawn_first, "left_elbow"), joint(&drawn_first, "spine_3"));
    let along = (joint(&drawn_first, "left_hand") - elbow).normalized();
    let arm: Vec<usize> = (0..drawn_first.verts.len()).filter(|v| drawn_first.verts[*v].x > 0.2 && (drawn_first.verts[*v] - elbow).dot(along) > 0.0 && drawn_first.verts[*v].z > 0.6).step_by(23).collect();
    let trunk = |v: Vec3| v.z < chest.z + 0.05 && v.x.abs() < 0.22;
    let body: Vec<[u32; 4]> = BODY.quads().iter().copied().filter(|quad| quad.iter().all(|v| trunk(drawn_first.verts[*v as usize]))).collect();
    assert!(arm.len() > 80 && body.len() > 5000, "{} {}", arm.len(), body.len());
    (arm, body)
}

#[test]
fn arms_stay_out_of_a_wider_body_in_every_pose() {
    let (arm, body) = arm_and_body();
    let poses: Vec<&str> = alchemesh_person::Pose::names().collect();
    std::thread::scope(|scope| {
        let checks: Vec<_> = poses.iter().map(|pose| {
            let (arm, body) = (&arm, &body);
            scope.spawn(move || {
                let asked = |shares: &[(&str, f64)]| format!("height=1.7;pose={pose}{}", shares.iter().map(|(name, share)| format!(";{name}={share}")).collect::<String>());
                let middle = sunk(&drawn(&asked(&[])), arm, body);
                (0..FAR.len()).map(|at| (format!("{pose} {at}"), middle, sunk(&drawn(&asked(&far(at))), arm, body))).collect::<Vec<_>>()
            })
        }).collect();
        let all: Vec<_> = checks.into_iter().flat_map(|check| check.join().expect("a pose")).collect();
        for (name, middle, deep) in &all {
            println!("{name}: {:.1} mm, and {:.1} mm in the middle body", deep * 1e3, middle * 1e3);
        }
        let bad: Vec<_> = all.iter().filter(|(_, _, deep)| *deep > 0.007).map(|(name, ..)| name).collect();
        assert!(bad.is_empty(), "{bad:?}");
    });
}

#[test]
fn arms_stay_out_of_every_body_in_a_conversation() {
    let (left, body) = arm_and_body();
    let first = shaped(&Shape::default()).verts;
    let across = |v: usize| Vec3::new(-first[v].x, first[v].y, first[v].z);
    let on_right = |v: usize| (0..first.len()).min_by(|a, b| (first[*a] - across(v)).len().total_cmp(&(first[*b] - across(v)).len()));
    let right: Vec<usize> = left.iter().filter_map(|v| on_right(*v)).collect();
    std::thread::scope(|scope| {
        for shares in std::iter::once(Vec::new()).chain((0..FAR.len()).map(far)) {
            for (name, first) in [("stand", None), ("sit", Some(Move::Pose("sit", 0.1)))] {
                let (arms, body, shares) = ([&left, &right], &body, shares.clone());
                scope.spawn(move || {
                    let shaped = shaped(&with(&shares));
                    let moves: Vec<Move> = first.into_iter().chain([Move::Talk(4.0), Move::Listen(1.0)]).collect();
                    let play = BODY.play(&shaped, &moves);
                    let from = play.len() - (5.0 * Body::MOMENTS) as usize;
                    let deep = play[from..].iter().map(|pose| {
                        let verts = BODY.bend(&shaped, &BODY.motions(&shaped, pose));
                        arms.map(|arm| sunk(&verts, arm, body)).into_iter().fold(0.0, f64::max)
                    });
                    let deep = deep.fold(0.0, f64::max);
                    println!("conversation, {name} {shares:?}: {:.1} mm", deep * 1e3);
                    assert!(deep < 0.007, "{name} {shares:?}: an arm is {deep:.4} m in the body");
                });
            }
        }
    });
}

#[test]
fn an_arm_stays_out_of_every_body_on_its_way_to_a_point_and_back() {
    let (arm, body) = arm_and_body();
    std::thread::scope(|scope| {
        for shares in std::iter::once(Vec::new()).chain((0..FAR.len()).map(far)) {
            for (name, first, behind) in [("stand", None, 0.0), ("sit", Some(Move::Pose("sit", 0.1)), 0.25)] {
                let (arm, body, shares) = (&arm, &body, shares.clone());
                scope.spawn(move || {
                    let shaped = shaped(&with(&shares));
                    // High before them, at the side, on a table, before the belly and out of reach.
                    for point in [[0.2, -0.5, 1.35], [0.6, 0.0, 1.1], [0.3, -0.45, 0.95], [0.12, -0.45, 1.05], [0.2, -1.5, 1.2]] {
                        let to = Move::Reach([point[0], point[1] + behind, point[2] - behind]);
                        let moves: Vec<Move> = first.into_iter().chain([to, Move::Stop(0.1), Move::Pose("cheer", 0.1)]).collect();
                        let play = BODY.play(&shaped, &moves);
                        let before = BODY.play(&shaped, &first.into_iter().collect::<Vec<_>>()).len().saturating_sub(1);
                        // Every third moment of the way there and of the way back, before the arms of the other pose are up.
                        let deep = play[before..(before + 40).min(play.len())].iter().step_by(3).map(|pose| sunk(&BODY.bend(&shaped, &BODY.motions(&shaped, pose)), arm, body));
                        let deep = deep.fold(0.0, f64::max);
                        // An elbow rests on the widest belly, as it does in `left_hand=` at the same point.
                        let there = BODY.play(&shaped, &moves[..moves.len() - 1]);
                        let rests = sunk(&BODY.bend(&shaped, &BODY.motions(&shaped, &there[there.len() - 1])), arm, body);
                        println!("{name} {shares:?} {point:?}: {:.1} mm, and {:.1} at the point", deep * 1e3, rests * 1e3);
                        assert!(rests < 0.022 && deep < f64::max(0.01, rests + 0.001), "{name} {shares:?} {point:?}: the arm is {deep:.4} m in the body, and {rests:.4} at the point");
                    }
                });
            }
        }
    });
}

#[test]
fn hands_of_a_wider_body_rest_on_the_thighs() {
    let first = shaped(&Shape::default()).verts;
    let cloth: std::collections::BTreeSet<u32> = BODY.quads().iter().enumerate().filter(|(quad, _)| BODY.region(*quad) == "trousers").flat_map(|(_, quad)| *quad).collect();
    let wrist = joint(&shaped(&Shape::default()), "left_hand");
    std::thread::scope(|scope| {
        for shares in [&[][..], &far(0), &far(1), &far(2), &far(3), &far(4), &[("build", 1.0)], &[("build", 1.0), ("waist", 1.0)], &[("arms", -1.0)]] {
            let (first, cloth) = (&first, &cloth);
            let asked = format!("height=1.7;pose=sit{}", shares.iter().map(|(name, share)| format!(";{name}={share}")).collect::<String>());
            scope.spawn(move || {
                let verts = drawn(&asked);
                for side in [1.0, -1.0] {
                    let hand = (0..first.len()).filter(|v| first[*v].x * side > wrist.x + 0.02).step_by(5);
                    let gap = hand.map(|v| cloth.iter().map(|on| (verts[*on as usize] - verts[v]).len()).fold(f64::MAX, f64::min)).fold(f64::MAX, f64::min);
                    println!("{asked}: {:.1} mm on side {side}", gap * 1e3);
                    assert!(gap < 0.012, "{asked}: a hand is {gap:.3} m over the thigh");
                }
            });
        }
    });
}

#[test]
fn a_hand_with_a_point_goes_there_in_a_wide_and_in_a_thin_body() {
    let rest = shaped(&Shape::default());
    // The skin all around the middle of the palm.
    let palm = (joint(&rest, "left_hand") + joint(&rest, "left_hand_middle_1")) * 0.5;
    let around: Vec<usize> = (0..rest.verts.len()).filter(|v| (rest.verts[*v] - palm).len() < 0.03).collect();
    assert!(around.len() > 30, "{}", around.len());
    let goal = Vec3::new(0.25, -0.35, 0.95);
    for pose in ["stand", "sit", "think"] {
        for shares in ["", ";build=1;waist=1;hip_width=1;chest=1", ";build=-1;waist=-1;hip_width=-1;chest=-1;shoulders=-1"] {
            let asked = format!("height=1.7;pose={pose}{shares};left_hand={} {} {}", goal.x, goal.y, goal.z);
            let verts = drawn(&asked);
            let hand = around.iter().fold(Vec3::ZERO, |sum, v| sum + verts[*v]) * (1.0 / around.len() as f64);
            println!("{asked}: {:.1} mm", (hand - goal).len() * 1e3);
            assert!((hand - goal).len() < 0.015, "{asked}: the palm is {:.3} m from its point", (hand - goal).len());
        }
    }
}

#[test]
fn the_chin_stays_out_of_the_chest_and_the_shoulders_wherever_someone_looks() {
    let drawn_first = shaped(&Shape::default());
    let (head, neck) = (joint(&drawn_first, "head"), joint(&drawn_first, "neck"));
    let at = |v: usize| drawn_first.verts[v];
    // The jaw from ear to ear, and all that is under the neck but the arms.
    let jaw: Vec<usize> = (0..drawn_first.verts.len()).filter(|v| (head.z - 0.04..head.z + 0.03).contains(&at(*v).z) && at(*v).y < head.y - 0.03).step_by(7).collect();
    let trunk: Vec<[u32; 4]> = BODY.quads().iter().copied().filter(|quad| quad.iter().all(|v| at(*v as usize).z < neck.z + 0.02 && at(*v as usize).z > 1.0)).collect();
    assert!(jaw.len() > 80 && trunk.len() > 2000, "{} {}", jaw.len(), trunk.len());
    let ways: Vec<(f64, f64)> = [0.0, 30.0, 60.0, 90.0, 99.0].into_iter().flat_map(|aside| [0.0, 45.0, 60.0, 75.0].map(|down| (aside, down))).collect();
    std::thread::scope(|scope| {
        for body in 0..=FAR.len() {
            let (jaw, trunk, ways) = (&jaw, &trunk, &ways);
            scope.spawn(move || {
                let proportions = if body == 0 { Vec::new() } else { far(body - 1).iter().map(|(name, share)| (name.to_string(), *share)).collect() };
                let shaped = shaped(&Shape { proportions, ..Shape::default() });
                let eye = joint(&shaped, "head").z + 0.09;
                for (aside, down) in ways {
                    let (sin, cos) = f64::to_radians(*aside).sin_cos();
                    let point = [2.0 * sin, -2.0 * cos, eye - 2.0 * f64::to_radians(*down).tan()];
                    let play = BODY.play(&shaped, &[Move::Look(point)]);
                    let verts = BODY.bend(&shaped, &BODY.motions(&shaped, &play[play.len() - 1]));
                    let deep = sunk(&verts, jaw, trunk);
                    println!("body {body}, {aside} aside, {down} down: {:.1} mm", deep * 1e3);
                    assert!(deep < 0.005, "body {body}, {aside} aside, {down} down: the chin is {deep:.4} m in the body");
                }
            });
        }
    });
}
