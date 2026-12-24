//! `alchemesh-fem` checks the real part, whatever unit its file uses.

use alchemesh_core::import::import_mesh_bytes_with_unit;
use alchemesh_core::primitives::make_box;
use alchemesh_core::{Format, Scene, Unit};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const FORCE_N: f64 = 10_000.0;
/// Force x length / (stiffness x area): 10,000 N on 50 mm of steel (205,000 MPa) of 10 x 10 mm.
const STRETCH_MM: f64 = 0.02439;

/// The bar of 50 x 10 x 10 mm in centimetres, the unit that the file declares.
const FBX_BAR: &str = r#"; FBX 7.4.0 project file
GlobalSettings: {
    Properties70: {
        P: "UpAxis", "int", "Integer", "", 2
        P: "UnitScaleFactor", "double", "Number", "", 1
    }
}
Objects: {
    Geometry: 1, "Geometry::Bar", "Mesh" {
        Vertices: *24 { a: 0,0,0, 5,0,0, 5,1,0, 0,1,0, 0,0,1, 5,0,1, 5,1,1, 0,1,1 }
        PolygonVertexIndex: *24 { a: 0,3,2,-2, 4,5,6,-8, 0,1,5,-5, 1,2,6,-6, 2,3,7,-7, 3,0,4,-8 }
    }
}
"#;

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alchemesh_fem_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    dir
}

/// A bar of 50 x 10 x 10 mm in a file that uses `unit`.
fn bar(ext: &str, unit: Unit) -> Vec<u8> {
    let mm = 0.001 / unit.meters_per_unit();
    let mut scene = Scene::new();
    scene.unit = unit;
    scene
        .set_part("bar", make_box(50.0 * mm, 10.0 * mm, 10.0 * mm, 1))
        .expect("a solid part");
    scene.export_scene_bytes(ext).unwrap_or_else(|e| panic!("write .{ext}: {e}"))
}

/// The bar in every format that stores a solid, once for each unit that the format can declare.
/// A format without units holds millimetres.
fn files(dir: &Path) -> Vec<PathBuf> {
    // Two outlines to extrude, and a grid that rounds the size.
    let not_solids = ["svg", "dxf", "vox"];
    let units = [Unit::Micrometer, Unit::Millimeter, Unit::Centimeter, Unit::Meter, Unit::Inch, Unit::Foot];
    let mut files = Vec::new();
    for ext in Format::LOAD_EXTENSIONS.iter().filter(|ext| !not_solids.contains(ext)) {
        if *ext == "fbx" {
            files.push(("cm.fbx".to_string(), FBX_BAR.as_bytes().to_vec()));
            continue;
        }
        let in_mm = bar(ext, Unit::Millimeter);
        let declared = import_mesh_bytes_with_unit(&in_mm, ext, None).expect("read back").1;
        files.push((format!("mm.{ext}"), in_mm));
        if declared.is_some() {
            files.extend(units.map(|unit| (format!("{}.{ext}", unit.symbol()), bar(ext, unit))));
        }
    }
    let write = |(name, bytes): (String, Vec<u8>)| {
        let path = dir.join(name);
        std::fs::write(&path, bytes).expect("save");
        path
    };
    files.into_iter().map(write).collect()
}

/// The bar stretches as the formula says, within what the coarse grid allows.
fn assert_stretch(label: &str, report: &Value, expected_mm: f64) {
    let stretch = report["max_displacement_mm"].as_f64().unwrap_or(f64::NAN);
    let near = (stretch - expected_mm).abs() < 0.15 * expected_mm;
    assert!(near, "{label}: stretches {stretch} mm, not about {expected_mm}: {report}");
}

