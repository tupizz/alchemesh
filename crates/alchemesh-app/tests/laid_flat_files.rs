//! A file for a 3D printer with every part on its best side, side by side.
//!
//! Each file is read again, and the sizes and places come from the triangles in it. What is expected comes from the
//! measures in the script and from how a person would put the thing on a table.

use alchemesh_app::{export_without, laid_flat, larger_than_bed};
use alchemesh_core::convert::load_scene_from_bytes;
use alchemesh_core::math::Vec3;
use alchemesh_core::{ConvertOptions, Format, PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;

const GAP: f64 = 5.0;
const NEAR: f64 = 1e-3;

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).expect("the script works");
    scene
}

fn read(bytes: &[u8]) -> BTreeMap<String, PolyMesh> {
    let format = Format::from_path(std::path::Path::new("a.3mf")).expect("3MF");
    let read = load_scene_from_bytes(bytes, format, &ConvertOptions::default()).expect("a 3MF that opens").scene;
    let parts = read.placed_nodes().map(|node| (node.name.to_string(), node.world_mesh().into_owned())).collect();
    parts
}

fn written(scene: &Scene, without: &[&str]) -> BTreeMap<String, PolyMesh> {
    let without: Vec<String> = without.iter().map(ToString::to_string).collect();
    read(&laid_flat(scene, &without).and_then(|laid| laid.export_scene_bytes("3mf")).expect("a 3MF"))
}

/// The parts in the file of this script, by name.
fn flat(script: &str) -> BTreeMap<String, PolyMesh> {
    written(&scene(script), &[])
}

/// What the person reads.
fn told_of(scene: &Scene, without: &[&str]) -> Option<String> {
    let without: Vec<String> = without.iter().map(ToString::to_string).collect();
    laid_flat(scene, &without).and_then(|laid| larger_than_bed(&laid, &[])).expect("a scene")
}

fn size(mesh: &PolyMesh) -> [f64; 3] {
    mesh.aabb().size().to_array()
}

fn assert_size(mesh: &PolyMesh, expected: [f64; 3], what: &str) {
    let found = size(mesh);
    assert!(found.iter().zip(expected).all(|(found, expected)| (found - expected).abs() < 0.02), "{what}: {found:?} is not {expected:?}");
}

/// Every part touches the bed, and no two are nearer than the gap.
fn assert_ready(parts: &BTreeMap<String, PolyMesh>, gap: f64, what: &str) {
    let boxes: Vec<_> = parts.iter().map(|(name, mesh)| (name, mesh.aabb())).collect();
    for (at, (name, one)) in boxes.iter().enumerate() {
        assert!(one.min.z.abs() < NEAR, "{what}: {name} is at {} and not on the bed", one.min.z);
        for (other, two) in &boxes[at + 1..] {
            let apart = [one.min.x - two.max.x, two.min.x - one.max.x, one.min.y - two.max.y, two.min.y - one.max.y].into_iter().fold(f64::MIN, f64::max);
            assert!(apart > gap - NEAR, "{what}: {name} and {other} are {apart} apart");
        }
    }
}

const SIGN: &str = r#"
board = box(180, 90, 4) | color(0.12, 0.2, 0.36)
frame = box(188, 98, 3) | cut(box(180.4, 90.4, 9)) | color(0.93, 0.72, 0.2)
m1 = text3d("M", 22, 3, at=(-60, 17, 2)) | color(0.95, 0.95, 0.92)
a1 = text3d("A", 22, 3, at=(-36, 17, 2)) | color(0.89, 0.29, 0.24)
r1 = text3d("R", 22, 3, at=(-12, 17, 2)) | color(0.95, 0.95, 0.92)
o1 = text3d("O", 22, 3, at=(12, 17, 2)) | color(0.2, 0.62, 0.5)
l1 = text3d("L", 22, 3, at=(36, 17, 2)) | color(0.95, 0.95, 0.92)
a2 = text3d("A", 22, 3, at=(60, 17, 2)) | color(0.89, 0.29, 0.24)
v2 = text3d("V", 22, 3, at=(-48, -17, 2)) | color(0.93, 0.72, 0.2)
e2 = text3d("E", 22, 3, at=(-24, -17, 2)) | color(0.95, 0.95, 0.92)
n2 = text3d("N", 22, 3, at=(0, -17, 2)) | color(0.2, 0.62, 0.5)
t2 = text3d("T", 22, 3, at=(24, -17, 2)) | color(0.95, 0.95, 0.92)
o2 = text3d("O", 22, 3, at=(48, -17, 2)) | color(0.89, 0.29, 0.24)
sun = cyl(7, 3, at=(76, 20, 3.5)) | color(0.93, 0.72, 0.2)
wave_1 = torus(8, 1.5, at=(-76, -32, 2.5)) | color(0.35, 0.7, 0.86)
wave_2 = torus(4, 1.5, at=(-76, -32, 2.5)) | color(0.35, 0.7, 0.86)
"#;
const PINS: &str = r"
pin_1 = cyl(3, 4, at=(-80, 36, 3)) | color(0.35, 0.7, 0.86)
pin_2 = cyl(3, 4, at=(80, -36, 3)) | color(0.35, 0.7, 0.86)
pin_3 = cyl(3, 4, at=(80, 36, 3)) | color(0.35, 0.7, 0.86)
pin_4 = cyl(3, 4, at=(-60, -36, 3)) | color(0.35, 0.7, 0.86)
";

