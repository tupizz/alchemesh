//! `alchemesh-edit`: move one node of a GLB into a new file that was checked before it appeared.
mod mcp;

use alchemesh_core::fs_roots::{parse_mcp_root_args, root_env};
use alchemesh_edit::proposal::{
    axes, brief, confirm, discard, list, prepare, request, review, save, Change, Edit, Failure,
    Problem, Proposal, Report, Roots, CANDIDATE,
};
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

const HELP: &str = "\
Move one node of a GLB, give a still scene clips, or edit a recorded character.
The result is a new file.

USAGE:
  alchemesh-edit --input <a.glb> --output <new.glb>
              --node <name> --move <x,y,z> --unit <m|cm|mm|um|in|ft>
              [--up <z|y>] [--tolerance <distance>] [--expect-input <sha256>] [--json]
  alchemesh-edit --input <original.glb> --output <new.glb> --motion <motion.json>
              [--expect-input <sha256>] [--json]
  alchemesh-edit --input <still.glb> --output <new.glb> --rig <rig.json>
              [--expect-input <sha256>] [--json]

  --input         the file to start from, never modified
  --output        a name that does not exist yet
  --node          node name, or enough of its path to be unique (Door/Handle)
  --move          world-space translation in --unit
  --up            up axis of --move: z (default, as in Blender) or y (glTF)
  --tolerance     largest accepted distance error in --unit (default 0.01 mm)
  --motion        what the hands and feet of a character hold, and the list of its edits
  --rig           which parts of a still scene bend, and the clips that move its groups
  --expect-input  refuse any other version of the input
  --json          one JSON object with the outcome and the full verification

WHAT IS IN A FILE, and whether it can be edited:
  alchemesh-edit list --input <a.glb> [--find <text>] [--unit <mm>] [--up <z|y>] [--json]

IN TWO STEPS, with time to look at the result:
  alchemesh-edit prepare <the same arguments>            prints a proposal and its id
  alchemesh-edit review  --proposal <folder>             checks it again, writes nothing
  alchemesh-edit confirm --proposal <folder> --id <id>   saves the output
  alchemesh-edit discard --proposal <folder>             drops it, before a confirmation

AS AN MCP SERVER over stdio:
  alchemesh-edit --mcp [--root <folder>]...              limits every path to the folders

With --node, only the translation of that node changes. With --motion, the hands and feet
follow what the edits moved, and every edit starts from the original. Everything else in the
file is copied as it is.
The new file is read back and checked with alchemesh-verify, and gets its name only if every
check passes. Contact and intersection between objects are not checked.

EXIT CODES:
  0 done   1 file error, or the output exists   2 invalid arguments
  3 the result failed the check   4 cannot be done or confirmed safely
  5 the input or the proposal is not the expected version
Unless the exit code is 0, nothing was saved.";

