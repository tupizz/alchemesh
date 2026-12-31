//! Wood, brick, stone and the other patterns, as a file and a screen show them. The sizes are the ones of real bricks: 21 x 6.5 cm, with joints of 1 cm.

use alchemesh_core::math::Vec3;
use alchemesh_core::{PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};
use std::collections::HashMap;

/// A row and its joint, and a brick and its joint, in metres.
const ROW: f64 = 0.075;
const BRICK: f64 = 0.22;
/// What the image of the bricks shows.
const ROWS: f64 = 8.0;
const BRICKS: f64 = 4.0;

fn part(script: &str) -> PolyMesh {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    PolyMesh::clone(scene.get_part("p").expect("the part"))
}

type Drawn = ([Vec3; 3], [[f64; 2]; 3], &'static str);

/// The triangles that a screen draws: the corners, their places in the image, and "end" where the image is the square one of the rings.
fn drawn(script: &str) -> Vec<Drawn> {
    use alchemesh_core::screen::Screen;
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mut screen = Screen::default();
    let shown = screen.show(&scene);
    let node = shown.nodes.iter().find(|node| node.name == "p").expect("the part is on the screen");
    let mesh = screen.mesh(&node.mesh).expect("its triangles");
    let mut all = Vec::new();
    for group in &mesh.groups {
        let material = &mesh.materials[group.material];
        let image = material.image.as_ref().and_then(|image| screen.image(&image.id)).expect("it has an image");
        let what = if image.data[16..20] == image.data[20..24] { "end" } else { "side" };
        for three in mesh.indices[group.start..group.start + group.count].chunks(3) {
            let corner = |k: usize| three[k] as usize;
            let place = |k: usize| mesh.positions[corner(k)].map(f64::from);
            all.push((
                [0, 1, 2].map(|k| { let [x, y, z] = place(k); Vec3::new(x, y, z) }),
                [0, 1, 2].map(|k| mesh.uvs[corner(k)].map(f64::from)),
                what,
            ));
        }
    }
    all
}

/// How many images there are for each unit in the direction `way`, across and up, on a triangle that contains it.
fn steps(at: &[Vec3; 3], uv: &[[f64; 2]; 3], way: Vec3) -> [f64; 2] {
    let (a, b) = (at[1] - at[0], at[2] - at[0]);
    let n = a.cross(b);
    let square = n.dot(n);
    // `way` in terms of the two sides
    let (s, t) = (way.cross(b).dot(n) / square, a.cross(way).dot(n) / square);
    [0, 1].map(|k| (uv[1][k] - uv[0][k]) * s + (uv[2][k] - uv[0][k]) * t)
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-3 * b.abs().max(1.0)
}

/// Whether two numbers are the same part of an image that repeats.
fn same_place(a: f64, b: f64, every: f64) -> bool {
    let apart = (a - b) / every;
    (apart - apart.round()).abs() * every < 2e-3
}

#[test]
fn a_brick_has_its_real_size_in_metres_and_in_millimetres() {
    for (unit, metre) in [("", 1.0), ("units(\"mm\")\n", 1000.0), ("units(\"cm\")\n", 100.0)] {
        let script = format!("{unit}m = {metre}\np = box(3.52*m, 0.22*m, 2.4*m, z0=0) | mat(\"brick\")");
        let mut sides = 0;
        for (at, uv, _) in drawn(&script) {
            let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
            if n.z.abs() > 0.5 {
                continue;
            }
            sides += 1;
            let [_, up] = steps(&at, &uv, Vec3::Z);
            assert!(close(up.abs() * metre * ROW * ROWS, 1.0), "{unit}: a row is {} m high", 1.0 / (up.abs() * metre * ROWS));
            let [across, tilt] = steps(&at, &uv, Vec3::Z.cross(n));
            assert!(close(across.abs() * metre * BRICK * BRICKS, 1.0) && tilt.abs() < 1e-6, "{unit}: a brick is {} m long", 1.0 / (across.abs() * metre * BRICKS));
        }
        assert_eq!(sides, 8, "two triangles for each of four walls");
    }
}

/// The rows that a wall begins with are whole.
#[test]
fn the_first_row_stands_on_the_ground() {
    for (at, uv, _) in drawn("p = box(3.52, 0.22, 2.4, at=(1, 2, 7.03)) | mat(\"brick\")") {
        let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
        for (at, uv) in at.iter().zip(uv).filter(|_| n.z.abs() < 0.5) {
            let rows = (at.z - (7.03 - 1.2)) / ROW;
            assert!(close((1.0 - uv[1]) * ROWS, rows), "{at:?} is at row {rows} and shows {}", (1.0 - uv[1]) * ROWS);
        }
    }
}

/// Where two faces of a round wall meet, both show the same part of the image, also where the wall closes.
#[test]
fn a_round_wall_has_no_seam() {
    for script in [
        "p = pipe(1.3, 1.1, 2) | mat(\"brick\")",
        "p = cyl(0.9, 2, segs=48) | mat(\"brick\")",
        "p = cone(1.2, 0.9, 2) | mat(\"brick\")",
        "p = extrude2d(rect2d(3, 2, r=0.6), 0, 2) | mat(\"brick\")",
        "p = sphere(0.9) | mat(\"brick\")",
        "p = torus(1.2, 0.4) | mat(\"brick\")",
    ] {
        let mut seen: HashMap<[i64; 3], Vec<(Vec3, f64)>> = HashMap::new();
        for (at, uv, _) in drawn(script) {
            let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
            for (at, uv) in at.iter().zip(uv).filter(|_| n.z.abs() < 0.6) {
                seen.entry([at.x, at.y, at.z].map(|c| (c * 1e4).round() as i64)).or_default().push((n, uv[0] * BRICKS));
            }
        }
        assert!(seen.len() >= 64, "{script}");
        for (at, faces) in seen {
            for (_, place) in &faces {
                assert!(same_place(*place, faces[0].1, 1.0), "{script}: the bricks at {at:?} do not meet: {faces:?}");
            }
        }
    }
}

/// A brick on a ball is not much longer or shorter than a real one, and its short sides stand up.
#[test]
fn a_ball_has_bricks_and_not_smears() {
    for (at, uv, _) in drawn("p = sphere(0.9) | mat(\"brick\")") {
        let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
        if n.z.abs() < 0.6 {
            let around = Vec3::Z.cross(n).normalized();
            let [across, tilt] = steps(&at, &uv, around);
            let long = 1.0 / (across.abs() * BRICKS);
            assert!((0.14..0.3).contains(&long) && tilt.abs() < 0.1, "a brick is {long} m long at {:?}, and rises by {tilt}", at[0]);
            let [lean, _] = steps(&at, &uv, n.cross(around));
            assert!(lean.abs() < 0.6 * across.abs(), "the joints lean at {:?}: {lean} for {across}", at[0]);
        }
    }
}

/// A round piece of wood has no line where its grain ends and its rings begin.
#[test]
fn a_wooden_ball_has_no_seam() {
    for script in ["p = sphere(0.4) | mat(\"oak\")", "p = sphere(0.4) | mat(\"oak\") | rot(20, 30, 0)"] {
        let mut seen: HashMap<[i64; 3], [f64; 2]> = HashMap::new();
        for (at, uv, material) in drawn(script) {
            for (at, uv) in at.iter().zip(uv) {
                let before = *seen.entry([at.x, at.y, at.z].map(|c| (c * 1e4).round() as i64)).or_insert(uv);
                assert!((0..2).all(|k| close(before[k], uv[k])), "{script}: {material} at {at:?} shows {uv:?} and {before:?}");
            }
        }
        assert!(seen.len() > 100);
    }
}

/// The rows of a round tower that is narrower at the top stay level in a window that is cut later.
#[test]
fn a_window_in_a_slanted_wall_has_level_rows() {
    let mut inside = 0;
    for (at, uv, _) in drawn("p = cone(1.6, 0.5, 2.4) | mat(\"brick\") | cut(box(4, 0.5, 0.6))") {
        let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
        if n.z.abs() < 0.5 {
            inside += usize::from(at.iter().all(|at| at.z.abs() < 0.31));
            for (at, uv) in at.iter().zip(uv) {
                assert!(same_place(uv[1].abs() * ROWS, (at.z + 1.2) / ROW, 1.0), "{at:?} shows row {}", uv[1] * ROWS);
            }
        }
    }
    assert!(inside >= 4);
}

/// The rows go on into a window that was cut after the wall got its material, and a wall that was turned keeps its rows level with it.
#[test]
fn a_new_opening_has_the_rows_of_its_wall() {
    for (step, up) in [("move(0, 0, 0)", Vec3::Z), ("rot(0, 90, 0)", Vec3::X), ("rot(30, 0, 0)", Vec3::new(0.0, -0.5, 0.75f64.sqrt()))] {
        // The rows are counted from the bottom of the wall, 1.2 m under its middle.
        let script = format!("p = box(3.52, 0.22, 2.4) | mat(\"brick\") | {step} | cut(box(0.8, 1, 0.9) | {step}) | rot(0, 0, 0)");
        let mut inside = 0;
        for (at, uv, _) in drawn(&script) {
            let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
            if n.dot(up).abs() > 0.5 {
                continue;
            }
            inside += usize::from(at.iter().all(|at| at.len() < 0.7));
            for (at, uv) in at.iter().zip(uv) {
                assert!(same_place(uv[1].abs() * ROWS, (at.dot(up) + 1.2) / ROW, 1.0), "{step}: {at:?} shows row {}", uv[1] * ROWS);
            }
        }
        assert!(inside >= 4, "{step}: the two sides of the window");
    }
}

/// The grain follows the longest side of a board, and what crosses it shows the rings of an end.
#[test]
fn the_grain_follows_the_board_and_a_cut_shows_its_end() {
    let slanted = Vec3::new(30f64.to_radians().cos(), 30f64.to_radians().sin(), 0.0);
    for (script, grain) in [
        ("p = box(2, 0.2, 0.03) | mat(\"oak\")", Vec3::X),
        ("p = box(0.2, 2, 0.03) | mat(\"walnut\")", Vec3::Y),
        ("p = cyl(0.03, 0.7) | mat(\"pine\")", Vec3::Z),
        ("p = box(2, 0.2, 0.03) | rot(0, 0, 30) | mat(\"oak\")", slanted),
        ("p = box(2, 0.2, 0.03) | mat(\"oak\") | rot(0, 0, 30)", slanted),
        // A short piece of a long board keeps the grain of the board.
        ("p = box(2, 0.2, 0.03) | mat(\"oak\") | cut(box(3, 1, 1, at=(1.55, 0, 0)))", Vec3::X),
        ("p = box(2, 0.2, 0.03) | mat(\"oak\") | rot(0, 90, 0) | cut(box(1, 1, 1, at=(0, 0, 1)))", Vec3::Z),
    ] {
        let mut ends = 0;
        for (at, uv, material) in drawn(script) {
            let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
            let is_end = n.dot(grain).abs() > 0.8;
            assert_eq!(material == "end", is_end, "{script}: {material} looks to {n:?}");
            if is_end {
                ends += 1;
                continue;
            }
            // The image shows 1.6 m along the grain.
            let [across, along] = steps(&at, &uv, grain);
            assert!(across.abs() < 1e-4 && close(along.abs() * 1.6, 1.0), "{script}: {across} {along}");
        }
        assert!(ends >= 4, "{script}: {ends}");
    }
}

/// The end of a log or of a square post has the heart of one tree: no part of the image is on it twice, and the corners of the
/// image, around which it has other rings, are not on it.
#[test]
fn a_thick_log_is_one_tree() {
    for script in ["p = cyl(0.5, 3) | mat(\"oak\")", "p = cyl(0.05, 3) | mat(\"oak\")", "p = box(0.6, 0.6, 3) | mat(\"oak\")"] {
        let ends: Vec<_> = drawn(script).into_iter().filter(|(.., material)| *material == "end").collect();
        for k in 0..2 {
            let places = ends.iter().flat_map(|(_, uv, _)| uv).map(|uv| uv[k]);
            let [low, high] = places.fold([f64::INFINITY, f64::NEG_INFINITY], |[low, high], at| [low.min(at), high.max(at)]);
            assert!(high - low < 0.8 && low < high, "{script}: {low} to {high}");
        }
    }
}

#[test]
fn another_colour_keeps_the_grain_and_a_full_description_has_none() {
    let image = |script: &str| part(script).materials.first().and_then(|material| material.base_color_tex.clone());
    let oak = image("p = box(1, 1, 1) | mat(\"oak\")").expect("oak has an image");
    let dark = image("p = box(1, 1, 1) | mat(\"oak\", color=\"#5a3a1e\")").expect("dark oak has one too");
    assert_eq!(oak.data, dark.data, "the color multiplies one image");
    let [brick, blue] = ["mat(\"brick\")", "mat(\"brick\", color=\"#224488\")"].map(|step| image(&format!("p = box(1, 1, 1) | {step}")));
    assert_ne!(brick.expect("brick").data, blue.expect("blue brick").data, "the joints stay grey");
    assert!(image("p = box(1, 1, 1) | mat(\"oak\", color=\"#5a3a1e\", roughness=0.4)").is_none());
    let table = image("p = box(1, 1, 1) | mat(\"table\", color=\"#5a3a1e\", roughness=0.4, texture=\"oak\")");
    assert_eq!(table.expect("a pattern by name").data, dark.data);
    let plain = part("p = box(1, 1, 1) | mat(\"oak\") | mat(\"steel\")");
    assert!(plain.faces.iter().all(|face| face.uvs.is_empty()), "another material leaves nothing of the pattern");
}

/// A file stays small: the image is in it once, whatever the size of the wall and the number of parts.
#[test]
fn a_file_has_each_image_once() {
    let size = |script: &str| {
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, script).expect("a scene");
        scene.export_scene_glb_bytes(true).expect("a file").len()
    };
    let wall = |material: &str| format!("a = box(9, 0.2, 3) | mat({material})\nb = box(0.2, 9, 3, at=(5, 5, 0)) | mat({material})");
    let extra = size(&wall("\"brick\"")) - size(&wall("\"brick\", color=(0.6, 0.3, 0.2), roughness=0.9"));
    assert!((10_000..25_000).contains(&extra), "{extra} bytes more");
}

