//! How a material of a GLB treats its alpha stays with it: opaque, blended, or cut out at a level.

use alchemesh_core::screen::Screen;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use serde_json::{json, Value};

fn parts_of(glb: &[u8]) -> (Value, &[u8]) {
    let len = u32::from_le_bytes(glb[12..16].try_into().expect("a length")) as usize;
    (serde_json::from_slice(&glb[20..20 + len]).expect("the JSON of a GLB"), &glb[20 + len..])
}

/// Two cubes with one material each, which `change` edits in the file.
fn file(change: impl Fn(usize, &mut Value)) -> Vec<u8> {
    file_of("a = box(1, 1, 1) | mat(\"leaf\", color=(1, 1, 1))\nb = box(1, 1, 1) | move(3, 0, 0) | mat(\"film\", color=(1, 1, 1))\n", change)
}

/// The file of a script, with the changes that `change` makes to each material.
fn file_of(script: &str, change: impl Fn(usize, &mut Value)) -> Vec<u8> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    let glb = scene.export_scene_glb_bytes(true).expect("a GLB");
    let (mut doc, rest) = parts_of(&glb);
    for (i, material) in doc["materials"].as_array_mut().expect("materials").iter_mut().enumerate() {
        change(i, material);
    }
    let mut text = serde_json::to_vec(&doc).expect("JSON");
    text.resize(text.len().next_multiple_of(4), b' ');
    let mut out = [b"glTF".as_slice(), &2u32.to_le_bytes(), &((20 + text.len() + rest.len()) as u32).to_le_bytes()].concat();
    out.extend((text.len() as u32).to_le_bytes());
    out.extend(b"JSON");
    out.extend(text);
    out.extend(rest);
    out
}

/// The materials of the scene that `script` makes with the file: mode, level and alpha of the colour.
fn after(script: &str, file: &[u8]) -> Vec<(String, Option<f64>, f64)> {
    let mut scene = Scene::new();
    scene.insert_asset("in.glb", file.to_vec());
    eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    let glb = scene.export_scene_glb_bytes(true).expect("a GLB");
    let read = |m: &Value| {
        let mode = m["alphaMode"].as_str().unwrap_or("OPAQUE").to_string();
        let alpha = m["pbrMetallicRoughness"]["baseColorFactor"][3].as_f64().unwrap_or(1.0);
        (mode, m["alphaCutoff"].as_f64().map(|level| (level * 1e4).round() / 1e4), alpha)
    };
    parts_of(&glb).0["materials"].as_array().expect("materials").iter().map(read).collect()
}

fn with(mode: &str, alpha: f64, level: Option<f64>) -> Vec<u8> {
    file(|_, material| {
        material["alphaMode"] = json!(mode);
        material["pbrMetallicRoughness"]["baseColorFactor"] = json!([1.0, 1.0, 1.0, alpha]);
        if let Some(level) = level {
            material["alphaCutoff"] = json!(level);
        }
    })
}

#[test]
fn each_mode_comes_out_as_it_went_in() {
    // An opaque material ignores its alpha, and 0.5 is the level of a file that gives none.
    for (mode, alpha, level, want) in [
        ("OPAQUE", 0.25, None, ("OPAQUE", None, 1.0)),
        ("BLEND", 1.0, None, ("BLEND", None, 1.0)),
        ("BLEND", 0.25, None, ("BLEND", None, 0.25)),
        ("MASK", 1.0, None, ("MASK", Some(0.5), 1.0)),
        ("MASK", 0.5, Some(0.3), ("MASK", Some(0.3), 0.5)),
    ] {
        let file = with(mode, alpha, level);
        for script in [
            "load_scene(\"in.glb\")\n",
            "p = load(\"in.glb\")\n",
            "p = load(\"in.glb\") | move(1, 2, 3) | rot(0, 0, 30)\n",
            "p = load_solid(\"in.glb\") | cut(box(0.2, 0.2, 5))\n",
        ] {
            for got in after(script, &file) {
                assert_eq!((got.0.as_str(), got.1, got.2), want, "{mode} {alpha} {level:?}: {script}");
            }
        }
    }
}

