//! From a request to a saved file, in one step or with a pause for review.
//!
//! Every rule about what may be saved is here. The terminal and the MCP server only
//! translate requests and results.
//!
//! A proposal is a folder next to the output with two files: the candidate, and a record of
//! the request, both paths and the SHA-256 of the input and of the candidate. Its id is the
//! SHA-256 of that record, so an id stands for one operation, one version of the input, one
//! result and one destination. Nothing about a proposal is kept in memory. Every step reads
//! the files again and repeats the verification, so a stored verdict is never trusted, and a
//! new process can finish what another one started.
use crate::motion::{self, Clip, Refusal};
use crate::save::{taken, write_new, Pending};
use crate::{move_node, rig, Request};
use alchemesh_core::fs_roots::{canonical_path, check_inside_roots};
use alchemesh_verify::{
    outline, plain, verify, Check, FileId, Files, Moved, Outline, Status, Unit, Up,
    DEFAULT_TOLERANCE_M,
};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

const PREFIX: &str = ".alchemesh-proposal-";
const RECORD: &str = "proposal.json";
pub const CANDIDATE: &str = "candidate.glb";

/// Why nothing was saved.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Problem {
    /// A file could not be read or written, or the output exists.
    File,
    /// The result is wrong.
    Rejected,
    /// The edit cannot be done, or its result cannot be confirmed.
    Unsafe,
    /// The input, the candidate or the record is not the expected version.
    Changed,
}

impl Problem {
    pub fn name(self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Rejected => "rejected",
            Self::Unsafe => "unsafe",
            Self::Changed => "changed",
        }
    }
}

#[derive(Debug)]
pub struct Failure {
    pub problem: Problem,
    pub reason: String,
    pub report: Option<Box<Report>>,
    /// The hands and feet that do not get to what they hold. There is no file to report on.
    pub short: Vec<Check>,
    /// The id of what is on disk, when a proposal was read and then failed its check.
    pub id: Option<String>,
}

fn fail(problem: Problem, reason: impl Into<String>) -> Failure {
    Failure {
        problem,
        reason: reason.into(),
        report: None,
        short: Vec::new(),
        id: None,
    }
}

impl Failure {
    /// Every single thing that went wrong, when it is known.
    pub fn open_checks(&self) -> impl Iterator<Item = &Check> {
        let checks = self.report.iter().flat_map(|report| report.checks());
        checks
            .filter(|c| c.status != Status::Verified)
            .chain(&self.short)
    }
}

/// One thing that went wrong, as both interfaces tell it.
pub fn brief(check: &Check) -> serde_json::Value {
    serde_json::json!({"object": check.object, "property": check.property,
        "off": check.deviation, "unit": check.unit, "note": check.note})
}

/// What a check found, for each kind of edit.
#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum Report {
    Move(Box<alchemesh_verify::Report>),
    Motion(Box<motion::Report>),
    Rig(Box<rig::Report>),
}

impl Report {
    pub fn verdict(&self) -> Status {
        match self {
            Self::Move(report) => report.verdict,
            Self::Motion(report) => report.verdict,
            Self::Rig(report) => report.verdict,
        }
    }

    pub fn files(&self) -> &Files {
        match self {
            Self::Move(report) => &report.files,
            Self::Motion(report) => &report.files,
            Self::Rig(report) => &report.files,
        }
    }

    pub fn checks(&self) -> &[Check] {
        match self {
            Self::Move(report) => &report.decisive().checks,
            Self::Motion(report) => &report.checks,
            Self::Rig(report) => &report.checks,
        }
    }

    pub fn moved(&self) -> Option<Moved<'_>> {
        match self {
            Self::Move(report) => report.moved(),
            Self::Motion(_) | Self::Rig(_) => None,
        }
    }

    pub fn not_checked(&self) -> &[&'static str] {
        match self {
            Self::Move(report) => report.not_checked(),
            Self::Motion(report) => report.not_checked(),
            Self::Rig(report) => report.not_checked(),
        }
    }
}

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Move(report) => report.fmt(f),
            Self::Motion(report) => report.fmt(f),
            Self::Rig(report) => report.fmt(f),
        }
    }
}

fn file(reason: impl Into<String>) -> Failure {
    fail(Problem::File, reason)
}

fn changed(reason: impl Into<String>) -> Failure {
    fail(Problem::Changed, reason)
}

