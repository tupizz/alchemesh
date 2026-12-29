//! How large a file can be. The limits belong to the whole program, so this file has one test that changes them.

use alchemesh_core::import::set_import_limits;
use alchemesh_core::primitives::make_box;
use alchemesh_core::{Format, Scene};

/// A binary STL that says how many triangles it has, and has `real` of them.
fn stl(says: u32, real: usize) -> Vec<u8> {
    let mut bytes = vec![0; 84 + 50 * real];
    bytes[80..84].copy_from_slice(&says.to_le_bytes());
    for triangle in bytes[84..].chunks_exact_mut(50) {
        triangle[24..28].copy_from_slice(&1f32.to_le_bytes());
        triangle[40..44].copy_from_slice(&1f32.to_le_bytes());
    }
    bytes
}

fn load(name: &str, bytes: &[u8]) -> Result<usize, String> {
    let mut scene = Scene::new();
    scene.insert_asset(name, bytes.to_vec());
    scene.load_asset_mesh(name).map(|mesh| mesh.faces.len())
}

#[test]
fn every_reader_stops_at_the_limit_of_the_program_and_not_before() {
    let ply = |faces: usize| format!("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face {faces}\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n");
    // Without a word from anybody, 4,000,000 faces: a cube divided 9 times has 6 * 4^9 * 2 = 3,145,728 triangles.
    let lie = load("lie.ply", ply(4_000_001).as_bytes()).expect_err("one face too many");
    assert!(lie.contains("4000000"), "{lie}");
    let short = load("short.ply", ply(4_000_000).as_bytes()).expect_err("the faces are not there");
    assert!(!short.contains("4000000"), "the limit is not what is wrong: {short}");
    // The length of the file decides, so this one never makes room for four billion triangles.
    assert!(load("lie.stl", &stl(u32::MAX, 1)).is_err());
    assert_eq!(load("many.stl", &stl(200_001, 200_001)), Ok(200_001));

    let mut scene = Scene::new();
    // Six squares are twelve triangles in a GLB, so the cube has triangles from the start.
    scene.set_part("cube", make_box(2.0, 2.0, 2.0, 1)).expect("a cube");
    scene.insert_asset("cube.stl", scene.export_part_bytes("stl", None).expect("an STL"));
    let cube = scene.load_asset_mesh("cube.stl").expect("twelve triangles");
    scene.set_part("cube", cube).expect("a cube");
    let files: Vec<_> = Format::ALL
        .iter()
        .filter(|format| format.can_import())
        .map(|format| format.extensions()[0])
        // A drawing has no faces until it gets a thickness, and a VOX counts its voxels.
        .filter(|format| !["svg", "dxf", "vox"].contains(format))
        .filter_map(|format| Some((format, scene.export_part_bytes(format, None).ok()?)))
        .collect();
    assert!(files.len() >= 10, "{}", files.len());
    for (format, bytes) in &files {
        let faces = load(&format!("cube.{format}"), bytes).expect(format);
        set_import_limits(None, Some(faces));
        assert_eq!(load(&format!("cube.{format}"), bytes), Ok(faces), "{format} at the limit of {faces}");
        set_import_limits(None, Some(faces - 1));
        let refusal = load(&format!("cube.{format}"), bytes).expect_err(format);
        assert!(refusal.contains(&(faces - 1).to_string()), "{format} says the limit: {refusal}");
        assert!(refusal.contains("fewer faces"), "{format} says what to do: {refusal}");
        set_import_limits(None, Some(4_000_000));
    }
    // Who made a file wants to know how far off it is.
    set_import_limits(None, Some(200_000));
    let refusal = load("many.stl", &stl(200_001, 200_001)).expect_err("one triangle too many");
    assert!(refusal.contains("200000") && refusal.contains("200001"), "{refusal}");
}
