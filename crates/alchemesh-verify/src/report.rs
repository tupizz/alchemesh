use crate::compare::round;
use crate::{glb, Request};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Verified,
    Rejected,
    /// The files do not say enough, or say it in a way this check does not cover.
    Inconclusive,
}

/// Which step brought a difference in, when a control was given.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Source {
    #[serde(rename = "control")]
    Control,
    #[serde(rename = "edit")]
    Edit,
    #[serde(rename = "control and edit")]
    Both,
}

/// One property of one object.
#[derive(Clone, Debug, Serialize)]
pub struct Check {
    pub object: String,
    /// `target`, `follows target`, `protected` or `file`.
    pub role: &'static str,
    pub property: String,
    pub status: Status,
    pub expected: Value,
    pub actual: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deviation: Option<f64>,
    /// Actual minus expected, in the axes of the request.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<[f64; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tolerance: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Comparison {
    pub verdict: Status,
    pub verified: usize,
    pub rejected: usize,
    pub inconclusive: usize,
    pub checks: Vec<Check>,
}

impl Comparison {
    pub(crate) fn new(checks: Vec<Check>) -> Self {
        let count = |status| checks.iter().filter(|c| c.status == status).count();
        let (verified, rejected) = (count(Status::Verified), count(Status::Rejected));
        let inconclusive = count(Status::Inconclusive);
        let verdict = if rejected > 0 {
            Status::Rejected
        } else if inconclusive > 0 || verified == 0 {
            Status::Inconclusive
        } else {
            Status::Verified
        };
        Self {
            verdict,
            verified,
            rejected,
            inconclusive,
            checks,
        }
    }

    fn find(&self, like: &Check) -> Option<&Check> {
        self.checks
            .iter()
            .find(|c| c.object == like.object && c.property == like.property)
    }

    /// Names the step behind each failure. The verdict stays as it is.
    pub(crate) fn attribute(&mut self, export: &Self, change: &Self) {
        for check in &mut self.checks {
            if check.status == Status::Verified {
                continue;
            }
            let failed = |c: &Self| c.find(check).map(|c| c.status != Status::Verified);
            check.source = match (failed(export), failed(change)) {
                (Some(true), Some(true)) => Some(Source::Both),
                (Some(true), Some(false)) => Some(Source::Control),
                (Some(false), Some(true)) => Some(Source::Edit),
                _ => None,
            };
        }
    }
}

/// Identifies the exact bytes that were compared.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileId {
    pub bytes: usize,
    pub sha256: String,
}

