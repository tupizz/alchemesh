//! `alchemesh-verify`: did the saved GLB get the requested move, and only that?
use alchemesh_verify::{verify, Request, Status, Unit, Up, DEFAULT_TOLERANCE_M};
use std::process::ExitCode;

const HELP: &str = "\
Check that a saved GLB contains one requested node move and left everything else alone.

USAGE:
  alchemesh-verify --original <a.glb> --candidate <b.glb> [--control <c.glb>]
                --node <name> --move <x,y,z> --unit <m|cm|mm|um|in|ft>
                [--up <z|y>] [--tolerance <distance>] [--json]

  --original    the file before the edit
  --candidate   the saved file to judge
  --control     the original exported without the edit; names the step behind each loss
  --node        node name, or enough of its path to be unique (Door/Handle)
  --move        world-space translation in --unit
  --up          up axis of --move and of the report: z (default, as in Blender) or y (glTF)
  --tolerance   largest accepted distance error in --unit (default 0.01 mm)
  --json        full report with every check

The files are only read. Node transforms, triangles, attributes, materials and the
sharing of meshes and materials are compared in static GLB files. Objects are matched
by name, so unnamed or repeated names end as inconclusive.

EXIT CODES:
  0 verified   1 file could not be read   2 invalid arguments   3 rejected   4 inconclusive";

enum Failure {
    Usage(String),
    Io(String),
}

struct Args {
    request: Request,
    original: String,
    candidate: String,
    control: Option<String>,
    json: bool,
}

fn parse(args: &[String]) -> Result<Args, String> {
    const FLAGS: [&str; 8] = [
        "--original",
        "--candidate",
        "--control",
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
        let value = rest.next().ok_or(format!("{arg} needs a value"))?;
        if values[at].replace(value).is_some() {
            return Err(format!("{arg} was given twice"));
        }
    }
    let need = |at: usize| {
        values[at]
            .cloned()
            .ok_or(format!("{} is required", FLAGS[at]))
    };
    let unit = need(5)?;
    let unit = Unit::parse(&unit).ok_or(format!("--unit must be one of {}", Unit::NAMES))?;
    let translation = need(4)?
        .split(',')
        .map(|part| part.trim().parse().ok().filter(|v: &f64| v.is_finite()))
        .collect::<Option<Vec<f64>>>()
        .and_then(|v| v.try_into().ok())
        .ok_or("--move must be three numbers, as in 0,0,120")?;
    let up = match values[6].map(String::as_str) {
        None | Some("z") => Up::Z,
        Some("y") => Up::Y,
        Some(other) => return Err(format!("--up must be z or y, not '{other}'")),
    };
    let tolerance = match values[7] {
        None => DEFAULT_TOLERANCE_M / unit.metres(),
        Some(text) => text
            .parse()
            .ok()
            .filter(|v: &f64| v.is_finite() && *v > 0.0)
            .ok_or("--tolerance must be a positive number")?,
    };
    Ok(Args {
        original: need(0)?,
        candidate: need(1)?,
        control: values[2].cloned(),
        request: Request {
            node: need(3)?,
            translation,
            unit,
            up,
            tolerance,
        },
        json,
    })
}

fn run(args: &[String]) -> Result<Status, Failure> {
    let args = parse(args).map_err(Failure::Usage)?;
    let read = |path: &String| {
        std::fs::read(path).map_err(|e| Failure::Io(format!("cannot read '{path}': {e}")))
    };
    let (original, candidate) = (read(&args.original)?, read(&args.candidate)?);
    let control = args.control.as_ref().map(read).transpose()?;
    let report = verify(&args.request, &original, &candidate, control.as_deref());
    if args.json {
        let text = serde_json::to_string_pretty(&report)
            .map_err(|e| Failure::Io(format!("cannot write the report: {e}")))?;
        println!("{text}");
    } else {
        println!("{report}");
    }
    Ok(report.verdict)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["--help" | "-h" | "help"] => {
            println!("{HELP}");
            return ExitCode::SUCCESS;
        }
        ["--version" | "-V"] => {
            println!("alchemesh-verify {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        _ => {}
    }
    match run(&args) {
        Ok(Status::Verified) => ExitCode::SUCCESS,
        Ok(Status::Rejected) => ExitCode::from(3),
        Ok(Status::Inconclusive) => ExitCode::from(4),
        Err(Failure::Io(message)) => {
            eprintln!("error: {message}");
            ExitCode::from(1)
        }
        Err(Failure::Usage(message)) => {
            eprintln!("error: {message}\nTry 'alchemesh-verify --help'.");
            ExitCode::from(2)
        }
    }
}
