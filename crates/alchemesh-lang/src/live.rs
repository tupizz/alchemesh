//! A script that changes a little and runs again, as in an editor.
//!
//! A [`Session`] keeps the result of every statement. When the script runs again, a statement gives
//! back its result when its text is the same and everything it read is the same. What it read is
//! written down while it runs, and never guessed from the text: a macro reads the names of its
//! caller, and a name that nothing defines is a word such as `top` until something defines it.
//!
//! The result is the one of a scene that runs the whole script from the start. So each statement
//! still does by itself what depends on the statements before it: it places its part, takes its
//! operation ids and leaves its warnings.

use crate::evaluate::Evaluator;
use crate::pipeline::{eval_pipe_inner, CachedChecks, NameOnlyMaterial, Val};
use crate::{eval_script_core, evaluate_script, Dialect, LangError};
use crate::syntax::tree::Statement;
use alchemesh_core::boolean::{report_tool_nudges, with_tool_nudge_report, ToolNudge};
use alchemesh_core::instancing::Trs;
use alchemesh_core::scene::{Copies, SceneCamera, SceneInstance};
use alchemesh_core::sorting::SharedSort as _;
use alchemesh_core::{Observation, Pivot, PlacedPart, PolyMesh, Scene, SceneSettings, SceneTraces};
use std::collections::{HashMap, HashSet};
use std::mem::size_of;
use std::sync::Arc;

/// How much a session keeps besides the scene of now, in bytes. A result that no longer fits is
/// calculated again when a script needs it.
pub const DEFAULT_MEMORY: usize = 64 << 20;

/// Results kept for the same text, besides the ones of the scene, of this run and of the last. A statement that depends
/// on a part that moves has a new one each time.
const RESULTS_PER_TEXT: usize = 8;

pub struct Session {
    /// The scene that every run starts from: the settings and the attached files.
    start: Scene,
    /// The scene of now, without the attached files
    scene: Scene,
    /// The script that the scene of now comes from, unless something changed one of them since
    shown: Option<Shown>,
    memory: Memory,
}

/// A scene at one second.
pub struct Moment {
    /// Where the parts and copies that move go, from their place in the scene of now
    pub goes: Vec<(String, Trs)>,
    pub cameras: Vec<SceneCamera>,
}

struct Shown {
    script: Box<str>,
    makers: Makers,
}

/// Where the statements start that made what the text does not name.
#[derive(Clone, Default)]
pub(crate) struct Makers {
    /// The part without a name, `result`
    pub(crate) result: Option<usize>,
    /// Each set of copies, by the name that the scene shows
    pub(crate) sets: Vec<(String, usize)>,
}

impl Session {
    pub fn new(start: Scene, bytes: usize) -> Self {
        let mut start = start;
        let assets = std::mem::take(&mut start.assets);
        let scene = start.clone();
        start.assets = assets;
        start.count_file_reads();
        // Half for the statements, and half for the expensive operations inside the ones that change.
        if !start.has_op_cache() {
            start.enable_op_cache(bytes / 2);
        }
        Self { scene, start, shown: None, memory: Memory::new(bytes / 2) }
    }

    /// Run the whole script. The scene, the observation and the error are the ones of a new scene.
    /// After an error the scene stays as the last script without one left it.
    pub fn run(&mut self, src: &str) -> Result<Observation, LangError> {
        let (scene, result) = self.evaluate(|scene, memory| evaluate_script(scene, Dialect::Pipe, src, None, Some(memory)));
        if result.is_ok() {
            self.scene = scene;
            self.shown = Some(Shown { script: src.into(), makers: self.memory.makers.clone() });
            self.memory.mark_scene();
        }
        self.memory.fit();
        result
    }

    /// What has the files that a script can load.
    pub(crate) fn files(&self) -> &Scene {
        &self.start
    }