/// How high each part of the sign is when it lies.
fn assert_sign_lies(parts: &BTreeMap<String, PolyMesh>, what: &str) {
    for (name, mesh) in parts {
        let high = match name.as_str() {
            "board" | "pin_1" | "pin_2" | "pin_3" | "pin_4" => 4.0,
            _ => 3.0,
        };
        assert!((size(mesh)[2] - high).abs() < 0.02, "{what}: {name} is {} high and not {high}", size(mesh)[2]);
    }
}

#[test]
fn a_sign_of_20_parts_lies_on_the_bed_with_its_names_and_colors() {
    let script = format!("{SIGN}{PINS}");
    let parts = flat(&script);

    let as_it_stands = read(&export_without(&mut scene(&script), "3mf", &[]).expect("a 3MF"));
    assert_eq!(parts.len(), 20);
    assert_ready(&parts, GAP, "the sign");
    assert_sign_lies(&parts, "the sign");
    assert_size(&parts["board"], [180., 90., 4.], "board");
    for (name, mesh) in &as_it_stands {
        assert_eq!(parts[name].materials[0].color, mesh.materials[0].color, "{name}");
        assert!((parts[name].signed_volume() - mesh.signed_volume()).abs() < 0.05, "{name} has another shape");
    }
}

/// The sign as it hangs on a wall, seen from the front, and as it leans there.
#[test]
fn a_sign_that_stands_lies_down_too() {
    for turn in ["90, 0, 0", "75, 0, 0", "90, 0, 90", "90, 0, 30", "20, 35, 50"] {
        let script = format!("{SIGN}{PINS}").lines().map(|line| if line.is_empty() { String::new() } else { format!("{line} | rot({turn})\n") }).collect::<String>();
        let parts = flat(&script);

        assert_eq!(parts.len(), 20, "{turn}");
        assert_ready(&parts, GAP, turn);
        assert_sign_lies(&parts, turn);
        let [wide, deep, _] = size(&parts["board"]);
        assert!((wide.max(deep) - 180.).abs() < 0.02 && (wide.min(deep) - 90.).abs() < 0.02, "{turn}: the board takes {wide} x {deep}");
    }
}

/// The middle of what has this color.
fn middle_of(mesh: &PolyMesh, color: [f32; 3]) -> Vec3 {
    let (mut sum, mut area) = (Vec3::ZERO, 0.0);
    for (at, face) in mesh.faces.iter().enumerate() {
        let found = mesh.materials[face.mat_id as usize].color;
        if found.iter().zip(color).all(|(found, color)| (found - color).abs() < 0.01) {
            sum += mesh.face_centroid(at) * mesh.face_area(at);
            area += mesh.face_area(at);
        }
    }
    assert!(area > 0.0, "nothing has this color");
    sum / area
}

