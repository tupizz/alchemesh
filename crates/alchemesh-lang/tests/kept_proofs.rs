//! A solid that was proved free of overlaps keeps the proof when it is moved, turned, resized or painted.
//! The check from zero is the judge: what it refuses, a kept proof must not let through.

use alchemesh_core::boolean::{check_overlapping_components, check_self_intersections, OverlapCheck, SELF_INTERSECTION_BUDGET};
use alchemesh_core::{PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};

/// The same corners and faces with nothing known about them.
fn unknown(mesh: &PolyMesh) -> PolyMesh {
    let mut copy = PolyMesh::new();
    mesh.verts.iter().for_each(|&corner| {
        copy.add_vert(corner);
    });
    mesh.faces.iter().for_each(|face| {
        copy.add_face(face.verts.to_vec(), 0, None);
    });
    copy
}

fn is_clear_from_zero(mesh: &PolyMesh) -> bool {
    let mesh = unknown(mesh);
    check_overlapping_components(&mesh) == OverlapCheck::Clear
        && check_self_intersections(&mesh, SELF_INTERSECTION_BUDGET) == OverlapCheck::Clear
}

const PLACES: [&str; 7] = [
    "rot(0, 0, 45)",
    "rot(0, 0, 30)",
    "rot(17, 31, 77)",
    "move(700, 300, 0)",
    "scale(0.37)",
    "scale(1000) | rot(5, 0, 1)",
    "move(300, 0, 0) | rot(0, 0, 90) | move(0, 900, 0)",
];