    /// The scene that a script makes, and which statements made it. The scene of now stays, and the
    /// results are kept for the next run.
    pub(crate) fn scene_of(&mut self, src: &str) -> Result<(Scene, Makers), String> {
        if let Some(shown) = self.shown.as_ref().filter(|shown| *shown.script == *src) {
            return Ok((self.scene.clone(), shown.makers.clone()));
        }
        // The hints of [`evaluate_script`] cost more runs, and they are for the person who wrote the script.
        let (scene, result) = self.evaluate(|scene, memory| eval_script_core(scene, Dialect::Pipe, src, None, &mut 0, Some(memory)));
        self.memory.fit();
        result.map(|_| (scene, std::mem::take(&mut self.memory.makers))).map_err(|error| error.to_string())
    }

    /// Where a changed script has everything at one second, from the scene of now, which stays. It calculates the
    /// start and that second, and not the rest of the motion. It fails when that second needs something that the
    /// scene of now does not have: another shape, part, colour, light or person.
    pub fn at(&mut self, src: &str, second: f64) -> Result<Moment, LangError> {
        self.memory.only = Some(second);
        let (scene, result) = self.evaluate(|scene, memory| eval_pipe_inner(scene, src, &mut 0, Some(memory)));
        self.memory.only = None;
        self.memory.fit();
        result?;
        let goes = scene.goes_from(&self.scene).map_err(|misfit| LangError::Message(format!("'{}' {}", misfit.node, misfit.why)))?;
        Ok(Moment { goes, cameras: scene.cameras_there() })
    }

    /// A new scene, with the attached files while `script` runs in it.
    fn evaluate<T>(&mut self, script: impl FnOnce(&mut Scene, &mut Memory) -> T) -> (Scene, T) {
        // The attached files can be large, and a run does not change them.
        let assets = std::mem::take(&mut self.start.assets);
        let mut scene = self.start.clone();
        scene.assets = assets;
        let result = script(&mut scene, &mut self.memory);
        self.start.assets = std::mem::take(&mut scene.assets);
        (scene, result)
    }

    /// The scene of the last script without an error.
    pub fn scene(&self) -> &Scene {
        &self.scene
    }

    /// The scene of now, to change by hand. The next [`Session::run`] starts again without the change.
    pub fn scene_mut(&mut self) -> &mut Scene {
        self.shown = None;
        &mut self.scene
    }

    /// The same, with the attached files in it: `load("name")` finds them.
    pub fn with_files<T>(&mut self, change: impl FnOnce(&mut Scene) -> T) -> T {
        self.shown = None;
        std::mem::swap(&mut self.scene.assets, &mut self.start.assets);
        let result = change(&mut self.scene);
        std::mem::swap(&mut self.scene.assets, &mut self.start.assets);
        result
    }

    /// Change the scene of now into the one that every run starts from. The attached files and the
    /// results of earlier runs are gone.
    pub fn restart<T>(&mut self, change: impl FnOnce(&mut Scene) -> T) -> T {
        let result = change(&mut self.scene);
        *self = Self::new(std::mem::take(&mut self.scene), 2 * self.memory.budget);
        result
    }

    /// Whether a run refuses a part that is not closed.
    pub fn set_strict(&mut self, strict: bool) {
        if self.start.strict_manifold != strict {
            self.shown = None;
        }
        self.start.strict_manifold = strict;
    }

    /// Attach a file for `load("name")`.
    pub fn insert_asset(&mut self, name: impl Into<String>, bytes: Vec<u8>) {
        let name = name.into();
        // A result that came from a made file has it all in its text, so it stays.
        if !alchemesh_core::made::is_made(&name) {
            self.memory.files += 1;
        }
        self.shown = None;
        self.start.insert_asset(name, bytes);
    }

    /// Forget an attached file. The scene of now keeps what came from it.
    pub fn remove_asset(&mut self, name: &str) {
        if self.start.assets.remove(name).is_some() && !alchemesh_core::made::is_made(name) {
            self.shown = None;
            self.memory.files += 1;
        }
    }

    /// Change the scene that every run starts from.
    pub fn configure(&mut self, change: impl FnOnce(&mut Scene)) {
        self.shown = None;
        change(&mut self.start);
        self.memory.files += 1;
    }

    /// The bytes that the results of the statements take, besides the ones of the scene of now.
    pub fn bytes(&self) -> usize {
        self.memory.bytes
    }

