//! Colours as people write them.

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
