//! An image on a part: how large it is, where it starts, and what a screen gets of it.

use alchemesh_core::screen::{Screen, ScreenMesh};
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};

/// The start of a PNG file, which is all that the engine reads of one.
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

struct Seen {
    screen: Screen,
    mesh: ScreenMesh,
    warnings: Vec<String>,
}

fn seen(script: &str) -> Seen {
    let mut scene = Scene::new();
    scene.insert_asset("wood.png", PNG.to_vec());
    let mut session = Session::new(scene, DEFAULT_MEMORY);
    let observation = session.run(script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mut screen = Screen::default();
    let shown = screen.show(session.scene());
    let mesh = screen.mesh(&shown.nodes[0].mesh).expect("the part is on the screen");
    Seen { screen, mesh, warnings: observation.warnings }
}

/// The corners that look to the front, as `(x, z, u, v)`.
fn front(mesh: &ScreenMesh) -> Vec<[f32; 4]> {
    let corners = mesh.positions.iter().zip(&mesh.normals).zip(&mesh.uvs);
    corners.filter(|((_, n), _)| n[1] < -0.9).map(|((p, _), uv)| [p[0], p[2], uv[0], uv[1]]).collect()
}

/// The lowest and the highest number at this place.
fn range(corners: &[[f32; 4]], at: usize) -> (f32, f32) {
    corners.iter().fold((f32::MAX, f32::MIN), |(low, high), corner| (low.min(corner[at]), high.max(corner[at])))
}

const WOOD: &str = r#"mat("wood", texture="wood.png")"#;

#[test]
fn an_image_as_wide_as_the_wall_is_there_once_from_its_corner() {
    for (unit, by) in [("m", 1.), ("mm", 1000.)] {
        let [w, d, h] = [4. * by, 0.1 * by, 2. * by];
        // Around the origin, and far from it.
        for place in ["", " | move(7, 3, 5)"] {
            let mesh = seen(&format!("units(\"{unit}\")\na = box({w}, {d}, {h}){place} | box_uv(size=({w}, {h})) | {WOOD}")).mesh;
            let corners = front(&mesh);
            assert_eq!(corners.len(), 4);
            let ((left, right), (low, _)) = (range(&corners, 0), range(&corners, 1));
            for [x, z, u, v] in corners {
                // The first row of an image is its top.
                let expected = [(x - left) / (right - left), 1. - (z - low) / h as f32];
                assert!((u - expected[0]).abs() < 1e-3 && (v - expected[1]).abs() < 1e-3, "{unit}{place}: {u} {v} is not {expected:?}");
            }
        }
    }
}

#[test]
fn a_smaller_image_repeats_and_one_number_is_a_square() {
    let corners = front(&seen(&format!("a = box(4, 0.1, 2) | box_uv(size=0.5) | {WOOD}")).mesh);
    assert_eq!((range(&corners, 2), range(&corners, 3)), ((0., 8.), (-3., 1.)));
}

#[test]
fn an_image_on_one_face_fills_it_also_when_a_hole_cuts_it_in_pieces() {
    let script = format!(
        "a = box(4, 1, 2) | cut(cyl(0.3, 9) | rot(90, 0, 0)) | box_uv(size=0.5) | {WOOD} | box_uv(rect=(0, 0, 1, 1), faces=front) | mat(\"label\", texture=\"wood.png\", faces=front)"
    );
    let mesh = seen(&script).mesh;
    let corners = front(&mesh);
    assert_eq!((range(&corners, 2), range(&corners, 3)), ((0., 1.), (0., 1.)));
    for [x, z, u, v] in corners {
        assert!((u - (x + 2.) / 4.).abs() < 1e-3 && (v - (1. - z) / 2.).abs() < 1e-3, "{x} {z} has {u} {v}");
    }
    // The others keep their own.
    let most = mesh.uvs.iter().map(|uv| uv[0]).fold(0., f32::max);
    assert!((most - 8.).abs() < 1e-3, "{most}");
}

#[test]
fn a_size_that_is_none_is_an_error() {
    for (words, reason) in [("size=0", "size"), ("size=(1, -1)", "size"), ("size=(1, 2, 3)", "size"), ("faces=top", "faces")] {
        let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
        let error = session.run(&format!("a = box(1, 1, 1) | box_uv({words})")).expect_err(words).to_string();
        assert!(error.contains(reason), "{words}: {error}");
    }
}

#[test]
fn a_screen_gets_the_image_of_a_material_and_its_bytes() {
    let Seen { screen, mesh, .. } = seen(&format!("a = box(1, 1, 1) | box_uv() | {WOOD}"));
    let image = mesh.materials[0].image.as_ref().expect("the material has an image");
    let texture = screen.image(&image.id).expect("the screen has it");
    assert_eq!((texture.mime, &texture.data[..]), ("image/png", PNG));
    assert_eq!(mesh.uvs.len(), mesh.positions.len());
    assert!(screen.image("another").is_none());

    let plain = seen("a = box(1, 1, 1) | box_uv()").mesh;
    assert!(plain.uvs.is_empty() && plain.materials[0].image.is_none(), "nobody needs them without an image");
}

#[test]
fn the_next_step_reads_the_same_bytes_of_an_image_and_not_a_copy() {
    let mut scene = Scene::new();
    scene.insert_asset("wood.png", PNG.to_vec());
    // The same content under another name
    scene.insert_asset("oak.png", PNG.to_vec());
    let mut session = Session::new(scene, DEFAULT_MEMORY);
    let mut screen = Screen::default();
    let mut step = |width: u32, name: &str| {
        session.run(&format!("a = box({width}, 1, 1) | box_uv() | mat(\"wood\", texture=\"{name}\")")).expect("the script works");
        let shown = screen.show(session.scene());
        let image = screen.mesh(&shown.nodes[0].mesh).expect("the part is on the screen").materials[0].image.clone().expect("it has an image");
        (image.id.clone(), screen.image(&image.id).expect("the screen has it").data.as_ptr())
    };
    let [first, next, other, back] = [(1, "wood.png"), (2, "wood.png"), (3, "oak.png"), (4, "wood.png")].map(|(width, name)| step(width, name));
    assert_eq!((&first, &first), (&next, &back));
    assert_eq!(first.0, other.0, "the id is of the content");
}

#[test]
fn another_image_is_another_mesh_for_the_screen() {
    let names = [PNG.to_vec(), [PNG, b"more"].concat()].map(|bytes| {
        let mut scene = Scene::new();
        scene.insert_asset("wood.png", bytes);
        let mut session = Session::new(scene, DEFAULT_MEMORY);
        session.run(&format!("a = box(1, 1, 1) | box_uv() | {WOOD}")).expect("the script works");
        Screen::default().show(session.scene()).nodes[0].mesh.clone()
    });
    assert_ne!(names[0], names[1]);
}

#[test]
fn an_image_that_nobody_can_see_leaves_a_warning() {
    let lost = |script: &str| seen(script).warnings.into_iter().filter(|warning| warning.contains("no texture coordinates")).collect::<Vec<_>>();
    let found = lost(&format!("a = box(1, 1, 1) | {WOOD}"));
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].contains("'a'") && found[0].contains("box_uv(size="), "{found:?}");
    // It is the finished part that counts.
    assert!(lost(&format!("a = box(1, 1, 1) | {WOOD} | box_uv()")).is_empty());
    assert!(lost(&format!("a = box(1, 1, 1) | {WOOD} | mat(\"plain\")")).is_empty());
}

