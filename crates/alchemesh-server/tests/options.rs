//! What the server does with the options that it is started with.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Command, Stdio};

/// Start the server on a free port, and return what it writes until it listens or stops, with its
/// exit code when it stops.
fn start(options: &[&str], workers_variable: Option<&str>) -> (String, Option<i32>) {
    let mut command = Command::new(env!("CARGO_BIN_EXE_alchemesh-server"));
    command.args(["--bind", "127.0.0.1:0"]).args(options).stdout(Stdio::null()).stderr(Stdio::piped());
    command.env_remove("ALCHEMESH_WORKERS");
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

#[test]
fn a_part_on_a_server_has_at_most_200_000_faces_and_the_text_says_so() {
    let mut server = Command::new(env!("CARGO_BIN_EXE_alchemesh-server"));
    let mut server = server.args(["--bind", "127.0.0.1:0"]).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().expect("start the server");
    let said = BufReader::new(server.stderr.take().expect("its messages")).lines().next().expect("a line").expect("a text");
    let address = said.split("http://").nth(1).and_then(|rest| rest.split(' ').next()).expect("its address");
    let ask = |request: String| {
        let mut stream = TcpStream::connect(address).expect("reach the server");
        stream.write_all(request.as_bytes()).expect("send the request");
        let mut answer = String::new();
        stream.read_to_string(&mut answer).expect("read the answer");
        answer
    };
    let eval = |steps: &str| {
        let body = format!(r#"{{"code":"a = box(1, 1, 1){steps}"}}"#);
        ask(format!("POST /v1/eval HTTP/1.1\r\nHost: a\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()))
    };

    // A cube divided 7 times has 6 * 4^7 = 98,304 faces, and one more time makes 393,216.
    let most = eval(" | subsurf(4) | subsurf(3)");
    let more = eval(" | subsurf(4) | subsurf(4)");
    let text = ask("GET /spec HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n".into());
    server.kill().expect("stop the server");
    server.wait().expect("the end of the server");

    assert!(most.contains("F=98304"), "{most}");
    assert!(more.contains("393216") && more.contains("200000"), "{more}");
    assert!(text.contains("200k faces/part"), "{text}");
}
