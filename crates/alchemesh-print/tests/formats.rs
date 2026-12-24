//! `alchemesh-print` reads every format of the core, at the size that the file declares.

use alchemesh_core::import::import_mesh_bytes_with_unit;
use alchemesh_core::primitives::make_box;
use alchemesh_core::{Format, Scene, Unit};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

/// A box of 40 x 30 x 15 mm in centimetres, the unit that the file declares.
const FBX_BLOCK: &str = r#"; FBX 7.4.0 project file
GlobalSettings: {
    Properties70: {
        P: "UpAxis", "int", "Integer", "", 2
        P: "UnitScaleFactor", "double", "Number", "", 1
    }
}
Objects: {
    Geometry: 1, "Geometry::Block", "Mesh" {
        Vertices: *24 { a: 0,0,0, 4,0,0, 4,3,0, 0,3,0, 0,0,1.5, 4,0,1.5, 4,3,1.5, 0,3,1.5 }
        PolygonVertexIndex: *24 { a: 0,3,2,-2, 4,5,6,-8, 0,1,5,-5, 1,2,6,-6, 2,3,7,-7, 3,0,4,-8 }
    }
}
"#;

fn folder(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("formats_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    dir
}

/// A block of 40 x 30 x 15 mm in a file that uses `unit`.
fn block(ext: &str, unit: Unit) -> Vec<u8> {
    let mm = 0.001 / unit.meters_per_unit();
    let mut scene = Scene::new();
    scene.unit = unit;
    scene
        .set_part("block", make_box(40.0 * mm, 30.0 * mm, 15.0 * mm, 1))
        .expect("a solid part");
    scene.export_scene_bytes(ext).unwrap_or_else(|e| panic!("write .{ext}: {e}"))
}

/// The block in every format that stores a solid, once for each unit that the format can declare.
fn files(dir: &Path) -> Vec<PathBuf> {
    // Two outlines to extrude, and a grid that rounds the size.
    let not_solids = ["svg", "dxf", "vox"];
    let units = [Unit::Micrometer, Unit::Centimeter, Unit::Meter, Unit::Inch, Unit::Foot];
    let mut files = Vec::new();
    for ext in Format::LOAD_EXTENSIONS.iter().filter(|ext| !not_solids.contains(ext)) {
        if *ext == "fbx" {
            files.push(("cm.fbx".to_string(), FBX_BLOCK.as_bytes().to_vec()));
            continue;
        }
        let in_mm = block(ext, Unit::Millimeter);
        let declared = import_mesh_bytes_with_unit(&in_mm, ext, None).expect("read back").1;
        files.push((format!("mm.{ext}"), in_mm));
        if declared.is_some() {
            files.extend(units.map(|unit| (format!("{}.{ext}", unit.symbol()), block(ext, unit))));
        }
    }
    let write = |(name, bytes): (String, Vec<u8>)| {
        let path = dir.join(name);
        std::fs::write(&path, bytes).expect("save");
        path
    };
    files.into_iter().map(write).collect()
}

fn print(args: &[&str], stdin: &[u8]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_alchemesh-print"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("run alchemesh-print");
    // A refused input may close the pipe before it is read to the end.
    let _ = child.stdin.take().expect("its input").write_all(stdin);
    child.wait_with_output().expect("its answer")
}

fn assert_is_the_real_block(input: &str, output: &Output) {
    let report: Value = serde_json::from_slice(&output.stdout)
        .unwrap_or_else(|_| panic!("{input}: {}", String::from_utf8_lossy(&output.stderr)));
    assert_size(input, &report["stats"]["size_mm"]);
}

fn assert_size(input: &str, size: &Value) {
    let size: Vec<f64> = size.as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
    let right = size.len() == 3 && size.iter().zip([40.0, 30.0, 15.0]).all(|(a, b)| (a - b).abs() < 1e-3);
    assert!(right, "{input} measures {size:?} mm, not 40 x 30 x 15");
}

#[test]
fn check_measures_every_format_in_the_unit_that_it_declares() {
    let dir = folder("cli");
    for file in files(&dir) {
        let path = file.to_str().expect("a UTF-8 path");
        assert_is_the_real_block(path, &print(&["check", path, "--json", "--detail", "full"], b""));
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_mcp_server_measures_every_format_in_the_unit_that_it_declares() {
    let dir = folder("mcp");
    let files = files(&dir);
    let mut requests = String::new();
    for (id, file) in files.iter().enumerate() {
        let params = json!({ "name": "print_check", "arguments": { "input": file } });
        let request = json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": params });
        requests.push_str(&format!("{request}\n"));
    }
    let output = print(&["--mcp", "--root", dir.to_str().expect("a UTF-8 path")], requests.as_bytes());
    let text = String::from_utf8(output.stdout).expect("UTF-8");
    assert_eq!(text.lines().count(), files.len());
    for (file, line) in files.iter().zip(text.lines()) {
        let answer: Value = serde_json::from_str(line).expect("a JSON answer");
        let text = answer["result"]["content"][0]["text"].as_str().expect("a text");
        let report: Value = serde_json::from_str(text).unwrap_or_else(|_| panic!("{}: {text}", file.display()));
        assert_size(&file.display().to_string(), &report["stats"]["size_mm"]);
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_gltf_finds_the_buffer_beside_it() {
    let dir = folder("buffer");
    let mut gltf: Value = serde_json::from_slice(&block("gltf", Unit::Meter)).expect("glTF is JSON");
    let uri = gltf["buffers"][0]["uri"].as_str().expect("an embedded buffer").to_string();
    let (_, payload) = uri.split_once("base64,").expect("base64");
    std::fs::write(dir.join("part.bin"), base64(payload)).expect("save");
    gltf["buffers"][0]["uri"] = json!("part.bin");
    let path = dir.join("part.gltf");
    std::fs::write(&path, gltf.to_string()).expect("save");
    let path = path.to_str().expect("a UTF-8 path");
    assert_is_the_real_block(path, &print(&["check", path, "--json", "--detail", "full"], b""));
    let _ = std::fs::remove_dir_all(dir);
}

fn base64(text: &str) -> Vec<u8> {
    const DIGITS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let digits = text.bytes().filter_map(|c| DIGITS.iter().position(|d| *d == c));
    let (mut bits, mut len, mut out) = (0usize, 0, Vec::new());
    for digit in digits {
        bits = (bits << 6 | digit) & 0xFFFF;
        len += 6;
        if len >= 8 {
            len -= 8;
            out.push((bits >> len) as u8);
        }
    }
    out
}

#[test]
fn stdin_keeps_the_unit_or_says_which_formats_it_takes() {
    let args = ["check", "-", "--json", "--detail", "full"];
    for ext in ["glb", "stl", "obj"] {
        let unit = if ext == "glb" { Unit::Meter } else { Unit::Millimeter };
        assert_is_the_real_block(ext, &print(&args, &block(ext, unit)));
    }
    // Nothing in the stream names its format, so the others need a file.
    for ext in ["3mf", "usda", "dae", "ply"] {
        let output = print(&args, &block(ext, Unit::Millimeter));
        let message = String::from_utf8_lossy(&output.stderr);
        assert!(!output.status.success(), ".{ext} from stdin");
        assert!(message.contains(".stl, .obj, .glb"), ".{ext} from stdin: {message}");
    }
}

#[test]
fn a_refusal_names_every_format_that_can_be_read() {
    let dir = folder("refused");
    let path = dir.join("part.xyz");
    std::fs::write(&path, "x").expect("save");
    let output = print(&["check", path.to_str().expect("a UTF-8 path")], b"");
    let message = String::from_utf8_lossy(&output.stderr);
    for ext in Format::LOAD_EXTENSIONS {
        assert!(message.contains(&format!(".{ext}")), ".{ext} is missing: {message}");
    }
    let _ = std::fs::remove_dir_all(dir);
}
