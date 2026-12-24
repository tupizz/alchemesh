//! Every number a caller writes for a bend or a part is used or refused, never replaced.

use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Output, Stdio};

fn sheet(arguments: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_alchemesh-sheet"))
        .args(arguments)
        .output()
        .expect("run alchemesh-sheet")
}

/// The answer of an MCP tool, and if it is an error.
fn call(tool: &str, arguments: &Value) -> (String, bool) {
    ask(server(None), tool, arguments)
}

/// The MCP server, with `root` in ALCHEMESH_MCP_ROOT or without the variable.
fn server(root: Option<&str>) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_alchemesh-sheet"));
    command.arg("mcp").env_remove("ALCHEMESH_MCP_ROOT").stdin(Stdio::piped()).stdout(Stdio::piped());
    if let Some(root) = root {
        command.env("ALCHEMESH_MCP_ROOT", root);
    }
    command
}

fn ask(mut server: Command, tool: &str, arguments: &Value) -> (String, bool) {
    let mut server = server.spawn().expect("start the server");
    let params = json!({ "name": tool, "arguments": arguments });
    let request = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params });
    writeln!(server.stdin.take().expect("its input"), "{request}").expect("send");
    let output = server.wait_with_output().expect("its answer");
    let answer: Value = serde_json::from_slice(&output.stdout).expect("a JSON answer");
    let text = answer["result"]["content"][0]["text"].as_str().expect("a text");
    (text.to_string(), answer["result"]["isError"] == json!(true))
}

#[test]
fn bend_refuses_a_number_it_cannot_read() {
    let cases = [
        (["2mm", "2", "90", "0.4"], "thickness", "2mm", "millimetres"),
        (["2", "2,5", "90", "0.4"], "inside_radius", "2,5", "millimetres"),
        (["2", "2", "45deg", "0.4"], "angle_deg", "45deg", "degrees"),
        (["2", "2", "90", "40%"], "k_factor", "40%", "0.05 to 0.95"),
    ];
    for (numbers, name, written, kind) in cases {
        let output = sheet(&[&["bend"], numbers.as_slice()].concat());
        let message = String::from_utf8_lossy(&output.stderr);
        assert_eq!(output.status.code(), Some(2), "{numbers:?}: {message}");
        for part in [name, written, kind] {
            assert!(message.contains(part), "{numbers:?}: no '{part}' in: {message}");
        }
    }
}

#[test]
fn a_value_that_has_no_place_is_refused() {
    let cases: [(&[&str], &str); 3] = [
        (&["bend", "2", "2", "90", "0.4", "steel"], "steel"),
        (&["materials", "steel"], "steel"),
        (&["bnd", "2"], "bnd"),
    ];
    for (arguments, word) in cases {
        let output = sheet(arguments);
        let message = String::from_utf8_lossy(&output.stderr);
        assert_eq!(output.status.code(), Some(2), "{arguments:?}: {message}");
        assert!(message.contains(word), "{arguments:?}: {message}");
    }
}

#[test]
fn the_bend_tool_refuses_a_value_it_cannot_use() {
    let cases = [
        (json!({ "thickness": "2mm" }), vec!["thickness", "2mm", "millimetres"]),
        (json!({ "inside_radius": null }), vec!["inside_radius", "millimetres"]),
        (json!({ "angle_deg": "45" }), vec!["angle_deg", "45", "degrees"]),
        (json!({ "k_factor": "0.33" }), vec!["k_factor", "0.33"]),
        (json!({ "k": 0.33 }), vec!["'k'", "k_factor"]),
    ];
    for (changes, expected) in cases {
        let mut arguments = json!({ "thickness": 2, "inside_radius": 2, "angle_deg": 45 });
        for (name, value) in changes.as_object().expect("an object") {
            arguments[name] = value.clone();
        }
        let (message, is_error) = call("sheet_bend_calc", &arguments);
        assert!(is_error, "{changes}: {message}");
        for part in expected {
            assert!(message.contains(part), "{changes}: no '{part}' in: {message}");
        }
    }
}

#[test]
fn a_part_with_a_misspelt_field_is_refused() {
    let flange = json!({ "edge": "east", "length": 20, "angel_deg": 45 });
    let hole = json!({ "x": 0, "y": 0, "diameter": 5, "depth": 1 });
    let cases = [
        (json!({ "k_facto": 0.33 }), "k_facto"),
        (json!({ "flanges": [flange] }), "angel_deg"),
        (json!({ "holes": [hole] }), "depth"),
    ];
    for (changes, name) in cases {
        let mut part = json!({ "name": "plate", "width": 60, "depth": 30, "thickness": 2, "bend_radius": 2 });
        for (field, value) in changes.as_object().expect("an object") {
            part[field] = value.clone();
        }
        let (message, is_error) = call("sheet_unfold", &json!({ "part": part }));
        assert!(is_error, "{changes}: {message}");
        assert!(message.contains(name), "{changes}: {message}");
    }
}

#[test]
fn the_fold_tool_writes_the_file_it_was_asked_for() {
    let dir = std::env::temp_dir().join(format!("alchemesh_sheet_out_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("allowed")).expect("create a temporary folder");
    let part = json!({ "name": "plate", "width": 60, "depth": 30, "thickness": 2, "bend_radius": 2 });
    let file = |name: &str| dir.join(name).to_string_lossy().into_owned();

    let (answer, is_error) = call("sheet_fold", &json!({ "part": part, "out": file("plate.step") }));
    assert!(!is_error, "{answer}");
    let step = std::fs::read_to_string(dir.join("plate.step")).expect("the file it was asked for");
    assert!(step.starts_with("ISO-10303-21"), "{step}");

    let outside = json!({ "part": part, "out": file("outside.step") });
    let (answer, is_error) = ask(server(Some(&file("allowed"))), "sheet_fold", &outside);
    assert!(is_error, "{answer}");
    assert!(!dir.join("outside.step").exists(), "{answer}");

    let (answer, is_error) = call("sheet_fold", &json!({ "part": part, "out": 5 }));
    assert!(is_error, "{answer}");
    let (answer, is_error) = call("sheet_unfold", &json!({ "part": part, "out": file("plate.dxf") }));
    assert!(is_error, "{answer}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn an_empty_root_variable_stops_the_server() {
    let output = server(Some("")).stdin(Stdio::null()).output().expect("start the server");
    let message = String::from_utf8_lossy(&output.stderr);
    assert_eq!(output.status.code(), Some(2), "{message}");
    assert!(message.contains("ALCHEMESH_MCP_ROOT is empty"), "{message}");
}
