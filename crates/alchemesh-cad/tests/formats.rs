//! `alchemesh-cad` reads and writes the formats of the core, plus STEP.

use alchemesh_core::{Format, Scene, Unit};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alchemesh_cad_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    dir
}

fn cad(dir: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_alchemesh-cad"))
        .args(args)
        .current_dir(dir)
        .env("BLENDER_BIN", concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/fixtures/blender-stand-in.sh"))
        .output()
        .expect("run alchemesh-cad")
}

/// A plate of 40 x 30 x 5 mm.
fn plate() -> Scene {
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    let plate = alchemesh_core::primitives::make_box(40.0, 30.0, 5.0, 1);
    scene.set_part("plate", plate).expect("a solid part");
    scene
}

#[test]
fn cnc_check_measures_a_file_in_the_unit_that_it_declares() {
    let dir = folder("unit");
    for ext in ["glb", "gltf", "3mf", "usda", "dae", "amf"] {
        let name = format!("plate.{ext}");
        std::fs::write(dir.join(&name), plate().export_scene_bytes(ext).expect("write")).expect("save");
        let output = cad(&dir, &["cnc-check", &name, "--json"]);
        let report: serde_json::Value = serde_json::from_slice(&output.stdout).expect("a JSON report");
        let part = &report["parts"][0];
        let size: Vec<f64> = part["size_mm"].as_array().expect("a size").iter().filter_map(|v| v.as_f64()).collect();
        let right = size.iter().zip([40.0, 30.0, 5.0]).all(|(a, b)| (a - b).abs() < 1e-3);
        assert!(right, ".{ext} measures {size:?} mm, not 40 x 30 x 5");
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn import_step_writes_every_format() {
    let dir = folder("write");
    std::fs::write(dir.join("plate.step"), plate().export_scene_bytes("step").expect("write")).expect("save");
    for ext in Format::ALL.iter().flat_map(|format| format.names()) {
        let name = format!("out.{ext}");
        let output = cad(&dir, &["import-step", "plate.step", "--out", &name]);
        let message = String::from_utf8_lossy(&output.stderr).into_owned();
        assert!(output.status.success() && dir.join(&name).exists(), ".{ext}: {message}");
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn cnc_check_reads_every_format_that_load_reads() {
    let dir = folder("read");
    let refusal = String::from_utf8_lossy(&cad(&dir, &["cnc-check", "part.xyz"]).stderr).into_owned();
    assert!(!refusal.contains("supported"), "a missing file is not a wrong format: {refusal}");
    std::fs::write(dir.join("part.xyz"), "").expect("save");
    let refusal = String::from_utf8_lossy(&cad(&dir, &["cnc-check", "part.xyz"]).stderr).into_owned();
    for ext in Format::LOAD_EXTENSIONS {
        assert!(refusal.contains(&format!(".{ext}")), "the refusal names .{ext}: {refusal}");
    }
    for ext in ["xyz", "blend", "pdf"] {
        let name = format!("part.{ext}");
        std::fs::write(dir.join(&name), "").expect("save");
        assert_eq!(cad(&dir, &["cnc-check", &name]).status.code(), Some(2), ".{ext} is a usage error");
    }
    std::fs::write(dir.join("part.vrml"), plate().export_scene_bytes("wrl").expect("write")).expect("save");
    let output = cad(&dir, &["cnc-check", "part.vrml", "--json"]);
    assert!(!output.stdout.is_empty(), "{}", String::from_utf8_lossy(&output.stderr));
    let _ = std::fs::remove_dir_all(dir);
}