/// Every file is the same bar, so every answer is the same.
fn assert_are_the_real_bar(files: &[PathBuf], reports: &[Value]) {
    assert_eq!(files.len(), reports.len());
    let peak = |report: &Value| report["max_von_mises_mpa"].as_f64().unwrap_or(f64::NAN);
    for (file, report) in files.iter().zip(reports) {
        let label = file.file_name().unwrap_or_default().to_string_lossy();
        assert_stretch(&label, report, STRETCH_MM);
        let (stress, first) = (peak(report), peak(&reports[0]));
        assert!((stress - first).abs() < 1e-3 * first, "{label}: {stress} MPa, not {first}");
        let size: Vec<f64> = report["size_mm"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
        let right = size.len() == 3 && size.iter().zip([50.0, 10.0, 10.0]).all(|(a, b)| (a - b).abs() < 1e-3);
        assert!(right, "{label}: the report says that the part measures {size:?} mm");
    }
}

#[test]
fn check_finds_the_same_part_in_every_format_and_unit() {
    let dir = folder("cli");
    let force = FORCE_N.to_string();
    let files = files(&dir);
    let check = |file: &PathBuf| {
        let output = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"))
            .arg("check")
            .arg(file)
            .args(["steel1018", "min_x", "max_x", &force, "0", "0"])
            .output()
            .expect("run alchemesh-fem");
        serde_json::from_slice(&output.stdout)
            .unwrap_or_else(|_| panic!("{}: {}", file.display(), String::from_utf8_lossy(&output.stderr)))
    };
    let reports: Vec<Value> = files.iter().map(check).collect();
    assert_are_the_real_bar(&files, &reports);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_plate_gets_the_same_grid_in_feet_as_in_millimetres() {
    // 15 of 40 mm on 20 cells is 7.5 cells. The last digit that the file stores must not decide.
    let dir = folder("grid");
    let grid = |unit: Unit| {
        let mm = 0.001 / unit.meters_per_unit();
        let mut scene = Scene::new();
        scene.unit = unit;
        let plate = make_box(40.0 * mm, 30.0 * mm, 15.0 * mm, 1);
        scene.set_part("plate", plate).expect("a solid part");
        let file = dir.join(format!("{}.3mf", unit.symbol()));
        std::fs::write(&file, scene.export_scene_bytes("3mf").expect("write .3mf")).expect("save");
        fem_check(&[arguments(&file)])[0]["grid_dims"].clone()
    };
    assert_eq!(grid(Unit::Foot), grid(Unit::Millimeter));
    let _ = std::fs::remove_dir_all(dir);
}

/// The answers of the MCP server to `fem_check`, one for each set of arguments.
fn fem_check(calls: &[Value]) -> Vec<Value> {
    let mut server = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"))
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start the server");
    let mut stdin = server.stdin.take().expect("its input");
    for (id, arguments) in calls.iter().enumerate() {
        let params = json!({ "name": "fem_check", "arguments": arguments });
        let request = json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": params });
        writeln!(stdin, "{request}").expect("send");
    }
    drop(stdin);
    let output = server.wait_with_output().expect("its answers");
    let text = String::from_utf8(output.stdout).expect("UTF-8");
    text.lines()
        .map(|line| {
            let answer: Value = serde_json::from_str(line).expect("a JSON answer");
            let text = answer["result"]["content"][0]["text"].as_str().expect("a text");
            serde_json::from_str(text).expect("a JSON report")
        })
        .collect()
}

fn arguments(file: &Path) -> Value {
    json!({
        "path": file, "material": "steel1018", "fixed": "min_x", "load_face": "max_x",
        "force_n": [FORCE_N, 0.0, 0.0],
    })
}

#[test]
fn the_mcp_tool_finds_the_same_part_in_every_format_and_unit() {
    let dir = folder("mcp");
    let files = files(&dir);
    let calls: Vec<Value> = files.iter().map(|file| arguments(file)).collect();
    assert_are_the_real_bar(&files, &fem_check(&calls));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_scale_from_the_caller_wins_over_the_unit_of_the_file() {
    let dir = folder("scale");
    let file = dir.join("bar.glb");
    std::fs::write(&file, bar("glb", Unit::Millimeter)).expect("save");
    let mut call = arguments(&file);
    call["scale_to_mm"] = json!(2000.0);
    let reports = fem_check(&[call]);
    // Twice the length on four times the area stretches half as much.
    assert_stretch("bar.glb", &reports[0], STRETCH_MM / 2.0);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_file_that_cannot_be_read_is_refused_with_the_formats_that_can() {
    let dir = folder("refused");
    let file = dir.join("bar.blend");
    std::fs::write(&file, "").expect("save");
    let output = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"))
        .arg("check")
        .arg(&file)
        .args(["steel1018", "min_x", "max_x", "1", "0", "0"])
        .output()
        .expect("run alchemesh-fem");
    let message = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{message}");
    for ext in Format::LOAD_EXTENSIONS {
        assert!(message.contains(&format!(".{ext}")), ".{ext} is missing: {message}");
    }
    let usage = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem")).arg("check").output().expect("run");
    let usage = String::from_utf8_lossy(&usage.stderr).into_owned();
    for ext in Format::LOAD_EXTENSIONS {
        assert!(usage.contains(&format!(".{ext}")), ".{ext} is missing: {usage}");
    }
    let _ = std::fs::remove_dir_all(dir);
}
