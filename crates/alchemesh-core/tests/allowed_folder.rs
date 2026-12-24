//! A `.gltf` keeps its data in other files. With an allowed folder, those files stay inside it too.

#![cfg(unix)]

use alchemesh_core::import::import_mesh_inside;
use alchemesh_core::primitives::make_box;
use alchemesh_core::Scene;
use std::path::{Path, PathBuf};

/// `inside/part.gltf` with its data in `uri`, and `inside/link` that leads to `outside`.
/// Both folders have a `part.bin`.
fn part_with_its_data_in(name: &str, uri: &str) -> PathBuf {
    let base = std::env::temp_dir().join(format!("alchemesh_core_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let [inside, outside] = ["inside", "outside"].map(|folder| base.join(folder));
    let mut scene = Scene::new();
    scene.set_part("a", make_box(2.0, 2.0, 2.0, 1)).expect("a solid part");
    // A .glb is a header of 12 bytes, and two chunks with 8 bytes before each: the JSON and the data.
    let glb = scene.export_scene_bytes("glb").expect("write .glb");
    let json_end = 20 + u32::from_le_bytes(glb[12..16].try_into().expect("a length")) as usize;
    let mut document: serde_json::Value = serde_json::from_slice(&glb[20..json_end]).expect("JSON");
    let data = &glb[json_end + 8..];
    document["buffers"][0]["uri"] = uri.into();
    for folder in [&inside, &outside] {
        std::fs::create_dir_all(folder).expect("create a temporary folder");
        std::fs::write(folder.join("part.bin"), data).expect("save");
    }
    std::fs::write(inside.join("part.gltf"), document.to_string()).expect("save");
    std::os::unix::fs::symlink(&outside, inside.join("link")).expect("a link");
    std::fs::canonicalize(inside).expect("a real path")
}

fn load(roots: Vec<PathBuf>, file: &Path) -> Result<f64, String> {
    let mut scene = Scene::new();
    scene.allow_fs_import = true;
    scene.set_fs_import_roots(roots);
    scene.load_asset_mesh(&file.to_string_lossy()).map(|mesh| mesh.signed_volume())
}

fn import(roots: &[PathBuf], file: &Path) -> Result<f64, String> {
    import_mesh_inside(roots, file, None).map(|(mesh, _)| mesh.signed_volume())
}

#[test]
fn data_beside_the_gltf_is_read() {
    let inside = part_with_its_data_in("beside", "part.bin");
    let file = inside.join("part.gltf");

    for volume in [load(vec![inside.clone()], &file), import(&[inside], &file)] {
        assert!(volume.as_ref().is_ok_and(|v| (v - 8.0).abs() < 1e-6), "{volume:?}");
    }
}

#[test]
fn data_behind_a_link_that_leaves_the_folder_is_refused() {
    let inside = part_with_its_data_in("behind_link", "link/part.bin");
    let file = inside.join("part.gltf");

    for volume in [load(vec![inside.clone()], &file), import(&[inside], &file)] {
        assert!(volume.as_ref().is_err_and(|e| e.contains("outside the allowed --root folder")), "{volume:?}");
    }
}

#[test]
fn without_an_allowed_folder_the_link_is_followed() {
    let inside = part_with_its_data_in("no_folder", "link/part.bin");
    let file = inside.join("part.gltf");

    for volume in [load(Vec::new(), &file), import(&[], &file)] {
        assert!(volume.as_ref().is_ok_and(|v| (v - 8.0).abs() < 1e-6), "{volume:?}");
    }
}