/// The light of each pixel of the image of a material, from 0 to 1, row after row. The image has a list of 16 colours.
fn lights(name: &str) -> (usize, Vec<f64>) {
    let mesh = part(&format!("p = box(1, 1, 1) | mat(\"{name}\", color=(1, 1, 1))"));
    let file = &mesh.materials[0].base_color_tex.as_ref().unwrap_or_else(|| panic!("{name} has a pattern")).data;
    let number = |at: usize| u32::from_be_bytes([file[at], file[at + 1], file[at + 2], file[at + 3]]) as usize;
    let wide = number(16);
    // The parts of the file come after 8 bytes, and each has its length, its name, what is in it, and 4 bytes more.
    let (mut at, mut list, mut packed) = (8, 0, 0);
    while at < file.len() {
        match &file[at + 4..at + 8] {
            b"PLTE" => list = at + 8,
            b"IDAT" => packed = at + 8,
            _ => {}
        }
        at += number(at) + 12;
    }
    let mut all = Vec::new();
    // Two bytes start the packed rows and five the one block in them, which is not compressed.
    for row in file[packed + 7..].chunks(wide / 2 + 1).take(number(20)) {
        for two in &row[1..] {
            all.extend([two >> 4, two & 15].map(|which| f64::from(file[list + 3 * usize::from(which)]) / 255.0));
        }
    }
    (wide, all)
}

