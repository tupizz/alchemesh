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
