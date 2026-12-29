//! What someone sees when the program itself breaks. Today a name that is not UTF-8 breaks it.
#![cfg(unix)]

use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::ExitStatusExt;
use std::process::Command;

/// `cargo test` always builds the program to unwind, which ends with 101. The `cli` profile aborts,
/// which ends with SIGABRT. Set `ALCHEMESH_BIN` to test a program that is already built.
#[test]
fn a_crash_says_its_cause_and_does_not_look_like_success() {
    const SIGABRT: i32 = 6;
    let program = std::env::var_os("ALCHEMESH_BIN").unwrap_or(env!("CARGO_BIN_EXE_alchemesh").into());
    // Asked for the calls that led to the crash, the program looks for tables that `cli` leaves out.
    for backtrace in ["0", "1", "full"] {
        let out = Command::new(&program)
            .args([OsStr::new("eval"), OsStr::from_bytes(b"\xff.alchemesh")])
            .env("RUST_BACKTRACE", backtrace)
            .output()
            .expect("run alchemesh");
        let message = String::from_utf8_lossy(&out.stderr);
        assert!(message.contains("thread 'main'") && message.contains("panicked at"), "{message}");
        assert!(message.contains(r"\xFF.alchemesh"), "{message}");
        assert!(out.stdout.is_empty());
        assert!(out.status.code() == Some(101) || out.status.signal() == Some(SIGABRT), "{}", out.status);
    }
}
