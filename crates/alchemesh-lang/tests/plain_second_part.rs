//! What a second part without a material looks like after `add`, `cut` and
//! `intersect`. The shape of the parts and the way they meet do not change it, so most cases have a
//! box and a round part.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_person::Body;
use std::sync::LazyLock;

static BODY: LazyLock<Body> =
    LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

/// The part `p` of a script: the area of each material that some face has, by name.
fn areas(step: &str) -> Vec<(String, f64)> {
    let script = format!(
        r#"
_red = box(20, 20, 20) | mat("red", color=(1, 0, 0))
_blue = box(20, 20, 20) | mat("blue", color=(0, 0, 1))
_green = box(20, 20, 20) | mat("green", color=(0, 1, 0))
_row = _red | add(_green, at=(20, 0, 0)) | add(_blue, at=(40, 0, 0))
_plain = box(20, 20, 20)
p = {step}
"#
    );
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &script).unwrap_or_else(|error| panic!("{step}: {error}"));
    let part = scene.get_part("p").expect("part p");
    let mut areas: Vec<(String, f64)> = part.materials.iter().map(|m| (m.name.clone(), 0.0)).collect();
    for (index, face) in part.faces.iter().enumerate() {
        areas[usize::from(face.mat_id)].1 += part.face_area(index);
    }
    areas.retain(|(_, area)| *area > 0.0);
    areas.sort_by(|a, b| a.0.cmp(&b.0));
    areas
}

fn assert_materials(step: &str, expected: &[&str]) {
    let found = areas(step);
    let names: Vec<&str> = found.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, expected, "{step}");
}

#[test]
fn a_plain_part_added_to_a_part_of_one_color_gets_that_color() {
    assert_materials("_red | add(_plain, at=(10, 0, 0))", &["red"]);
    assert_materials("_red | add(_plain, at=(20, 0, 0))", &["red"]);
    assert_materials("_red | add(_plain, at=(60, 0, 0))", &["red"]);
    assert_materials("_red | add(sphere(8), at=(10, 0, 0))", &["red"]);
    assert_materials("_red | add(sphere(8), at=(60, 0, 0))", &["red"]);
}

/// Nothing in the script says which of the colors it should take.
#[test]
fn a_plain_part_added_to_a_part_of_many_colors_stays_gray() {
    let all = ["blue", "default", "green", "red"];
    assert_materials("_row | add(_plain, at=(50, 0, 0))", &all);
    assert_materials("_row | add(_plain, at=(90, 0, 0))", &all);
    assert_materials("_row | add(sphere(8), at=(50, 0, 0))", &all);
    assert_materials("_row | add(sphere(8), at=(90, 0, 0))", &all);
}

/// Something that a person holds is not made of skin.
#[test]
fn a_plain_part_in_the_hand_of_a_person_stays_gray() {
    alchemesh_core::made::make_with(|name| Ok(BODY.answer(name.trim_start_matches("person:"))));
    let gray = |step: &str| areas(step).iter().find(|(name, _)| name == "default").map_or(0.0, |(_, area)| *area);
    // Both reach out of the hand, which hides a part of them. The whole box has 0.0216 and the ball 0.0314.
    let of_box = gray("person() | add(box(0.06, 0.06, 0.06), at=(0.27, -0.05, 0.76))");
    assert!((0.01..0.0217).contains(&of_box), "{of_box}");
    let of_ball = gray("person() | add(sphere(0.05), at=(0.27, -0.05, 0.76))");
    assert!((0.01..0.0315).contains(&of_ball), "{of_ball}");
}

#[test]
fn a_hole_of_a_plain_tool_gets_the_first_color_of_the_part() {
    assert_materials("_red | cut(box(8, 8, 40))", &["red"]);
    assert_materials("_red | cut(box(8, 8, 8), at=(0, 0, 8))", &["red"]);
    assert_materials("_red | cut(cyl(r=4, h=40))", &["red"]);
    // In the blue end: five sides of the red cube, and the four walls of the hole.
    let holed = areas("_row | cut(box(4, 4, 40), at=(40, 0, 0))");
    let names: Vec<&str> = holed.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["blue", "green", "red"]);
    assert!((holed[2].1 - (5.0 * 400.0 + 4.0 * 4.0 * 20.0)).abs() < 1e-6, "{holed:?}");
}

