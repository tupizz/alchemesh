//! `alchemesh-edit --mcp`: the same edits as one JSON-RPC 2.0 tool over stdio.
//!
//! A server of its own, so that the four tools of `alchemesh-mcp` keep their size and meaning.
use alchemesh_edit::proposal::{
    axes, brief, confirm, discard, list, prepare, request, review, Change, Edit, Failure, Listed,
    Proposal, Report, Roots,
};
use alchemesh_verify::{Request, Status};
use serde_json::{json, Map, Value};
use std::io::{self, BufRead, Read, Write};
use std::path::{Path, PathBuf};

const TOOL: &str = "edit_glb";
const ACTIONS: &str = "'action' must be list, prepare, review, confirm or discard";
const MOST_OBJECTS: usize = 100;
const MOST_FAILURES: usize = 8;
const MOST_NAMES: usize = 12;

fn tools() -> Value {
    json!([{
        "name": TOOL,
        "description": "Edit a GLB into a new file, all else kept: move one node of a static one, give it clips (rig), or edit a recorded character (motion). list(input,find) shows names, positions and what blocks an edit; prepare checks the edit and saves nothing; confirm(proposal,id) creates output; discard drops it; review checks again. Files are never replaced. Collisions are not checked.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["list", "prepare", "review", "confirm", "discard"]},
                "input": {"type": "string"},
                "find": {"type": "string", "description": "part of a name"},
                "output": {"type": "string", "description": "new .glb"},
                "node": {"type": "string", "description": "name or path, Door/Handle"},
                "move": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3, "description": "world space"},
                "motion": {"type": "string", "description": "JSON file: holds and edits; input is always the original"},
                "rig": {"type": "string", "description": "JSON file: bends and clips, nothing else"},
                "unit": {"type": "string", "enum": ["m", "cm", "mm", "um", "in", "ft"]},
                "up": {"type": "string", "enum": ["z", "y"], "description": "of move, default z"},
                "tolerance": {"type": "number", "description": "in unit, default 0.01 mm"},
                "expect_input": {"type": "string", "description": "SHA-256"},
                "proposal": {"type": "string"},
                "id": {"type": "string"}
            },
            "required": ["action"],
            "additionalProperties": false
        }
    }])
}

/// Reads arguments by name and refuses what is missing, of another type or left over.
struct Arguments<'a>(Map<String, Value>, &'a str);

impl Arguments<'_> {
    fn text(&mut self, key: &str) -> Result<Option<String>, String> {
        match self.0.remove(key) {
            None => Ok(None),
            Some(Value::String(text)) if !text.is_empty() => Ok(Some(text)),
            Some(_) => Err(format!("'{key}' must be a text that is not empty")),
        }
    }

    fn need(&mut self, key: &str) -> Result<String, String> {
        let action = self.1;
        self.text(key)?.ok_or(format!("{action} needs '{key}'"))
    }

    fn finish(self) -> Result<(), String> {
        match self.0.keys().next() {
            None => Ok(()),
            Some(key) => Err(format!("{} does not take '{key}'", self.1)),
        }
    }

    fn edit(mut self) -> Result<Edit, String> {
        let change = if let Some(path) = self.text("rig")? {
            self.1 = "prepare with 'rig'";
            Change::Rig(path.into())
        } else if let Some(path) = self.text("motion")? {
            self.1 = "prepare with 'motion'";
            Change::Motion(path.into())
        } else {
            Change::Move(self.request()?)
        };
        let edit = Edit {
            input: self.need("input")?.into(),
            output: self.need("output")?.into(),
            change,
            expect_input: self.text("expect_input")?,
        };
        self.finish()?;
        Ok(edit)
    }

    fn request(&mut self) -> Result<Request, String> {
        let translation = self
            .0
            .remove("move")
            .as_ref()
            .and_then(Value::as_array)
            .and_then(|v| {
                let numbers: Option<Vec<f64>> = v.iter().map(Value::as_f64).collect();
                <[f64; 3]>::try_from(numbers?).ok()
            });
        let tolerance = match self.0.remove("tolerance") {
            None => None,
            Some(v) => Some(v.as_f64().ok_or("'tolerance' must be a number")?),
        };
        request(
            &self.need("node")?,
            translation.ok_or("'move' must be three numbers, as in [0,0,120]")?,
            &self.need("unit")?,
            self.text("up")?.as_deref(),
            tolerance,
        )
    }
}