    /// What the last run did with the statements.
    pub fn work(&self) -> Work {
        self.memory.work
    }
}

/// How many statements gave back an earlier result, and how many were calculated.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Work {
    pub reused: usize,
    pub calculated: usize,
}

/// The name of one result. A result that is calculated again has a new one, and a result that comes
/// back keeps its own.
type Id = u64;

/// What a name gave to a statement.
#[derive(Debug, Clone, PartialEq)]
enum Seen {
    Nothing,
    /// A value that is compared by itself
    Number(u64),
    Bool(bool),
    Text(Box<str>),
    Axis(Box<str>),
    /// A mesh, a list, a function or a macro, by the result that it comes from. A function also has
    /// the lines where its bodies are, because its messages name them.
    Result(Id, Vec<usize>),
}

impl Seen {
    /// Whether a statement that saw `before` sees the same now. The lines count only when it can name them.
    fn is(&self, before: &Self, lines_count: bool) -> bool {
        match (self, before) {
            (Self::Result(id, lines), Self::Result(old, old_lines)) => id == old && (!lines_count || lines == old_lines),
            _ => self == before,
        }
    }
}

#[derive(Debug, Clone)]
struct Read {
    name: Box<str>,
    kind: Kind,
    seen: Seen,
}

/// What a statement can also depend on, besides its text and the names it reads.
#[derive(Debug, Clone, PartialEq)]
struct Place {
    settings: SceneSettings,
    /// Levels of nesting around it, when a script is included inside an expression
    depths: [usize; 3],
    /// See [`crate::syntax::tree::Script::not_is_a_name`]
    not_is_a_name: bool,
}

/// A value and what is known about it.
#[derive(Clone)]
pub(crate) struct Outcome {
    pub(crate) value: Val,
    pub(crate) certs: Option<(bool, bool)>,
    pub(crate) checks: CachedChecks,
    /// The part that the value became
    pub(crate) part: Option<PlacedPart>,
}

/// What a statement counts for the limits of a script.
#[derive(Clone, Copy, Default)]
pub(crate) struct Counts {
    pub(crate) work: usize,
    pub(crate) join_bytes: usize,
}

/// What a statement leaves for the assignment that follows it.
#[derive(Clone, Default)]
pub(crate) struct Operands {
    pub(crate) consumed: Vec<String>,
    pub(crate) refined: Vec<String>,
    pub(crate) group: Option<(String, Option<Pivot>)>,
}

struct Kept {
    id: Id,
    line: usize,
    reads: Vec<Read>,
    place: Place,
    /// `None` for a function, which belongs to the script that it was read in: it is calculated again
    outcome: Option<Outcome>,
    traces: SceneTraces,
    nudges: Vec<ToolNudge>,
    materials: HashMap<String, NameOnlyMaterial>,
    counts: Counts,
    operands: Operands,
    /// The sets of copies that it placed. The scene of the next run gets the same ones.
    sets: Vec<(String, Copies)>,
    /// The operation ids that can be in the value, from the results that it read and from itself, in
    /// the order of the script.
    sources: Sources,
    files: u64,
    bytes: usize,
    last_run: u64,
    /// Whether the scene of now comes from it. It then shares its meshes, so it takes no more memory.
    in_scene: bool,
}

/// The operation ids that a result took: `count` of them after `start`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Source {
    id: Id,
    start: u32,
    count: u32,
}

type Sources = Arc<[Source]>;

impl Kept {
    /// Whether it left a text that can name the lines of the script.
    fn names_lines(&self) -> bool {
        self.traces.has_text() || !self.materials.is_empty()
    }
}

