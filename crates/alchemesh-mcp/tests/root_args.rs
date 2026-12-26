//! A blank, bare or missing `--root`, or an `ALCHEMESH_MCP_ROOT` naming no folder, must stop the
//! native server with exit 2. Each used to start it with no limit at all, or with a limit that
//! looked set but allowed nothing.

use std::process::{Command, Output, Stdio};

fn run(args: &[&str], env_root: Option<&str>) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-mcp"));
    cmd.args(args)
        .env_remove("ALCHEMESH_MCP_ROOT")
        .env_remove("ALCHEMESH_MCP_LOG")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(v) = env_root {
        cmd.env("ALCHEMESH_MCP_ROOT", v);
    }
    cmd.output().expect("spawn alchemesh-mcp")
}

#[test]
fn bad_roots_exit_2() {
    let base = std::env::temp_dir().join(format!("alchemesh_mcp_root_args_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&base).unwrap();
    let dir = base.to_str().unwrap().to_string();
    let missing = base.join("no-such-folder");
    let missing = missing.to_str().unwrap();
    let sep = if cfg!(windows) { ";" } else { ":" };
    let trailing = format!("{dir}{sep}");
    let empty = "ALCHEMESH_MCP_ROOT is empty: name a folder, or unset it to stay in the start folder";

    let cases: Vec<(Vec<&str>, Option<&str>, &str)> = vec![
        (vec!["--root", ""], None, "--root '' is not a folder"),
        (vec!["--root", "  "], None, "--root '' is not a folder"),
        (vec!["--root="], None, "--root '' is not a folder"),
        (vec!["--root"], None, "--root needs a folder"),
        (vec!["--root", missing], None, "no-such-folder' is not a folder"),
        // A bare --root must not swallow the next flag as its folder.
        (vec!["--root", "--log", "x.jsonl"], None, "--root '--log' is not a folder"),
        (vec![], Some(sep), "--root '' is not a folder"),
        (vec![], Some(&trailing), "--root '' is not a folder"),
        (vec!["--root", &dir, "--root="], None, "--root '' is not a folder"),
        // What `docker run -e ALCHEMESH_MCP_ROOT=$FOLDER` gives when FOLDER is not set.
        (vec![], Some(""), empty),
        (vec![], Some("  "), empty),
        (vec!["--root", &dir], Some(""), empty),
    ];
    for (args, env, message) in cases {
        let out = run(&args, env);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(2), "{args:?} env={env:?} must exit 2: {stderr}");
        assert!(stderr.contains(message), "{args:?} env={env:?}: {stderr}");
    }

    // Still accepted: a real folder, and no root at all.
    for (args, env) in [
        (vec!["--root", dir.as_str()], None),
        (vec![], None),
        (vec![], Some(dir.as_str())),
    ] {
        let out = run(&args, env);
        assert_eq!(
            out.status.code(),
            Some(0),
            "{args:?} env={env:?} must start: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    let _ = std::fs::remove_dir_all(&base);
}

/// Run the server in `dir` with `args`, send `calls` as `tools/call` requests, return the texts.
fn call_in(dir: &std::path::Path, args: &[&str], calls: &[(&str, &str)]) -> Vec<(bool, String)> {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-mcp"));
    cmd.args(args)
        .current_dir(dir)
        .env_remove("ALCHEMESH_MCP_ROOT")
        .env_remove("ALCHEMESH_MCP_LOG");
    talk(&mut cmd, calls).0
}

/// Start `cmd`, send `calls`, return the texts and what the server said on stderr.
fn talk(cmd: &mut Command, calls: &[(&str, &str)]) -> (Vec<(bool, String)>, String) {
    use std::io::Write;
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn alchemesh-mcp");
    let mut input = String::new();
    for (i, (tool, arguments)) in calls.iter().enumerate() {
        input.push_str(&format!(
            "{{\"jsonrpc\":\"2.0\",\"id\":{i},\"method\":\"tools/call\",\"params\":{{\"name\":\"{tool}\",\"arguments\":{arguments}}}}}\n"
        ));
    }
    child
        .stdin
        .take()
        .expect("stdin is piped")
        .write_all(input.as_bytes())
        .expect("write requests");
    let out = child.wait_with_output().expect("wait for alchemesh-mcp");
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    assert_eq!(out.status.code(), Some(0), "{stderr}");
    let texts = String::from_utf8(out.stdout)
        .expect("utf-8 output")
        .lines()
        .map(|line| {
            let v: serde_json::Value = serde_json::from_str(line).expect("JSON-RPC response");
            let r = &v["result"];
            let text = r["content"][0]["text"].as_str().expect("text content");
            (r["isError"] == true, text.to_string())
        })
        .collect();
    (texts, stderr)
}

/// With no root the server read and wrote any file of the user. `tests/interfaces.mjs` has the same
/// rows, and more of them, for this server and the npm one.
#[cfg(unix)]
#[test]
fn with_no_root_the_server_stays_in_its_start_folder() {
    use serde_json::json;
    use std::os::unix::fs::symlink;
    let base = std::env::temp_dir().join(format!("alchemesh_mcp_default_root_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    for folder in ["start", "start-evil", "other", "home"] {
        std::fs::create_dir_all(base.join(folder)).unwrap();
    }
    let base = base.canonicalize().unwrap();
    symlink(base.join("home"), base.join("home-link")).unwrap();
    let cube = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n";
    let save = |path: &str| json!({ "code": "p = box(1, 1, 1)", "out": [path] }).to_string();
    let load = |path: &str| json!({ "code": format!("m = load({path:?})") }).to_string();

    let own = "home/alchemesh-workspace";
    // Where it starts, its options, ALCHEMESH_MCP_ROOT, where it must stay, and whether it says so.
    let rows = [
        ("start", vec![], None, "start", false),
        ("/", vec![], None, own, true),
        ("home", vec![], None, own, true),
        (".", vec![], None, own, true),
        ("start", vec!["--root", "../other"], None, "other", false),
        ("start", vec![], Some("../other"), "other", false),
        ("home", vec!["--root", "."], None, "home", false),
    ];
    for (start, args, env, stays, told) in rows {
        let row = format!("started in {start} with {args:?} and {env:?}");
        let serve = |calls: &[(&str, &str)]| {
            let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-mcp"));
            cmd.args(&args)
                .current_dir(base.join(start))
                .env("HOME", base.join("home-link"))
                .env_remove("ALCHEMESH_MCP_ROOT")
                .env_remove("SCULTA_MCP_ROOT")
                .env_remove("ALCHEMESH_MCP_LOG");
            if let Some(root) = env {
                cmd.env("ALCHEMESH_MCP_ROOT", root);
            }
            talk(&mut cmd, calls)
        };
        serve(&[]); // makes the folder of its own, if it needs one
        let root = base.join(stays);
        let above = root.parent().unwrap();
        for folder in [root.as_path(), above, base.as_path()] {
            std::fs::write(folder.join("cube.obj"), cube).unwrap();
        }
        let _ = std::fs::remove_file(root.join("link"));
        symlink(&base, root.join("link")).unwrap();

        let evil = format!("{}-evil/c.glb", root.display());
        let allowed = [save("a.glb"), save(root.join("sub/b.glb").to_str().unwrap()), load("cube.obj")];
        let refused = [save("../c.glb"), save(&evil), save("link/c.glb"), load("../cube.obj"), load("link/cube.obj")];
        let calls: Vec<(&str, &str)> = allowed.iter().chain(&refused).map(|call| ("eval", call.as_str())).collect();
        let (texts, stderr) = serve(&calls);
        assert_eq!(texts.len(), calls.len(), "{row}");
        let limit = format!("is outside the allowed --root folder(s): {}", root.display());
        for (i, (is_error, text)) in texts.iter().enumerate() {
            let expected = i >= allowed.len();
            assert_eq!(*is_error, expected, "{row}: {}: {text}", calls[i].1);
            assert!(!expected || text.contains(&limit), "{row}: {}: {text}", calls[i].1);
        }
        for path in [root.join("a.glb"), root.join("sub/b.glb")] {
            assert!(path.is_file(), "{row}: {} is missing", path.display());
            std::fs::remove_file(path).unwrap();
        }
        for path in [above.join("c.glb"), base.join("c.glb"), evil.into()] {
            assert!(!path.exists(), "{row}: {} was written", path.display());
        }
        assert_eq!(stderr.contains(&format!("'{}'", root.display())), told, "{row}: {stderr}");
        assert_eq!(stderr.is_empty(), !told, "{row}: {stderr}");
    }
    let _ = std::fs::remove_dir_all(&base);
}

/// Many containers have a home folder where nothing can be made.
#[cfg(unix)]
#[test]
fn a_home_folder_with_no_place_gives_a_private_temporary_folder() {
    use std::os::unix::fs::PermissionsExt;
    let base = std::env::temp_dir().join(format!("alchemesh_mcp_no_home_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let (home, tmp) = (base.join("home"), base.join("tmp"));
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&tmp).unwrap();
    let taken = home.join("alchemesh-workspace");
    std::fs::write(&taken, "a file of the person").unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-mcp"));
    cmd.current_dir("/")
        .env("HOME", &home)
        .env("TMPDIR", &tmp)
        .env_remove("ALCHEMESH_MCP_ROOT")
        .env_remove("SCULTA_MCP_ROOT")
        .env_remove("ALCHEMESH_MCP_LOG");
    let (texts, stderr) = talk(
        &mut cmd,
        &[
            ("eval", r#"{"code":"b = box(1, 1, 1)","out":["a.glb"]}"#),
            ("eval", r#"{"code":"b = box(1, 1, 1)","out":["../b.glb"]}"#),
        ],
    );
    assert!(!texts[0].0 && texts[1].0, "{texts:?}");
    let folders: Vec<_> = std::fs::read_dir(&tmp).unwrap().map(|entry| entry.unwrap().path()).collect();
    assert_eq!(folders.len(), 1, "{folders:?}");
    let own = &folders[0];
    assert!(own.join("a.glb").is_file(), "{stderr}");
    assert!(stderr.contains(own.file_name().unwrap().to_str().unwrap()), "{stderr}");
    assert_eq!(std::fs::metadata(own).unwrap().permissions().mode() & 0o077, 0);
    assert_eq!(std::fs::read_to_string(&taken).unwrap(), "a file of the person");
    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn relative_paths_land_in_the_root_when_started_outside_it() {
    let base = std::env::temp_dir().join(format!("alchemesh_mcp_relative_root_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let root = base.join("root");
    let elsewhere = base.join("elsewhere");
    let sub = root.join("sub");
    for d in [&root, &elsewhere, &sub] {
        std::fs::create_dir_all(d).unwrap();
    }
    let root_arg = root.to_str().unwrap();

    // An MCP client launches the server from some other folder.
    let res = call_in(
        &elsewhere,
        &["--root", root_arg, "--log", "session.jsonl"],
        &[
            ("eval", r#"{"code":"b = box(1, 1, 1)","out":["b.glb"]}"#),
            ("export", r#"{"paths":["parts/b.stl"]}"#),
            ("eval", r#"{"code":"c = load(\"b.glb\")"}"#),
            ("export", r#"{"path":"../escape.glb"}"#),
        ],
    );
    assert!(!res[0].0, "{}", res[0].1);
    assert!(res[0].1.contains("OK exported 'b.glb'"), "{}", res[0].1);
    assert!(!res[1].0, "{}", res[1].1);
    assert!(!res[2].0, "load() of the file just written: {}", res[2].1);
    assert!(res[3].0 && res[3].1.contains("outside the allowed --root"), "{}", res[3].1);
    assert!(root.join("b.glb").is_file());
    assert!(root.join("parts").join("b.stl").is_file());
    assert!(!elsewhere.join("b.glb").exists());
    assert!(!base.join("escape.glb").exists());
    // The journal is the operator's file, not the agent's: it stays where it was asked for.
    assert!(elsewhere.join("session.jsonl").is_file());
    assert!(!root.join("session.jsonl").exists());

    // Started inside a root, relative paths resolve against the working folder, as before.
    let res = call_in(&sub, &["--root", root_arg], &[("eval", r#"{"code":"b = box(1, 1, 1)","out":["c.glb"]}"#)]);
    assert!(!res[0].0, "{}", res[0].1);
    assert!(sub.join("c.glb").is_file());
    assert!(!root.join("c.glb").exists());

    let _ = std::fs::remove_dir_all(&base);
}

/// Reading only the new name would start a server configured for Sculta with no limit at all.
#[test]
fn the_sculta_root_variable_still_limits_the_server() {
    let base = std::env::temp_dir().join(format!("alchemesh_mcp_old_root_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&base).unwrap();
    let start = |old: &std::path::Path, new: Option<&str>| {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-mcp"));
        cmd.env_remove("ALCHEMESH_MCP_ROOT")
            .env("SCULTA_MCP_ROOT", old)
            .stdin(Stdio::null());
        if let Some(root) = new {
            cmd.env("ALCHEMESH_MCP_ROOT", root);
        }
        cmd.output().expect("spawn alchemesh-mcp").status.code()
    };
    let missing = base.join("no-such-folder");
    assert_eq!(start(&base, None), Some(0));
    assert_eq!(start(&missing, None), Some(2), "a bad old root must stop the server");
    assert_eq!(start(&missing, base.to_str()), Some(0), "the new name wins");
    let _ = std::fs::remove_dir_all(&base);
}

/// Linux allows any bytes in the name of a folder. The server cannot read this one, so it must not start.
#[cfg(unix)]
#[test]
fn a_root_variable_that_is_not_utf8_stops_the_server() {
    use std::os::unix::ffi::OsStrExt;
    let out = Command::new(env!("CARGO_BIN_EXE_alchemesh-mcp"))
        .env("ALCHEMESH_MCP_ROOT", std::ffi::OsStr::from_bytes(b"/tmp/caf\xe9"))
        .stdin(Stdio::null())
        .output()
        .expect("spawn alchemesh-mcp");
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert_eq!(out.status.code(), Some(2), "{stderr}");
    assert!(stderr.contains("ALCHEMESH_MCP_ROOT is not valid UTF-8"), "{stderr}");
}