/// The parts of a scene are joined for one picture, and each keeps the size that its image has: on the wall of a hole, a
/// second part of the same material changes nothing.
#[test]
fn another_part_with_the_same_material_does_not_change_the_image_in_a_hole() {
    let places_in_the_hole = |more: &str| {
        let mut scene = Scene::new();
        scene.insert_asset("wood.png", PNG.to_vec());
        let mut session = Session::new(scene, DEFAULT_MEMORY);
        session.run(&format!("a = box(4, 1, 2) | box_uv(size=(4, 2)) | {WOOD} | cut(cyl(0.3, 9) | rot(90, 0, 0))\n{more}")).expect("a scene");
        let mesh = session.scene().merged_scene_mesh().expect("one mesh");
        let mut places = Vec::new();
        for face in &mesh.faces {
            let corners = face.verts.iter().map(|&v| mesh.verts[v]);
            if corners.clone().all(|p| p.x.hypot(p.z) < 0.301) {
                assert_eq!(face.uvs.len(), face.verts.len(), "the wall of the hole has the image");
                places.extend(corners.zip(&face.uvs).map(|(p, uv)| (p.to_f32_array(), *uv)));
            }
        }
        places
    };
    let alone = places_in_the_hole("");
    assert!(alone.len() > 90);
    for (p, [_, v]) in &alone {
        // Seen from the side, the wall is as deep as the part, and up the image is two high.
        assert!(p[1].abs() < 0.501 && v.abs() < 0.3, "{p:?} is at {v} of the image");
    }
    assert_eq!(alone, places_in_the_hole(&format!("b = box(4, 1, 2, at=(0, 0, -5)) | box_uv(size=0.1) | {WOOD}\n")));
}

