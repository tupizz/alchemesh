use std::process::{Command, Output};

fn alchemesh(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_alchemesh"))
        .args(args)
        .output()
        .expect("run alchemesh")
}

#[test]
fn help_is_focused_and_precedes_input_validation() {
    let main_help = alchemesh(&["help"]);
    assert!(main_help.status.success());
    assert_eq!(main_help.stdout, alchemesh(&["--help"]).stdout);

    let help_help = alchemesh(&["help", "help"]);
    assert!(help_help.status.success());
    assert_eq!(help_help.stdout, main_help.stdout);

    for (args, command, expected) in [
        (&["eval", "--help"][..], "eval", "--no-fs"),
        (&["lint", "-h"], "lint", "--contact-tolerance"),
        (&["render", "--help"], "render", "--camera FILE"),
        (&["help", "render"], "render", "--turntable"),
        (&["draw", "--help"], "draw", "--out"),
        (&["help", "draw"], "draw", "PDF"),
        (&["eval", "-h"], "eval", "DXF"),
        (&["inspect", "missing.glb", "--help"], "inspect", "--no-yup"),
        (&["spec", "--help"], "spec", "--gbnf"),
        (&["version", "--help"], "version", "-V"),
        (&["help", "eval"], "eval", "--no-fs"),
    ] {
        let output = alchemesh(args);
        assert_eq!(output.status.code(), Some(0), "{args:?}: {output:?}");
        assert!(output.stderr.is_empty(), "{args:?}: {output:?}");
        let help = String::from_utf8_lossy(&output.stdout);
        assert!(
            help.starts_with(&format!("USAGE:\n  alchemesh {command} ")),
            "{help}"
        );
        assert!(help.contains(expected), "{help}");
        assert!(!help.contains("--camera-path"), "{help}");
        assert_eq!(help.contains("--camera "), command == "render", "{help}");
    }
}

#[test]
fn unknown_help_topic_and_docs_are_usage_errors() {
    let unknown = alchemesh(&["help", "bogus"]);
    assert_eq!(unknown.status.code(), Some(2));
    assert!(unknown.stdout.is_empty());
    assert_eq!(
        String::from_utf8_lossy(&unknown.stderr),
        "ERR: unknown subcommand 'bogus'. Run `alchemesh --help`.\n"
    );

    for docs_args in [&["docs"][..], &["help", "docs"]] {
        let docs = alchemesh(docs_args);
        assert_eq!(docs.status.code(), Some(2), "{docs_args:?}");
        assert!(docs.stdout.is_empty(), "{docs_args:?}");
        let hint = String::from_utf8_lossy(&docs.stderr);
        assert!(
            hint.contains("alchemesh spec") && hint.contains("alchemesh --help"),
            "{docs_args:?}: {hint}"
        );
    }
}