/// The face of the letter is red. A person who looks down on the bed sees it, and reads it.
#[test]
fn a_letter_lies_on_its_back_and_not_on_its_face() {
    let letter = "l = text3d(\"L\", 22, 3) | color(0, 0, 1) | mat(\"face\", color=(1, 0, 0), faces=top)";
    for (turn, reads) in [("0, 0, 0", true), ("180, 0, 0", false), ("90, 0, 0", true), ("90, 0, 90", true), ("90, 0, 180", true), ("90, 0, 30", true), ("60, 0, 0", true)] {
        let letter = &flat(&format!("{letter} | rot({turn})"))["l"];

        let face = middle_of(letter, [1., 0., 0.]);
        assert!((face.z - 3.).abs() < NEAR, "after {turn} the face is at {} and not on top", face.z);
        assert_size(letter, [15.586, 21.875, 3.], turn);
        // The foot of an L is at the bottom and its stem at the left.
        let middle = letter.aabb().center();
        assert!(!reads || (face.x < middle.x && face.y < middle.y), "after {turn} nobody reads the letter: {face:?} in {middle:?}");
    }
}

/// Every letter stands straight, and so does a board that somebody left askew.
#[test]
fn a_board_is_straightened_and_a_letter_is_not_put_askew() {
    alchemesh_app::made::invite();
    for font in ["", ", font=\"round\"", ", font=\"plain\""] {
        let letters: String = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".chars().map(|letter| format!("l_{letter} = text3d(\"{letter}\", 22, 3{font})\n")).collect();
        let parts = flat(&letters);
        for (name, as_it_is) in scene(&letters).placed_nodes().map(|node| (node.name.to_string(), size(node.mesh))) {
            assert_size(&parts[&name], as_it_is, &format!("{name}{font}"));
        }
    }
    let boards = flat("a = box(100, 50, 4) | rot(0, 0, 1)\nb = box(100, 50, 4) | bevel(vertical, 8) | rot(0, 0, -3)\nc = box(40, 40, 5) | cut(box(35, 35, 9, at=(5, 5, 0))) | rot(0, 0, 40)");
    assert_size(&boards["a"], [100., 50., 4.], "a");
    assert_size(&boards["b"], [100., 50., 4.], "b");
    assert_size(&boards["c"], [40., 40., 5.], "c");
}

