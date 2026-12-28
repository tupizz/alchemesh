//! Edits of a recorded character: from its original, its motion and the whole list of edits.
//!
//! `alchemesh-character` makes the file. The check reads the result again in two parts. The first
//! compares the content of both files with code of its own and knows which nodes and channels the
//! project can change. The second measures each hand and foot, also between the keys, with the
//! reader that made the file.
use crate::split;
use alchemesh_character::{Model, Problem, Take};
use alchemesh_verify::{plain, Check, FileId, Files, Status};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fmt;

/// How far a hand or a foot can be from what it holds.
const TOLERANCE_MM: f64 = 1.0;

const NOT_CHECKED: [&str; 5] = [
    "contact or intersection between the body and what is around it",
    "how the pose looks",
    "the way from one hold to the next",
    "the animation reader, which is the one that made the file",
    "whether the file passes the glTF validator",
];

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub verdict: Status,
    pub files: Files,
    /// How many edits the project has.
    pub edits: usize,
    /// One for each part of the file, then one for each hand or foot in each clip.
    pub checks: Vec<Check>,
    not_checked: [&'static str; 5],
}

impl Report {
    pub fn holds(&self) -> impl Iterator<Item = &Check> {
        self.checks.iter().filter(|c| c.role == "target")
    }

    pub fn not_checked(&self) -> &[&'static str] {
        &self.not_checked
    }
}

/// Why there is no edited file, with one entry for each hand or foot that falls short.
pub(crate) struct Refusal {
    pub reason: String,
    pub short: Vec<Check>,
}

impl From<Problem> for Refusal {
    fn from(problem: Problem) -> Self {
        let short = match &problem {
            Problem::OutOfReach(missed) => missed
                .iter()
                .map(|m| hold(m, "reach", Status::Rejected))
                .collect(),
            Problem::Other(_) => Vec::new(),
        };
        Self {
            reason: problem.to_string(),
            short,
        }
    }
}

pub(crate) fn check(object: &str, role: &'static str, property: &str, status: Status) -> Check {
    Check {
        object: object.into(),
        role,
        property: property.into(),
        status,
        expected: Value::Null,
        actual: Value::Null,
        deviation: None,
        delta: None,
        unit: None,
        tolerance: None,
        note: None,
        source: None,
    }
}

fn hold(at: &alchemesh_character::Missed, property: &str, status: Status) -> Check {
    Check {
        deviation: Some((at.missing * 1e6).round() / 1e3),
        unit: Some("mm"),
        note: Some(format!("at {:.2} s of '{}'", at.time, at.clip)),
        ..check(&at.contact, "target", property, status)
    }
}

/// The file with every edit of the project in it.
pub(crate) fn edit(original: &[u8], project: &str) -> Result<Vec<u8>, Refusal> {
    Ok(Take::reopen(original.to_vec(), project)?.save_glb())
}

/// Whether the candidate is what the project makes of the original.
pub(crate) fn verify(original: &[u8], project: &str, candidate: &[u8]) -> Result<Report, Refusal> {
    let take = Take::reopen(original.to_vec(), project)?;
    let refuse = |reason: String| Refusal {
        reason,
        short: Vec::new(),
    };
    let mut checks = kept(original, project, candidate, &take).map_err(refuse)?;
    for slip in take.slips(candidate)? {
        let status = match slip.missing * 1e3 <= TOLERANCE_MM {
            true => Status::Verified,
            false => Status::Rejected,
        };
        checks.push(Check {
            tolerance: Some(TOLERANCE_MM),
            ..hold(&slip, "hold", status)
        });
    }
    // Holds and unchanged parts leave room for another motion on the way between two holds.
    let same = match take.save_glb() == candidate {
        true => Status::Verified,
        false => Status::Rejected,
    };
    checks.push(check("file", "file", "is what the project makes", same));
    let verdict = match checks.iter().all(|c| c.status == Status::Verified) {
        true => Status::Verified,
        false => Status::Rejected,
    };
    Ok(Report {
        verdict,
        files: Files {
            original: FileId::of(original),
            candidate: FileId::of(candidate),
            control: None,
        },
        edits: take.edits().len(),
        checks,
        not_checked: NOT_CHECKED,
    })
}

/// The two parts of a GLB. The library has already refused one with more of them.
pub(crate) struct Parts<'a> {
    pub json: Map<String, Value>,
    pub bytes: &'a [u8],
}

pub(crate) fn parts(glb: &[u8]) -> Result<Parts<'_>, String> {
    let (text, rest) = split(glb)?;
    let json = serde_json::from_str(text).map_err(|e| format!("invalid JSON chunk: {e}"))?;
    Ok(Parts {
        json,
        bytes: rest.get(8..).unwrap_or_default(),
    })
}

