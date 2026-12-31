//! A material by a name that people know, and colours as people write them.

use alchemesh_core::{Material, Scene};
use alchemesh_lang::{eval_script, Dialect};

/// The scene of a script, and what it warned about.
fn run(script: &str) -> (Scene, String) {
    let mut scene = Scene::new();
    let said = eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    (scene, said.warnings.join("\n"))
}

/// The material of a box after this step.
fn look(step: &str) -> Material {
    let (scene, _) = run(&format!("p = box(1, 1, 1) | {step}"));
    let mesh = scene.get_part("p").expect("the part is in the scene");
    mesh.materials[usize::from(mesh.faces[0].mat_id)].clone()
}

fn bytes(color: [f32; 4]) -> [u8; 4] {
    color.map(|channel| (channel * 255.0).round() as u8)
}

fn refusal(script: &str) -> String {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).expect_err("this has to be refused")
}

#[test]
fn a_known_name_alone_looks_like_its_material() {
    // Red, green and blue as a person would order them, and whether it is metal.
    for (name, warm, metal) in [
        ("steel", false, true), ("brushed steel", false, true), ("iron", false, true), ("aluminium", false, true),
        ("chrome", false, true), ("copper", true, true), ("brass", true, true), ("gold", true, true),
        ("oak", true, false), ("walnut", true, false), ("pine", true, false), ("brick", true, false), ("leather", true, false),
        ("concrete", false, false), ("marble", false, false), ("granite", false, false), ("tile", false, false),
        ("plastic", false, false), ("rubber", false, false), ("ceramic", false, false), ("fabric", false, false), ("paper", false, false),
    ] {
        let it = look(&format!("mat(\"{name}\")"));
        let [r, g, b, _] = it.color;
        assert_eq!(r > g + 0.05 && g > b, warm, "{name}: {:?}", it.color);
        assert_eq!(it.metallic > 0.5, metal, "{name}");
        assert_eq!(it.name, name);
    }
    let brightness = |name: &str| look(&format!("mat(\"{name}\")")).color[..3].iter().sum::<f32>();
    assert!(brightness("rubber") < brightness("iron") && brightness("iron") < brightness("steel"));
    assert!(brightness("walnut") < brightness("oak") && brightness("oak") < brightness("pine"));
    assert!(look("mat(\"chrome\")").roughness < look("mat(\"steel\")").roughness);
    assert!(look("mat(\"glass\")").transmission > 0.5, "one sees through glass");
}

#[test]
fn every_name_of_the_reference_is_known() {
    let (_, after) = alchemesh_lang::SPEC_PIPE.split_once("alone looks right: ").expect("the reference has the names");
    let (names, _) = after.split_once(';').expect("the list has an end");
    assert!(names.split(' ').count() > 15, "{names}");
    let label = look("mat(\"seat\")");
    for name in names.split(' ') {
        assert_ne!(look(&format!("mat(\"{name}\")")).color, label.color, "{name}");
    }
}

#[test]
fn a_name_is_the_same_however_it_is_written() {
    let steel = look("mat(\"brushed steel\")");
    for name in ["Brushed Steel", "brushed_steel", "brushed-steel", " brushed steel "] {
        let it = look(&format!("mat(\"{name}\")"));
        assert_eq!((it.color, it.metallic, it.roughness), (steel.color, steel.metallic, steel.roughness), "{name}");
    }
    assert_eq!(look("mat(\"aluminum\")").color, look("mat(\"aluminium\")").color);
    assert_eq!(look("mat(\"wood\")").color, look("mat(\"oak\")").color);
}

#[test]
fn what_the_script_writes_wins() {
    let steel = look("mat(\"steel\")");
    let rough = look("mat(\"steel\", roughness=0.9)");
    assert_eq!((rough.roughness, rough.color, rough.metallic), (0.9, steel.color, steel.metallic));
    let blue = look("mat(\"steel\", color=(0.25, 0.5, 1))");
    assert_eq!((blue.color, blue.metallic, blue.roughness), ([0.25, 0.5, 1.0, 1.0], steel.metallic, steel.roughness));
}