#[test]
fn a_thin_gap_is_never_accepted_after_a_step_when_the_check_from_zero_refuses_it() {
    let mut wrong = Vec::new();
    for gap in [1e-12, 1e-11, 1e-10, 1e-9, 1e-8, 5e-8, 1e-7, 2e-7, 5e-7, 1e-6, 1e-5, 1e-4] {
        let far = 1.0 + gap;
        let shapes = [
            ("two shells", format!("p = box(1, 1, 1) | array(2, step=({far:.15}, 0, 0))")),
            ("two folds", format!("p = extrude2d([(0,0),({x:.15},0),({x:.15},1),({far:.15},1),({far:.15},0.2),(1,0.2),(1,1),(0,1)], 0, 1)", x = 2.0 + gap)),
        ];
        for (shape, script) in shapes {
            for place in PLACES {
                let mut scene = Scene::new();
                scene.strict_manifold = true;
                if eval_script(&mut scene, Dialect::Pipe, &script).is_err() {
                    continue;
                }
                let accepted = eval_script(&mut scene, Dialect::Pipe, &format!("p = p | {place}")).is_ok();
                if accepted && !is_clear_from_zero(scene.get_part("p").expect("the part was made")) {
                    wrong.push(format!("{shape}, gap {gap:e}, {place}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} accepted that a check from zero refuses:\n{}", wrong.len(), wrong.join("\n"));
}

/// Runs a script and says why it was refused, when it was.
fn refusal(script: &str) -> Option<String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(&mut scene, Dialect::Pipe, script).err()
}

/// Two dense shells with a gap that passes along the axes and closes when they are turned.
const DENSE: &str = "_a = box(1, 1, 1) | subsurf(4, crease=true)\np = merge([_a, _a | move(1.00000001, 0, 0)])\n";

#[test]
fn a_dense_solid_with_a_thin_gap_is_refused_after_any_way_to_paint_and_turn_it() {
    assert_eq!(refusal(DENSE), None, "the solid itself passes");
    let ways = [
        "q = p | rot(0, 0, 45)",
        "q = p | color(1, 0, 0) | rot(0, 0, 45)",
        "q = p | mat(\"red\", color=(1, 0, 0)) | smooth(30) | flat() | rot(0, 0, 45)",
        "q = p | color(1, 0, 0, faces=\"top\") | rot(0, 0, 45)",
        "q = p | rot(0, 0, 15) | rot(0, 0, 30)",
        "q = p | scale(20) | move(3, 0, 0) | rot(0, 0, 45)",
        "def turned(a) = a | rot(0, 0, 45)\nq = turned(p)",
        "def painted(a) = a | color(1, 0, 0)\nq = painted(p) | rot(0, 0, 45)",
        "all = [p | color(1, 0, 0), p]\nq = all[0] | rot(0, 0, 45)",
        "q = rot(p, 0, 0, 45)",
        "all = [p | rot(0, 0, 45 * i) for i in range(2)]\nq = all[1]",
    ];
    let answers = ways.map(|way| (way, refusal(&format!("{DENSE}{way}"))));
    let others: Vec<_> = answers.iter().filter(|(_, why)| !why.as_ref().is_some_and(|why| why.contains("overlap"))).collect();
    assert!(others.is_empty(), "not refused for an overlap: {others:#?}");
}

#[test]
fn a_boolean_after_the_paint_is_checked_again() {
    let crossing = "a = sphere(1, segs=48) | color(1, 0, 0) | move(1, 0, 0)\nb = merge([a, a | move(0.5, 0, 0)])";
    let why = refusal(crossing).expect("the copies cross");
    assert!(why.contains("overlap"), "{why}");
}

/// Small steps of a generator that a seed starts, so a failure can be repeated.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: u64) -> u64 {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % limit
    }

    fn between(&mut self, low: f64, high: f64) -> f64 {
        low + (high - low) * self.below(1 << 30) as f64 / f64::from(1 << 30)
    }
}

#[test]
fn no_chain_of_random_places_is_accepted_when_the_check_from_zero_refuses_it() {
    let (mut accepted, mut refused) = (0, 0);
    for seed in 0..120 {
        let mut random = Random(seed);
        let gap = 10f64.powf(random.between(-12.0, -3.0));
        let far = 1.0 + gap;
        let pair = |solid: &str| format!("_a = {solid}\np = merge([_a, _a | move({far:.15}, 0, 0)])");
        let shape = match random.below(9) {
            0 | 1 => pair("box(1, 1, 1)"),
            2 | 3 => pair("box(1, 1, 1) | rot(0, 0, 90)"),
            4 | 5 => format!("p = extrude2d([(0,0),({x:.15},0),({x:.15},1),({far:.15},1),({far:.15},0.2),(1,0.2),(1,1),(0,1)], 0, 1)", x = 2.0 + gap),
            6 | 7 => format!("p = merge([box(4, 4, 4) | cut(box(2, 2, 2)), box({side:.15}, 1, 1)])", side = 2.0 - gap),
            _ => pair("box(1, 1, 1) | subsurf(4, crease=true)"),
        };
        // The part is proved first, so the steps after it have a proof to keep.
        let why = refusal(&shape);
        assert!(why.as_ref().is_none_or(|why| why.contains("overlap") || why.contains("intersect")), "seed {seed}: {why:?}\n{shape}");
        let mut script = format!("{shape}\nq = p");
        for _ in 0..=random.below(4) {
            let (a, b, c) = (random.between(-180.0, 180.0), random.between(-180.0, 180.0), random.between(-900.0, 900.0));
            script += &match random.below(4) {
                0 => format!(" | rot({a}, {b}, {c})"),
                1 => format!(" | move({c}, {a}, {b})"),
                2 => format!(" | scale({})", 1.0 + c.abs()),
                _ => " | color(1, 0, 0)".to_string(),
            };
        }
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let is_accepted = eval_script(&mut scene, Dialect::Pipe, &script).is_ok();
        assert!(
            !is_accepted || is_clear_from_zero(scene.get_part("q").expect("the part was made")),
            "seed {seed}: accepted, and the check from zero refuses it\n{script}"
        );
        *if is_accepted { &mut accepted } else { &mut refused } += 1;
    }
    assert!(accepted > 15 && refused > 15, "the gaps are on both sides of the limit: {accepted} accepted, {refused} refused");
}