/// The unit and the up axis from the names both interfaces receive.
pub fn axes(unit: &str, up: Option<&str>) -> Result<(Unit, Up), String> {
    let unit = Unit::parse(unit).ok_or(format!("the unit must be one of {}", Unit::NAMES))?;
    let up = match up {
        None | Some("z") => Up::Z,
        Some("y") => Up::Y,
        Some(other) => return Err(format!("the up axis must be z or y, not '{other}'")),
    };
    Ok((unit, up))
}

/// Builds a request from the values both interfaces receive.
pub fn request(
    node: &str,
    translation: [f64; 3],
    unit: &str,
    up: Option<&str>,
    tolerance: Option<f64>,
) -> Result<Request, String> {
    if node.is_empty() {
        return Err("the node needs a name".into());
    }
    if translation.iter().any(|v| !v.is_finite()) {
        return Err("the move must be three finite numbers".into());
    }
    let (unit, up) = axes(unit, up)?;
    let tolerance = tolerance.unwrap_or(DEFAULT_TOLERANCE_M / unit.metres());
    if !(tolerance.is_finite() && tolerance > 0.0) {
        return Err("the tolerance must be a positive number".into());
    }
    Ok(Request {
        node: node.into(),
        translation,
        unit,
        up,
        tolerance,
    })
}

/// What a caller asks for.
pub enum Change {
    Move(Request),
    /// The file with the motion of a character and its edits
    Motion(PathBuf),
    /// The file with what bends and what moves in a still scene
    Rig(PathBuf),
}

/// The same with nothing left to read, so that a proposal is about these exact edits.
#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum Job {
    Move(Request),
    Motion { motion: String },
    Rig { rig: String },
}

impl From<Refusal> for Failure {
    fn from(Refusal { reason, short }: Refusal) -> Self {
        Self {
            short,
            ..fail(Problem::Unsafe, reason)
        }
    }
}

/// One edit, before anything was read or written.
pub struct Edit {
    pub change: Change,
    pub input: PathBuf,
    pub output: PathBuf,
    /// SHA-256 of the version of the input the caller looked at.
    pub expect_input: Option<String>,
}

/// What the id of a proposal stands for.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    version: u32,
    request: Job,
    input: String,
    output: String,
    source: FileId,
    candidate: FileId,
}

const VERSION: u32 = 1;

/// A checked proposal, or what it became.
#[derive(Debug)]
pub struct Proposal {
    pub folder: PathBuf,
    pub id: String,
    pub input: String,
    pub output: String,
    pub report: Report,
}

/// Folders the caller may use. Empty means no limit, as everywhere else in Alchemesh.
#[derive(Clone, Copy)]
pub struct Roots<'a>(pub &'a [PathBuf]);

impl Roots<'_> {
    /// Where the path leads once links are followed, if that is allowed.
    fn resolve(self, path: &Path, what: &str) -> Result<PathBuf, Failure> {
        let text = path.to_string_lossy();
        check_inside_roots(self.0, &text, what).map_err(file)?;
        canonical_path(path).map_err(file)
    }

    fn read_input(self, path: &Path) -> Result<Vec<u8>, Failure> {
        let real = self.resolve(path, "input path")?;
        fs::read(real).map_err(|e| file(format!("cannot read '{}': {e}", path.display())))
    }
}

/// What a file holds, and which edits it is open to.
#[derive(Serialize)]
pub struct Listed {
    #[serde(flatten)]
    pub outline: Outline,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub clips: Vec<Clip>,
    /// Why `--motion` cannot edit it, when it has clips.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub motion_blocked: Option<String>,
}

impl fmt::Display for Listed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.outline.fmt(f)?;
        for clip in &self.clips {
            write!(f, "\nclip '{}'  {} s", plain(&clip.name), clip.seconds)?;
        }
        match &self.motion_blocked {
            Some(why) => write!(f, "\n--motion is refused in this file: {}", plain(why)),
            None if self.clips.is_empty() => Ok(()),
            None => write!(f, "\n--motion can edit these clips"),
        }
    }
}