/// The results of the statements of earlier runs, and what is known about the run of now.
pub(crate) struct Memory {
    kept: HashMap<Box<str>, Vec<Kept>>,
    budget: usize,
    bytes: usize,
    /// Changes when an attached file changes.
    files: u64,
    last_id: Id,
    run: u64,
    work: Work,
    /// The result that gave each variable its value, unless something else did later
    names: HashMap<String, (Id, Vec<usize>)>,
    /// The only second of the motion that this run is for
    pub(crate) only: Option<f64>,
    macros: HashMap<String, (Id, usize)>,
    parts: HashMap<String, (Id, PlacedPart)>,
    makers: Makers,
    /// The operation ids that each result can hold, its own included
    sources: HashMap<Id, Sources>,
    /// Meshes that got other operation ids in this run, with the mesh that each came from. Two
    /// results that share a mesh share the new one too.
    renamed: HashMap<*const PolyMesh, (Arc<PolyMesh>, Arc<PolyMesh>)>,
    /// The names that loops, macros and functions use now, whatever they are outside
    local: Vec<String>,
    reading: Option<Reading>,
}

/// What the statement of now read.
struct Reading {
    reads: Vec<Read>,
    known: [HashSet<Box<str>>; 3],
    /// How many local names were there before the statement
    local_before: usize,
    /// Whether it read something that has no name, or whose origin is not known.
    is_open: bool,
}

impl Reading {
    fn new(local_before: usize) -> Self {
        Self { reads: Vec::new(), known: Default::default(), local_before, is_open: false }
    }
}

/// What a read name is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Variable,
    Macro,
    Part,
}

impl Memory {
    pub(crate) fn new(budget: usize) -> Self {
        Self {
            kept: HashMap::new(),
            budget,
            bytes: 0,
            files: 0,
            last_id: 0,
            run: 0,
            work: Work::default(),
            names: HashMap::new(),
            only: None,
            macros: HashMap::new(),
            parts: HashMap::new(),
            makers: Makers::default(),
            sources: HashMap::new(),
            renamed: HashMap::new(),
            local: Vec::new(),
            reading: None,
        }
    }

    /// Forget what was known about the last run, and keep the results.
    pub(crate) fn start_run(&mut self) {
        self.run += 1;
        self.work = Work::default();
        self.names.clear();
        self.macros.clear();
        self.parts.clear();
        self.makers = Makers::default();
        self.sources.clear();
        self.renamed.clear();
        self.local.clear();
        self.reading = None;
    }

    /// After a run without an error: the scene of now comes from what the run used.
    fn mark_scene(&mut self) {
        for kept in self.kept.values_mut().flatten() {
            kept.in_scene = kept.last_run == self.run;
        }
    }

    /// Give up the results that were used the longest ago, until the others fit. The ones of the scene stay.
    pub(crate) fn fit(&mut self) {
        let mut others: Vec<(u64, Id, usize)> =
            self.kept.values().flatten().filter(|kept| !kept.in_scene).map(|kept| (kept.last_run, kept.id, kept.bytes)).collect();
        self.bytes = others.iter().map(|(_, _, bytes)| bytes).sum();
        if self.bytes <= self.budget {
            return;
        }
        others.sort_unstable();
        let mut gone = HashSet::new();
        for (_, id, bytes) in others {
            if self.bytes <= self.budget {
                break;
            }
            self.bytes -= bytes;
            gone.insert(id);
        }
        self.kept.retain(|_, results| {
            results.retain(|kept| !gone.contains(&kept.id));
            !results.is_empty()
        });
    }

    fn new_id(&mut self) -> Id {
        self.last_id += 1;
        self.last_id
    }

    fn keep(&mut self, text: &str, mut kept: Kept) {
        kept.last_run = self.run;
        kept.bytes = text.len() + size_of::<Kept>() + kept.outcome.as_ref().map_or(0, Outcome::bytes) + kept.sets.iter().map(|(_, copies)| bytes_of(copies)).sum::<usize>();
        let results = self.kept.entry(text.into()).or_default();
        results.push(kept);
        let oldest = results.iter().enumerate().filter(|(_, kept)| !kept.in_scene).min_by_key(|(_, kept)| kept.last_run);
        if let Some((at, _)) = oldest.filter(|(_, old)| results.len() > RESULTS_PER_TEXT && old.last_run + 1 < self.run) {
            results.swap_remove(at);
        }
    }