impl FileId {
    pub fn of(bytes: &[u8]) -> Self {
        Self {
            bytes: bytes.len(),
            sha256: glb::sha256(bytes),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Files {
    pub original: FileId,
    pub candidate: FileId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub control: Option<FileId>,
}

#[derive(Clone, Debug, Serialize)]
struct Comparisons {
    original_to_candidate: Comparison,
    #[serde(skip_serializing_if = "Option::is_none")]
    original_to_control: Option<Comparison>,
    #[serde(skip_serializing_if = "Option::is_none")]
    control_to_candidate: Option<Comparison>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    /// The verdict of original to candidate. The other comparisons never change it.
    pub verdict: Status,
    pub request: Request,
    pub files: Files,
    comparisons: Comparisons,
    not_checked: [&'static str; 6],
}

/// What an approved file moved, as measured in it. Lengths are in the unit of the request.
#[derive(Clone, Debug, Serialize)]
pub struct Moved<'a> {
    pub object: &'a str,
    pub from: [f64; 3],
    pub to: [f64; 3],
    /// What hangs from the object and went with it, named from there.
    pub with: Vec<&'a str>,
    /// How many other objects are where they were.
    pub stayed: usize,
}

/// A name from a file, unable to start a line or to control the terminal.
pub(crate) fn plain(name: &str) -> String {
    let shown = name.chars().map(|c| match c.is_control() {
        true => c.escape_default().to_string(),
        false => c.to_string(),
    });
    shown.collect()
}

const NOT_CHECKED: [&str; 6] = [
    "contact or intersection between objects",
    "rendered appearance",
    "names of meshes and images",
    "extras outside nodes",
    "order of nodes, vertices and triangles",
    "whether the file passes the glTF validator",
];

impl Report {
    pub(crate) fn new(
        request: Request,
        files: Files,
        original_to_candidate: Comparison,
        original_to_control: Option<Comparison>,
        control_to_candidate: Option<Comparison>,
    ) -> Self {
        Self {
            verdict: original_to_candidate.verdict,
            request,
            files,
            comparisons: Comparisons {
                original_to_candidate,
                original_to_control,
                control_to_candidate,
            },
            not_checked: NOT_CHECKED,
        }
    }

    /// Original to candidate, the comparison that decides.
    pub fn decisive(&self) -> &Comparison {
        &self.comparisons.original_to_candidate
    }

    /// What moved and what stayed. Only an approval can tell.
    pub fn moved(&self) -> Option<Moved<'_>> {
        if self.verdict != Status::Verified {
            return None;
        }
        // Every object has one check of its pivot, with the place it was found at.
        let of = |role: &'static str| {
            let checks = self.decisive().checks.iter();
            checks.filter(move |c| c.role == role && c.property == "pivot")
        };
        let target = of("target").next()?;
        let place = |v: &Value| -> Option<[f64; 3]> { serde_json::from_value(v.clone()).ok() };
        let (wanted, to) = (place(&target.expected)?, place(&target.actual)?);
        let by = self.request.translation;
        let below = target.object.len() + 1;
        Some(Moved {
            object: &target.object,
            from: [0, 1, 2].map(|i| round(wanted[i] - by[i])),
            to,
            with: of("follows target")
                .map(|c| c.object.get(below..).unwrap_or(&c.object))
                .collect(),
            stayed: of("protected").count(),
        })
    }

    /// What an approval says nothing about.
    pub fn not_checked(&self) -> &[&'static str] {
        &self.not_checked
    }
}

/// How many failures the text report spells out before pointing to `--json`.
pub(crate) const LISTED: usize = 60;
/// How many of the objects that went along the text names.
const NAMED: usize = 12;

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let r = &self.request;
        let [x, y, z] = r.translation;
        let verdict = format!("{:?}", self.verdict).to_uppercase();
        writeln!(
            f,
            "{verdict}: move '{}' by ({x}, {y}, {z}) {} in world space, {:?} up, tolerance {} {}",
            plain(&r.node),
            r.unit.name(),
            r.up,
            r.tolerance,
            r.unit.name(),
        )?;
        let c = &self.comparisons;
        for (what, comparison) in [
            ("original to candidate", Some(&c.original_to_candidate)),
            ("original to control", c.original_to_control.as_ref()),
            ("control to candidate", c.control_to_candidate.as_ref()),
        ] {
            if let Some(c) = comparison {
                writeln!(
                    f,
                    "{what}: {} verified, {} rejected, {} inconclusive",
                    c.verified, c.rejected, c.inconclusive
                )?;
            }
        }
        if let Some(moved) = self.moved() {
            let (from, to) = (r.unit.point(moved.from), r.unit.point(moved.to));
            let (object, unit) = (plain(moved.object), r.unit.name());
            writeln!(f, "moves {object} from {from} to {to} {unit}")?;
            let names: Vec<String> = moved.with.iter().take(NAMED).map(|n| plain(n)).collect();
            match moved.with.len() {
                0 => writeln!(f, "with it: nothing")?,
                n if n > NAMED => {
                    writeln!(f, "with it: {} and {} more", names.join(", "), n - NAMED)?;
                }
                _ => writeln!(f, "with it: {}", names.join(", "))?,
            }
            writeln!(f, "stays: {} other objects", moved.stayed)?;
        }
        let mut failures: Vec<&Check> = self
            .decisive()
            .checks
            .iter()
            .filter(|c| c.status != Status::Verified)
            .collect();
        // What the edit did comes before what the export does to every file.
        failures.sort_by_key(|c| c.source == Some(Source::Control));
        for check in failures.iter().take(LISTED) {
            self.write_failure(f, check)?;
        }
        if failures.len() > LISTED {
            writeln!(
                f,
                "... and {} more, listed by --json",
                failures.len() - LISTED
            )?;
        }
        write!(f, "not checked: {}", self.not_checked.join("; "))
    }
}

impl Report {
    fn write_failure(&self, f: &mut fmt::Formatter<'_>, check: &Check) -> fmt::Result {
        let mark = match check.status {
            Status::Inconclusive => "?",
            _ => "-",
        };
        let unit = check.unit.unwrap_or("");
        write!(
            f,
            "{mark} {} [{}] {}",
            plain(&check.object),
            check.role,
            check.property
        )?;
        if !check.expected.is_null() || !check.actual.is_null() {
            write!(f, ": expected {}, found {}", check.expected, check.actual)?;
        }
        if let Some(deviation) = check.deviation {
            write!(f, ", off by {deviation} {unit}")?;
        }
        if let Some([x, y, z]) = check.delta {
            write!(f, " in ({x}, {y}, {z})")?;
        }
        if let Some(tolerance) = check.tolerance {
            write!(f, ", tolerance {tolerance}")?;
        }
        if let Some(note) = &check.note {
            write!(f, ", {note}")?;
        }
        match check.source {
            None => writeln!(f),
            Some(Source::Control) => writeln!(f, " <- already in the control"),
            Some(Source::Edit) => writeln!(f, " <- brought by the edit"),
            Some(Source::Both) => {
                let change = self.comparisons.control_to_candidate.as_ref();
                write!(f, " <- in the control, and changed again by the edit")?;
                match change.and_then(|c| c.find(check)).and_then(|c| c.delta) {
                    Some([x, y, z]) => writeln!(f, " by ({x}, {y}, {z}) {unit}"),
                    None => writeln!(f),
                }
            }
        }
    }
}
