//! Every way to open a file in a script says what it leaves out.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// A scene file with a part, and with what `others` adds to it.
fn scene_file(others: &str) -> Vec<u8> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("a = box(1, 2, 3)\n{others}")).expect("a scene");
    scene.export_scene_glb_bytes(true).expect("a scene file")
}

fn warnings(call: &str, file: &[u8]) -> Vec<String> {
    let mut scene = Scene::new();
    scene.insert_asset("scene.glb", file.to_vec());
    eval_script(&mut scene, Dialect::Pipe, call).expect(call).warnings
}

const CALLS: [&str; 3] = ["b = load(\"scene.glb\")\n", "load_scene(\"scene.glb\")\n", "b = load_solid(\"scene.glb\")\n"];

#[test]
fn a_scene_says_that_its_cameras_and_lights_stay_out() {
    let camera = "camera(eye=(9, 9, 9), target=(0, 0, 0))\n";
    let lights = "sun(at=(0, 0, 9))\nlight(\"point\", at=(0, 0, 5))\n";
    for (others, lost) in [
        (camera.to_string(), "cameras"),
        (lights.to_string(), "lights"),
        (format!("{camera}{lights}"), "cameras, lights"),
    ] {
        let file = scene_file(&others);
        for call in CALLS {
            let seen = warnings(call, &file);

            // The order of the two is the order of the nodes in the file.
            let mut kinds: Vec<&str> = seen
                .iter()
                .filter_map(|warning| warning.split_once("GLB features not kept on import: "))
                .flat_map(|(_, kinds)| kinds.split(", "))
                .collect();
            kinds.sort_unstable();
            assert_eq!(kinds.join(", "), lost, "{call}: {seen:?}");
        }
    }
}

#[test]
fn a_scene_with_parts_alone_opens_without_a_warning() {
    let file = scene_file("");

    for call in CALLS {
        assert_eq!(warnings(call, &file), Vec::<String>::new(), "{call}");
    }
}

#[test]
fn other_formats_warn_too() {
    let mut scene = Scene::new();
    let file = "v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl steel\nf 1 2 3\n";
    scene.insert_asset("part.obj", file.as_bytes().to_vec());

    let seen = eval_script(&mut scene, Dialect::Pipe, "b = load(\"part.obj\")\n").expect("a part").warnings;

    let said = |warning: &String| warning.contains("load") && warning.contains("OBJ features not kept on import: materials");
    assert!(seen.iter().any(said), "{seen:?}");
}