/// The objects of a file, or those with `find` somewhere in their path, in any case.
/// Writes nothing.
pub fn list(
    input: &Path,
    (unit, up): (Unit, Up),
    find: Option<&str>,
    roots: Roots,
) -> Result<Listed, Failure> {
    let bytes = roots.read_input(input)?;
    let mut found = outline(&bytes, unit, up)
        .map_err(|why| fail(Problem::Unsafe, format!("'{}': {why}", input.display())))?;
    if let Some(part) = find.map(str::to_lowercase) {
        found
            .objects
            .retain(|o| o.path.to_lowercase().contains(&part));
    }
    let (clips, motion_blocked) = motion::clips(&bytes);
    Ok(Listed {
        outline: found,
        clips,
        motion_blocked,
    })
}

fn is_taken(output: &Path) -> bool {
    output.symlink_metadata().is_ok()
}

fn same_version(bytes: &[u8], expected: &str, input: &Path) -> Result<(), Failure> {
    let found = FileId::of(bytes).sha256;
    if found.eq_ignore_ascii_case(expected) {
        return Ok(());
    }
    Err(changed(format!(
        "'{}' is not the expected version: its SHA-256 is {found} instead of {expected}",
        input.display()
    )))
}

fn check(job: &Job, source: &[u8], candidate: &[u8]) -> Result<Report, Failure> {
    let report = match job {
        Job::Move(request) => Report::Move(Box::new(verify(request, source, candidate, None))),
        Job::Motion { motion } => {
            Report::Motion(Box::new(motion::verify(source, motion, candidate)?))
        }
        Job::Rig { rig } => {
            let report = rig::verify(source, rig, candidate);
            Report::Rig(Box::new(report.map_err(|why| fail(Problem::Unsafe, why))?))
        }
    };
    let (problem, reason) = match report.verdict() {
        Status::Verified => return Ok(report),
        Status::Rejected => (Problem::Rejected, "the edited file failed the check"),
        Status::Inconclusive => (Problem::Unsafe, "the edited file could not be confirmed"),
    };
    Err(Failure {
        report: Some(Box::new(report)),
        ..fail(problem, reason)
    })
}

/// The last look before the file gets its name. Between this read and the publication there
/// is still a moment in which another program can save over the input.
fn publish(
    pending: Pending,
    source: &FileId,
    input: &Path,
    output: &Path,
    roots: Roots,
) -> Result<(), Failure> {
    let now = roots.read_input(input).map_err(|e| changed(e.reason))?;
    same_version(&now, &source.sha256, input)?;
    pending.publish(output).map_err(file)
}

fn read_source(edit: &Edit, roots: Roots) -> Result<Vec<u8>, Failure> {
    let source = roots.read_input(&edit.input)?;
    if let Some(expected) = &edit.expect_input {
        same_version(&source, expected, &edit.input)?;
    }
    Ok(source)
}

fn read_job(edit: &Edit, roots: Roots) -> Result<Job, Failure> {
    let (path, what) = match &edit.change {
        Change::Move(request) => return Ok(Job::Move(request.clone())),
        Change::Motion(path) => (path, "motion path"),
        Change::Rig(path) => (path, "rig path"),
    };
    let real = roots.resolve(path, what)?;
    let text = fs::read_to_string(real)
        .map_err(|e| file(format!("cannot read '{}': {e}", path.display())))?;
    if let Err(why) = serde_json::from_str::<serde::de::IgnoredAny>(&text) {
        let why = format!("'{}' is not valid JSON: {why}", path.display());
        return Err(fail(Problem::Unsafe, why));
    }
    Ok(match edit.change {
        Change::Rig(_) => Job::Rig { rig: text },
        _ => Job::Motion { motion: text },
    })
}

fn edited(job: &Job, source: &[u8]) -> Result<Vec<u8>, Failure> {
    match job {
        Job::Move(request) => move_node(request, source).map_err(|why| fail(Problem::Unsafe, why)),
        Job::Motion { motion } => Ok(motion::edit(source, motion)?),
        Job::Rig { rig } => rig::edit(source, rig).map_err(|why| fail(Problem::Unsafe, why)),
    }
}