#[test]
fn materials_that_only_differ_in_their_alpha_rules_stay_apart() {
    let file = file(|i, material| {
        material["name"] = json!("same");
        material["alphaMode"] = json!("MASK");
        material["alphaCutoff"] = json!([0.2, 0.8][i % 2]);
    });
    let mut levels: Vec<_> = after("load_scene(\"in.glb\")\n", &file).into_iter().map(|(_, level, _)| level).collect();
    levels.sort_by(|a, b| a.partial_cmp(b).unwrap());
    assert_eq!(levels, [Some(0.2), Some(0.8)]);
}

#[test]
fn a_material_of_the_script_takes_the_place_of_the_one_of_the_file() {
    let file = with("MASK", 1.0, Some(0.3));
    for (step, want) in [("color(1, 0, 0)", ("OPAQUE", 1.0)), ("color(1, 0, 0, alpha=0.5)", ("BLEND", 0.5)), ("mat(\"glass\", alpha=0.25)", ("BLEND", 0.25))] {
        for (mode, level, alpha) in after(&format!("p = load(\"in.glb\") | {step}\n"), &file) {
            assert_eq!((mode.as_str(), level, alpha), (want.0, None, want.1), "{step}");
        }
    }
}

#[test]
fn a_material_in_json_keeps_its_rules_too() {
    let mut scene = Scene::new();
    scene.insert_asset("in.glb", with("MASK", 1.0, Some(0.3)));
    eval_script(&mut scene, Dialect::Pipe, "p = load(\"in.glb\")\n").unwrap();
    let materials = &scene.get_part("p").unwrap().materials;
    assert!(!materials.is_empty());
    for material in materials {
        let text = serde_json::to_string(material).unwrap();
        assert_eq!(&serde_json::from_str::<alchemesh_core::Material>(&text).unwrap(), material);
    }
}

#[test]
fn the_numbers_of_a_material_come_out_as_somebody_wrote_them() {
    // The engine keeps them with 32 bits, and JSON has 64: 0.3 must not come out as 0.30000001192092896.
    for hundredths in 1..100 {
        let [number, strength, index] = [0, 100, 200].map(|more| f64::from(hundredths + more) / 100.0);
        let written = json!({
            "alphaMode": "MASK",
            "alphaCutoff": number,
            "emissiveFactor": [number, number, number],
            "pbrMetallicRoughness": {"baseColorFactor": [number, number, number, number], "metallicFactor": number, "roughnessFactor": number},
            "extensions": {
                "KHR_materials_emissive_strength": {"emissiveStrength": strength},
                "KHR_materials_transmission": {"transmissionFactor": number},
                "KHR_materials_ior": {"ior": index},
            },
        });
        let mut scene = Scene::new();
        scene.insert_asset("in.glb", file(|_, material| *material = written.clone()));
        eval_script(&mut scene, Dialect::Pipe, "load_scene(\"in.glb\")\n").expect("a scene");
        let glb = scene.export_scene_glb_bytes(true).expect("a GLB");
        for material in parts_of(&glb).0["materials"].as_array().expect("materials") {
            let mut material = material.clone();
            material.as_object_mut().expect("a material").remove("name");
            assert_eq!(material, written);
        }
    }
}

#[test]
fn the_numbers_of_a_material_of_a_script_come_out_as_they_are_in_it() {
    let mut scene = Scene::new();
    let script = "p = box(1, 1, 1) | mat(\"m\", color=(1, 1, 1, 0.35), metallic=0.1, roughness=0.35, transmission=0.9, ior=1.33, emissive=(1, 1, 1), emissive_strength=2.7)\n";
    eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    for glb in [scene.export_scene_glb_bytes(true), scene.export_part_glb_bytes(Some("p"))] {
        let glb = glb.expect("a GLB");
        let (doc, _) = parts_of(&glb);
        let material = &doc["materials"][0];
        assert_eq!(material["pbrMetallicRoughness"], json!({"baseColorFactor": [1.0, 1.0, 1.0, 0.35], "metallicFactor": 0.1, "roughnessFactor": 0.35}));
        assert_eq!(material["extensions"]["KHR_materials_emissive_strength"]["emissiveStrength"], json!(2.7));
        assert_eq!(material["extensions"]["KHR_materials_transmission"]["transmissionFactor"], json!(0.9));
        assert_eq!(material["extensions"]["KHR_materials_ior"]["ior"], json!(1.33));
    }
}

