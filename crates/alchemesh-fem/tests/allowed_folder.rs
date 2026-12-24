//! The MCP server reads only inside `ALCHEMESH_MCP_ROOT`.

use alchemesh_core::primitives::make_box;
use alchemesh_core::{Scene, Unit};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// `inside` and `outside`, each with a steel bar of 100 x 10 x 10 mm.
fn two_folders(name: &str) -> [PathBuf; 2] {
    let base = std::env::temp_dir().join(format!("alchemesh_fem_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    scene.set_part("bar", make_box(100.0, 10.0, 10.0, 1)).expect("a solid part");
    let bar = scene.export_scene_bytes("glb").expect("write .glb");
    ["inside", "outside"].map(|folder| {
        let folder = base.join(folder);
        std::fs::create_dir_all(&folder).expect("create a temporary folder");
        std::fs::write(folder.join("bar.glb"), &bar).expect("save");
        folder
    })
}

/// A server that runs in `folder` and has it as its only root.
fn server(folder: &Path, root: &str) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_alchemesh-fem"));
    command.arg("mcp").current_dir(folder).env("ALCHEMESH_MCP_ROOT", root);
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    command
}

fn ask(folder: &Path, method: &str, params: &Value) -> Value {
    let mut server = server(folder, &folder.to_string_lossy()).spawn().expect("start the server");
    let request = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
    writeln!(server.stdin.take().expect("its input"), "{request}").expect("send");
    let output = server.wait_with_output().expect("its answer");
    serde_json::from_slice(&output.stdout).expect("a JSON answer")
}

/// The answer of `fem_check`, and if it is an error.
fn check(folder: &Path, path: &str) -> (String, bool) {
    let arguments = json!({
        "path": path, "material": "steel1018", "fixed": "min_x", "load_face": "max_x",
        "force_n": [0, 0, -100], "max_grid_cells": 6,
    });
    let answer = ask(folder, "tools/call", &json!({ "name": "fem_check", "arguments": arguments }));
    let text = answer["result"]["content"][0]["text"].as_str().expect("a text");
    (text.to_string(), answer["result"]["isError"] == json!(true))
}

#[test]
fn a_file_inside_the_folder_is_checked() {
    let [inside, _] = two_folders("inside");

    for path in ["bar.glb", "./bar.glb", &inside.join("bar.glb").to_string_lossy()] {
        let (text, is_error) = check(&inside, path);
        assert!(!is_error, "{path}: {text}");
    }
}

#[test]
fn a_file_outside_the_folder_is_refused() {
    let [inside, outside] = two_folders("outside");

    for path in ["../outside/bar.glb", &outside.join("bar.glb").to_string_lossy()] {
        let (text, is_error) = check(&inside, path);
        assert!(is_error && text.contains("outside the allowed --root folder"), "{path}: {text}");
    }
}

#[cfg(unix)]
#[test]
fn a_link_that_leaves_the_folder_is_refused() {
    let [inside, outside] = two_folders("link");
    std::os::unix::fs::symlink(&outside, inside.join("link")).expect("a link to a folder");
    std::os::unix::fs::symlink(outside.join("bar.glb"), inside.join("other.glb")).expect("a link to a file");

    for path in ["link/bar.glb", "other.glb"] {
        let (text, is_error) = check(&inside, path);
        assert!(is_error && text.contains("outside the allowed --root folder"), "{path}: {text}");
    }
}

#[test]
fn an_empty_root_variable_stops_the_server() {
    let [inside, _] = two_folders("empty");

    let output = server(&inside, "").output().expect("run the server");

    let message = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(2), "{message}");
    assert!(message.contains("ALCHEMESH_MCP_ROOT is empty"), "{message}");
}

#[test]
fn the_tool_lists_every_option_that_it_reads() {
    let [inside, _] = two_folders("schema");

    let answer = ask(&inside, "tools/list", &json!({}));

    let tools = answer["result"]["tools"].as_array().expect("tools");
    let check = tools.iter().find(|tool| tool["name"] == "fem_check").expect("the check");
    let listed: Vec<&String> = check["inputSchema"]["properties"].as_object().expect("properties").keys().collect();
    let read = [
        "fixed", "force_n", "load_face", "material", "max_grid_cells", "min_grid_cells", "path", "scale_to_mm",
        "target_safety_factor",
    ];
    assert_eq!(listed, read);
}