/// Edits, checks and saves in one step.
pub fn save(edit: &Edit, roots: Roots) -> Result<Report, Failure> {
    let source = read_source(edit, roots)?;
    let job = read_job(edit, roots)?;
    // Only spares the work. What protects an existing file is how the new one is published.
    if is_taken(&edit.output) {
        return Err(file(taken(&edit.output)));
    }
    roots.resolve(&edit.output, "output path")?;
    let candidate = edited(&job, &source)?;
    let pending = Pending::write(&candidate, &edit.output).map_err(file)?;
    let on_disk = pending.read().map_err(file)?;
    let report = check(&job, &source, &on_disk)?;
    publish(
        pending,
        &report.files().original,
        &edit.input,
        &edit.output,
        roots,
    )?;
    Ok(report)
}

/// Removes a proposal that was not finished.
struct Unfinished(Option<PathBuf>);

impl Drop for Unfinished {
    fn drop(&mut self) {
        if let Some(folder) = &self.0 {
            let _ = remove(folder);
        }
    }
}

/// Writes the candidate and its record next to the output, and nothing at the output.
pub fn prepare(edit: &Edit, roots: Roots) -> Result<Proposal, Failure> {
    let source = read_source(edit, roots)?;
    let job = read_job(edit, roots)?;
    if is_taken(&edit.output) {
        return Err(file(taken(&edit.output)));
    }
    roots.resolve(&edit.output, "output path")?;
    let cannot =
        |path: &Path, e: std::io::Error| file(format!("cannot use '{}': {e}", path.display()));
    // A proposal outlives the process, so its paths cannot depend on the current folder. The
    // input keeps its links: one that leads to another version later has to be noticed.
    let input = std::path::absolute(&edit.input).map_err(|e| cannot(&edit.input, e))?;
    let output = std::path::absolute(&edit.output).map_err(|e| cannot(&edit.output, e))?;
    let (Some(parent), Some(name)) = (output.parent(), output.file_name()) else {
        return Err(file(format!(
            "'{}' is not a file name",
            edit.output.display()
        )));
    };
    let parent = parent.canonicalize().map_err(|e| cannot(parent, e))?;
    let output = parent.join(name);
    let text = |path: &Path| {
        let text = path.to_str().map(str::to_owned);
        text.ok_or(file(format!(
            "'{}' is not valid UTF-8, which a proposal needs",
            path.display()
        )))
    };
    let (input, output_text) = (text(&input)?, text(&output)?);

    let candidate = edited(&job, &source)?;
    let folder = parent.join(format!("{PREFIX}{}", crate::save::unique()));
    fs::create_dir(&folder).map_err(|e| cannot(&folder, e))?;
    let mut unfinished = Unfinished(Some(folder.clone()));
    let at = folder.join(CANDIDATE);
    write_new(&at, &candidate).map_err(|e| cannot(&at, e))?;
    let on_disk = fs::read(&at).map_err(|e| cannot(&at, e))?;
    let report = check(&job, &source, &on_disk)?;
    let record = serde_json::to_vec(&Record {
        version: VERSION,
        request: job,
        input: input.clone(),
        output: output_text.clone(),
        source: report.files().original.clone(),
        candidate: report.files().candidate.clone(),
    });
    let record = record.map_err(|e| file(format!("cannot describe the proposal: {e}")))?;
    // Written last: a folder without a whole record is not a proposal.
    let at = folder.join(RECORD);
    write_new(&at, &record).map_err(|e| cannot(&at, e))?;
    unfinished.0 = None;
    Ok(Proposal {
        folder,
        id: FileId::of(&record).sha256,
        input,
        output: output_text,
        report,
    })
}

/// The folder of a proposal, and never a link to one or a folder with another kind of name.
fn proposal_folder(path: &Path, roots: Roots) -> Result<PathBuf, Failure> {
    let folder = roots.resolve(path, "proposal")?;
    let found = path.symlink_metadata().is_ok_and(|m| m.is_dir());
    let named = folder.file_name().is_some_and(|n| n.to_string_lossy().starts_with(PREFIX));
    if found && named {
        return Ok(folder);
    }
    Err(file(format!(
        "there is no proposal at '{}' (a confirmed or discarded one is gone)",
        path.display()
    )))
}

/// Reads a file of a proposal. A link is refused, because it can lead anywhere.
fn read_part(folder: &Path, name: &str) -> Result<Vec<u8>, Failure> {
    let path = folder.join(name);
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() => {
            fs::read(&path).map_err(|e| file(format!("cannot read '{}': {e}", path.display())))
        }
        Ok(_) => Err(changed(format!(
            "'{}' is not a regular file",
            path.display()
        ))),
        Err(e) if e.kind() == ErrorKind::NotFound => Err(changed(format!(
            "the proposal is not complete: '{}' is missing",
            path.display()
        ))),
        Err(e) => Err(file(format!("cannot read '{}': {e}", path.display()))),
    }
}

