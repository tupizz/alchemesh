//! Files and settings made for Sculta keep working with the renamed programs: `.sculta` scripts,
//! `SCULTA_*` variables and old MCP journals.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

const SCRIPT: &str = "units(\"mm\")\nplate = box(40, 20, 4) | cut(cyl(3, 10)) | bevel(vertical, 1, 2)\n";

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("create test folder");
        Self(path)
    }

    fn write(&self, name: &str, text: &str) {
        std::fs::write(self.0.join(name), text).expect("write test file");
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn run(dir: &Path, args: &[&str], env: &[(&str, &str)]) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh"));
    cmd.current_dir(dir).args(args);
    for name in ["MCP_ROOT", "MAX_FACES"] {
        cmd.env_remove(format!("ALCHEMESH_{name}"));
        cmd.env_remove(format!("SCULTA_{name}"));
    }
    cmd.envs(env.iter().copied()).output().expect("run alchemesh")
}

fn stdout_of(out: &Output) -> String {
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[test]
fn sculta_scripts_give_the_same_files_as_alchemesh_scripts() {
    let dir = Folder::new("compat-scripts");
    dir.write("new.alchemesh", SCRIPT);
    dir.write("old.sculta", SCRIPT);
    dir.write("UPPER.SCULTA", SCRIPT);
    dir.write("plain.txt", SCRIPT);
    for (n, args) in [
        vec!["convert", "new.alchemesh", "-o", "0.glb,0.png"],
        vec!["convert", "old.sculta", "-o", "1.glb,1.png"],
        vec!["convert", "UPPER.SCULTA", "-o", "2.glb,2.png"],
        vec!["convert", "--from", "sculta", "plain.txt", "-o", "3.glb,3.png"],
        vec!["convert", "--from", "alchemesh", "plain.txt", "-o", "4.glb,4.png"],
    ]
    .iter()
    .enumerate()
    {
        stdout_of(&run(&dir.0, args, &[]));
        for ext in ["glb", "png"] {
            let read = |i: usize| std::fs::read(dir.0.join(format!("{i}.{ext}"))).expect("exported file");
            assert!(read(0) == read(n), "{args:?} changed the .{ext}");
        }
    }
}

#[test]
fn sculta_variables_still_apply_and_the_new_name_wins() {
    let dir = Folder::new("compat-env");
    std::fs::create_dir(dir.0.join("old")).expect("folder");
    std::fs::create_dir(dir.0.join("new")).expect("folder");
    let roots = |env: &[(&str, &str)]| {
        let report: serde_json::Value =
            serde_json::from_str(&stdout_of(&run(&dir.0, &["doctor", "--json"], env))).expect("JSON");
        report["mcp_root"]["roots"].to_string()
    };
    assert_eq!(roots(&[]), "[]");
    assert!(roots(&[("SCULTA_MCP_ROOT", "old")]).ends_with("old\"]"));
    let both = roots(&[("SCULTA_MCP_ROOT", "old"), ("ALCHEMESH_MCP_ROOT", "new")]);
    assert!(both.ends_with("new\"]"), "{both}");

    dir.write("ball.alchemesh", "ball = sphere(1)\n");
    stdout_of(&run(&dir.0, &["convert", "ball.alchemesh", "-o", "ball.glb"], &[]));
    stdout_of(&run(&dir.0, &["inspect", "ball.glb"], &[]));
    let limited = |name: &str| run(&dir.0, &["inspect", "ball.glb"], &[(name, "3")]);
    let (new, old) = (limited("ALCHEMESH_MAX_FACES"), limited("SCULTA_MAX_FACES"));
    assert!(!new.status.success(), "a limit of 3 faces must refuse a sphere");
    assert_eq!((old.status.code(), old.stderr), (new.status.code(), new.stderr));
}

#[test]
fn journals_with_the_old_warning_code_are_read_the_same() {
    let dir = Folder::new("compat-journal");
    let ledger = |code: &str| {
        let record = serde_json::json!({
            "server": "alchemesh-mcp", "tool": "eval", "ok": false, "args": {},
            "text": format!("ERR: {code}: the Boolean used a shifted tool"),
        });
        dir.write("session.jsonl", &format!("{record}\n"));
        let out = stdout_of(&run(&dir.0, &["ledger", "--json", "session.jsonl"], &[]));
        let report: serde_json::Value = serde_json::from_str(&out).expect("JSON");
        report["error_taxonomy"].clone()
    };
    let new = ledger("ALCHEMESH_BOOLEAN_APPROXIMATE");
    assert_eq!(new, serde_json::json!({"strict_manifold": 1}));
    assert_eq!(ledger("SCULTA_BOOLEAN_APPROXIMATE"), new);
}
