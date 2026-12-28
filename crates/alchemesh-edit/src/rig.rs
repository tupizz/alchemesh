//! Clips for a still scene: from the scene and a rig, which says what bends and what moves.
//!
//! `alchemesh-character` makes the file. The check compares the content of both files with code of its
//! own, and then every part at rest, where the bones have to leave it at the place it had.
use crate::motion::{check, clips, list, of_status, parts, starts_with, Clip};
use alchemesh_character::Rig;
use alchemesh_verify::{plain, Check, FileId, Files, Status};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::fmt;

/// How far a part can be from its place in the scene before anything moves.
const TOLERANCE_MM: f64 = 0.01;

const NOT_CHECKED: [&str; 5] = [
    "how the poses look",
    "contact or intersection of the body with itself and with what is around it",
    "whether hands and feet stay on what they touch, which is for --motion",
    "the animation reader, which is the one that made the file",
    "whether the file passes the glTF validator",
];

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub verdict: Status,
    pub files: Files,
    pub clips: Vec<Clip>,
    /// The parts that bend.
    pub bends: Vec<String>,
    /// One for each part of the file, then one for each part of the scene at rest.
    pub checks: Vec<Check>,
    not_checked: [&'static str; 5],
}

impl Report {
    pub fn not_checked(&self) -> &[&'static str] {
        &self.not_checked
    }
}

fn read(rig: &str) -> Result<Rig, String> {
    serde_json::from_str(rig).map_err(|e| format!("the rig: {e}"))
}

/// The scene with its skins and clips.
pub(crate) fn edit(scene: &[u8], rig: &str) -> Result<Vec<u8>, String> {
    let rig = read(rig)?;
    rig.record(scene).map_err(|why| {
        let moves = parts(scene).is_ok_and(|p| p.json.contains_key("animations"));
        match moves {
            true => format!("{why}. --motion edits a file with clips"),
            false => why,
        }
    })
}

/// Whether the candidate is what the rig makes of the scene.
pub(crate) fn verify(scene: &[u8], rig: &str, candidate: &[u8]) -> Result<Report, String> {
    let rig = read(rig)?;
    let status = |good: bool| match good {
        true => Status::Verified,
        false => Status::Rejected,
    };
    let bent: BTreeSet<usize> = rig.parts(scene)?.into_iter().collect();
    let mut checks = kept(scene, candidate, &bent)?;
    for (part, metres) in rig.gaps(scene, candidate)? {
        let off = metres * 1e3;
        checks.push(Check {
            deviation: Some((off * 1e6).round() / 1e6),
            unit: Some("mm"),
            tolerance: Some(TOLERANCE_MM),
            ..check(
                &part,
                "target",
                "stays at rest",
                status(off <= TOLERANCE_MM),
            )
        });
    }
    let same = rig.record(scene)? == candidate;
    checks.push(check("file", "file", "is what the rig makes", status(same)));
    Ok(Report {
        verdict: status(checks.iter().all(|c| c.status == Status::Verified)),
        files: Files {
            original: FileId::of(scene),
            candidate: FileId::of(candidate),
            control: None,
        },
        clips: clips(candidate).0,
        bends: rig.bends.into_iter().map(|bend| bend.part).collect(),
        checks,
        not_checked: NOT_CHECKED,
    })
}

/// Every part of the file, and whether only what a rig adds is different in it.
fn kept(scene: &[u8], candidate: &[u8], bent: &BTreeSet<usize>) -> Result<Vec<Check>, String> {
    let (before, after) = (parts(scene)?, parts(candidate)?);
    let names: BTreeSet<&String> = before.json.keys().chain(after.json.keys()).collect();
    let mut checks = Vec::new();
    for name in names {
        let [a, b] = [&before.json, &after.json].map(|json| json.get(name).unwrap_or(&Value::Null));
        let same = match name.as_str() {
            "animations" | "skins" => list_of(a).is_empty(),
            // New numbers are only added at the end, and the old ones stay where they were.
            "accessors" | "bufferViews" => starts_with(b, a),
            "buffers" => after.bytes.starts_with(before.bytes),
            "nodes" => same_nodes(list_of(a), list_of(b), bent),
            "meshes" => same_meshes(list_of(a), list_of(b)),
            // A part that bends goes to the top of the scene.
            "scenes" => a.as_array().map(Vec::len) == b.as_array().map(Vec::len),
            _ => a == b,
        };
        let status = match same {
            true => Status::Verified,
            false => Status::Rejected,
        };
        checks.push(check(name, "protected", "stays", status));
    }
    Ok(checks)
}

fn list_of(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn without(value: &Value, keys: &[&str]) -> Value {
    let mut value = value.clone();
    if let Some(fields) = value.as_object_mut() {
        fields.retain(|key, _| !keys.contains(&key.as_str()));
    }
    value
}

/// What hangs from a node that stays, without the parts that went to the top.
fn children(node: &Value, bent: &BTreeSet<usize>) -> Vec<u64> {
    let all = list(node, "children").iter().filter_map(Value::as_u64);
    all.filter(|child| !bent.contains(&(*child as usize)))
        .collect()
}

fn same_nodes(before: &[Value], after: &[Value], bent: &BTreeSet<usize>) -> bool {
    let placed = [
        "children",
        "translation",
        "rotation",
        "scale",
        "mesh",
        "skin",
    ];
    let same = |(at, (a, b)): (usize, (&Value, &Value))| {
        let changes = if bent.contains(&at) {
            &placed[..]
        } else {
            &placed[..1]
        };
        without(a, changes) == without(b, changes) && children(a, bent) == children(b, bent)
    };
    before.len() == after.len() && before.iter().zip(after).enumerate().all(same)
}

/// Old meshes keep all but the numbers of a part that bends. What those show is checked at rest.
fn same_meshes(before: &[Value], after: &[Value]) -> bool {
    let same = |(a, b): (&Value, &Value)| {
        let (old, new) = (list(a, "primitives"), list(b, "primitives"));
        let kept = |(a, b)| without(a, &["attributes"]) == without(b, &["attributes"]);
        without(a, &["primitives"]) == without(b, &["primitives"])
            && old.len() == new.len()
            && old.iter().zip(new).all(kept)
    };
    before.len() <= after.len() && before.iter().zip(after).all(same)
}

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let verdict = format!("{:?}", self.verdict).to_uppercase();
        let at_rest = self.checks.iter().filter(|c| c.role == "target");
        let (count, off) = at_rest.fold((0, 0.0_f64), |(count, off), check| {
            (count + 1, off.max(check.deviation.unwrap_or(0.0)))
        });
        writeln!(
            f,
            "{verdict}: {count} parts, off by at most {off} mm at rest"
        )?;
        for clip in &self.clips {
            writeln!(f, "clip '{}'  {} s", plain(&clip.name), clip.seconds)?;
        }
        if !self.bends.is_empty() {
            writeln!(f, "bends: {}", plain(&self.bends.join(", ")))?;
        }
        for check in self
            .checks
            .iter()
            .filter(|c| c.role == "target" && c.status != Status::Verified)
        {
            let off = check.deviation.unwrap_or(0.0);
            writeln!(f, "- moved at rest: {}, by {off} mm", plain(&check.object))?;
        }
        let changed = of_status(&self.checks, Status::Rejected);
        if !changed.is_empty() {
            writeln!(f, "changed beyond the rig: {changed}")?;
        }
        write!(f, "not checked: {}", self.not_checked.join("; "))
    }
}