/// Things that a person would put down without a thought, and how high they are then.
#[test]
fn each_thing_lies_as_a_person_would_put_it() {
    let things = [
        ("a table goes on its top", "box(100, 60, 4, at=(0, 0, 42)) | add(box(6, 6, 40, at=(40, 20, 20))) | add(box(6, 6, 40, at=(-40, 20, 20))) | add(box(6, 6, 40, at=(40, -20, 20))) | add(box(6, 6, 40, at=(-40, -20, 20)))", 44.),
        ("a cup stands on its bottom", "cyl(20, 40) | cut(cyl(17, 40, at=(0, 0, 3)))", 40.),
        ("a cup on its mouth turns over", "cyl(20, 40) | cut(cyl(17, 40, at=(0, 0, 3))) | rot(180, 0, 0)", 40.),
        ("a cone stands on its base", "cone(15, 0, 30) | rot(90, 0, 0)", 30.),
        ("a T of a beam lies on its side", "box(60, 12, 10, at=(0, 0, 45)) | add(box(10, 12, 41, at=(0, 0, 20)))", 12.),
        ("a nail stands on its head", "cyl(8, 2) | add(cyl(2, 20, at=(0, 0, 10)))", 21.),
        ("a long pin lies", "cyl(2, 60)", 4.),
        ("a short pin stands", "cyl(3, 4) | rot(0, 90, 0)", 4.),
        ("a ring lies", "torus(20, 3) | rot(90, 0, 0)", 6.),
        ("a post lies", "box(10, 10, 150)", 10.),
        ("an arch lies on its side", "box(60, 15, 30) | cut(cyl(20, 40, at=(0, 0, -15)) | rot(90, 0, 0)) | rot(0, 0, 40)", 15.),
        ("a bracket lies with nothing in the air", "box(40, 30, 4) | add(box(4, 30, 40, at=(-18, 0, 18)))", 40.),
        ("a half ball lies on its cut", "sphere(20) | cut(box(50, 50, 50, at=(0, 0, 25))) | rot(30, 0, 0)", 20.),
        ("a mushroom stands on its stem", "sphere(20) | cut(box(50, 50, 50, at=(0, 0, -25))) | add(cyl(6, 20, at=(0, 0, -9))) | rot(180, 0, 0)", 39.),
        ("a vase stands", "revolve([(0, 0), (25, 0), (35, 60), (25, 140), (22, 140), (32, 60), (22, 3), (0, 3)]) | rot(90, 0, 0)", 140.),
        ("a figure stands on its foot", "cyl(20, 4) | add(cyl(8, 60, at=(0, 0, 30))) | add(sphere(14, at=(0, 0, 66)))", 82.),
        ("a hook lies on its side", "box(50, 8, 50) | cut(box(34, 20, 34, at=(5, 0, 5))) | rot(0, 40, 0)", 8.),
        ("a pencil lies", "cyl(4, 100, 6) | add(cone(4, 1, 12, 6, at=(0, 0, 55)))", 6.9),
        ("an egg lies", "ellipsoid(10, 10, 16)", 20.),
        ("a hollow box stands on its bottom", "box(60, 40, 30) | cut(box(56, 36, 30, at=(0, 0, 2))) | rot(180, 0, 0)", 30.),
    ];
    let wrong: Vec<String> = things
        .iter()
        .filter_map(|(what, thing, high)| {
            let part = &flat(&format!("thing = {thing}"))["thing"];
            let is_right = part.aabb().min.z.abs() < NEAR && (size(part)[2] - high).abs() < 0.3;
            (!is_right).then(|| format!("{what}: {:?} is not {high} high", size(part)))
        })
        .collect();

    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Rings and rounded blocks with so many points that nobody looks at each one, turned in every way.
#[test]
fn a_smooth_part_with_many_points_lies_straight_too() {
    let mut wrong = Vec::new();
    for turn in ["90, 0, 0", "37, 21, 0", "50, 5, 70", "10, 80, 33", "118, 40, 12"] {
        let parts = flat(&format!("ring = torus(20, 3, segs=128, rings=64) | rot({turn})\nsoap = box(60, 40, 20) | subsurf(5) | rot({turn})\n"));
        let as_it_was = size(scene("soap = box(60, 40, 20) | subsurf(5)").placed_nodes().next().expect("a part").mesh);
        for (name, high, near) in [("ring", 6., 0.02), ("soap", as_it_was[2], 0.2)] {
            let found = size(&parts[name]);
            if (found[2] - high).abs() > near {
                wrong.push(format!("{name} after {turn}: {} points, {found:?} is not {high} high", parts[name].verts.len()));
            }
        }
    }

    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Someone of 1.7 m who stands is 0.3 m from the back to the toes.
#[test]
fn a_person_lies_down_and_not_on_a_shoulder() {
    alchemesh_app::made::invite();
    for turn in ["0, 0, 0", "0, 0, 70", "80, 0, 0", "25, 30, 10"] {
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, &format!("ana = person(height=1.7) | rot({turn})")).expect("a person");

        let [_, _, high] = size(&written(&scene, &[])["ana"]);

        assert!(high < 0.35, "after {turn}: {high} high");
    }
}

/// A ball is as good on every side, so it stays as somebody turned it: its red cap looks where it looked.
#[test]
fn a_ball_keeps_its_turn_and_touches_the_bed() {
    let script = "ball = sphere(10) | mat(\"cap\", color=(1, 0, 0), faces=\"z>9\") | rot(0, 40, 0) | move(3, 4, 50)";
    let ball = &flat(script)["ball"];

    let lowest = ball.aabb().min;
    let cap = middle_of(ball, [1., 0., 0.]) - Vec3::new(lowest.x + 10., lowest.y + 10., lowest.z + 10.);
    assert!(lowest.z.abs() < NEAR);
    assert!((cap.x.atan2(cap.z).to_degrees() - 40.).abs() < 2., "{cap:?}");
}

/// A word is one part of loose letters. It stays a word, and it is one thing in the file.
#[test]
fn the_pieces_of_a_part_stay_together() {
    let word = flat("word = text3d(\"OPEN\", 20, 3) | rot(90, 0, 0)");
    let pair = flat("pair = box(10, 10, 2) | add(box(10, 10, 2, at=(30, 0, 0))) | rot(0, 90, 0)");

    assert_eq!((word.len(), pair.len()), (1, 1));
    let [wide, deep, high] = size(&word["word"]);
    assert!(wide > 3. * deep && (high - 3.).abs() < 0.02, "{wide} {deep} {high}");
    let [wide, deep, high] = size(&pair["pair"]);
    assert!((wide.max(deep) - 40.).abs() < 0.02 && (high - 2.).abs() < 0.02, "{wide} {deep} {high}");
}

#[test]
fn a_part_larger_than_a_common_bed_is_whole_in_the_file_and_has_its_name_told() {
    let script = "beam = box(20, 300, 20) | rot(0, 0, 20)\npanel = box(4, 230, 100)\nlid = box(200, 200, 3)\npole = cyl(5, 250)\n";
    let parts = flat(script);

    assert_ready(&parts, GAP, "large parts");
    let [wide, deep, high] = size(&parts["beam"]);
    assert!((wide.max(deep) - 300.).abs() < 0.02 && (high - 20.).abs() < 0.02, "{wide} {deep} {high}");
    let told = |without: &[&str]| told_of(&scene(script), without);
    assert_eq!(told(&[]).as_deref(), Some("beam, panel and pole are larger than a common bed (220 x 220 mm)"));
    assert_eq!(told(&["pole"]).as_deref(), Some("beam and panel are larger than a common bed (220 x 220 mm)"));
    assert_eq!(told(&["pole", "beam"]).as_deref(), Some("panel is larger than a common bed (220 x 220 mm)"));
    assert_eq!(told(&["pole", "beam", "panel"]), None);
    let many = scene("post = box(300, 5, 5)\nposts = inst(post, at=[(0, 20, 0), (0, 40, 0), (0, 60, 0)])");
    assert_eq!(told_of(&many, &[]).as_deref(), Some("post, post_0 and 2 more are larger than a common bed (220 x 220 mm)"));
}

/// The file with the parts in place has them as they stand, so nobody looks for a better side.
#[test]
fn a_part_in_place_is_too_large_when_a_side_of_it_is_as_it_stands() {
    let script = "post = box(10, 10, 300)\nbeam = box(300, 10, 10) | rot(0, 0, 45)\nleg = box(5, 5, 200)\nlegs = inst(leg, at=[(50, 0, 0), (90, 0, 0)], scale=[(1, 1, 1), (1, 1, 2)])\n";
    let told = |without: &[&str]| larger_than_bed(&scene(script), &without.iter().map(ToString::to_string).collect::<Vec<_>>()).expect("a scene");

    assert_eq!(told(&[]).as_deref(), Some("post and leg_1 are larger than a common bed (220 x 220 mm)"));
    assert_eq!(told(&["post", "leg_1"]), None);
}

/// 220 mm are 0.22 m and 8.66 inches.
#[test]
fn the_gap_and_the_bed_have_the_same_size_in_every_unit() {
    for (unit, mm) in [("m", 1000.), ("in", 25.4), ("cm", 10.)] {
        let long = 230. / mm;
        let side = 50. / mm;
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, &format!("units(\"{unit}\")\nlong = box({long}, {side}, {side})\nsmall = box({side}, {side}, {side})")).expect("the script works");

        assert_eq!(told_of(&scene, &[]).as_deref(), Some("long is larger than a common bed (220 x 220 mm)"), "{unit}");
        let mut parts = written(&scene, &[]);
        for mesh in parts.values_mut() {
            mesh.scale(Vec3::splat(mm));
        }
        assert_ready(&parts, GAP - 0.1, unit);
        let [one, two] = [&parts["long"], &parts["small"]].map(PolyMesh::aabb);
        let apart = (two.min.x - one.max.x).max(two.min.y - one.max.y);
        assert!((apart - GAP).abs() < 0.1, "{unit}: {apart}");
    }
}