    /// The mesh with the operation ids of this run.
    fn rename(&mut self, mesh: &Arc<PolyMesh>, before: &[Source], now: &[Source]) -> Option<Arc<PolyMesh>> {
        if let Some((_, renamed)) = self.renamed.get(&Arc::as_ptr(mesh)) {
            return Some(Arc::clone(renamed));
        }
        let mut renamed = (**mesh).clone();
        let mut last = (0, 0);
        for face in &mut renamed.faces {
            if face.op_id != last.0 {
                let id = face.op_id;
                let at = before.partition_point(|source| source.start < id).checked_sub(1)?;
                let offset = id - before[at].start;
                (offset <= before[at].count).then_some(())?;
                last = (id, now[at].start + offset);
            }
            face.op_id = last.1;
        }
        let renamed = Arc::new(renamed);
        self.renamed.insert(Arc::as_ptr(mesh), (Arc::clone(mesh), Arc::clone(&renamed)));
        Some(renamed)
    }

    /// Copies share one mesh.
    fn rename_copies(&mut self, copies: &mut Copies, before: &[Source], now: &[Source]) -> Option<()> {
        let mesh = self.rename(&copies.first()?.mesh, before, now)?;
        Arc::make_mut(copies).iter_mut().for_each(|copy| copy.mesh = Arc::clone(&mesh));
        Some(())
    }

    fn rename_value(&mut self, value: &mut Val, before: &[Source], now: &[Source]) -> Option<()> {
        match value {
            Val::Mesh(mesh) => *mesh = self.rename(mesh, before, now)?,
            Val::List(items) => return items.iter_mut().try_for_each(|item| self.rename_value(item, before, now)),
            Val::Num(_) | Val::Bool(_) | Val::Str(_) | Val::BareAxis(_) | Val::Lambda(_) => {}
        }
        Some(())
    }
}

impl Outcome {
    pub(crate) fn new((value, certs, checks): (Val, Option<(bool, bool)>, CachedChecks)) -> Self {
        Self { value, certs, checks, part: None }
    }

    /// For a statement that gives no value
    pub(crate) fn nothing() -> Self {
        Self::new((Val::Bool(true), None, (None, None)))
    }

    fn bytes(&self) -> usize {
        fn of(value: &Val) -> usize {
            size_of::<Val>()
                + match value {
                    Val::Str(text) | Val::BareAxis(text) => text.len(),
                    Val::List(items) => items.iter().map(of).sum(),
                    Val::Mesh(mesh) => mesh.heap_bytes(),
                    Val::Num(_) | Val::Bool(_) | Val::Lambda(_) => 0,
                }
        }
        of(&self.value)
    }
}

fn bytes_of(copies: &Copies) -> usize {
    let own: usize = copies.iter().map(|copy| size_of::<SceneInstance>() + copy.name.capacity()).sum();
    own + copies.first().map_or(0, |copy| copy.mesh.heap_bytes())
}

/// The lines of the functions in a value.
fn lines_of_functions(value: &Val, lines: &mut Vec<usize>) {
    match value {
        Val::Lambda(function) => lines.push(function.line()),
        Val::List(items) => items.iter().for_each(|item| lines_of_functions(item, lines)),
        Val::Num(_) | Val::Bool(_) | Val::Str(_) | Val::BareAxis(_) | Val::Mesh(_) => {}
    }
}

