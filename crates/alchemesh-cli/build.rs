//! Asks the linker for a smaller `alchemesh` on Linux. No instruction of the program changes.
//!
//! The table of addresses that Linux adjusts when the program starts is packed: 6 KB instead of
//! 210 KB. Only glibc 2.36 and later can read it, so this covers a program built for the computer
//! that builds it. The released programs are static.
//! Linkers for other processors than x86_64 can still lack the option, and they warn about it.
//!
//! The tables that unwind the stack are left out of the `cli` profile, which ends at a panic. The
//! compiler writes them all the same, 270 KB of them. With a linker that does not take the script,
//! such as mold, they stay.

use std::env;
use std::ffi::OsStr;
use std::fs;
use std::path::Path;
use std::process::Command;

const FIRST_GLIBC_THAT_READS_IT: (u32, u32) = (2, 36);

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=no-unwind-tables.ld");
    let is = |key: &str, value: &str| env::var(key).is_ok_and(|v| v == value);
    let for_glibc = is("CARGO_CFG_TARGET_OS", "linux")
        && is("CARGO_CFG_TARGET_ENV", "gnu")
        && is("CARGO_CFG_TARGET_ARCH", "x86_64");
    let for_this_computer = env::var("HOST") == env::var("TARGET");
    if for_glibc && for_this_computer && glibc_version() >= Some(FIRST_GLIBC_THAT_READS_IT) {
        println!("cargo:rustc-link-arg-bins=-Wl,-z,pack-relative-relocs");
    }
    if is("CARGO_CFG_TARGET_OS", "linux") && profile().as_deref() == Some("cli") {
        let folder = env::var("CARGO_MANIFEST_DIR").expect("Cargo names the folder of the crate");
        let script = format!("-T{folder}/no-unwind-tables.ld");
        if links_with(&script) == Some(true) {
            println!("cargo:rustc-link-arg-bins={script}");
        }
    }
}

/// Links an empty program with one more argument, with the linker and the flags of this build.
fn links_with(argument: &str) -> Option<bool> {
    let out = env::var("OUT_DIR").ok()?;
    let source = format!("{out}/empty.rs");
    fs::write(&source, "fn main() {}").ok()?;
    let mut rustc = Command::new(env::var_os("RUSTC")?);
    rustc.args([&source, "-Cpanic=abort", "--target", &env::var("TARGET").ok()?, "--out-dir", &out]);
    if let Ok(linker) = env::var("RUSTC_LINKER") {
        rustc.arg(format!("-Clinker={linker}"));
    }
    let flags = env::var("CARGO_ENCODED_RUSTFLAGS").unwrap_or_default();
    rustc.args(flags.split('\x1f').filter(|flag| !flag.is_empty()));
    let output = rustc.arg(format!("-Clink-arg={argument}")).output().ok()?;
    Some(output.status.success())
}

/// The profile by its own name. `PROFILE` says `release` for each one that inherits from it, and
/// `CARGO_CFG_PANIC` says `unwind` whatever the profile has, so this reads `<profile>/build/` in the
/// path of the output. Not found, the tables stay, which is right for any program.
fn profile() -> Option<String> {
    let out = env::var_os("OUT_DIR")?;
    let build = Path::new(&out).ancestors().find(|p| p.file_name() == Some(OsStr::new("build")))?;
    Some(build.parent()?.file_name()?.to_str()?.to_owned())
}

/// The version that `getconf` prints as `glibc 2.39`.
fn glibc_version() -> Option<(u32, u32)> {
    let output = Command::new("getconf").arg("GNU_LIBC_VERSION").output().ok()?;
    let text = String::from_utf8(output.stdout).ok()?;
    let (major, minor) = text.trim().strip_prefix("glibc ")?.split_once('.')?;
    Some((major.parse().ok()?, minor.split('.').next()?.parse().ok()?))
}
