//! A file without some parts of its scene is the scene that the screen shows while they are hidden.
//!
//! Each file is read again. The volumes come from the measures in the script, so nothing here looks at how a
//! part leaves.

use alchemesh_app::export_without;
use alchemesh_core::convert::load_scene_from_bytes;
use alchemesh_core::{ConvertOptions, Format, Scene, Unit};
use alchemesh_lang::{eval_script, Dialect};

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).expect("the script works");
    scene
}

fn hidden(names: &[&str]) -> Vec<String> {
    names.iter().map(ToString::to_string).collect()
}

/// The volume and the middle of everything in a file.
fn written(script: &str, extension: &str, names: &[&str]) -> (f64, [f64; 3]) {
    let bytes = export_without(&mut scene(script), extension, &hidden(names)).expect(extension);
    let format = Format::from_path(std::path::Path::new(&format!("a.{extension}"))).expect(extension);
    let options = ConvertOptions { to_unit: Some(Unit::Millimeter), ..ConvertOptions::default() };
    let mesh = load_scene_from_bytes(&bytes, format, &options).expect(extension).scene.merged_scene_mesh().expect("a mesh");
    (mesh.signed_volume(), mesh.middle().to_array())
}

fn glb(script: &str, names: &[&str]) -> serde_json::Value {
    let bytes = export_without(&mut scene(script), "glb", &hidden(names)).expect("a GLB");
    let length = u32::from_le_bytes(bytes[12..16].try_into().expect("four bytes")) as usize;
    serde_json::from_slice(&bytes[20..20 + length]).expect("the JSON of the GLB")
}

fn near(found: f64, expected: f64, what: &str) {
    assert!((found - expected).abs() < 1e-2, "{what}: {found} is not {expected}");
}

const EVERY: [&str; 3] = ["glb", "stl", "3mf"];

/// 10 x 10 x 10 less a hole of 2 x 2 x 10.
#[test]
fn the_hole_stays_when_the_tool_that_cut_it_is_hidden() {
    for extension in EVERY {
        let (volume, _) = written("tool = box(2, 2, 30)\nblock = box(10, 10, 10) | cut(tool)\n", extension, &["tool"]);

        near(volume, 960., extension);
    }
}

#[test]
fn copies_stay_when_the_part_that_they_copy_is_hidden() {
    for extension in EVERY {
        let (volume, middle) = written("leg = box(2, 2, 5)\nlegs = inst(leg, at=[(20, 0, 0), (40, 0, 0)])\n", extension, &["leg"]);

        near(volume, 2. * 20., extension);
        near(middle[0], 30., extension);
    }
}

#[test]
fn a_part_stays_when_its_copies_are_hidden() {
    let script = "leg = box(2, 2, 5)\nlegs = inst(leg, at=[(20, 0, 0), (40, 0, 0)])\n";
    let names: Vec<String> = scene(script).placed_nodes().map(|node| node.name.to_string()).filter(|name| name != "leg").collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    assert_eq!(names.len(), 2);
    for extension in EVERY {
        let (volume, middle) = written(script, extension, &names);

        near(volume, 20., extension);
        near(middle[0], 0., extension);
    }
}

/// The bulb is 20 below the pivot and turns 45 degrees with the arm, which is the part that hides.
#[test]
fn a_part_stays_where_its_joint_took_it_when_another_part_of_the_joint_is_hidden() {
    let script = "arm = box(4, 4, 10, at=(0, 0, 295))\nbulb = box(6, 6, 6, at=(0, 0, 280))\njoint(\"head\", [\"arm\", \"bulb\"], at=(0, 0, 300))\naim(\"head\", (300, 0, 0), along=(0, 0, -1))\n";
    let side = 20. * std::f64::consts::FRAC_1_SQRT_2;
    for extension in EVERY {
        let (volume, middle) = written(script, extension, &["arm"]);

        near(volume, 216., extension);
        near(middle[0], side, extension);
        near(middle[2], 300. - side, extension);
    }
}

#[test]
fn what_moves_still_moves_when_another_part_is_hidden() {
    let file = glb("still = box(1, 1, 1)\nwheel = box(4, 1, 1) | rot(0, 0, animate(0, 360, seconds=2))\n", &["still"]);

    let names: Vec<&str> = file["nodes"].as_array().expect("nodes").iter().filter(|node| node["mesh"].is_u64()).map(|node| node["name"].as_str().expect("a name")).collect();
    assert_eq!(names, ["wheel"]);
    let target = &file["animations"][0]["channels"][0]["target"]["node"];
    assert_eq!(file["nodes"][target.as_u64().expect("something moves") as usize]["name"], "wheel");
}

#[test]
fn the_scene_keeps_the_parts_that_a_file_leaves_out() {
    let mut scene = scene("a = box(1, 1, 1)\nb = box(2, 1, 1, at=(5, 0, 0))\n");
    let before = export_without(&mut scene, "glb", &[]).expect("the whole scene");

    export_without(&mut scene, "glb", &hidden(&["b"])).expect("a part of it");

    assert_eq!(export_without(&mut scene, "glb", &[]).expect("the whole scene"), before);
}

#[test]
fn a_name_that_the_scene_does_not_have_is_an_error_that_names_it() {
    let error = export_without(&mut scene("a = box(1, 1, 1)\n"), "stl", &hidden(&["lid"])).expect_err("no part has this name");

    assert!(error.contains("lid"), "{error}");
}

/// Alchemesh writes STEP and does not read it, so this one counts the solids.
#[test]
fn a_step_file_has_a_solid_for_each_part_that_stays() {
    let script = "tool = box(2, 2, 30)\nblock = box(10, 10, 10) | cut(tool)\nlid = box(1, 1, 1, at=(20, 0, 0))\n";
    let solids = |names: &[&str]| {
        let bytes = export_without(&mut scene(script), "step", &hidden(names)).expect("a STEP file");
        String::from_utf8(bytes).expect("text").matches("MANIFOLD_SOLID_BREP(").count()
    };

    assert_eq!((solids(&[]), solids(&["tool"]), solids(&["tool", "lid"])), (3, 2, 1));
}