impl Evaluator<'_> {
    /// Write down that the statement of now read a name.
    pub(crate) fn saw(&mut self, kind: Kind, name: &str) {
        self.depends_on(name);
        let Some(memory) = self.memory.as_deref_mut() else { return };
        let Some(mut reading) = memory.reading.take() else { return };
        let is_local = kind == Kind::Variable && memory.local[reading.local_before..].iter().any(|local| local == name);
        if !is_local && !reading.known[kind as usize].contains(name) {
            reading.known[kind as usize].insert(name.into());
            match self.seen(kind, name) {
                Some(seen) => reading.reads.push(Read { name: name.into(), kind, seen }),
                None => reading.is_open = true,
            }
        }
        if let Some(memory) = self.memory.as_deref_mut() {
            memory.reading = Some(reading);
        }
    }

    /// From here on, `name` is a value of the loop, the macro or the function that runs.
    pub(crate) fn hide(&mut self, name: &str) {
        if let Some(memory) = self.memory.as_deref_mut() {
            memory.local.push(name.to_string());
        }
    }

    /// The last `count` hidden names are again what they were.
    pub(crate) fn unhide(&mut self, count: usize) {
        if let Some(memory) = self.memory.as_deref_mut() {
            memory.local.truncate(memory.local.len().saturating_sub(count));
        }
    }

    /// Write down that the statement of now read the whole scene.
    pub(crate) fn saw_scene(&mut self) {
        self.depends_on_scene();
        if let Some(reading) = self.memory.as_deref_mut().and_then(|memory| memory.reading.as_mut()) {
            reading.is_open = true;
        }
    }

    /// What a name gives now. `None` when nothing tells whether it is the same in another run.
    fn seen(&self, kind: Kind, name: &str) -> Option<Seen> {
        let memory = self.memory.as_deref()?;
        match kind {
            Kind::Variable => match self.vars.get(name) {
                None => Some(Seen::Nothing),
                Some(Val::Num(number)) => Some(Seen::Number(number.to_bits())),
                Some(Val::Bool(holds)) => Some(Seen::Bool(*holds)),
                Some(Val::Str(text)) => Some(Seen::Text(text.as_str().into())),
                Some(Val::BareAxis(axis)) => Some(Seen::Axis(axis.as_str().into())),
                Some(Val::List(_) | Val::Mesh(_) | Val::Lambda(_)) if memory.local.iter().any(|local| local == name) => None,
                Some(Val::List(_) | Val::Mesh(_) | Val::Lambda(_)) => {
                    memory.names.get(name).map(|(id, lines)| Seen::Result(*id, lines.clone()))
                }
            },
            Kind::Macro => match self.macros.get(name) {
                None => Some(Seen::Nothing),
                Some(_) => memory.macros.get(name).map(|(id, line)| Seen::Result(*id, vec![*line])),
            },
            Kind::Part => match self.scene.placed_part(name) {
                None => Some(Seen::Nothing),
                Some(part) => {
                    let (id, _) = memory.parts.get(name).filter(|(_, placed)| placed.is(&part))?;
                    Some(Seen::Result(*id, Vec::new()))
                }
            },
        }
    }
}