#[test]
fn stone_cloth_and_the_others_show_what_they_are() {
    let mut seen = Vec::new();
    for name in ["concrete", "stone", "marble", "granite", "tile", "fabric", "leather", "brushed steel"] {
        let (wide, lights) = lights(name);
        let mean = lights.iter().sum::<f64>() / lights.len() as f64;
        assert!((0.75..1.0).contains(&mean), "{name}: a white one stays light: {mean}");
        let spread = (lights.iter().map(|light| (light - mean).powi(2)).sum::<f64>() / lights.len() as f64).sqrt();
        assert!((0.02..0.25).contains(&spread), "{name}: a person sees it, and it is no noise: {spread}");
        // Where the image starts again, two pixels differ as much as any two beside each other.
        let high = lights.len() / wide;
        let step = |a: usize, b: usize| (lights[a] - lights[b]).abs();
        let across = |x: usize| (0..high).map(|y| step(y * wide + x, y * wide + (x + 1) % wide)).sum::<f64>() / high as f64;
        let up = |y: usize| (0..wide).map(|x| step(y * wide + x, (y + 1) % high * wide + x)).sum::<f64>() / wide as f64;
        let most = |lines: usize, of: &dyn Fn(usize) -> f64| (0..lines - 1).map(of).fold(0.0, f64::max);
        assert!(across(wide - 1) <= 1.05 * most(wide, &across) && up(high - 1) <= 1.05 * most(high, &up), "{name} has a line where it repeats");
        assert!(!seen.contains(&lights), "{name} looks like another one");
        seen.push(lights);
    }
}

/// A tile is 20 cm.
#[test]
fn a_tile_has_its_real_size() {
    for (at, uv, _) in drawn("units(\"cm\")\np = box(120, 80, 60) | mat(\"tile\")") {
        let n = (at[1] - at[0]).cross(at[2] - at[0]).normalized();
        let way = if n.z.abs() > 0.5 { Vec3::X } else { Vec3::Z };
        let [across, up] = steps(&at, &uv, way);
        // The image shows two of them in each direction.
        assert!(close(across.hypot(up) * 40.0, 1.0), "{} cm", 0.5 / across.hypot(up));
    }
}
