//! A file and a picture have a jointed scene as the screen shows it.
//!
//! Nothing here looks at how a pose is calculated: each file is read again, and the place of the bulb
//! comes from a right triangle.

use alchemesh_app::{export_bytes, export_file, Preview, Selection};
use alchemesh_core::convert::load_scene_from_bytes;
use alchemesh_core::render::PreviewOptions;
use alchemesh_core::{ConvertOptions, Format, Scene, Unit};
use alchemesh_lang::{eval_script, Dialect};

/// The bulb hangs 20 below the pivot, and the target is 45 degrees to the side.
const LAMP: &str = r#"units("mm")
bulb = sphere(12, at=(0, 0, 280))
joint("head", "bulb", at=(0, 0, 300))
aim("head", (300, 0, 0), along=(0, 0, -1))
"#;
const AIMED: [f64; 3] = [14.142136, 0., 285.857864];

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).expect("the script works");
    scene
}

fn preview() -> Preview<'static> {
    Preview { size: 128, view: "front", options: PreviewOptions::default() }
}

fn assert_aimed(found: [f64; 3], what: &str) {
    let far = found.iter().zip(AIMED).map(|(a, b)| (a - b).abs()).fold(0., f64::max);
    assert!(far < 0.01, "{what}: {found:?} is not {AIMED:?}");
}

#[test]
fn every_kind_of_file_has_the_bulb_where_the_joint_takes_it() {
    let options = ConvertOptions { to_unit: Some(Unit::Millimeter), ..ConvertOptions::default() };
    for extension in ["glb", "stl", "obj", "3mf", "ply", "usda"] {
        for what in [Selection::Scene, Selection::Part(None), Selection::Part(Some("bulb"))] {
            let bytes = export_bytes(&mut scene(LAMP), extension, what, &preview()).expect(extension);

            let read = load_scene_from_bytes(&bytes, Format::from_path(std::path::Path::new(&format!("a.{extension}"))).expect(extension), &options).expect(extension);

            assert_aimed(read.scene.merged_scene_mesh().expect("a mesh").middle().to_array(), &format!("{extension} of {what:?}"));
        }
    }
}

/// The bones are 3 and 4, and the hand goes 5 away from the shoulder: the triangle 3-4-5.
#[test]
fn a_file_has_the_two_bones_of_an_arm_where_they_meet_and_as_long_as_they_were() {
    let script = r#"units("mm")
upper = box(0.4, 0.4, 3, at=(0, 0, 8.5))
fore = box(0.3, 0.3, 4, at=(0, 0, 5))
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", "fore", at=(0, 0, 7))
reach("elbow", (5, 0, 10), from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))
"#;
    let options = ConvertOptions { to_unit: Some(Unit::Millimeter), ..ConvertOptions::default() };
    for (extension, format) in [("glb", Format::Glb), ("stl", Format::Stl)] {
        // Each bone is a box, so its middle is halfway between its two ends.
        for (part, middle, size) in [("upper", [0.9, 0., 8.8], [0.4, 0.4, 3.]), ("fore", [3.4, 0., 8.8], [0.3, 0.3, 4.])] {
            let bytes = export_bytes(&mut scene(script), extension, Selection::Part(Some(part)), &preview()).expect(extension);

            let read = load_scene_from_bytes(&bytes, format, &options).expect(extension);

            let mesh = read.scene.merged_scene_mesh().expect("a mesh");
            let far = mesh.middle().to_array().iter().zip(middle).map(|(a, b)| (a - b).abs()).fold(0., f64::max);
            assert!(far < 1e-4, "{extension} of {part}: {:?} is not {middle:?}", mesh.middle());
            let volume = size.iter().product::<f64>();
            assert!((mesh.signed_volume() - volume).abs() < 1e-4, "{extension} of {part}: {}", mesh.signed_volume());
        }
    }
}

#[test]
fn a_file_on_the_disk_and_what_it_says_about_the_part_are_posed_too() {
    let path = std::env::temp_dir().join(format!("alchemesh-posed-{}.stl", std::process::id()));

    let written = export_file(&mut scene(LAMP), &path, Selection::Part(None), &preview());

    let bytes = std::fs::read(&path).expect("the file is there");
    std::fs::remove_file(&path).expect("the file goes away");
    let options = ConvertOptions { to_unit: Some(Unit::Millimeter), ..ConvertOptions::default() };
    let read = load_scene_from_bytes(&bytes, Format::Stl, &options).expect("an STL");
    assert_aimed(read.scene.merged_scene_mesh().expect("a mesh").middle().to_array(), "stl");
    let Ok(alchemesh_app::Written::Part(facts)) = written else { panic!("a part was written") };
    assert!((facts.bbox_max[0] - (AIMED[0] + 12.)).abs() < 0.2, "{:?}", facts.bbox_max);
}

#[test]
fn a_picture_and_a_drawing_follow_the_target() {
    let other = LAMP.replace("(300, 0, 0)", "(-300, 0, 0)").replace("bulb =", "foot = cyl(60, 10, z0=0)\nbulb =");
    let one = LAMP.replace("bulb =", "foot = cyl(60, 10, z0=0)\nbulb =");
    for extension in ["png", "svg"] {
        let [left, right] = [&other, &one].map(|script| export_bytes(&mut scene(script), extension, Selection::Scene, &preview()).expect(extension));

        assert_ne!(left, right, "{extension}");
    }
}

#[test]
fn a_file_leaves_the_scene_as_the_script_made_it() {
    let mut scene = scene(LAMP);
    let options = preview();

    let first = export_bytes(&mut scene, "stl", Selection::Scene, &options).expect("a file");
    let second = export_bytes(&mut scene, "stl", Selection::Scene, &options).expect("another file");

    assert_eq!(first, second);
    assert_eq!(scene.joints().len(), 1);
}