/// A proposal whose files were just read and checked again.
struct Checked {
    proposal: Proposal,
    candidate: Vec<u8>,
}

fn check_again(path: &Path, id: Option<&str>, roots: Roots) -> Result<Checked, Failure> {
    let folder = proposal_folder(path, roots)?;
    let bytes = read_part(&folder, RECORD)?;
    let found = FileId::of(&bytes).sha256;
    if id.is_some_and(|id| !id.eq_ignore_ascii_case(&found)) {
        return Err(changed(format!(
            "this is not the reviewed proposal: its id is {found}"
        )));
    }
    let record: Record = serde_json::from_slice(&bytes)
        .map_err(|e| changed(format!("the record of the proposal cannot be read: {e}")))?;
    if record.version != VERSION {
        return Err(changed("the record of the proposal has another version"));
    }
    // The paths come from a file that others can write, so they are checked like arguments.
    let (input, output) = (Path::new(&record.input), Path::new(&record.output));
    if is_taken(output) {
        let done = roots
            .resolve(output, "output path")
            .and_then(|real| fs::read(real).map_err(|e| file(e.to_string())));
        return Err(file(match done {
            Ok(bytes) if FileId::of(&bytes) == record.candidate => format!(
                "'{}' already holds this result, so an earlier confirmation finished; discard the proposal",
                output.display()
            ),
            _ => taken(output),
        }));
    }
    roots.resolve(output, "output path")?;
    roots.resolve(input, "input path")?;
    let source = roots.read_input(input).map_err(|e| changed(e.reason))?;
    same_version(&source, &record.source.sha256, input)?;
    let candidate = read_part(&folder, CANDIDATE)?;
    if FileId::of(&candidate) != record.candidate {
        return Err(changed("the candidate is not the one that was proposed"));
    }
    let report = check(&record.request, &source, &candidate).map_err(|failure| Failure {
        id: Some(found.clone()),
        ..failure
    })?;
    Ok(Checked {
        proposal: Proposal {
            folder,
            id: found,
            input: record.input,
            output: record.output,
            report,
        },
        candidate,
    })
}

/// Repeats every check on what is on disk now. Writes nothing.
pub fn review(path: &Path, roots: Roots) -> Result<Proposal, Failure> {
    check_again(path, None, roots).map(|checked| checked.proposal)
}

/// Saves the proposal with this id and removes it.
pub fn confirm(path: &Path, id: &str, roots: Roots) -> Result<Proposal, Failure> {
    let Checked {
        proposal,
        candidate,
    } = check_again(path, Some(id), roots)?;
    let output = Path::new(&proposal.output);
    // A fresh copy, so that no other name or open handle of the candidate reaches the output.
    let pending = Pending::write(&candidate, output).map_err(file)?;
    let on_disk = pending.read().map_err(file)?;
    if FileId::of(&on_disk) != proposal.report.files().candidate {
        return Err(file("the file came back from the disk with other bytes"));
    }
    publish(
        pending,
        &proposal.report.files().original,
        Path::new(&proposal.input),
        output,
        roots,
    )?;
    // The file is saved. A proposal that stays behind says so when it is used again.
    let _ = remove(&proposal.folder);
    Ok(proposal)
}

/// Removes a proposal, finished or not. Never touches the input or the output.
pub fn discard(path: &Path, roots: Roots) -> Result<(), Failure> {
    let folder = proposal_folder(path, roots)?;
    remove(&folder).map_err(|e| file(format!("cannot remove '{}': {e}", folder.display())))
}

fn remove(folder: &Path) -> std::io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let name = entry?.file_name();
        if name != RECORD && name != CANDIDATE {
            let what = format!("it also holds '{}'", name.to_string_lossy());
            return Err(std::io::Error::other(what));
        }
    }
    // The record goes first, so an interrupted removal cannot leave a usable proposal.
    for name in [RECORD, CANDIDATE] {
        match fs::remove_file(folder.join(name)) {
            Err(e) if e.kind() != ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    fs::remove_dir(folder)
}