#[test]
fn hidden_parts_stay_out_and_copies_are_things_of_their_own() {
    let script = "leg = box(4, 4, 60)\nlegs = inst(leg, at=[(20, 0, 0), (40, 0, 0), (60, 0, 0)])\nhole = box(5, 5, 5)\ntop = box(80, 30, 5, at=(30, 0, 32)) | cut(hole)\n";
    let parts = written(&scene(script), &["leg", "hole"]);

    let names: Vec<&str> = scene_names(&parts);
    assert_eq!(names, ["leg_0", "leg_1", "leg_2", "top"]);
    assert_ready(&parts, GAP, "legs");
    for name in ["leg_0", "leg_1", "leg_2"] {
        assert_size(&parts[name], [4., 60., 4.], name);
    }
}

fn scene_names(parts: &BTreeMap<String, PolyMesh>) -> Vec<&str> {
    parts.keys().map(String::as_str).collect()
}

#[test]
fn a_name_that_the_scene_does_not_have_is_an_error_that_names_it() {
    let error = laid_flat(&scene("a = box(1, 1, 1)\n"), &["lid".into()]).expect_err("no part has this name");

    assert!(error.to_string().contains("lid"), "{error}");
}

/// The hinge opens the lid by 50 degrees, and the lid lies flat all the same.
#[test]
fn a_part_that_a_joint_turned_lies_flat() {
    let parts = flat("lid = box(60, 40, 3, at=(30, 0, 0))\njoint(\"hinge\", [\"lid\"], at=(0, 0, 0))\naim(\"hinge\", (30, 0, 36), along=(1, 0, 0))\n");

    assert_ready(&parts, GAP, "lid");
    assert_size(&parts["lid"], [40., 60., 3.], "lid");
}