pub(crate) fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map_or(&[], Vec::as_slice)
}

/// What the project is allowed to change.
#[derive(Default)]
struct Allowed {
    /// Clip, node and path of a channel. Without a clip it is any of them.
    channels: BTreeSet<(Option<String>, usize, &'static str)>,
    /// Clips whose times change in every channel
    clips: BTreeSet<String>,
    /// How far each node goes at rest
    moves: Vec<(usize, [f64; 3])>,
}

impl Allowed {
    fn of(project: &Value, take: &Take) -> Self {
        let mut all = Self::default();
        let node = |name: &Value| Some(take.nodes().get(name.as_str()?)?.node);
        for part in list(&project["motion"], "clips") {
            let clip = part["clip"].as_str().map(str::to_owned);
            let mut add = |name: &Value, path| {
                all.channels
                    .extend(node(name).map(|node| (clip.clone(), node, path)));
            };
            for contact in list(part, "contacts") {
                list(contact, "joints")
                    .iter()
                    .for_each(|j| add(j, "rotation"));
                add(&contact["roll"]["toe"], "rotation");
            }
            list(part, "carries")
                .iter()
                .for_each(|c| add(&c["node"], "translation"));
        }
        let mut edits: Vec<&Value> = list(project, "edits").iter().collect();
        while let Some(edit) = edits.pop() {
            edits.extend(list(edit, "all"));
            let (step, swing) = (&edit["move"], &edit["swing"]);
            if let Some(node) = node(&step["node"]) {
                let by = [0, 1, 2].map(|k| step["by"][k].as_f64().unwrap_or(0.0));
                all.moves.push((node, by));
                all.channels.insert((None, node, "translation"));
            }
            if let Some(node) = node(&swing["node"]) {
                let clip = swing["clip"].as_str().map(str::to_owned);
                all.channels.insert((clip, node, "rotation"));
            }
            all.clips
                .extend(edit["stretch"]["clip"].as_str().map(str::to_owned));
        }
        all
    }

