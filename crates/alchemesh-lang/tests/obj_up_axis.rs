use alchemesh_core::export::{write_obj_bytes, write_obj_bytes_with_yup};
use alchemesh_core::import::{read_obj_bytes, read_obj_bytes_with_opts, read_obj_parts_with_opts};
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

const TALL_YUP_OBJ: &str = "\
v -0.5 0 -0.5
v 0.5 0 -0.5
v 0.5 0 0.5
v -0.5 0 0.5
v -0.5 3 -0.5
v 0.5 3 -0.5
v 0.5 3 0.5
v -0.5 3 0.5
f 1 2 3 4
f 5 8 7 6
f 1 5 6 2
f 2 6 7 3
f 3 7 8 4
f 4 8 5 1
";

#[test]
fn issue_801_obj_load_yup_and_header_detection() {
    // 1. Direct byte import: default stays Z-up (1x3x1); yup=true converts to Z-up standing (1x1x3).
    let def_mesh = read_obj_bytes(TALL_YUP_OBJ.as_bytes()).unwrap();
    let sz_def = def_mesh.aabb().size();
    assert!((sz_def.x - 1.0).abs() < 1e-6 && (sz_def.y - 3.0).abs() < 1e-6 && (sz_def.z - 1.0).abs() < 1e-6);

    let yup_mesh = read_obj_bytes_with_opts(TALL_YUP_OBJ.as_bytes(), Some(true)).unwrap();
    let sz_yup = yup_mesh.aabb().size();
    assert!(
        (sz_yup.x - 1.0).abs() < 1e-6
            && (sz_yup.y - 1.0).abs() < 1e-6
            && (sz_yup.z - 3.0).abs() < 1e-6,
        "expected [1, 1, 3] for yup=true, got {sz_yup:?}"
    );
    assert!(yup_mesh.signed_volume() > 0.0);

    // 2. Alchemesh-Pipe load("tall_yup.obj", yup=true|false) via uploaded asset.
    let mut scene = Scene::new();
    scene.insert_asset("tall_yup.obj", TALL_YUP_OBJ.as_bytes().to_vec());
    eval_script(
        &mut scene,
        Dialect::Pipe,
        r#"
p_def = load("tall_yup.obj")
p_yup = load("tall_yup.obj", yup=true)
p_zup = load("tall_yup.obj", yup=false)
"#,
    )
    .expect("eval OBJ load with yup=");

    let s_def = scene.get_part("p_def").unwrap().aabb().size();
    let s_yup = scene.get_part("p_yup").unwrap().aabb().size();
    let s_zup = scene.get_part("p_zup").unwrap().aabb().size();
    assert!((s_def.y - 3.0).abs() < 1e-6 && (s_def.z - 1.0).abs() < 1e-6);
    assert!((s_yup.y - 1.0).abs() < 1e-6 && (s_yup.z - 3.0).abs() < 1e-6);
    assert!((s_zup.y - 3.0).abs() < 1e-6 && (s_zup.z - 1.0).abs() < 1e-6);

    // 3. Export emits `# up: Z` by default and `# up: Y` when yup=true; re-import auto-detects both.
    let tall_z = alchemesh_core::primitives::make_box(1.0, 1.0, 3.0, 1);
    let z_bytes = write_obj_bytes(&tall_z).unwrap();
    let z_text = std::str::from_utf8(&z_bytes).unwrap();
    assert!(z_text.contains("# up: Z"), "missing # up: Z header");
    let z_rt = read_obj_bytes(&z_bytes).unwrap();
    assert!((z_rt.aabb().size().z - 3.0).abs() < 1e-6);

    let y_bytes = write_obj_bytes_with_yup(&tall_z, true).unwrap();
    let y_text = std::str::from_utf8(&y_bytes).unwrap();
    assert!(y_text.contains("# up: Y"), "missing # up: Y header");
    let y_rt = read_obj_bytes(&y_bytes).unwrap();
    assert!(
        (y_rt.aabb().size().z - 3.0).abs() < 1e-6,
        "auto-detected # up: Y OBJ must round-trip to Z=3, got {:?}",
        y_rt.aabb().size()
    );

    // 4. Multi-object read_obj_parts_with_opts honors yup.
    let parts = read_obj_parts_with_opts(TALL_YUP_OBJ.as_bytes(), Some(true)).unwrap();
    assert_eq!(parts.len(), 1);
    assert!((parts[0].1.aabb().size().z - 3.0).abs() < 1e-6);
}

/// The size of the part, and what the person reads about it.
fn load_with(header: &str, options: &str) -> ([f64; 3], Vec<String>) {
    let mut scene = Scene::new();
    scene.insert_asset("post.obj", format!("{header}{TALL_YUP_OBJ}").into_bytes());
    let report = eval_script(&mut scene, Dialect::Pipe, &format!("post = load(\"post.obj\"{options})")).expect("the file loads");
    let size = scene.get_part("post").expect("the part of the script").aabb().size();
    ([size.x, size.y, size.z].map(|side| side.round()), report.warnings)
}

const LYING: [f64; 3] = [1.0, 3.0, 1.0];
const STANDING: [f64; 3] = [1.0, 1.0, 3.0];
const MAKERS_WITH_Y_UP: [(&str, &str); 3] = [
    ("Blender", "# Blender 5.2.1 LTS\n# www.blender.org\n"),
    ("Blender", "# Blender v2.79 (sub 0) OBJ File: ''\n# www.blender.org\n"),
    ("Maya", "# This file uses centimeters as units for non-parametric coordinates.\n\n"),
];

#[test]
fn an_obj_of_a_program_with_y_up_stays_as_saved_scripts_have_it_and_says_how_to_turn_it() {
    for (program, header) in MAKERS_WITH_Y_UP {
        let (size, warnings) = load_with(header, "");
        assert_eq!(size, LYING, "{header}");
        let [warning] = &warnings[..] else { panic!("{header}: {warnings:?}") };
        for word in [program, "Z up", "yup=true", "yup=false", "--from-up y"] {
            assert!(warning.contains(word), "{word} is not in: {warning}");
        }
    }
}

#[test]
fn an_axis_that_somebody_chose_is_used_once_and_without_a_word() {
    for (_, header) in MAKERS_WITH_Y_UP {
        assert_eq!(load_with(header, ", yup=true"), (STANDING, vec![]), "{header}");
        assert_eq!(load_with(header, ", yup=false"), (LYING, vec![]), "{header}");
        assert_eq!(load_with(&format!("{header}# up: Y\n"), ""), (STANDING, vec![]), "{header}");
        assert_eq!(load_with(&format!("{header}# up: Z\n"), ""), (LYING, vec![]), "{header}");
    }
}

#[test]
fn an_obj_of_a_program_without_one_axis_says_nothing() {
    for header in [
        "",
        "# Created by FreeCAD <https://www.freecad.org>\n",
        "####\n#\n# OBJ File Generated by Meshlab\n#\n####\n",
        "# 3ds Max Wavefront OBJ Exporter v0.97b - (c)2007 guruware\n",
        "# A blender for the kitchen\n",
    ] {
        assert_eq!(load_with(header, ""), (LYING, vec![]), "{header}");
    }
}