#[test]
fn the_scene_and_its_own_file_stay_as_they_were() {
    let mut scene = scene("post = box(10, 10, 150)\nplate = box(50, 50, 2, at=(0, 0, 90)) | rot(30, 0, 0)\n");
    let before = export_without(&mut scene, "3mf", &[]).expect("the scene");

    laid_flat(&scene, &[]).expect("the parts laid flat");

    assert_eq!(export_without(&mut scene, "3mf", &[]).expect("the scene"), before);
}

#[test]
fn a_sheet_without_a_thickness_lies_flat() {
    let mut scene = Scene::new();
    scene.strict_manifold = false;
    eval_script(&mut scene, Dialect::Pipe, "units(\"mm\")\np = sheet([[(0,0,0),(0,0,30)],[(0,20,0),(0,20,30)]], t=0, open=true)\n").expect("an open sheet");
    let parts = written(&scene, &[]);

    assert_ready(&parts, GAP, "a sheet");
    assert!(size(&parts["p"])[2] < NEAR, "{:?}", size(&parts["p"]));
}

/// 200 boxes with any size and any turn. A box lies on its largest side, so its height is its shortest edge, and it
/// takes the rectangle of the other two.
#[test]
fn two_hundred_turned_boxes_lie_beside_each_other() {
    for seed in [1_u64, 2, 3] {
        let mut state = seed;
        let mut random = |from: f64, to: f64| {
            state = state.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            from + (to - from) * ((state >> 33) as f64 / (1_u64 << 31) as f64)
        };
        let mut script = String::new();
        let mut edges = Vec::new();
        for at in 0..200 {
            // Edges that are far enough apart for one side to be the best.
            let edge = [random(4., 8.), random(12., 25.), random(35., 60.)];
            let [a, b, c] = [edge[at % 3], edge[(at + 1) % 3], edge[(at + 2) % 3]];
            let turn = [random(0., 360.), random(0., 360.), random(0., 360.)];
            let place = [random(-90., 90.), random(-90., 90.), random(-90., 90.)];
            script.push_str(&format!("b{at:03} = box({a}, {b}, {c}) | rot({}, {}, {}) | move({}, {}, {})\n", turn[0], turn[1], turn[2], place[0], place[1], place[2]));
            edges.push(edge);
        }
        let parts = flat(&script);

        assert_eq!(parts.len(), 200);
        assert_ready(&parts, GAP, &format!("seed {seed}"));
        for (mesh, [low, short, long]) in parts.values().zip(edges) {
            let [wide, deep, high] = size(mesh);
            assert_size(mesh, [if wide > deep { long } else { short }, if wide > deep { short } else { long }, low], &format!("seed {seed}: {wide} {deep} {high}"));
        }
        let end = parts.values().fold([0_f64; 2], |end, mesh| [end[0].max(mesh.aabb().max.x), end[1].max(mesh.aabb().max.y)]);
        let taken: f64 = parts.values().map(|mesh| (size(mesh)[0] + GAP) * (size(mesh)[1] + GAP)).sum();
        assert!(end[0].max(end[1]).powi(2) < 1.3 * taken, "seed {seed}: {end:?} is too large for {taken}");
    }
}