/// What the caller needs to decide, without the full list of checks.
fn summary(status: &str, proposal: &Proposal) -> Value {
    let (report, files) = (&proposal.report, proposal.report.files());
    let mut out = json!({
        "status": status, "input": proposal.input, "output": proposal.output,
        "input_sha256": files.original.sha256,
        "output_sha256": files.candidate.sha256, "verdict": report.verdict(),
        "checks": report.checks().iter().filter(|c| c.status == Status::Verified).count(),
        "not_checked": report.not_checked(),
    });
    match report {
        Report::Move(report) => out["request"] = json!(report.request),
        Report::Motion(report) => {
            out["edits"] = json!(report.edits);
            out["holds"] = report.holds().map(brief).collect();
        }
        Report::Rig(report) => {
            out["clips"] = json!(report.clips);
            out["bends"] = json!(report.bends);
        }
    }
    if let Some(mut moved) = report.moved() {
        let count = moved.with.len();
        moved.with.truncate(MOST_NAMES);
        out["moved"] = json!(moved);
        out["moved"]["with_count"] = json!(count);
    }
    if status != "saved" {
        out["proposal"] = json!(proposal.folder);
        out["id"] = json!(proposal.id);
    }
    out
}

fn refusal(failure: &Failure) -> Value {
    let mut out = json!({"status": "refused", "problem": failure.problem.name(),
        "reason": failure.reason});
    let mut open = failure.open_checks().peekable();
    if failure.report.is_some() || open.peek().is_some() {
        out["failures"] = open.map(brief).take(MOST_FAILURES).collect();
    }
    out
}

/// The objects of a file, cut where a long answer would only cost the caller tokens.
fn objects(mut found: Listed) -> Value {
    let outline = &mut found.outline;
    let more = outline.objects.len().saturating_sub(MOST_OBJECTS);
    outline.objects.truncate(MOST_OBJECTS);
    outline.blocked.truncate(MOST_FAILURES);
    let mut out = json!(found);
    out["status"] = json!("listed");
    if more > 0 {
        out["more"] = json!(more);
        out["hint"] = json!("narrow it with find");
    }
    out
}

fn bad_arguments(reason: &str) -> Value {
    json!({"status": "refused", "problem": "arguments", "reason": reason})
}

fn call(arguments: Value, roots: Roots) -> Result<Value, Value> {
    let bad = |why: String| bad_arguments(&why);
    let Value::Object(mut fields) = arguments else {
        return Err(bad_arguments("the arguments must be an object"));
    };
    let action = match fields.remove("action") {
        Some(Value::String(action)) => action,
        _ => return Err(bad_arguments(ACTIONS)),
    };
    let mut arguments = Arguments(fields, &action);
    if action == "list" {
        let input = arguments.need("input").map_err(bad)?;
        let unit = arguments.text("unit").map_err(bad)?;
        let up = arguments.text("up").map_err(bad)?;
        let find = arguments.text("find").map_err(bad)?;
        arguments.finish().map_err(bad)?;
        let axes = axes(unit.as_deref().unwrap_or("mm"), up.as_deref()).map_err(bad)?;
        let found = list(Path::new(&input), axes, find.as_deref(), roots);
        return found.map(objects).map_err(|f| refusal(&f));
    }
    if action == "prepare" {
        let edit = arguments.edit().map_err(bad)?;
        let proposal = prepare(&edit, roots).map_err(|f| refusal(&f))?;
        return Ok(summary("prepared", &proposal));
    }
    if !["review", "confirm", "discard"].contains(&action.as_str()) {
        return Err(bad_arguments(ACTIONS));
    }
    let folder = arguments.need("proposal").map_err(bad)?;
    let id = match action.as_str() {
        "confirm" => arguments.need("id").map_err(bad)?,
        _ => String::new(),
    };
    arguments.finish().map_err(bad)?;
    let folder = Path::new(&folder);
    let done = match action.as_str() {
        "review" => review(folder, roots).map(|p| summary("prepared", &p)),
        "confirm" => confirm(folder, &id, roots).map(|p| summary("saved", &p)),
        _ => discard(folder, roots).map(|()| json!({"status": "discarded"})),
    };
    done.map_err(|f| refusal(&f))
}