/// The values of these flags, in the same order, and whether `--json` was given.
fn values<'a, const N: usize>(
    args: &'a [String],
    flags: [&str; N],
) -> Result<([Option<&'a String>; N], bool), String> {
    let mut values = [None; N];
    let mut json = false;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if arg == "--json" {
            json = true;
            continue;
        }
        let at = flags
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
    Ok((values, json))
}

fn edit(args: &[String]) -> Result<(Edit, bool), String> {
    let ([input, output, motion, rig, node, by, unit, up, tolerance, expect_input], json) = values(
        args,
        [
            "--input",
            "--output",
            "--motion",
            "--rig",
            "--node",
            "--move",
            "--unit",
            "--up",
            "--tolerance",
            "--expect-input",
        ],
    )?;
    let need =
        |value: Option<&'_ String>, flag: &str| value.cloned().ok_or(format!("{flag} is required"));
    let from_file = match (motion, rig) {
        (_, Some(path)) => Some((Change::Rig(path.into()), "--rig")),
        (Some(path), None) => Some((Change::Motion(path.into()), "--motion")),
        (None, None) => None,
    };
    let change = if let Some((change, own)) = from_file {
        let others = [
            (motion, "--motion"),
            (node, "--node"),
            (by, "--move"),
            (unit, "--unit"),
            (up, "--up"),
            (tolerance, "--tolerance"),
        ];
        let mut others = others.iter().filter(|(_, flag)| *flag != own);
        if let Some((_, flag)) = others.find(|(value, _)| value.is_some()) {
            return Err(format!(
                "{own} does not go with {flag}, because its file says it all"
            ));
        }
        change
    } else {
        let translation = need(by, "--move")?
            .split(',')
            .map(|part| part.trim().parse().ok())
            .collect::<Option<Vec<f64>>>()
            .and_then(|v| v.try_into().ok())
            .ok_or("--move must be three numbers, as in 0,0,120")?;
        let tolerance = tolerance
            .map(|text| text.parse().map_err(|_| "--tolerance must be a number"))
            .transpose()?;
        Change::Move(request(
            &need(node, "--node")?,
            translation,
            &need(unit, "--unit")?,
            up.map(String::as_str),
            tolerance,
        )?)
    };
    let edit = Edit {
        input: need(input, "--input")?.into(),
        output: need(output, "--output")?.into(),
        change,
        expect_input: expect_input.cloned(),
    };
    Ok((edit, json))
}

/// What a finished command says: for people and for `--json`.
struct Done {
    text: String,
    json: Value,
}

fn describe(status: &str, proposal: &Proposal) -> Done {
    let Proposal {
        folder,
        id,
        input,
        output,
        report,
    } = proposal;
    let candidate = folder.join(CANDIDATE);
    let (folder, candidate) = (folder.display(), candidate.display());
    Done {
        text: if status == "saved" {
            saved_text(output, report)
        } else {
            format!(
                "PREPARED, nothing saved yet\nproposal {folder}\nid {id}\ninput {input}\noutput {output}\ncandidate {candidate}\n{report}\n\
                 To save it: alchemesh-edit confirm --proposal '{folder}' --id {id}"
            )
        },
        json: json!({"status": status, "proposal": folder.to_string(), "id": id, "input": input,
            "output": output, "moved": report.moved(), "verification": report}),
    }
}

fn saved_text(output: &str, report: &Report) -> String {
    let sha256 = &report.files().candidate.sha256;
    format!("SAVED {output}\nsha256 {sha256}\n{report}")
}

/// What `--json` says when nothing was saved.
fn refused(failure: &Failure) -> Value {
    let mut out = json!({"status": "refused", "problem": failure.problem.name(),
        "reason": failure.reason, "verification": failure.report});
    if let Some(id) = &failure.id {
        out["id"] = json!(id);
    }
    if !failure.short.is_empty() {
        out["failures"] = failure.short.iter().map(brief).collect();
    }
    out
}

struct Ran {
    outcome: Result<Done, Failure>,
    json: bool,
    /// The output of an edit in one step, which reports a failure in its own way.
    single: Option<String>,
}

/// Runs one command. An error here is about the arguments.
fn run(args: &[String]) -> Result<Ran, String> {
    let steps = |outcome, json| Ran {
        outcome,
        json,
        single: None,
    };
    let free = Roots(&[]);
    let rest = args.get(1..).unwrap_or_default();
    let place = |flag: Option<&String>| flag.map(PathBuf::from).ok_or("--proposal is required");
    Ok(match args.first().map(String::as_str) {
        Some("list") => {
            let ([input, find, unit, up], json) =
                values(rest, ["--input", "--find", "--unit", "--up"])?;
            let input = input.ok_or("--input is required")?;
            let axes = axes(unit.map_or("mm", String::as_str), up.map(String::as_str))?;
            let found = list(input.as_ref(), axes, find.map(String::as_str), free);
            let done = |found| Done {
                text: format!("{found}"),
                json: json!(found),
            };
            steps(found.map(done), json)
        }
        Some("prepare") => {
            let (edit, json) = edit(rest)?;
            steps(prepare(&edit, free).map(|p| describe("prepared", &p)), json)
        }
        Some("review") => {
            let ([folder], json) = values(rest, ["--proposal"])?;
            let checked = review(&place(folder)?, free);
            steps(checked.map(|p| describe("prepared", &p)), json)
        }
        Some("confirm") => {
            let ([folder, id], json) = values(rest, ["--proposal", "--id"])?;
            let id = id.ok_or("--id is required, as printed by prepare")?;
            let saved = confirm(&place(folder)?, id, free);
            steps(saved.map(|p| describe("saved", &p)), json)
        }
        Some("discard") => {
            let ([folder], json) = values(rest, ["--proposal"])?;
            let gone = discard(&place(folder)?, free);
            let done = |()| Done {
                text: "DISCARDED, nothing was saved".into(),
                json: json!({"status": "discarded"}),
            };
            steps(gone.map(done), json)
        }
        _ => {
            let (edit, json) = edit(args)?;
            let output = edit.output.to_string_lossy();
            let done = |report: Report| Done {
                text: saved_text(&output, &report),
                json: json!({"saved": true, "output": output, "reason": null, "verification": report}),
            };
            let outcome = save(&edit, free).map(done);
            Ran {
                outcome,
                json,
                single: Some(output.into_owned()),
            }
        }
    })
}

/// A closed pipe must not change the exit code once the file is in place.
fn say(mut to: impl Write, text: &str) {
    let _ = writeln!(to, "{text}");
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (out, err) = (std::io::stdout(), std::io::stderr());
    let wrong = |why: &str| {
        say(
            std::io::stderr(),
            &format!("error: {why}\nTry 'alchemesh-edit --help'."),
        );
        ExitCode::from(2)
    };
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["--help" | "-h" | "help"]
        | ["list" | "prepare" | "review" | "confirm" | "discard", "--help" | "-h"] => {
            say(out, HELP);
            return ExitCode::SUCCESS;
        }
        ["--version" | "-V"] => {
            say(out, concat!("alchemesh-edit ", env!("CARGO_PKG_VERSION")));
            return ExitCode::SUCCESS;
        }
        ["--mcp", ..] => {
            let roots = match root_env().and_then(|env| parse_mcp_root_args(&args[1..], env)) {
                Ok(roots) => roots,
                Err(why) => return wrong(&why),
            };
            return match mcp::serve(&roots) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    say(err, &format!("error: {e}"));
                    ExitCode::FAILURE
                }
            };
        }
        _ => {}
    }
    let Ran {
        outcome,
        json,
        single,
    } = match run(&args) {
        Ok(ran) => ran,
        Err(why) => return wrong(&why),
    };
    let failure = match outcome {
        Ok(done) => {
            let text = if json {
                format!("{:#}", done.json)
            } else {
                done.text
            };
            say(out, &text);
            return ExitCode::SUCCESS;
        }
        Err(failure) => failure,
    };
    if json {
        let refused = match single {
            Some(output) => json!({"saved": false, "output": output, "reason": failure.reason,
                "verification": failure.report}),
            None => refused(&failure),
        };
        say(out, &format!("{refused:#}"));
    }
    say(
        &err,
        &format!("error: {}. Nothing was saved.", failure.reason),
    );
    if let Some(report) = failure.report.filter(|_| !json) {
        say(&err, &report.to_string());
    }
    ExitCode::from(match failure.problem {
        Problem::File => 1,
        Problem::Rejected => 3,
        Problem::Unsafe => 4,
        Problem::Changed => 5,
    })
}