/// The new faces of a cut have no place in the image of their own. They go on with a pattern as the faces around them have
/// it, and nobody has to do anything. An image that is laid out once over a part has nothing to go on with.
#[test]
fn a_cut_only_warns_when_the_image_looks_different_on_the_new_faces() {
    let warned = |script: &str| {
        let found: Vec<_> = seen(script).warnings.into_iter().filter(|warning| warning.contains("texture coordinates")).collect();
        assert!(found.iter().all(|warning| warning.contains("box_uv(size=") && !warning.contains("does not show")), "{found:?}");
        found.len()
    };
    let hole = "cut(cyl(0.2, 90) | rot(90, 0, 0))";
    for part in [
        format!("box(4, 1, 2) | box_uv(size=(4, 2)) | {WOOD} | {hole}"),
        format!("box(4, 1, 2) | box_uv(size=0.5) | {WOOD} | cut(box(1, 9, 1, at=(2, 0, 1)))"),
        format!("box(1, 1, 1) | box_uv() | {WOOD} | bisect((0, 0, 1), 0.2)"),
        format!("box(4, 1, 2) | box_uv(size=(4, 2)) | rot(20, 0, 30) | {WOOD} | bisect((1, 0, 1), 0.5)"),
        format!("sphere(1) | box_uv(size=1) | {WOOD} | {hole}"),
        format!("cyl(1, 4) | box_uv(size=1) | {WOOD} | {hole}"),
        // Long and thin, with an image as large as all of it.
        format!("box(0.5, 30, 0.5) | box_uv(size=30) | {WOOD} | cut(cyl(0.1, 9))"),
        format!("box(30, 0.5, 0.5) | box_uv(size=30) | {WOOD} | cut(cyl(0.1, 9))"),
    ] {
        assert_eq!(warned(&format!("a = {part}")), 0, "{part}");
    }
    for part in [
        // Each piece of the image belongs to one place of the part.
        format!("sphere(1) | unwrap() | {WOOD} | {hole}"),
        format!("box(4, 1, 2) | unwrap() | {WOOD} | {hole}"),
        // A label on one side, and none on the others.
        format!("box(4, 1, 2) | {WOOD} | box_uv(rect=(0, 0, 1, 1), faces=front) | {hole}"),
        // Ten times as large on the front as on the other sides.
        format!("box(4, 1, 2) | box_uv(size=0.4) | {WOOD} | box_uv(rect=(0, 0, 1, 1), faces=front) | {hole}"),
    ] {
        assert_eq!(warned(&format!("a = {part}")), 1, "{part}");
    }
}

