//! Asks the linker to pack the table of addresses that Linux adjusts when the program starts.
//!
//! Packed, the table takes 6 KB instead of 210 KB. Only glibc 2.36 and later can read it, so this
//! covers a program built for the computer that builds it. The released programs are static.
//! Linkers for other processors than x86_64 can still lack the option, and they warn about it.

use std::env;
use std::process::Command;

const FIRST_GLIBC_THAT_READS_IT: (u32, u32) = (2, 36);

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let is = |key: &str, value: &str| env::var(key).is_ok_and(|v| v == value);
    let for_glibc = is("CARGO_CFG_TARGET_OS", "linux")
        && is("CARGO_CFG_TARGET_ENV", "gnu")
        && is("CARGO_CFG_TARGET_ARCH", "x86_64");
    let for_this_computer = env::var("HOST") == env::var("TARGET");
    if for_glibc && for_this_computer && glibc_version() >= Some(FIRST_GLIBC_THAT_READS_IT) {
        println!("cargo:rustc-link-arg-bins=-Wl,-z,pack-relative-relocs");
    }
}

/// The version that `getconf` prints as `glibc 2.39`.
fn glibc_version() -> Option<(u32, u32)> {
    let output = Command::new("getconf").arg("GNU_LIBC_VERSION").output().ok()?;
    let text = String::from_utf8(output.stdout).ok()?;
    let (major, minor) = text.trim().strip_prefix("glibc ")?.split_once('.')?;
    Some((major.parse().ok()?, minor.split('.').next()?.parse().ok()?))
}