#[test]
fn a_screen_hears_how_a_material_of_a_file_treats_its_alpha() {
    let on_screen = |script: &str, file: Vec<u8>| -> Vec<Value> {
        let mut scene = Scene::new();
        scene.insert_asset("in.glb", file);
        eval_script(&mut scene, Dialect::Pipe, script).expect(script);
        let mut screen = Screen::default();
        let shown = screen.show(&scene);
        let materials = shown.nodes.iter().flat_map(|node| screen.mesh(&node.mesh).expect("a mesh on the screen").materials);
        materials.map(|material| json!(material)).collect()
    };
    for (mode, level, blends, cutoff) in [("OPAQUE", None, false, None), ("BLEND", None, true, None), ("MASK", None, false, Some(0.5)), ("MASK", Some(0.25), false, Some(0.25))] {
        for material in on_screen("load_scene(\"in.glb\")\n", with(mode, 1.0, level)) {
            assert_eq!((&material["blends"], &material["cutoff"]), (&json!(blends), &json!(cutoff)), "{mode} {level:?}: {material}");
        }
    }
    // A script says all of it with the alpha of the colour.
    for (alpha, blends) in [(1.0, false), (0.25, true)] {
        let own = on_screen(&format!("p = box(1, 1, 1) | mat(\"glass\", alpha={alpha})\n"), Vec::new());
        assert_eq!((&own[0]["blends"], &own[0]["cutoff"], &own[0]["opacity"]), (&json!(blends), &Value::Null, &json!(alpha)));
    }
}

/// Whether each part of the scene lets something through: in its file, and on a screen.
fn lets_through(script: &str, file: Vec<u8>) -> [Vec<bool>; 2] {
    let mut scene = Scene::new();
    scene.insert_asset("in.glb", file);
    eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    let glb = scene.export_scene_glb_bytes(true).expect("a GLB");
    let doc = parts_of(&glb).0;
    let primitives = doc["meshes"].as_array().expect("meshes").iter().flat_map(|mesh| mesh["primitives"].as_array().expect("primitives"));
    let in_file = primitives.map(|primitive| primitive["material"].as_u64().is_some_and(|at| doc["materials"][at as usize]["alphaMode"] == "BLEND")).collect();
    let mut screen = Screen::default();
    let shown = screen.show(&scene);
    let meshes = shown.nodes.iter().map(|node| screen.mesh(&node.mesh).expect("a mesh on the screen"));
    [in_file, meshes.flat_map(|mesh| mesh.groups.iter().map(|group| mesh.materials[group.material].blends).collect::<Vec<_>>()).collect()]
}

#[test]
fn a_colour_that_lets_something_through_does_so_in_the_file_and_on_a_screen() {
    for (steps, want) in [
        ("vcolor(color=(1, 0, 0, 0.3))", vec![true]),
        ("vcolor(color=(1, 0, 0, 0.3), faces=top)", vec![true]),
        ("mat(\"paint\") | vcolor(color=(1, 0, 0, 0.3))", vec![true]),
        ("vcolor(color=(1, 0, 0))", vec![false]),
        ("mat(\"paint\") | vcolor(color=(1, 0, 0))", vec![false]),
        // Each material on its own: only the top has a colour that lets something through.
        ("mat(\"side\") | mat(\"lid\", faces=top) | vcolor(color=(1, 0, 0, 0.3), faces=top)", vec![false, true]),
    ] {
        assert_eq!(lets_through(&format!("p = box(1, 1, 1) | {steps}\n"), Vec::new()), [want.clone(), want], "{steps}");
    }
}

#[test]
fn an_opaque_material_of_a_file_ignores_the_alpha_of_its_vertices() {
    let script = "a = box(1, 1, 1) | mat(\"paint\") | vcolor(color=(1, 0, 0, 0.3))\n";
    for (mode, want) in [(None, false), (Some("OPAQUE"), false), (Some("BLEND"), true)] {
        let file = file_of(script, |_, material| {
            material.as_object_mut().expect("a material").remove("alphaMode");
            if let Some(mode) = mode {
                material["alphaMode"] = json!(mode);
            }
        });
        for load in ["load_scene(\"in.glb\")\n", "p = load(\"in.glb\")\n"] {
            assert_eq!(lets_through(load, file.clone()), [vec![want], vec![want]], "{mode:?}: {load}");
        }
    }
}