/// The corners of a part in a GLB, three for each triangle: the place with Z up, the normal, and the place in the image.
/// `None` when the file has no image, or no place in it.
fn corners_of_file(script: &str) -> Option<Vec<[[f32; 3]; 3]>> {
    let mut scene = Scene::new();
    scene.insert_asset("wood.png", PNG.to_vec());
    let mut session = Session::new(scene, DEFAULT_MEMORY);
    session.run(script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let glb = session.scene().export_scene_glb_bytes(true).expect("a GLB");
    let end = 20 + u32::from_le_bytes(glb[12..16].try_into().expect("a length")) as usize;
    let doc: serde_json::Value = serde_json::from_slice(&glb[20..end]).expect("the JSON of a GLB");
    let bin = &glb[end + 8..];
    let primitive = &doc["meshes"][0]["primitives"][0];
    let material = &doc["materials"][primitive["material"].as_u64()? as usize];
    doc["images"].get(material["pbrMetallicRoughness"]["baseColorTexture"]["index"].as_u64()? as usize)?;
    let start = |accessor: &serde_json::Value| {
        let accessor = &doc["accessors"][accessor.as_u64().expect("an accessor") as usize];
        let view = &doc["bufferViews"][accessor["bufferView"].as_u64().expect("a view") as usize];
        let [first, more] = [view, accessor].map(|from| from["byteOffset"].as_u64().unwrap_or(0) as usize);
        (first + more, accessor["count"].as_u64().expect("a count") as usize, accessor["componentType"].as_u64())
    };
    let read = |name: &str, corner: usize, width: usize| {
        let from = start(&primitive["attributes"][name]).0 + 4 * width * corner;
        [0, 1, 2].map(|k| if k < width { f32::from_le_bytes(bin[from + 4 * k..][..4].try_into().expect("a number")) } else { 0. })
    };
    primitive["attributes"].get("TEXCOORD_0")?;
    let (first, count, kind) = start(&primitive["indices"]);
    let index = |i: usize| match kind {
        Some(5123) => usize::from(u16::from_le_bytes(bin[first + 2 * i..][..2].try_into().expect("an index"))),
        _ => u32::from_le_bytes(bin[first + 4 * i..][..4].try_into().expect("an index")) as usize,
    };
    let z_up = |[x, y, z]: [f32; 3]| [x, -z, y];
    Some((0..count).map(|i| [z_up(read("POSITION", index(i), 3)), z_up(read("NORMAL", index(i), 3)), read("TEXCOORD_0", index(i), 2)]).collect())
}

#[test]
fn a_part_that_is_cut_or_added_to_keeps_its_image_where_it_was() {
    for cut in [
        // A plane: flat, upright and slanted, and the other half.
        "bisect((0, 0, 1), 0.3)",
        "bisect((1, 0, 0), -0.7)",
        "bisect((1, 0, 1), 0.5)",
        "bisect((3, 1, 2), 0.2, clear_inner=true)",
        // Another part: through the front, only through its edge, as a plane, and far from the front.
        "cut(cyl(0.3, 9) | rot(90, 0, 0))",
        "cut(box(1, 1, 1, at=(0.2, -0.5, 0.1)))",
        "cut(box(1, 9, 1, at=(2, 0, 1)))",
        "cut(box(9, 9, 9, z0=0.3))",
        "cut(cyl(0.2, 9), at=[(x, 0, 0) for x in (-1, 0, 1)])",
        "cut(cyl(0.2, 9) | rot(90, 0, 0), at=[(x, 0, 0) for x in (-1, 0, 1)]) | cut(sphere(0.5) | move(2, -0.5, 1))",
        "cut(cyl(0.3, 9) | rot(90, 0, 0)) | bisect((1, 0, 1), 0.5)",
        "add(cyl(0.3, 0.6) | rot(90, 0, 0) | move(0, 0.6, 0))",
        "intersect(sphere(1.4))",
    ] {
        let script = format!("a = box(4, 1, 2) | box_uv(size=(4, 2)) | {WOOD} | {cut}");
        let corners = corners_of_file(&script).unwrap_or_else(|| panic!("the file has no image after {cut}"));
        let front: Vec<_> = corners.iter().filter(|[place, normal, _]| normal[1] < -0.99 && place[1] < -0.4999).collect();
        assert!(front.len() >= 6, "{cut}: the front is still there");
        for [[x, _, z], _, [u, v, _]] in front {
            // The image is as wide as the wall was, and its first row is the top.
            assert!((u - (x + 2.) / 4.).abs() < 1e-5 && (v - (1. - z) / 2.).abs() < 1e-5, "{cut}: {x} {z} has {u} {v}");
        }
    }
}

#[test]
fn a_round_part_that_is_cut_keeps_the_image_on_each_side_of_a_seam() {
    // Every piece of the skin has its own place in the image, so two faces that meet can have two places at one point.
    let whole = format!("a = sphere(1) | unwrap() | {WOOD}");
    let before = corners_of_file(&whole).expect("the whole ball has an image");
    let sub = |a: [f32; 3], b: [f32; 3]| [0, 1, 2].map(|k| f64::from(a[k]) - f64::from(b[k]));
    let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // The new faces: on the plane, or on the wall of the hole.
    let on_plane = |place: [f64; 3]| (dot(place, [1., 2., 3.]) / 14f64.sqrt() - 0.25).abs() < 1e-5;
    let on_wall = |[x, y, _]: [f64; 3]| x.hypot(y) < 0.4 + 1e-5;
    for (cut, is_new) in [("bisect((1, 2, 3), 0.25)", &on_plane as &dyn Fn([f64; 3]) -> bool), ("cut(cyl(0.4, 9))", &on_wall)] {
        let after = corners_of_file(&format!("{whole} | {cut}")).unwrap_or_else(|| panic!("the file has no image after {cut}"));
        let mut looked = 0;
        for piece in after.chunks_exact(3) {
            if piece.iter().all(|[place, ..]| is_new(place.map(f64::from))) {
                continue;
            }
            // Each corner, and the middle, is on a triangle of the ball, at the place in the image that this one says.
            // A face with four corners stretches the image a little differently along its other diagonal, so the middle may be off
            // by a little. Across a seam it would be somewhere else.
            let middle = [0, 2].map(|what| [0, 1, 2].map(|k| piece.iter().map(|corner| corner[what][k]).sum::<f32>() / 3.));
            let is_on = |[place, [u, v, _]]: [[f32; 3]; 2], by: f64, old: &[[[f32; 3]; 3]]| {
                let [a, b, c] = [0, 1, 2].map(|i| old[i]);
                let (side, other, to) = (sub(b[0], a[0]), sub(c[0], a[0]), sub(place, a[0]));
                let (ss, so, oo) = (dot(side, side), dot(side, other), dot(other, other));
                let area = ss * oo - so * so;
                let [t, w] = [(oo * dot(to, side) - so * dot(to, other)) / area, (ss * dot(to, other) - so * dot(to, side)) / area];
                let off = [0, 1, 2].map(|k| to[k] - t * side[k] - w * other[k]);
                let at = |k: usize| f64::from(a[2][k]) * (1. - t - w) + f64::from(b[2][k]) * t + f64::from(c[2][k]) * w;
                t > -1e-4 && w > -1e-4 && t + w < 1. + 1e-4 && dot(off, off) < 1e-10 && (at(0) - f64::from(u)).abs() < by && (at(1) - f64::from(v)).abs() < by
            };
            for (point, by) in piece.iter().map(|&[place, _, uv]| ([place, uv], 1e-4)).chain([(middle, 2e-3)]) {
                assert!(before.chunks_exact(3).any(|old| is_on(point, by, old)), "{cut}: {point:?} is on no triangle of the whole ball");
            }
            looked += 1;
        }
        assert!(looked > 100, "{cut}: {looked} triangles");
    }
}

#[test]
fn the_new_faces_of_a_cut_have_the_image_as_large_as_the_faces_around_it_on_the_page_and_in_the_file() {
    // A board with the image once on its front, a hole through it and a corner off, in two units and far from the origin.
    for (unit, by) in [("mm", 1000.), ("m", 1.)] {
        let n = |meters: f64| meters * by;
        let script = format!(
            "units(\"{unit}\")\na = box({}, {}, {}) | move({}, 0, 0) | box_uv(size=({}, {})) | {WOOD} | cut(cyl({}, {}) | rot(90, 0, 0) | move({}, 0, 0)) | cut(box({}, {}, {}, at=({}, 0, {})))",
            n(0.08), n(0.012), n(0.04), n(0.5), n(0.08), n(0.04), n(0.009), n(0.06), n(0.51), n(0.016), n(0.04), n(0.014), n(0.46), n(0.02)
        );
        let page = seen(&script).mesh;
        let on_page = page.indices.iter().map(|&i| i as usize).map(|i| (page.positions[i].map(|x| f64::from(x) / by), page.uvs[i]));
        let in_file = corners_of_file(&script).expect("the file has the image");
        let in_file = in_file.iter().map(|&[place, _, [u, v, _]]| (place.map(f64::from), [u, v]));
        for (place, corners) in [("page", on_page.collect::<Vec<_>>()), ("file", in_file.collect())] {
            let (mut new, mut widest) = (0, 0f64);
            for piece in corners.chunks_exact(3) {
                // The wall of the hole, and the floor and the side of the missing corner.
                let is_new = |&(p, _): &([f64; 3], [f32; 2])| (p[0] - 0.51).hypot(p[2]) < 0.00901 || (p[2] - 0.013).abs() < 1e-6 || (p[0] - 0.468).abs() < 1e-6;
                if !piece.iter().all(is_new) {
                    continue;
                }
                new += 1;
                for (a, b) in [(0, 1), (1, 2), (2, 0)] {
                    let [(p, uv), (q, st)] = [piece[a], piece[b]];
                    let far = (0..3).map(|k| (p[k] - q[k]).powi(2)).sum::<f64>().sqrt();
                    let [u, v] = [0, 1].map(|k| f64::from(uv[k] - st[k]).abs());
                    // On the front, the image is 80 mm wide and 40 mm high.
                    assert!(u <= far / 0.08 * 1.01 + 1e-5 && v <= far / 0.04 * 1.01 + 1e-5, "{place}, {unit}: {u} {v} of the image in {far} m");
                    widest = widest.max(u * 0.08 / far).max(v * 0.04 / far);
                }
            }
            assert!(new > 20, "{place}, {unit}: {new} new triangles");
            assert!(widest > 0.99, "{place}, {unit}: the image is stretched, {widest}");
        }
    }
}