    fn has(&self, clip: &str, target: &Value) -> bool {
        let Some(node) = target["node"].as_u64() else {
            return self.clips.contains(clip);
        };
        self.clips.contains(clip)
            || self.channels.iter().any(|(of, at, path)| {
                *at as u64 == node
                    && target["path"] == *path
                    && of.as_deref().is_none_or(|of| of == clip)
            })
    }
}

/// Every part of the file, and whether only what the project names is different in it.
fn kept(
    original: &[u8],
    project: &str,
    candidate: &[u8],
    take: &Take,
) -> Result<Vec<Check>, String> {
    let project: Value = serde_json::from_str(project).map_err(|e| e.to_string())?;
    let allowed = Allowed::of(&project, take);
    let (before, mut after) = (parts(original)?, parts(candidate)?);
    let marked = take_mark(&mut after.json, &before.json, take.sha256());
    let names: BTreeSet<&String> = before.json.keys().chain(after.json.keys()).collect();
    let mut checks = Vec::new();
    for name in names {
        let [a, b] = [&before.json, &after.json].map(|json| json.get(name).unwrap_or(&Value::Null));
        let same = match name.as_str() {
            // New numbers are only added at the end, and the old ones stay where they were.
            "accessors" | "bufferViews" => starts_with(b, a),
            "buffers" => after.bytes.starts_with(before.bytes),
            "nodes" => same_nodes(a, b, &allowed),
            "animations" => same_clips(a, b, &allowed),
            "asset" => marked && a == b,
            _ => a == b,
        };
        let status = if same {
            Status::Verified
        } else {
            Status::Rejected
        };
        checks.push(check(name, "protected", "stays", status));
    }
    Ok(checks)
}

/// Removes the name of the original from `asset.extras`. False when it is not there.
fn take_mark(after: &mut Map<String, Value>, before: &Map<String, Value>, sha256: &str) -> bool {
    let had = |key: &str| before.get("asset").and_then(|a| a.pointer(key)).is_some();
    let Some(asset) = after.get_mut("asset") else {
        return false;
    };
    let Some(mark) = asset
        .pointer_mut("/extras/alchemesh")
        .and_then(Value::as_object_mut)
    else {
        return false;
    };
    let found = mark.remove("edited_from").is_some_and(|v| v == sha256);
    let empty = mark.is_empty();
    if let Some(extras) = asset["extras"]
        .as_object_mut()
        .filter(|_| empty && !had("/extras/alchemesh"))
    {
        extras.remove("alchemesh");
        if extras.is_empty() && !had("/extras") {
            if let Some(asset) = asset.as_object_mut() {
                asset.remove("extras");
            }
        }
    }
    found
}

pub(crate) fn starts_with(long: &Value, short: &Value) -> bool {
    match (long.as_array(), short.as_array()) {
        (Some(long), Some(short)) => long.starts_with(short),
        _ => long == short,
    }
}

fn same_nodes(before: &Value, after: &Value, allowed: &Allowed) -> bool {
    let (Some(before), Some(after)) = (before.as_array(), after.as_array()) else {
        return before == after;
    };
    let same = |(at, (a, b)): (usize, (&Value, &Value))| {
        let mut wanted = a.clone();
        let mut found = b.clone();
        let moves: Vec<_> = allowed
            .moves
            .iter()
            .filter(|(node, _)| *node == at)
            .collect();
        if !moves.is_empty() {
            let place =
                |node: &Value| [0, 1, 2].map(|k| node["translation"][k].as_f64().unwrap_or(0.0));
            let (from, to) = (place(a), place(b));
            let near = (0..3).all(|k| {
                let goal = moves.iter().fold(from[k], |sum, (_, by)| sum + by[k]);
                (to[k] - goal).abs() <= 1e-9 * goal.abs().max(1.0)
            });
            if !near {
                return false;
            }
            wanted["translation"] = Value::Null;
            found["translation"] = Value::Null;
        }
        wanted == found
    };
    before.len() == after.len() && before.iter().zip(after).enumerate().all(same)
}

fn same_clips(before: &Value, after: &Value, allowed: &Allowed) -> bool {
    let (Some(before), Some(after)) = (before.as_array(), after.as_array()) else {
        return before == after;
    };
    let same = |(at, (a, b)): (usize, (&Value, &Value))| {
        let name = a["name"]
            .as_str()
            .map_or(format!("clip {at}"), str::to_owned);
        let (old, new) = (list(a, "channels"), list(b, "channels"));
        let kept = old.iter().zip(new).all(|(a, b)| {
            a == b || (a["target"] == b["target"] && allowed.has(&name, &a["target"]))
        });
        let added = new
            .iter()
            .skip(old.len())
            .all(|c| allowed.has(&name, &c["target"]));
        let rest = |clip: &Value| {
            let mut clip = clip.clone();
            clip["channels"] = Value::Null;
            clip["samplers"] = Value::Null;
            clip
        };
        new.len() >= old.len()
            && kept
            && added
            && starts_with(&b["samplers"], &a["samplers"])
            && rest(a) == rest(b)
    };
    before.len() == after.len() && before.iter().zip(after).enumerate().all(same)
}

/// A clip of a file, for somebody who has to name one.
#[derive(Clone, Debug, Serialize)]
pub struct Clip {
    pub name: String,
    pub seconds: f64,
}

/// The clips of a file, and why `--motion` cannot open it. A static file has neither.
pub(crate) fn clips(file: &[u8]) -> (Vec<Clip>, Option<String>) {
    let animated = parts(file).is_ok_and(|p| p.json.contains_key("animations"));
    if !animated {
        return (Vec::new(), None);
    }
    // An empty project makes every check of the file that an edit starts with.
    let opened = Take::open(file.to_vec(), alchemesh_character::Motion::default());
    let blocked = opened.err().map(|why| why.to_string());
    let clips = Model::open(file).map_or_else(
        |_| Vec::new(),
        |model| {
            let named = |name: &str| Clip {
                name: name.into(),
                seconds: (model.seconds(name).unwrap_or(0.0) * 1e3).round() / 1e3,
            };
            model.clips().map(named).collect()
        },
    );
    (clips, blocked)
}

/// The parts of the file with this outcome, by name.
pub(crate) fn of_status(checks: &[Check], status: Status) -> String {
    let parts = checks
        .iter()
        .filter(|c| c.role != "target" && c.status == status);
    parts
        .map(|c| plain(&c.object))
        .collect::<Vec<_>>()
        .join(", ")
}

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let verdict = format!("{:?}", self.verdict).to_uppercase();
        let edits = if self.edits == 1 { "edit" } else { "edits" };
        writeln!(f, "{verdict}: {} {edits} from the original", self.edits)?;
        for check in self.holds() {
            write_hold(f, check)?;
        }
        let changed = of_status(&self.checks, Status::Rejected);
        if !changed.is_empty() {
            writeln!(f, "changed outside the edits: {changed}")?;
        }
        write!(f, "not checked: {}", self.not_checked.join("; "))
    }
}

fn write_hold(f: &mut fmt::Formatter<'_>, check: &Check) -> fmt::Result {
    let mark = if check.status == Status::Verified {
        "holds"
    } else {
        "- slips:"
    };
    let off = check.deviation.unwrap_or(0.0);
    let note = check.note.as_deref().map(plain).unwrap_or_default();
    writeln!(
        f,
        "{mark} {}, off by at most {off} mm {note}",
        plain(&check.object)
    )
}
