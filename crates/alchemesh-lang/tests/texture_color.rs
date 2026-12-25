//! A texture shows its own colors, unless the script tints it.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// The start of a PNG file, which is all that reading a texture looks at.
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

fn color(material: &str) -> [f32; 4] {
    let mut scene = Scene::new();
    scene.insert_asset("wood.png", PNG.to_vec());
    let script = format!("p = box(1,1,1) | box_uv() | {material}");
    eval_script(&mut scene, Dialect::Pipe, &script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mesh = scene.get_part("p").unwrap_or_else(|e| panic!("{script}: {e}"));
    mesh.materials[usize::from(mesh.faces[0].mat_id)].color
}

#[test]
fn a_texture_without_a_color_is_not_tinted() {
    for argument in ["texture", "map", "base_color_texture"] {
        assert_eq!(color(&format!("mat(\"wood\", {argument}=\"wood.png\")")), [1.0; 4], "{argument}");
    }
    assert_eq!(color(r#"mat("wood", texture="wood.png", alpha=0.5)"#), [1.0, 1.0, 1.0, 0.5]);
}

#[test]
fn a_color_still_tints_the_texture() {
    assert_eq!(color(r#"mat("wood", color=(1, 0.5, 0), texture="wood.png")"#), [1.0, 0.5, 0.0, 1.0]);
}

#[test]
fn a_material_without_that_texture_keeps_the_grey() {
    let grey = color(r#"mat("steel", metallic=1)"#);
    assert!(grey[0] < 0.9 && grey == color(r#"mat("lamp", emissive=(1,1,1), emissive_texture="wood.png")"#), "{grey:?}");
}