fn answer(message: &Value, roots: Roots) -> Option<Value> {
    let error = |id: &Value, code: i32, text: &str| {
        Some(json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": text}}))
    };
    let Some(message) = message.as_object() else {
        return error(
            &Value::Null,
            -32600,
            "invalid request: expected a JSON object",
        );
    };
    // Without an id it is a notification, and those get no answer.
    let id = message.get("id")?;
    let result = match message.get("method").and_then(Value::as_str) {
        Some("initialize") => json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "alchemesh-edit-mcp", "version": env!("CARGO_PKG_VERSION")},
        }),
        Some("ping") => json!({}),
        Some("tools/list") => json!({"tools": tools()}),
        Some("tools/call") => {
            let params = message.get("params").unwrap_or(&Value::Null);
            if params["name"] != TOOL {
                return error(id, -32602, "unknown tool");
            }
            let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
            let (failed, content) = match call(arguments, roots) {
                Ok(content) => (false, content),
                Err(content) => (true, content),
            };
            json!({"content": [{"type": "text", "text": content.to_string()}], "isError": failed})
        }
        _ => return error(id, -32601, "method not found"),
    };
    Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

/// Answers one JSON object per line until the client closes the connection.
pub(crate) fn serve(roots: &[PathBuf]) -> io::Result<()> {
    // Clients can launch the server from anywhere. As in `alchemesh-mcp`, relative names count
    // from the first root unless the current folder is already inside one.
    if let Some(first) = roots.first() {
        let here = std::env::current_dir()?.canonicalize()?;
        if !roots.iter().any(|root| here.starts_with(root)) {
            std::env::set_current_dir(first)?;
        }
    }
    let mut input = io::stdin().lock();
    while let Some(line) = next_line(&mut input)? {
        let error = |code: i32, message: String| {
            Some(json!({"jsonrpc": "2.0", "id": null, "error": {"code": code, "message": message}}))
        };
        let reply = match line.map(|line| serde_json::from_slice(&line)) {
            Ok(Ok(message)) => answer(&message, Roots(roots)),
            Ok(Err(e)) => error(-32700, format!("parse error: {e}")),
            Err(TooLong) => error(-32600, format!("a request can have {MAX_LINE} bytes")),
        };
        if let Some(reply) = reply {
            let mut out = io::stdout().lock();
            writeln!(out, "{reply}")?;
            out.flush()?;
        }
    }
    Ok(())
}

/// Far more than an edit needs.
const MAX_LINE: u64 = 1 << 20;

struct TooLong;

/// The next line with something in it, or `None` when the client is gone. The rest of a line
/// that is too long is dropped, so the one after it still counts.
fn next_line(input: &mut impl BufRead) -> io::Result<Option<Result<Vec<u8>, TooLong>>> {
    let mut whole = true;
    loop {
        let mut line = Vec::new();
        let read = input.by_ref().take(MAX_LINE).read_until(b'\n', &mut line)?;
        let ended = line.ends_with(b"\n") || (read as u64) < MAX_LINE;
        if !whole && ended {
            return Ok(Some(Err(TooLong)));
        }
        if read == 0 {
            return Ok(None);
        }
        whole = ended;
        if whole && !line.trim_ascii().is_empty() {
            return Ok(Some(Ok(line)));
        }
    }
}
