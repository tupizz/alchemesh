//! The commands agree on file formats: what one of them reads or writes, the others do too.

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

const PART: &str = "part = box(4, 2, 1)\n";

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alchemesh_names_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    dir
}

/// Run the program in `dir`, with `blender` in the place of Blender.
fn run(dir: &Path, blender: &str, args: &[&str], script: &str) -> std::io::Result<Output> {
    use std::io::Write;
    let mut child = Command::new(env!("CARGO_BIN_EXE_alchemesh"))
        .args(args)
        .current_dir(dir)
        .env("BLENDER_BIN", blender)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    if let Some(stdin) = child.stdin.as_mut() {
        // A command that takes no script closes its input first.
        let _ = stdin.write_all(script.as_bytes());
    }
    child.wait_with_output()
}

fn stderr(output: &Output) -> String {
    String::from_utf8_lossy(&output.stderr).into_owned()
}

#[cfg(unix)]
const STAND_IN: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tests/fixtures/blender-stand-in.sh"
);

/// The extensions after `label` in an error message, up to the closing bracket.
#[cfg(unix)]
fn listed(message: &str, label: &str) -> Vec<String> {
    let list = message.split(label).nth(1).unwrap_or_default();
    let list = list.split(')').next().unwrap_or_default();
    list.split(',')
        .map(|name| name.trim().trim_start_matches('.').to_string())
        .collect()
}

#[cfg(unix)]
#[test]
fn eval_writes_every_format_that_eval_and_convert_say_they_write() {
    let dir = folder("write");
    std::fs::write(dir.join("part.alchemesh"), PART).expect("write the script");
    let refusal = |args: &[&str]| stderr(&run(&dir, STAND_IN, args, PART).expect("run"));
    let mut names = listed(&refusal(&["eval", "--out", "x.xyz", "-"]), "supported: ");
    names.extend(listed(
        &refusal(&["eval", "--scene", "--out", "x.xyz", "-"]),
        "supported: ",
    ));
    names.extend(listed(
        &refusal(&["convert", "part.alchemesh", "x.xyz"]),
        "export: ",
    ));
    names.push("vrml".into());
    names.sort();
    names.dedup();
    assert!(names.len() > 20, "formats to check: {names:?}");

    let mut refused = Vec::new();
    for name in names {
        for scene in [false, true] {
            let file = format!("{scene}.{name}");
            let mut args = vec!["eval", "--out", &file, "-"];
            args.extend(scene.then_some("--scene"));
            let output = run(&dir, STAND_IN, &args, PART).expect("run eval");
            if !output.status.success() || !dir.join(&file).exists() {
                refused.push(format!("{}: {}", args.join(" "), stderr(&output).trim()));
            }
        }
    }

    let _ = std::fs::remove_dir_all(dir);
    assert!(refused.is_empty(), "{}", refused.join("\n"));
}

#[test]
fn eval_names_the_glb_route_when_an_fbx_needs_a_blender_that_is_not_there() {
    let dir = folder("no_blender");

    let output = run(
        &dir,
        "/no/such/blender",
        &["eval", "--out", "part.fbx", "-"],
        PART,
    )
    .expect("run eval");

    let error = stderr(&output);
    let wrote = dir.join("part.fbx").exists();
    let _ = std::fs::remove_dir_all(dir);
    assert_eq!(output.status.code(), Some(1), "{error}");
    assert!(
        error.contains("BLENDER_BIN") && error.contains("export .glb"),
        "{error}"
    );
    assert!(!wrote);
}

#[cfg(unix)]
#[test]
fn inspect_reads_a_blend_file_like_convert_does() {
    let dir = folder("inspect_blend");
    run(&dir, STAND_IN, &["eval", "--out", "part.blend", "-"], PART).expect("run eval");

    let output = run(
        &dir,
        STAND_IN,
        &["inspect", "--unit", "cm", "--json", "part.blend"],
        "",
    )
    .expect("run inspect");

    let _ = std::fs::remove_dir_all(dir);
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).expect("one JSON");
    assert_eq!(
        report["invariants"]["size"],
        serde_json::json!([400.0, 200.0, 100.0]),
        "{report}"
    );
}

#[test]
fn load_says_how_to_bring_in_a_blend_file() {
    let dir = folder("load_blend");
    std::fs::write(dir.join("part.blend"), b"BLENDER").expect("write the file");

    // A script does not start other programs, so load() explains instead.
    let output = run(
        &dir,
        "/no/such/blender",
        &["eval", "-"],
        "p = load(\"part.blend\")\n",
    )
    .expect("run eval");

    let _ = std::fs::remove_dir_all(dir);
    let error = stderr(&output);
    assert_eq!(output.status.code(), Some(1), "{error}");
    assert!(
        error.contains("alchemesh convert part.blend part.glb"),
        "{error}"
    );
}

#[test]
fn an_empty_part_gets_the_same_answer_for_a_mesh_a_drawing_and_a_preview() {
    let dir = folder("empty");
    let script = "gone = box(4, 4, 4) | cut(box(9, 9, 9))\n";
    for name in ["gone.obj", "gone.glb", "gone.pdf", "gone.svg", "gone.png"] {
        for scene in [false, true] {
            let mut args = vec!["eval", "--no-strict", "--out", name, "-"];
            if scene {
                args.insert(1, "--scene");
            }
            let output = run(&dir, "no-blender", &args, script).expect("run");
            let message = stderr(&output);
            assert!(
                message.trim_end().ends_with("nothing to export: the geometry has no faces"),
                "{args:?}: {message}"
            );
            assert!(!output.status.success() && !dir.join(name).exists(), "{args:?}");
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_help_of_inspect_and_convert_names_what_they_accept() {
    let dir = folder("help");
    let message = |args: &[&str]| {
        let output = run(&dir, "no-blender", args, "").expect("run");
        String::from_utf8_lossy(&[output.stdout, output.stderr].concat()).into_owned()
    };
    let refusal = message(&["convert", "part.glb", "x.xyz"]);
    let (inputs, outputs) = (listed(&refusal, "import: "), listed(&refusal, "export: "));
    let inputs = inputs.join("|");
    // The list of inputs ends where the list of outputs starts.
    let inputs = inputs.split(';').next().unwrap_or_default();
    assert!(inputs.contains("|blend") && outputs.len() > 20, "{refusal}");

    let help = message(&["help", "inspect"]);
    assert!(help.contains(&format!("<file.({inputs})>")), "{help}");
    let missing = message(&["inspect"]);
    assert!(missing.contains(&inputs.replace('|', ", .")), "{missing}");
    let from = message(&["convert", "--from"]);
    assert!(from.contains(&format!("({inputs}|alchemesh)")), "{from}");
    let to = message(&["convert", "--to"]);
    assert!(to.contains(&format!("({})", outputs.join("|"))), "{to}");
    let _ = std::fs::remove_dir_all(dir);
}
