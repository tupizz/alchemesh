//! What the server does with the options that it is started with.

use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};

/// Start the server on a free port, and return what it writes until it listens or stops, with its
/// exit code when it stops.
fn start(options: &[&str], workers_variable: Option<&str>) -> (String, Option<i32>) {
    let mut command = Command::new(env!("CARGO_BIN_EXE_alchemesh-server"));
    command.args(["--bind", "127.0.0.1:0"]).args(options).stdout(Stdio::null()).stderr(Stdio::piped());
    command.env_remove("ALCHEMESH_WORKERS").env_remove("SCULTA_WORKERS");
    if let Some(value) = workers_variable {
        command.env("ALCHEMESH_WORKERS", value);
    }
    let mut server = command.spawn().expect("start the server");
    let mut lines = BufReader::new(server.stderr.take().expect("its messages")).lines();
    let mut written = String::new();
    while let Some(Ok(line)) = lines.next() {
        written.push_str(&line);
        written.push('\n');
        if line.contains("listening") {
            server.kill().expect("stop the server");
            server.wait().expect("the end of the server");
            return (written, None);
        }
    }
    (written, server.wait().expect("the end of the server").code())
}

#[test]
fn an_option_that_cannot_be_read_stops_the_server_before_it_listens() {
    for (options, variable, named) in [
        (vec!["--workers", "abc"], None, vec!["--workers", "'abc'"]),
        (vec!["-w", "2.5"], None, vec!["--workers", "'2.5'"]),
        (vec!["--workers", "-3"], None, vec!["--workers", "'-3'"]),
        (vec![], Some("four"), vec!["ALCHEMESH_WORKERS", "'four'"]),
        (vec!["--workers"], None, vec!["--workers"]),
        (vec!["--wokers", "8"], None, vec!["'--wokers'"]),
    ] {
        let (written, code) = start(&options, variable);

        assert_eq!(code, Some(2), "{options:?} {variable:?}: {written}");
        assert!(named.iter().all(|name| written.contains(name)), "{options:?} {variable:?}: {written}");
    }
}

#[test]
fn an_empty_variable_is_not_a_value() {
    let (written, code) = start(&[], Some(""));

    assert_eq!(code, None, "{written}");
    assert!(written.contains("listening") && !written.contains("WARN"), "{written}");
}

#[test]
fn a_number_of_workers_is_used_or_the_server_says_that_it_was_reduced() {
    for (options, variable, workers, warns) in [
        (vec!["--workers", "3"], None, 3, false),
        (vec!["--workers", "3"], Some("5"), 3, false),
        (vec![], Some("5"), 5, false),
        (vec!["--workers", "64"], None, 64, false),
        (vec!["--workers", "500"], None, 64, true),
        (vec!["--workers", "0"], None, 1, true),
    ] {
        let (written, code) = start(&options, variable);

        assert_eq!(code, None, "{options:?} {variable:?}: {written}");
        assert!(written.contains(&format!("(workers={workers})")), "{options:?} {variable:?}: {written}");
        assert_eq!(written.contains("WARN: --workers"), warns, "{options:?} {variable:?}: {written}");
    }
}