/// What a statement gives its result to. A variable can also be a part.
#[derive(Clone, Copy)]
pub(crate) enum Target<'a> {
    Nothing,
    Variable(&'a str),
    Part(&'a str),
    Macro(&'a str),
}

/// A result on its way to the memory: the statement still has to give it to its name.
pub(crate) struct Finished {
    kept: Kept,
    can_keep: bool,
}

impl Evaluator<'_> {
    /// The value of a statement: the one of an earlier run when it can only be the same, and
    /// otherwise the one that `calculate` gives. [`Evaluator::keep`] takes what comes with it.
    pub(crate) fn remembered(
        &mut self,
        statement: &Statement,
        calculate: &dyn Fn(&mut Self) -> Result<Outcome, String>,
    ) -> Result<(Outcome, Option<Finished>), String> {
        if self.memory.is_none() {
            return Ok((calculate(self)?, None));
        }
        let place = Place {
            settings: self.scene.settings(),
            depths: [self.depth, self.macro_depth, self.bool_read_depth],
            not_is_a_name: self.script.not_is_a_name,
        };
        let mut id = None;
        if let Some(kept) = self.recall(statement, &place) {
            if let Some(outcome) = kept.outcome.clone() {
                self.leave(&kept, statement.span.start);
                for read in &kept.reads {
                    self.depends_on(&read.name);
                }
                return Ok((outcome, Some(Finished { kept, can_keep: true })));
            }
            // A function belongs to the script that it was read in, so it is read again.
            id = Some(kept.id);
        }
        self.recorded(statement, place, id, calculate)
    }

    /// Takes the result of an earlier run out of the memory, with the operation ids of this one.
    fn recall(&mut self, statement: &Statement, place: &Place) -> Option<Kept> {
        let script = Arc::clone(&self.script);
        let text = &script.source[statement.span.start..statement.span.end];
        let memory = self.memory.as_deref()?;
        let (at, sources) = memory.kept.get(text)?.iter().enumerate().rev().find_map(|(at, kept)| {
            let is_free = kept.last_run != memory.run
                && kept.place == *place
                && (!kept.traces.reads_attached || kept.files == memory.files)
                && (!kept.names_lines() || kept.line == statement.line)
                && self.counts_fit(&kept.counts)
                // Where a name is there twice, the call says which one.
                && kept.sets.iter().all(|(set, _)| !self.placed_sets.contains(set) && self.scene.has_room_for_copies(set));
            let is_same = is_free
                && kept.reads.iter().all(|read| {
                    self.seen(read.kind, &read.name).is_some_and(|now| now.is(&read.seen, kept.names_lines()))
                });
            is_same.then(|| self.sources_of(kept)).flatten().map(|sources| (at, sources))
        })?;
        let memory = self.memory.as_deref_mut()?;
        let mut kept = memory.kept.get_mut(text)?.swap_remove(at);
        if sources != kept.sources {
            let before = std::mem::replace(&mut kept.sources, sources);
            if let Some(outcome) = &mut kept.outcome {
                memory.rename_value(&mut outcome.value, &before, &kept.sources)?;
                if let (Some(part), Val::Mesh(mesh)) = (&mut outcome.part, &outcome.value) {
                    *part = part.with_ids_of(Arc::clone(mesh));
                }
            }
            for (_, copies) in &mut kept.sets {
                memory.rename_copies(copies, &before, &kept.sources)?;
            }
        }
        memory.work.reused += 1;
        kept.line = statement.line;
        Some(kept)
    }

    /// Whether the statement can count this much more without passing a limit.
    fn counts_fit(&self, counts: &Counts) -> bool {
        self.budget.fits(counts.work) && counts.join_bytes <= self.join_bytes_left
    }

    /// The operation ids of a result in this run. `None` when its sources changed places, because an
    /// operation can depend on which of its inputs came first.
    fn sources_of(&self, kept: &Kept) -> Option<Sources> {
        let memory = self.memory.as_deref()?;
        let starts: HashMap<Id, u32> = kept
            .reads
            .iter()
            .filter_map(|read| if let Seen::Result(id, _) = read.seen { memory.sources.get(&id) } else { None })
            .flat_map(|sources| sources.iter().map(|source| (source.id, source.start)))
            .chain([(kept.id, self.scene.op_count())])
            .collect();
        let now: Sources = kept
            .sources
            .iter()
            .map(|source| Some(Source { start: *starts.get(&source.id)?, ..*source }))
            .collect::<Option<_>>()?;
        now.is_sorted_by_key(|source| source.start).then_some(now)
    }

    /// Does what the statement did besides giving a value.
    fn leave(&mut self, kept: &Kept, start: usize) {
        self.scene.leave_traces(&kept.traces);
        for (set, copies) in &kept.sets {
            self.scene.put_copies(set, Arc::clone(copies));
            self.placed_sets.insert(set.clone());
            self.new_sets.push(set.clone());
        }
        if let Some(memory) = self.memory.as_deref_mut().filter(|memory| memory.reading.is_none()) {
            memory.makers.sets.extend(kept.sets.iter().map(|(set, _)| (set.clone(), start)));
        }
        report_tool_nudges(&kept.nudges);
        for (name, material) in &kept.materials {
            self.name_only_mats.entry(name.clone()).or_insert_with(|| material.clone());
        }
        self.budget.replay(kept.counts.work);
        self.join_bytes_left -= kept.counts.join_bytes;
        self.consumed_reads.clone_from(&kept.operands.consumed);
        self.refined_reads.clone_from(&kept.operands.refined);
        self.pending_group.clone_from(&kept.operands.group);
    }

    /// Calculates a statement and writes down what it read and what it did.
    fn recorded(
        &mut self,
        statement: &Statement,
        place: Place,
        id: Option<Id>,
        calculate: &dyn Fn(&mut Self) -> Result<Outcome, String>,
    ) -> Result<(Outcome, Option<Finished>), String> {
        let Some(memory) = self.memory.as_deref_mut() else { return Ok((calculate(self)?, None)) };
        let id = id.unwrap_or_else(|| memory.new_id());
        memory.work.calculated += 1;
        let files = memory.files;
        let reading = Reading::new(memory.local.len());
        // An included script has statements inside a statement.
        let outer = memory.reading.replace(reading);
        let mark = self.scene.mark();
        let materials = std::mem::take(&mut self.name_only_mats);
        let before = (self.budget.spent(), self.join_bytes_left);
        let placings = self.placings;

        let (outcome, nudges) = with_tool_nudge_report(|| calculate(self))?;

        report_tool_nudges(&nudges);
        let materials = std::mem::replace(&mut self.name_only_mats, materials);
        for (name, material) in &materials {
            self.name_only_mats.entry(name.clone()).or_insert_with(|| material.clone());
        }
        let mut traces = self.scene.traces_since(&mark, self.placings - placings);
        let kept_sets: Vec<_> = self.new_sets.iter().filter_map(|set| Some((set.clone(), self.scene.shared_copies(set)?))).collect();
        if let Some(traces) = &mut traces {
            // Each set that comes back is one change.
            traces.revisions -= kept_sets.len() as u64;
        }
        let Some(memory) = self.memory.as_deref_mut() else { return Ok((outcome, None)) };
        let sets = self.new_sets.iter().map(|set| (set.clone(), statement.span.start));
        // A set of an included script comes from no statement of this one.
        memory.makers.sets.extend(sets.filter(|_| outer.is_none()));
        let Some(reading) = std::mem::replace(&mut memory.reading, outer) else { return Ok((outcome, None)) };
        let can_keep = traces.is_some() && !reading.is_open;
        let traces = traces.unwrap_or_default();
        let own = Source { id, start: self.scene.op_count() - traces.ops, count: traces.ops };
        let mut sources: Vec<Source> = reading
            .reads
            .iter()
            .filter_map(|read| if let Seen::Result(id, _) = read.seen { memory.sources.get(&id) } else { None })
            .flat_map(|sources| sources.iter().copied())
            .chain((own.count > 0).then_some(own))
            .collect();
        sources.sort_shared_by_key(|source| source.start);
        sources.dedup();
        let kept = Kept {
            id,
            line: statement.line,
            reads: reading.reads,
            place,
            outcome: None,
            traces,
            nudges,
            materials,
            counts: Counts {
                work: self.budget.spent() - before.0,
                join_bytes: before.1 - self.join_bytes_left,
            },
            operands: Operands {
                consumed: self.consumed_reads.clone(),
                refined: self.refined_reads.clone(),
                group: self.pending_group.clone(),
            },
            sets: kept_sets,
            sources: sources.into(),
            files,
            bytes: 0,
            last_run: 0,
            in_scene: false,
        };
        Ok((outcome, Some(Finished { kept, can_keep })))
    }

    /// Keeps a result that a statement gave to `target`.
    pub(crate) fn keep(&mut self, statement: &Statement, target: Target<'_>, outcome: Outcome, finished: Option<Finished>) {
        let script = Arc::clone(&self.script);
        let (Some(memory), Some(Finished { mut kept, can_keep })) = (self.memory.as_deref_mut(), finished) else { return };
        let mut lines = Vec::new();
        lines_of_functions(&outcome.value, &mut lines);
        let is_function = !lines.is_empty();
        memory.sources.insert(kept.id, Arc::clone(&kept.sources));
        match target {
            Target::Nothing => {}
            Target::Macro(name) => {
                memory.macros.insert(name.to_string(), (kept.id, statement.line));
            }
            Target::Variable(name) | Target::Part(name) => {
                // A line of an included script is read while the `include` is.
                if matches!(target, Target::Part(_)) && memory.reading.is_none() {
                    memory.makers.result = Some(statement.span.start);
                }
                if let Some(part) = &outcome.part {
                    memory.parts.insert(name.to_string(), (kept.id, part.clone()));
                }
                if let Target::Variable(name) = target {
                    memory.names.insert(name.to_string(), (kept.id, lines));
                }
            }
        }
        if can_keep {
            kept.outcome = (!is_function).then_some(outcome);
            memory.keep(&script.source[statement.span.start..statement.span.end], kept);
        }
    }
}