/// The second part only says where the first one ends. What shows there is the inside of the first.
#[test]
fn what_a_plain_part_leaves_of_another_gets_the_first_color_of_that_part() {
    assert_materials("_red | intersect(box(8, 8, 40))", &["red"]);
    assert_materials("_red | intersect(_plain, at=(10, 0, 0))", &["red"]);
    assert_materials("_red | intersect(_plain, at=(10, 10, 10))", &["red"]);
    assert_materials("_red | intersect(sphere(12))", &["red"]);
    assert_materials("_red | intersect(cyl(r=4, h=40))", &["red"]);
    // The end, the top and the bottom of the red cube, and both long sides that the box cuts.
    for cutter in ["box(80, 8, 40, at=(20, 0, 0))", "box(80, 8, 40, at=(20, 0, 0)) | rot(180, 0, 0)"] {
        let left = areas(&format!("_row | intersect({cutter})"));
        let names: Vec<&str> = left.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(names, ["blue", "green", "red"]);
        assert!((left[2].1 - (3.0 * 8.0 * 20.0 + 2.0 * 60.0 * 20.0)).abs() < 1e-6, "{left:?}");
    }
    let round = areas("_row | intersect(cyl(r=4, h=80, axis=x, at=(20, 0, 0)))");
    let names: Vec<&str> = round.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["blue", "red"], "only the two ends keep a color of the row");
}

/// The first color was painted over, and no face shows it.
#[test]
fn a_color_that_was_painted_over_does_not_count() {
    let blue = r#"_red | mat("blue", color=(0, 0, 1))"#;
    assert_materials(&format!("{blue} | cut(box(8, 8, 40))"), &["blue"]);
    assert_materials(&format!("{blue} | cut(cyl(r=4, h=40))"), &["blue"]);
    assert_materials(&format!("{blue} | intersect(box(8, 8, 40))"), &["blue"]);
    assert_materials(&format!("{blue} | intersect(sphere(12))"), &["blue"]);
    assert_materials(&format!("{blue} | add(_plain, at=(10, 0, 0))"), &["blue"]);
    assert_materials(&format!("{blue} | add(sphere(8), at=(10, 0, 0))"), &["blue"]);
}

/// The part that receives a list has the colors it had before the first of them.
#[test]
fn a_plain_part_in_a_list_does_not_depend_on_the_others() {
    assert_materials("_red | add([_blue | move(-40, 0, 0), _plain | move(40, 0, 0)])", &["blue", "red"]);
    assert_materials("_red | add([_blue | move(-10, 0, 0), _plain | move(-15, 5, 0)])", &["blue", "red"]);
    assert_materials("[_red, _blue | move(-40, 0, 0), _plain | move(40, 0, 0)] | move(1, 0, 0)", &["blue", "red"]);
    assert_materials(
        r#"_red | cut([cyl(r=2, h=40) | mat("blue") | move(-5, 0, 0), cyl(r=2, h=40) | move(5, 0, 0)])"#,
        &["blue", "red"],
    );
    assert_materials("_red | intersect([_blue | move(-15, 0, 0), _plain | move(15, 0, 0)])", &["blue", "red"]);
    assert_materials("_red | intersect([_plain | move(15, 0, 0), _blue | move(-15, 0, 0)])", &["blue", "red"]);
}

#[test]
fn a_part_with_its_own_material_keeps_it() {
    assert_materials("_red | add(_blue, at=(10, 0, 0))", &["blue", "red"]);
    assert_materials(r#"_red | cut(box(8, 8, 40) | mat("blue"))"#, &["blue", "red"]);
    assert_materials("_plain | add(_blue, at=(10, 0, 0))", &["blue", "default"]);
    assert_materials("_red | intersect(_blue, at=(10, 0, 0))", &["blue", "red"]);
    assert_materials(r#"_red | intersect(sphere(12) | mat("blue"))"#, &["blue", "red"]);
}
