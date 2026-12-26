//! A STEP file has a jointed part where the screen shows it.

use alchemesh_cad::{export_scene_to_path, import_step_bytes};
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

#[test]
fn a_hanging_bar_that_looks_to_the_side_lies_in_the_file() {
    let mut scene = Scene::new();
    let script = "units(\"mm\")\nbar = box(10, 20, 100, at=(0, 0, -50))\njoint(\"hinge\", \"bar\", at=(0, 0, 0))\naim(\"hinge\", (300, 0, 0), along=(0, 0, -1))\n";
    eval_script(&mut scene, Dialect::Pipe, script).expect("the script works");
    let path = std::env::temp_dir().join(format!("alchemesh-posed-{}.step", std::process::id()));

    export_scene_to_path(&scene, &path, "front", 64).expect("a STEP file");

    let bytes = std::fs::read(&path).expect("the file is there");
    std::fs::remove_file(&path).expect("the file goes away");
    let size = import_step_bytes(&bytes).expect("a STEP file").scene.merged_scene_mesh().expect("a mesh").aabb().size().to_array();
    let longest = size.iter().zip([100., 20., 10.]).map(|(found, expected)| (found - expected).abs()).fold(0., f64::max);
    assert!(longest < 1e-6, "{size:?}");
}
