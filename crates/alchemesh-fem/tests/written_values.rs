//! Every number a caller writes for a check is used or refused, never replaced.

use alchemesh_core::primitives::make_box;
use alchemesh_core::{Scene, Unit};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

/// A steel bar of 100 x 10 x 10 mm, in its own folder.
fn bar(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alchemesh_fem_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    scene.set_part("bar", make_box(100.0, 10.0, 10.0, 1)).expect("a solid part");
    let file = dir.join("bar.glb");
    std::fs::write(&file, scene.export_scene_bytes("glb").expect("write .glb")).expect("save");
    file
}

fn check(file: &Path, numbers: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"))
        .arg("check")
        .arg(file)
        .args(["steel1018", "min_x", "max_x"])
        .args(numbers)
        .output()
        .expect("run alchemesh-fem")
}

/// The answer of the MCP tool, and if it is an error.
fn fem_check(file: &Path, changes: &Value) -> (String, bool) {
    let mut arguments = json!({
        "path": file, "material": "steel1018", "fixed": "min_x", "load_face": "max_x",
        "force_n": [0.0, 0.0, -100.0],
    });
    for (name, value) in changes.as_object().expect("an object") {
        arguments[name] = value.clone();
    }
    let mut server = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"))
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start the server");
    let params = json!({ "name": "fem_check", "arguments": arguments });
    let request = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params });
    writeln!(server.stdin.take().expect("its input"), "{request}").expect("send");
    let output = server.wait_with_output().expect("its answer");
    let answer: Value = serde_json::from_slice(&output.stdout).expect("a JSON answer");
    let text = answer["result"]["content"][0]["text"].as_str().expect("a text");
    (text.to_string(), answer["result"]["isError"] == json!(true))
}

#[test]
fn check_refuses_a_force_it_cannot_read() {
    let file = bar("unreadable");
    let cases = [
        (["100N", "0", "0"], "fx", "100N"),
        (["0", "1,000", "0"], "fy", "1,000"),
        (["0", "0", "-100000N"], "fz", "-100000N"),
        (["0", "0", "nan"], "fz", "nan"),
    ];
    for (force, name, written) in cases {
        let output = check(&file, &force);
        let message = String::from_utf8_lossy(&output.stderr);
        assert_eq!(output.status.code(), Some(2), "{force:?}: {message}");
        for part in [name, written, "newtons"] {
            assert!(message.contains(part), "{force:?}: no '{part}' in: {message}");
        }
    }
}

#[test]
fn check_refuses_a_force_with_two_or_four_numbers() {
    let file = bar("count");
    for force in [vec!["0", "-100"], vec!["0", "0", "-100", "2.5"]] {
        let output = check(&file, &force);
        let message = String::from_utf8_lossy(&output.stderr);
        assert_eq!(output.status.code(), Some(2), "{force:?}: {message}");
        assert!(message.contains("<fx> <fy> <fz>"), "{force:?}: {message}");
    }
}

#[test]
fn the_report_shows_the_force_it_used() {
    let file = bar("report");
    let output = check(&file, &["1.5", "-20", "1e2"]);
    let report: Value = serde_json::from_slice(&output.stdout).expect("a JSON report");
    assert_eq!(report["force_n"], json!([1.5, -20.0, 100.0]), "{report}");
}

#[test]
fn the_mcp_tool_refuses_a_value_it_cannot_use() {
    let file = bar("mcp");
    let cases = [
        (json!({ "force_n": ["-100N", 0, 0] }), vec!["force_n", "-100N", "newtons"]),
        (json!({ "force_n": [0, -100] }), vec!["force_n", "[0,-100]", "newtons"]),
        (json!({ "force_n": "100" }), vec!["force_n", "100", "newtons"]),
        (json!({ "scale_to_mm": "10x" }), vec!["scale_to_mm", "10x"]),
        (json!({ "target_safety_factor": "3" }), vec!["target_safety_factor", "\"3\""]),
        (json!({ "max_grid_cells": 2.5 }), vec!["max_grid_cells", "2.5"]),
        (json!({ "max_grid_cells": 200 }), vec!["max_grid_cells", "200", "48"]),
        (json!({ "min_grid_cells": 1 }), vec!["min_grid_cells", "1", "8"]),
        (json!({ "safety_factor": 3 }), vec!["safety_factor", "target_safety_factor"]),
    ];
    for (changes, expected) in cases {
        let (message, is_error) = fem_check(&file, &changes);
        assert!(is_error, "{changes}: {message}");
        let message = message.replace("\\\"", "\"");
        for part in expected {
            assert!(message.contains(part), "{changes}: no '{part}' in: {message}");
        }
    }
}

#[test]
fn a_word_that_has_no_place_is_an_error() {
    for (arguments, word) in [(vec!["chek"], "chek"), (vec!["materials", "steel"], "steel")] {
        let output = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"))
            .args(&arguments)
            .output()
            .expect("run alchemesh-fem");
        let message = String::from_utf8_lossy(&output.stderr);
        assert_eq!(output.status.code(), Some(2), "{arguments:?}: {message}");
        assert!(message.contains(word), "{arguments:?}: {message}");
    }
}

#[test]
fn a_part_that_fails_gives_its_report_and_exit_code_3() {
    let file = bar("exit_code");
    // Force x length / (width x height^2 / 6): 100 N on 100 mm bends the bar to 60 MPa, and
    // 10,000 N to 6,000 MPa. The steel yields at 370 MPa.
    for (force, passes, code) in [("-100", true, 0), ("-10000", false, 3)] {
        let output = check(&file, &["0", "0", force]);
        let report: Value = serde_json::from_slice(&output.stdout).expect("a JSON report");
        assert_eq!(report["pass"], json!(passes), "{force} N: {report}");
        assert_eq!(output.status.code(), Some(code), "{force} N: {report}");
    }
}
