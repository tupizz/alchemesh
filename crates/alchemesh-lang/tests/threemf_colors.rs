//! What a slicer finds in a `.3mf`: which filament each part and each painted face asks for.

use alchemesh_core::export::write_3mf_bytes_with_unit;
use alchemesh_core::import::read_3mf_parts;
use alchemesh_core::{PolyMesh, Scene, Unit};
use alchemesh_lang::{eval_script, Dialect};

const RED: [u8; 3] = [255, 0, 0];
const BLUE: [u8; 3] = [0, 0, 255];
const WHITE: [u8; 3] = [255, 255, 255];

fn scene_of(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).expect("valid script");
    scene
}

fn file_of(script: &str) -> Vec<u8> {
    scene_of(script).export_scene_bytes("3mf").expect("3mf")
}

/// The archive stores its entries as they are, so the XML can be read in place.
fn xml_of(file: &[u8]) -> String {
    String::from_utf8_lossy(file).into_owned()
}

fn read(file: &[u8]) -> Vec<(String, PolyMesh)> {
    read_3mf_parts(file).expect("readable 3mf").1
}

fn part<'a>(parts: &'a [(String, PolyMesh)], name: &str) -> &'a PolyMesh {
    &parts.iter().find(|(is, _)| is == name).expect("part").1
}

/// The area in mm2 that has this color.
fn area_in(mesh: &PolyMesh, color: [u8; 3]) -> f64 {
    let is = |face: usize| {
        mesh.materials.get(mesh.faces[face].mat_id as usize).is_some_and(|material| {
            (0..3).all(|i| (material.color[i] * 255.0).round() as u8 == color[i])
        })
    };
    (0..mesh.faces.len()).filter(|&face| is(face)).map(|face| mesh.face_area(face)).sum()
}

#[test]
fn each_part_of_a_3mf_has_its_color() {
    let parts = read(&file_of(
        "cup = box(10, 10, 10) | mat(\"clay\", color=(1, 0, 0))\nlid = box(10, 10, 2, z0=10) | color(0, 0, 1)",
    ));

    assert!((area_in(part(&parts, "cup"), RED) - 600.0).abs() < 1e-3);
    assert!((area_in(part(&parts, "lid"), BLUE) - 280.0).abs() < 1e-3);
}

#[test]
fn a_painted_face_of_a_3mf_has_its_own_color() {
    let parts = read(&file_of("sign = box(10, 10, 10) | color(1, 0, 0) | color(1, 1, 1, faces=\"top\")"));

    let sign = part(&parts, "sign");
    assert!((area_in(sign, WHITE) - 100.0).abs() < 1e-3);
    assert!((area_in(sign, RED) - 500.0).abs() < 1e-3);
}

/// `OrcaSlicer` keeps one color of each group and reads only the group of the part, never the one of a triangle.
#[test]
fn a_slicer_that_reads_one_color_for_each_part_gets_the_one_that_covers_most_of_it() {
    let xml = xml_of(&file_of(
        "sign = box(10, 10, 10) | color(1, 1, 1) | color(1, 0, 0, faces=\"side\")\nbase = box(20, 20, 2, z0=-9) | color(1, 0, 0)",
    ));

    let groups: Vec<(&str, &str)> = xml
        .split("<m:colorgroup id=\"")
        .skip(1)
        .map(|group| {
            let (id, rest) = group.split_once('"').expect("id");
            let inside = rest.split_once("</m:colorgroup>").expect("end of the group").0;
            assert_eq!(inside.matches("<m:color ").count(), 1, "{inside}");
            (id, inside.split("color=\"").nth(1).expect("color").split_once('"').expect("end of the color").0)
        })
        .collect();
    assert_eq!(groups.len(), 2, "one group for red and one for white: {groups:?}");
    let red = groups.iter().find(|(_, color)| *color == "#FF0000").expect("red").0;
    for name in ["sign", "base"] {
        let object = xml.split("<object ").find(|object| object.contains(&format!("name=\"{name}\""))).expect("object");
        let head = object.split_once('>').expect("end of the tag").0;
        assert!(head.contains(&format!("pid=\"{red}\"")), "{head}");
    }
}

#[test]
fn a_part_without_a_color_is_the_gray_of_the_screen_beside_a_part_with_one() {
    let parts = read(&file_of("cup = box(10, 10, 10) | color(1, 0, 0)\nlid = box(10, 10, 2, z0=10)"));

    // #C7CCD6 is what the page and the pictures draw for a part without a material.
    assert!((area_in(part(&parts, "lid"), [0xC7, 0xCC, 0xD6]) - 280.0).abs() < 1e-3);
}

#[test]
fn a_scene_without_colors_asks_for_no_filament() {
    let xml = xml_of(&file_of("cup = box(10, 10, 10)\nlid = box(10, 10, 2, z0=10)"));

    assert!(!xml.contains("color") && !xml.contains("pid="), "{}", &xml[..600]);
}

#[test]
fn a_3mf_of_one_part_has_its_color_too() {
    let scene = scene_of("cup = box(10, 10, 10) | color(0, 0, 1)");
    let file = write_3mf_bytes_with_unit(scene.get_part("cup").expect("cup"), Unit::Millimeter).expect("3mf");

    assert!((area_in(&read(&file)[0].1, BLUE) - 600.0).abs() < 1e-3);
}
