//! How much glass bends the light, as a screen gets it.

use alchemesh_core::screen::Screen;
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};

const GLASS: &str = "transmission=1, roughness=0";

/// The index of each material of the part `ball`.
fn indexes(script: &str, file: Option<Vec<u8>>) -> Vec<f32> {
    let mut scene = Scene::new();
    if let Some(file) = file {
        scene.insert_asset("glass.glb", file);
    }
    let mut session = Session::new(scene, DEFAULT_MEMORY);
    session.run(script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mut screen = Screen::default();
    let shown = screen.show(session.scene());
    let node = shown.nodes.iter().find(|node| node.name == "ball").expect("the part is in the scene");
    screen.mesh(&node.mesh).expect("the part is on the screen").materials.iter().map(|material| material.ior).collect()
}

/// A triangle of glass that another program wrote.
fn glb(ior: f32) -> Vec<u8> {
    let corners: Vec<u8> = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.].iter().flat_map(|number| number.to_le_bytes()).collect();
    let mut text = format!(
        r#"{{"asset":{{"version":"2.0"}},"scene":0,"scenes":[{{"nodes":[0]}}],"nodes":[{{"mesh":0}}],"meshes":[{{"primitives":[{{"attributes":{{"POSITION":0}},"material":0}}]}}],"materials":[{{"name":"water","extensions":{{"KHR_materials_transmission":{{"transmissionFactor":1}},"KHR_materials_ior":{{"ior":{ior}}}}}}}],"extensionsUsed":["KHR_materials_transmission","KHR_materials_ior"],"accessors":[{{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[1,1,0]}}],"bufferViews":[{{"buffer":0,"byteLength":36}}],"buffers":[{{"byteLength":36}}]}}"#
    );
    while text.len() % 4 != 0 {
        text.push(' ');
    }
    let part = |kind: &[u8; 4], data: &[u8]| [&(data.len() as u32).to_le_bytes()[..], kind, data].concat();
    let parts = [part(b"JSON", text.as_bytes()), part(b"BIN\0", &corners)].concat();
    [b"glTF", &2u32.to_le_bytes()[..], &(parts.len() as u32 + 12).to_le_bytes(), &parts].concat()
}

#[test]
fn glass_bends_the_light_as_much_as_the_script_says() {
    for (script, expected) in [
        (format!("ball = box(4, 4, 4) | mat(\"glass\", {GLASS}, ior=1.33)"), vec![1.33]),
        (format!("n = 1.3\nball = box(4, 4, 4) | mat(\"glass\", {GLASS}, ior=n + 0.03)"), vec![1.33]),
        (format!("def clear(x, i=1.33) = x | mat(\"glass\", {GLASS}, ior=i)\nball = clear(box(4, 4, 4))"), vec![1.33]),
        (format!("ball = box(4, 4, 4) | mat(\"glass\", {GLASS}, ior=1.3) | mat(\"top\", {GLASS}, ior=1.6, faces=\"top\")"), vec![1.3, 1.6]),
    ] {
        assert_eq!(indexes(&script, None), expected, "{script}");
    }
}

#[test]
fn glass_without_an_index_is_the_usual_one_and_so_is_a_part_without_a_material() {
    assert_eq!(indexes(&format!("ball = box(4, 4, 4) | mat(\"glass\", {GLASS})"), None), [1.5]);
    assert_eq!(indexes("ball = box(4, 4, 4)", None), [1.5]);
}

#[test]
fn an_index_that_no_glass_has_stops_at_the_nearest_one() {
    for (written, expected) in [("0.2", 1.0), ("9", 3.0)] {
        assert_eq!(indexes(&format!("ball = box(4, 4, 4) | mat(\"glass\", {GLASS}, ior={written})"), None), [expected]);
    }
}

#[test]
fn glass_of_a_file_keeps_its_index() {
    assert_eq!(indexes("ball = load(\"glass.glb\")", Some(glb(1.33))), [1.33]);
}
