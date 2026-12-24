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
    let mut server = Command::new(env!("CARGO_BIN_EXE_alchemesh-sheet"))
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start the server");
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
