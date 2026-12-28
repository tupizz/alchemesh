//! A file that the engine exported before its names changed to `alchemesh_` opens as it did.
//!
//! It holds a plate of 60 x 30 x 8 mm, from z = 0 up, with a hole of radius 5 mm along Z. The WASM
//! module of the commit 7c7b1fd wrote it.

use alchemesh_core::analytic::AnalyticSurface;
use alchemesh_core::export::write_glb_bytes;
use alchemesh_core::import::read_glb_bytes;
use alchemesh_core::mesh::PolyMesh;

const OLD: &[u8] = include_bytes!("fixtures/plate-exported-with-sculta-names.glb");

fn json_of(glb: &[u8]) -> String {
    let length = u32::from_le_bytes(glb[12..16].try_into().expect("four bytes")) as usize;
    String::from_utf8(glb[20..20 + length].to_vec()).expect("text")
}

/// In meters, as a `.glb` always is.
fn assert_is_the_plate(part: &PolyMesh) {
    let bounds = part.aabb();
    let size = bounds.size();
    for (got, expected) in [(size.x, 0.06), (size.y, 0.03), (size.z, 0.008), (bounds.min.z, 0.0)] {
        assert!((got - expected).abs() < 1e-6, "{bounds:?}");
    }
    let hole = part.faces.iter().filter_map(|face| face.surface).find_map(|surface| {
        match part.surfaces[surface.id as usize] {
            AnalyticSurface::Cylinder { axis, radius, .. } => Some((axis, radius)),
            _ => None,
        }
    });
    let (axis, radius) = hole.expect("the faces of the hole know that they are a cylinder");
    assert!((radius - 0.005).abs() < 1e-7 && axis.z.abs() > 0.999_999, "{axis:?} {radius}");
}

#[test]
fn a_file_with_the_old_names_keeps_its_orientation_and_surfaces() {
    let json = json_of(OLD);
    for name in ["sculta_yup", "sculta_surfaces", "sculta_tri_surfaces"] {
        assert!(json.contains(name), "the file has to have the old name {name}");
    }
    assert_is_the_plate(&read_glb_bytes(OLD).expect("an old file"));
}

#[test]
fn a_new_file_has_only_the_new_names_and_opens_the_same() {
    let part = read_glb_bytes(OLD).expect("an old file");
    for yup in [true, false] {
        let new = write_glb_bytes(&part, yup).expect("a new file");
        let json = json_of(&new);
        assert!(!json.to_lowercase().contains("sculta"), "{json}");
        for name in ["alchemesh_yup", "alchemesh_surfaces", "alchemesh_tri_surfaces"] {
            assert!(json.contains(name), "{name}");
        }
        assert_is_the_plate(&read_glb_bytes(&new).expect("a new file"));
    }
}