#[test]
fn a_material_described_in_full_is_only_labelled_by_its_name() {
    for (rest, metallic, roughness) in [
        ("color=(0.5, 0.25, 0.125), roughness=0.75", 0.0, 0.75),
        ("(0.5, 0.25, 0.125), 1", 1.0, 0.5),
        ("color=(0.5, 0.25, 0.125), alpha=1", 0.0, 0.5),
        ("color=(0.5, 0.25, 0.125), emissive=(1, 0, 0)", 0.0, 0.5),
        ("color=(0.5, 0.25, 0.125), transmission=0.5", 0.0, 0.5),
    ] {
        for name in ["gold", "nothing like it"] {
            let it = look(&format!("mat(\"{name}\", {rest})"));
            assert_eq!((it.color, it.metallic, it.roughness), ([0.5, 0.25, 0.125, 1.0], metallic, roughness), "{name}, {rest}");
        }
    }
}

#[test]
fn an_unknown_name_stays_a_label_and_a_near_one_gets_a_hint() {
    let plain = look("mat(\"seat\")");
    assert_eq!((plain.color, plain.metallic, plain.roughness), ([0.78, 0.80, 0.84, 1.0], 0.0, 0.5));
    for (name, meant) in [("alumnium", "aluminium"), ("concret", "concrete"), ("dark oak", "oak"), ("Old Bricks", "bricks")] {
        let (_, said) = run(&format!("p = box(1, 1, 1) | mat(\"{name}\")"));
        assert!(said.contains(&format!("\"{meant}\"")), "{name}: {said}");
    }
    for step in ["mat(\"seat\")", "mat(\"steel\")", "mat(\"lid\")", "mat(\"dark oak\", color=(0.2, 0.1, 0))"] {
        let (_, said) = run(&format!("p = box(1, 1, 1) | {step}"));
        assert!(!said.contains("Did you mean"), "{step}: {said}");
    }
}

#[test]
fn a_color_is_a_code_or_a_name_wherever_there_is_one() {
    for step in ["mat(\"x\", color=\"#8a5a2b\")", "color(\"#8A5A2B\")", "mat(\"x\", \"#8a5a2b\")", "color(\"#8a5a2bff\")"] {
        assert_eq!(bytes(look(step).color), [0x8a, 0x5a, 0x2b, 0xff], "{step}");
    }
    assert_eq!(bytes(look("color(\"#f80\")").color), [0xff, 0x88, 0x00, 0xff]);
    // The green of a screen is lime. CSS gives this name to a darker one.
    for (name, expected) in [("red", [255, 0, 0]), ("Teal", [0, 128, 128]), ("dark green", [0, 100, 0]), ("grey", [128, 128, 128])] {
        assert_eq!(bytes(look(&format!("mat(\"x\", color=\"{name}\")")).color)[..3], expected, "{name}");
    }
    assert_eq!(bytes(look("color(\"red\", alpha=0.5)").color), [255, 0, 0, 128]);
    assert_eq!(look("mat(\"lamp\", color=\"white\", emissive=\"#ff0000\")").emissive, [1.0, 0.0, 0.0]);

    let (scene, _) = run("p = box(1, 1, 1) | vcolor(low=\"black\", high=\"red\")\nlight(\"point\", at=(0, 0, 3), color=\"#ff8000\")");
    assert!(scene.get_part("p").expect("the part").faces.iter().flat_map(|face| &face.colors).all(|c| c[1] == 0.0 && c[2] == 0.0));
    let (written, _) = run("p = box(1, 1, 1)\nlight(\"point\", at=(0, 0, 3), color=(1, 128/255, 0))");
    let light = |scene: &Scene| format!("{:?}", scene.lights().first().expect("a light").color.map(|c| (c * 255.0).round()));
    assert_eq!(light(&scene), light(&written));
}

#[test]
fn a_color_works_in_every_form_of_the_language() {
    let script = "tones = [\"red\", \"#00f\"]\n\
        def painted(m, c=\"teal\") = m | color(c)\n\
        a = box(1, 1, 1) | painted()\n\
        b = color(box(1, 1, 1, at=(2, 0, 0)), tones[1])\n\
        c = union([box(1, 1, 1, at=(4 + 2*i, 0, 0)) | color(tones[i]) for i in range(2)])";
    let (scene, _) = run(script);
    let first = |part: &str| bytes(scene.get_part(part).expect("the part").materials[0].color);
    assert_eq!((first("a"), first("b"), first("c")), ([0, 128, 128, 255], [0, 0, 255, 255], [255, 0, 0, 255]));
}

#[test]
fn a_color_that_nobody_knows_is_refused_with_a_way_out() {
    for color in ["rainbow", "#12", "#12345g", "currentcolor", ""] {
        let said = refusal(&format!("p = box(1, 1, 1) | color(\"{color}\")"));
        assert!(said.contains("line 1") && said.contains("#8a5a2b"), "{color}: {said}");
    }
}
