//! What holds for every file format, whichever ones the build has. A new format is covered here
//! as soon as it appears in the public lists.

use alchemesh_core::convert::{load_scene_from_bytes, ConvertOptions, Format};
use alchemesh_core::math::Vec3;
use alchemesh_core::primitives::make_box;
use alchemesh_core::scene::Scene;
use alchemesh_core::units::Unit;

/// A 40 x 30 x 5 mm plate with a 6 x 6 x 10 mm pin standing on it.
fn plate_with_pin() -> Scene {
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    let mut plate = make_box(40.0, 30.0, 5.0, 1);
    plate.translate(Vec3::new(0.0, 0.0, 2.5));
    let mut pin = make_box(6.0, 6.0, 10.0, 1);
    pin.translate(Vec3::new(0.0, 0.0, 10.0));
    scene
        .set_part("plate", plate)
        .expect("a box is a valid part");
    scene.set_part("pin", pin).expect("a box is a valid part");
    scene
}

fn write_and_read_back(scene: &Scene, ext: &str) -> Scene {
    let bytes = scene
        .export_scene_bytes(ext)
        .unwrap_or_else(|e| panic!("write .{ext}: {e}"));
    let format = Format::from_extension(ext).unwrap_or_else(|e| panic!("name .{ext}: {e}"));
    let opts = ConvertOptions {
        to_unit: Some(Unit::Millimeter),
        ..ConvertOptions::default()
    };
    load_scene_from_bytes(&bytes, format, &opts)
        .unwrap_or_else(|e| panic!("read .{ext}: {e}"))
        .scene
}

#[test]
fn a_scene_keeps_its_size_through_every_format_that_writes_and_reads() {
    let scene = plate_with_pin();
    // Voxels round the size to the grid, and 2D drawings read back as outlines to extrude.
    let approximate = ["vox", "dxf", "svg"];
    let exact: Vec<&str> = Format::EXPORT_EXTENSIONS
        .iter()
        .copied()
        .filter(|ext| Format::IMPORT_EXTENSIONS.contains(ext))
        .filter(|ext| !approximate.contains(ext))
        // Needs a Blender installation.
        .filter(|ext| !["blend", "fbx"].contains(ext))
        .collect();
    assert!(exact.len() >= 13, "formats to check: {exact:?}");

    for ext in exact {
        let size = write_and_read_back(&scene, ext)
            .merged_scene_mesh()
            .unwrap_or_else(|e| panic!(".{ext}: {e}"))
            .aabb()
            .size();

        let error = (size - Vec3::new(40.0, 30.0, 15.0)).len_sq().sqrt();
        assert!(error < 1e-3, ".{ext} came back as {size:?} mm");
    }
}

#[test]
fn part_names_come_back_from_the_formats_that_store_them() {
    let scene = plate_with_pin();

    for ext in [
        "glb", "gltf", "obj", "3mf", "usda", "usdz", "dae", "amf", "x3d", "wrl",
    ] {
        let mut names = write_and_read_back(&scene, ext).part_names();
        names.sort();

        assert_eq!(names, ["pin", "plate"], ".{ext}");
    }
}

#[test]
fn every_spelling_of_a_format_leads_back_to_it() {
    for &format in Format::ALL {
        for name in format.names() {
            let found = Format::from_extension(name).unwrap_or_else(|e| panic!(".{name}: {e}"));

            assert_eq!(found, format, ".{name} belongs to two formats");
        }
    }
}
