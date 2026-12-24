//! A command that evaluates a script includes the files beside it, and passes on its warnings.

use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

/// The tool of this Boolean is almost parallel to the box, so the kernel shifts it.
const SHIFTED: &str = "w = 2\np = box(w,2,2) | add(box(1,1,1) | rot(0,0,0.0000001), at=(1.499999,1,1.5))\n";
const WARNING: &str = "ALCHEMESH_BOOLEAN_APPROXIMATE";

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alchemesh_cad_scripts_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    std::fs::write(dir.join("shifted.alchemesh"), SHIFTED).expect("write the script");
    std::fs::write(dir.join("exact.alchemesh"), "w = 2\np = box(w,2,2)\n").expect("write the script");
    std::fs::create_dir(dir.join("inside")).expect("create a folder");
    std::fs::write(dir.join("inside/lib.alchemesh"), "def cube(s) = box(s,s,s)\n").expect("write the script");
    std::fs::write(dir.join("inside/main.alchemesh"), "include(\"lib.alchemesh\")\nw = 2\np = cube(w)\n").expect("write");
    dir
}

fn cad(dir: &Path, args: &[&str], input: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_alchemesh-cad"))
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("run alchemesh-cad");
    child.stdin.take().expect("stdin").write_all(input.as_bytes()).expect("send the input");
    child.wait_with_output().expect("the answer")
}

const COMMANDS: [&[&str]; 4] = [
    &["convert", "SCRIPT", "a.stl"],
    &["cnc-check", "SCRIPT"],
    &["probe", "SCRIPT", "--point", "0,0,1"],
    &["params", "SCRIPT", "--set", "w=2"],
];

#[test]
fn every_command_includes_the_files_beside_the_script() {
    let dir = folder("include");
    let mut wrong = Vec::new();
    for command in COMMANDS {
        let args: Vec<&str> =
            command.iter().map(|arg| if *arg == "SCRIPT" { "inside/main.alchemesh" } else { arg }).collect();
        let stderr = String::from_utf8_lossy(&cad(&dir, &args, "").stderr).into_owned();
        if stderr.contains("include()") {
            wrong.push(format!("{command:?}: {stderr}"));
        }
    }
    for (tool, arguments) in [
        ("cad_cnc_check", json!({ "input": "inside/main.alchemesh" })),
        ("cad_params", json!({ "input": "inside/main.alchemesh", "overrides": { "w": 2 } })),
    ] {
        let answer = call(&dir, tool, &arguments);
        if answer.contains("include()") {
            wrong.push(format!("{tool}: {answer}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    let _ = std::fs::remove_dir_all(dir);
}

/// The answer of a tool of the MCP server.
fn call(dir: &Path, tool: &str, arguments: &Value) -> String {
    let call = json!({ "id": 1, "method": "tools/call", "params": { "name": tool, "arguments": arguments } });
    String::from_utf8_lossy(&cad(dir, &["--mcp"], &format!("{call}\n")).stdout).into_owned()
}

#[test]
fn every_command_passes_on_the_warnings_of_the_script() {
    let dir = folder("cli");
    for command in COMMANDS {
        let run = |script: &str, json: &[&str]| {
            let args: Vec<&str> = command.iter().map(|arg| if *arg == "SCRIPT" { script } else { arg }).collect();
            let output = cad(&dir, &[&args, json].concat(), "");
            (String::from_utf8_lossy(&output.stdout).into_owned(), String::from_utf8_lossy(&output.stderr).into_owned())
        };
        let (_, stderr) = run("shifted.alchemesh", &[]);
        assert!(stderr.starts_with("WARN: ") && stderr.contains(WARNING), "{command:?}: {stderr}");
        let (stdout, _) = run("shifted.alchemesh", &["--json"]);
        let answer: Value = serde_json::from_str(&stdout).expect("a JSON answer");
        assert!(answer["warnings"][0].as_str().is_some_and(|w| w.contains(WARNING)), "{command:?}: {stdout}");
        let (_, stderr) = run("exact.alchemesh", &[]);
        assert_eq!(stderr, "", "{command:?}");
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn every_mcp_tool_passes_on_the_warnings_of_the_script() {
    let dir = folder("mcp");
    let reference = json!([{ "id": "top", "part": "p", "expected_normal": [0, 0, 1] }]);
    let calls = [
        ("cad_cnc_check", json!({ "input": SHIFTED })),
        ("cad_probe", json!({ "input": SHIFTED, "point": [0, 0, 1] })),
        ("cad_params", json!({ "input": SHIFTED, "overrides": { "w": 2 } })),
        ("cad_resolve_workplane", json!({ "input": SHIFTED, "references": reference })),
    ];
    for (tool, arguments) in calls {
        let answer = call(&dir, tool, &arguments);
        assert!(answer.contains("warnings") && answer.contains(WARNING), "{tool}: {answer}");
    }
    let _ = std::fs::remove_dir_all(dir);
}
