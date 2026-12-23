//! `sculta-edit`: move one node of a GLB into a new file that was checked before it appeared.
mod save;

use save::{taken, Pending};
use sculta_verify::{verify, Report, Request, Status, Unit, Up, DEFAULT_TOLERANCE_M};
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

const HELP: &str = "\
Move one node of a GLB and save the result as a new file.

USAGE:
  sculta-edit --input <a.glb> --output <new.glb>
              --node <name> --move <x,y,z> --unit <m|cm|mm|um|in|ft>
              [--up <z|y>] [--tolerance <distance>] [--json]

  --input       the file to start from, never modified
  --output      a name that does not exist yet
  --node        node name, or enough of its path to be unique (Door/Handle)
  --move        world-space translation in --unit
  --up          up axis of --move: z (default, as in Blender) or y (glTF)
  --tolerance   largest accepted distance error in --unit (default 0.01 mm)
  --json        one JSON object with the outcome and the full verification

Only the translation of that node changes. Everything else in the file is copied as it is.
The new file is read back and checked with sculta-verify, and gets its name only if every
check passes. Contact and intersection between objects are not checked.

EXIT CODES:
  0 saved   1 file error, or the output exists   2 invalid arguments
  3 the result failed the check   4 cannot be done or confirmed safely
Unless the exit code is 0, nothing was saved.";

struct Args {
    request: Request,
    input: PathBuf,
    output: PathBuf,
    json: bool,
}

fn parse(args: &[String]) -> Result<Args, String> {
    const FLAGS: [&str; 7] = [
        "--input",
        "--output",
        "--node",
        "--move",
        "--unit",
        "--up",
        "--tolerance",
    ];
    let mut values: [Option<&String>; FLAGS.len()] = [None; FLAGS.len()];
    let mut json = false;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if arg == "--json" {
            json = true;
            continue;
        }
        let at = FLAGS
            .iter()
            .position(|flag| flag == arg)
            .ok_or(format!("unknown argument '{arg}'"))?;
        let value = rest
            .next()
            .filter(|v| !v.is_empty())
            .ok_or(format!("{arg} needs a value"))?;
        if values[at].replace(value).is_some() {
            return Err(format!("{arg} was given twice"));
        }
    }
    let need = |at: usize| values[at].ok_or(format!("{} is required", FLAGS[at]));
    let unit = Unit::parse(need(4)?).ok_or(format!("--unit must be one of {}", Unit::NAMES))?;
    let translation = need(3)?
        .split(',')
        .map(|part| part.trim().parse().ok().filter(|v: &f64| v.is_finite()))
        .collect::<Option<Vec<f64>>>()
        .and_then(|v| v.try_into().ok())
        .ok_or("--move must be three numbers, as in 0,0,120")?;
    let up = match values[5].map(String::as_str) {
        None | Some("z") => Up::Z,
        Some("y") => Up::Y,
        Some(other) => return Err(format!("--up must be z or y, not '{other}'")),
    };
    let tolerance = match values[6] {
        None => DEFAULT_TOLERANCE_M / unit.metres(),
        Some(text) => text
            .parse()
            .ok()
            .filter(|v: &f64| v.is_finite() && *v > 0.0)
            .ok_or("--tolerance must be a positive number")?,
    };
    Ok(Args {
        input: need(0)?.into(),
        output: need(1)?.into(),
        request: Request {
            node: need(2)?.clone(),
            translation,
            unit,
            up,
            tolerance,
        },
        json,
    })
}

/// Why nothing was saved.
struct Failure {
    code: u8,
    reason: String,
    report: Option<Box<Report>>,
}

fn file_error(reason: String) -> Failure {
    Failure {
        code: 1,
        reason,
        report: None,
    }
}

fn run(args: &Args) -> Result<Report, Failure> {
    let original = std::fs::read(&args.input)
        .map_err(|e| file_error(format!("cannot read '{}': {e}", args.input.display())))?;
    // Only spares the work. What protects an existing file is how the new one is published.
    if args.output.symlink_metadata().is_ok() {
        return Err(file_error(taken(&args.output)));
    }
    let candidate = sculta_edit::move_node(&args.request, &original).map_err(|reason| Failure {
        code: 4,
        reason,
        report: None,
    })?;
    let pending = Pending::write(&candidate, &args.output).map_err(file_error)?;
    let on_disk = pending.read().map_err(file_error)?;
    let report = verify(&args.request, &original, &on_disk, None);
    let (code, reason) = match report.verdict {
        Status::Verified => {
            pending.publish(&args.output).map_err(file_error)?;
            return Ok(report);
        }
        Status::Rejected => (3, "the edited file failed the check"),
        Status::Inconclusive => (4, "the edited file could not be confirmed"),
    };
    Err(Failure {
        code,
        reason: reason.into(),
        report: Some(Box::new(report)),
    })
}

/// A closed pipe must not change the exit code once the file is in place.
fn say(mut to: impl Write, text: &str) {
    let _ = writeln!(to, "{text}");
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (out, err) = (std::io::stdout(), std::io::stderr());
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["--help" | "-h" | "help"] => {
            say(out, HELP);
            return ExitCode::SUCCESS;
        }
        ["--version" | "-V"] => {
            say(out, concat!("sculta-edit ", env!("CARGO_PKG_VERSION")));
            return ExitCode::SUCCESS;
        }
        _ => {}
    }
    let args = match parse(&args) {
        Ok(args) => args,
        Err(why) => {
            say(err, &format!("error: {why}\nTry 'sculta-edit --help'."));
            return ExitCode::from(2);
        }
    };
    let result = run(&args);
    if args.json {
        let (reason, report) = match &result {
            Ok(report) => (None, Some(report)),
            Err(failure) => (Some(&failure.reason), failure.report.as_deref()),
        };
        let outcome = serde_json::json!({"saved": result.is_ok(), "output": args.output.to_string_lossy(),
            "reason": reason, "verification": report});
        say(&out, &format!("{outcome:#}"));
    }
    match result {
        Ok(report) => {
            if !args.json {
                say(
                    out,
                    &format!(
                        "SAVED {}\nsha256 {}\n{report}",
                        args.output.display(),
                        report.files.candidate.sha256
                    ),
                );
            }
            ExitCode::SUCCESS
        }
        Err(Failure {
            code,
            reason,
            report,
        }) => {
            say(&err, &format!("error: {reason}. Nothing was saved."));
            if let Some(report) = report.filter(|_| !args.json) {
                say(err, &report.to_string());
            }
            ExitCode::from(code)
        }
    }
}
