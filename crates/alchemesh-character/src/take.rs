//! A character with its motion and the edits of a person, in the last version that worked.

use crate::bind::{Binding, Bound};
use crate::contact::{Motion, Part, Ready};
use crate::model::{Channel, Clip, Model, Pose, Way, What, LONGEST};
use crate::place::{between, Place, Turn};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The keys that a solved bone gets for each second.
const RATE: f64 = 30.0;
/// It gets more where a hand or a foot would leave its place by more than this between two of them.
const SLIP: f64 = 2.5e-4;
/// But none closer than this, for a hold that jumps.
const SHORTEST: f64 = 1.0 / 960.0;
/// The moments of each second in which a saved file is measured: eight for each key.
const LOOKS: f64 = 240.0;
/// A tenth of a millimetre for a character in metres. Less than that is not a miss.
const CLOSE: f64 = 1e-4;

/// Two keys closer than this are one. A file keeps its times with seven digits.
const SAME: f64 = 1e-5;

/// One change, as a person says it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Edit {
    /// Another place for a node, along the axes of its parent: a higher handle, a taller step.
    Move { node: String, by: [f64; 3] },
    /// More or less of the turn of a node in a clip: 0.5 opens a gate halfway.
    Swing { clip: String, node: String, times: f64 },
    /// Another length for a part of a clip: a shorter hold lets go sooner.
    Stretch { clip: String, from: f64, to: f64, seconds: f64 },
    /// Changes that belong together, such as the two ends of a crate. They work or fail as one, and one undo takes
    /// them all back.
    All(Vec<Edit>),
}

/// A hand or a foot that does not get to what it holds, at its worst moment.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Missed {
    pub clip: String,
    pub contact: String,
    pub time: f64,
    pub missing: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Problem {
    OutOfReach(Vec<Missed>),
    Other(String),
}

impl From<String> for Problem {
    fn from(reason: String) -> Self {
        Self::Other(reason)
    }
}

/// For the person who reads why nothing changed.
impl std::fmt::Display for Problem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Other(reason) => f.write_str(reason),
            Self::OutOfReach(all) => all.iter().enumerate().try_for_each(|(at, Missed { clip, contact, time, missing })| {
                let and = if at > 0 { "; " } else { "" };
                write!(f, "{and}'{contact}' is {:.1} cm short at {time:.2} s of '{clip}'", 100.0 * missing)
            }),
        }
    }
}

impl std::error::Error for Problem {}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Project {
    /// The file it was made with. A motion that nobody opened yet has none.
    #[serde(default)]
    file: Option<Binding>,
    motion: Motion,
    #[serde(default)]
    edits: Vec<Edit>,
}

/// A project: the file as it came, which never changes, the motion, and the edits.
pub struct Take {
    source: Vec<u8>,
    motion: Motion,
    edits: Vec<Edit>,
    undone: Vec<Edit>,
    binding: Binding,
    /// With the edits, and the hands and feet still as the clip has them
    free: Version,
    /// The same with every contact in it, ready to save
    solved: Model,
}

struct Version {
    model: Model,
    motion: Motion,
    /// How far the edits took each node, in the axes of its parent
    moved: Vec<[f64; 3]>,
}

impl Take {
    pub fn open(source: Vec<u8>, motion: Motion) -> Result<Self, Problem> {
        Self::with(source, motion, Vec::new(), None)
    }

    fn with(source: Vec<u8>, motion: Motion, edits: Vec<Edit>, before: Option<&Binding>) -> Result<Self, Problem> {
        let Built { binding, free, solved } = build(&source, &motion, &edits, before)?;
        Ok(Self { source, motion, edits, undone: Vec::new(), binding, free, solved })
    }

    /// Takes another version of the file, with the same motion and edits. Every node that they use has to
    /// be in the same place of it. Otherwise nothing changes.
    pub fn replace(&mut self, source: Vec<u8>) -> Result<(), Problem> {
        let undone = std::mem::take(&mut self.undone);
        match Self::with(source, self.motion.clone(), self.edits.clone(), Some(&self.binding)) {
            Ok(new) => *self = Self { undone, ..new },
            Err(problem) => {
                self.undone = undone;
                return Err(problem);
            }
        }
        Ok(())
    }

    /// The nodes that the motion and the edits use: their numbers in this file, and in the skin.
    pub fn nodes(&self) -> &BTreeMap<String, Bound> {
        &self.binding.nodes
    }

    /// The SHA-256 of the file as it came, which the numbers of [`Take::nodes`] are for.
    pub fn sha256(&self) -> &str {
        &self.binding.sha256
    }

    /// The version that plays. Its nodes and meshes are the ones of the file.
    pub fn model(&self) -> &Model {
        &self.solved
    }

    /// The motion with the edits in it, as the version that plays has it.
    pub fn motion(&self) -> &Motion {
        &self.free.motion
    }

    pub fn edits(&self) -> &[Edit] {
        &self.edits
    }

    fn change(&mut self, edits: Vec<Edit>) -> Result<(), Problem> {
        let Built { binding, free, solved } = build(&self.source, &self.motion, &edits, Some(&self.binding))?;
        (self.binding, self.free, self.solved, self.edits) = (binding, free, solved, edits);
        Ok(())
    }

    /// Makes an edit. When a hand or a foot cannot follow it, nothing changes and the answer says which one.
    pub fn edit(&mut self, edit: Edit) -> Result<(), Problem> {
        self.change(self.edits.iter().cloned().chain([edit]).collect())?;
        self.undone.clear();
        Ok(())
    }

    /// Takes the last edit back. False when there is none.
    pub fn undo(&mut self) -> bool {
        let mut edits = self.edits.clone();
        let Some(last) = edits.pop() else { return false };
        let done = self.change(edits).is_ok();
        self.undone.extend(done.then_some(last));
        done
    }

    pub fn redo(&mut self) -> bool {
        let Some(next) = self.undone.pop() else { return false };
        self.change(self.edits.iter().cloned().chain([next]).collect()).is_ok()
    }

    /// The pose at a moment, with some nodes away from their places while a person drags them. It saves
    /// nothing, and it is the pose that a [`Edit::Move`] by the same amount gives.
    pub fn at(&self, clip: &str, time: f64, moved: &[(&str, [f64; 3])]) -> Result<Pose, Problem> {
        let Version { model, motion, moved: edited } = &self.free;
        let mut pose = model.pose(clip, time)?;
        let mut all = edited.clone();
        for (node, by) in moved {
            let node = model.find(node)?;
            for k in 0..3 {
                pose.nodes[node].at[k] += by[k];
                all[node][k] += by[k];
            }
        }
        for carried in motion.carried(model, clip)? {
            carried.apply(model, &mut pose, time, &all);
        }
        let mut missed = Vec::new();
        for contact in motion.ready(model, clip)? {
            let missing = contact.solve(model, &mut pose, time)?;
            if missing > CLOSE {
                missed.push(Missed { clip: clip.into(), contact: contact.contact.name.clone(), time, missing });
            }
        }
        if missed.is_empty() { Ok(pose) } else { Err(Problem::OutOfReach(missed)) }
    }

    /// The project without the file: the motion, the edits, and which nodes of which file they are for.
    pub fn save(&self) -> String {
        let project = Project { file: Some(self.binding.clone()), motion: self.motion.clone(), edits: self.edits.clone() };
        serde_json::to_string_pretty(&project).unwrap_or_default()
    }

    /// Opens a project. With another version of its file, it is as strict as [`Take::replace`].
    pub fn reopen(source: Vec<u8>, project: &str) -> Result<Self, Problem> {
        let Project { file, motion, edits } = serde_json::from_str(project).map_err(|error| format!("the project: {error}"))?;
        Self::with(source, motion, edits, file.as_ref())
    }

    /// How far each hand and foot of a saved file is from what it holds, at its worst moment. It looks between
    /// the keys too, where a player only goes from one to the next.
    pub fn slips(&self, saved: &[u8]) -> Result<Vec<Missed>, Problem> {
        let mut model = Model::open(saved)?;
        if model.nodes.len() != self.solved.nodes.len() {
            return Err(Problem::Other("the saved file has other nodes".into()));
        }
        model.bound.clone_from(&self.free.model.bound);
        let mut slips = Vec::new();
        for Part { clip, .. } in &self.free.motion.clips {
            let ready = self.free.motion.ready(&model, clip)?;
            let channels = &model.clips[model.clip(clip)?].channels;
            let whole = model.seconds(clip).unwrap_or(0.0);
            if whole > LONGEST {
                return Err(Problem::Other(format!("the clip '{clip}' of the saved file lasts {whole} s")));
            }
            let mut times: Vec<f64> = (0..=(whole * LOOKS).ceil() as usize).map(|look| (look as f64 / LOOKS).min(whole)).collect();
            times.extend(ready.iter().flat_map(Ready::key_times).filter(|time| (0.0..=whole).contains(time)));
            let mut worst: Vec<Option<Missed>> = vec![None; ready.len()];
            for time in times {
                let pose = model.pose_of(channels, time);
                for (contact, worst) in ready.iter().zip(&mut worst) {
                    let Some(missing) = contact.slip(&model, &pose, time) else { continue };
                    if worst.as_ref().is_none_or(|worst| missing > worst.missing) {
                        *worst = Some(Missed { clip: clip.clone(), contact: contact.contact.name.clone(), time, missing });
                    }
                }
            }
            slips.extend(worst.into_iter().flatten());
        }
        Ok(slips)
    }

    /// A GLB that plays anywhere, with the edits and the contacts in its keys.
    pub fn save_glb(&self) -> Vec<u8> {
        self.solved.save()
    }
}

struct Built {
    binding: Binding,
    free: Version,
    solved: Model,
}

fn build(source: &[u8], motion: &Motion, edits: &[Edit], before: Option<&Binding>) -> Result<Built, Problem> {
    let model = Model::open(source)?;
    model.glb.editable()?;
    let about = &model.json()["asset"]["extras"];
    if let Some(original) = about["alchemesh"]["edited_from"].as_str() {
        return Err(Problem::Other(format!("this file was saved from an edit of the one with SHA-256 {original}. Start from that one, with every edit in its project")));
    }
    if !about.is_null() && !(about.is_object() && (about["alchemesh"].is_null() || about["alchemesh"].is_object())) {
        return Err(Problem::Other("asset.extras of the file has no place for the name of its original. Make it an object".into()));
    }
    let names = motion.names().chain(edits.iter().flat_map(Edit::nodes)).cloned().collect();
    let binding = Binding::new(source, &model, names, before)?;
    let version = || -> Result<Version, Problem> {
        let model = Model::open(source)?;
        let mut version = Version { moved: vec![[0.0; 3]; model.nodes.len()], model, motion: motion.clone() };
        version.model.bound = binding.nodes.iter().map(|(name, bound)| (name.clone(), bound.node)).collect();
        edits.iter().try_for_each(|edit| version.apply(edit))?;
        Ok(version)
    };
    let (free, mut solved) = (version()?, version()?);
    let mut missed = Vec::new();
    for part in &free.motion.clips {
        missed.extend(solved.solve(&part.clip)?);
    }
    if !missed.is_empty() {
        return Err(Problem::OutOfReach(missed));
    }
    solved.model.write_clips();
    solved.model.glb.change()["asset"]["extras"]["alchemesh"]["edited_from"] = binding.sha256.clone().into();
    Ok(Built { binding, free, solved: solved.model })
}

impl Edit {
    fn nodes(&self) -> Vec<&String> {
        match self {
            Self::Move { node, .. } | Self::Swing { node, .. } => vec![node],
            Self::Stretch { .. } => Vec::new(),
            Self::All(edits) => edits.iter().flat_map(Self::nodes).collect(),
        }
    }
}

impl Version {
    fn apply(&mut self, edit: &Edit) -> Result<(), Problem> {
        match edit {
            Edit::All(edits) => edits.iter().try_for_each(|edit| self.apply(edit))?,
            Edit::Move { node, by } => {
                if by.iter().any(|number| !number.is_finite()) {
                    return Err(Problem::Other(format!("'{node}' needs finite numbers to move")));
                }
                let node = self.model.find(node)?;
                self.model.move_rest(node, *by);
                (0..3).for_each(|k| self.moved[node][k] += by[k]);
                for channel in self.model.clips.iter_mut().flat_map(|clip| &mut clip.channels) {
                    if channel.node == node && channel.what == What::At {
                        plain(channel)?;
                        channel.values.iter_mut().enumerate().for_each(|(at, value)| *value += by[at % 3]);
                        channel.changed = true;
                    }
                }
            }
            Edit::Swing { clip, node, times } => {
                if !times.is_finite() {
                    return Err(Problem::Other(format!("'{node}' needs a finite number of times")));
                }
                let (at, clip) = (self.model.find(node)?, self.model.clip(clip)?);
                let rest = self.model.nodes[at].rest.turn;
                let mut turns = self.model.clips[clip].channels.iter_mut().filter(|channel| channel.node == at && channel.what == What::Turn);
                let channel = turns.next().ok_or_else(|| format!("'{node}' does not turn in that clip"))?;
                plain(channel)?;
                for key in channel.values.chunks_exact_mut(4) {
                    let turn: Turn = std::array::from_fn(|k| key[k]);
                    key.copy_from_slice(&between(rest, turn, *times));
                }
                channel.changed = true;
            }
            Edit::Stretch { clip, from, to, seconds } => {
                let whole = self.model.seconds(clip).unwrap_or(0.0);
                if !(0.0 <= *from && from < to && *to <= whole && *seconds > 0.0 && seconds.is_finite()) {
                    return Err(Problem::Other(format!("a part of '{clip}' is between 0 and {whole} s, and needs a length")));
                }
                let new = |time: f64| match time {
                    time if time <= *from => time,
                    time if time >= *to => time - to + from + seconds,
                    time => from + (time - from) * seconds / (to - from),
                };
                let at = self.model.clip(clip)?;
                let Clip { channels, .. } = &mut self.model.clips[at];
                for channel in channels {
                    plain(channel)?;
                    // A key at each end, because the speed changes there.
                    for time in [*from, *to] {
                        let place = channel.times.partition_point(|key| *key < time);
                        let there = channel.times.iter().any(|key| (key - time).abs() < SAME);
                        if place > 0 && place < channel.times.len() && !there {
                            let value = channel.at(time);
                            channel.times.insert(place, time);
                            channel.values.splice(place * channel.width..place * channel.width, value);
                        }
                    }
                    channel.times.iter_mut().for_each(|time| *time = new(*time));
                    channel.changed = true;
                }
                for part in self.motion.clips.iter_mut().filter(|part| part.clip == *clip) {
                    part.carries.iter_mut().flat_map(|carry| &mut carry.keys).for_each(|key| key[0] = new(key[0]));
                    for contact in &mut part.contacts {
                        contact.keys.iter_mut().for_each(|key| key.time = new(key.time));
                        contact.roll.iter_mut().flat_map(|roll| &mut roll.keys).for_each(|key| key[0] = new(key[0]));
                    }
                }
            }
        }
        Ok(())
    }

    /// Writes the turns of the bones that hold something as keys of the clip.
    fn solve(&mut self, name: &str) -> Result<Vec<Missed>, Problem> {
        let Self { model, motion, moved } = self;
        // Nobody moved what these go along with, so they stay as the clip has them.
        let carried: Vec<_> = motion.carried(model, name)?.into_iter().filter(|_| moved.iter().flatten().any(|by| *by != 0.0)).collect();
        let ready = motion.ready(model, name)?;
        let clip = model.clip(name)?;
        let whole = model.seconds(name).unwrap_or(0.0);
        if whole > LONGEST {
            return Err(Problem::Other(format!("the clip '{name}' would last {whole} s, and one with holds can have {LONGEST} s")));
        }
        let mut times: Vec<f64> = (0..=(whole * RATE).round() as usize).map(|frame| (frame as f64 / RATE).min(whole)).collect();
        times.extend(ready.iter().flat_map(|contact| contact.key_times()).chain(carried.iter().flat_map(|carried| carried.key_times())).filter(|time| (0.0..=whole).contains(time)).chain([whole]));
        // Where the handle has a key the hand has one too, or a faster part would pull them apart.
        times.extend(model.clips[clip].channels.iter().flat_map(|channel| &channel.times));
        times.sort_by(f64::total_cmp);
        times.dedup_by(|next, last| *next - *last < SAME);

        // What the file will have new keys for: the turns of the limbs and the places of the bodies.
        let turns = ready.iter().flat_map(|contact| contact.moves()).map(|node| (node, What::Turn));
        let mut wanted: Vec<(usize, What)> = turns.chain(carried.iter().map(|carried| (carried.node, What::At))).collect();
        wanted.sort_unstable_by_key(|(node, what)| (*node, *what == What::Turn));
        wanted.dedup();
        let solve = |time: f64| -> Result<Solved, Problem> {
            let mut pose = model.pose_of(&model.clips[clip].channels, time);
            carried.iter().for_each(|carried| carried.apply(model, &mut pose, time, moved));
            let missing = ready.iter().map(|contact| contact.solve(model, &mut pose, time)).collect::<Result<_, _>>()?;
            Ok((wanted.iter().map(|(node, _)| pose.nodes[*node]).collect(), missing))
        };
        // Halfway between two keys, where a player has each bone on its own way from one to the other.
        let slips = |time: f64, before: &[Place], after: &[Place]| {
            let mut pose = model.pose_of(&model.clips[clip].channels, time);
            for ((node, what), (a, b)) in wanted.iter().zip(before.iter().zip(after)) {
                match what {
                    What::At => pose.nodes[*node].at = std::array::from_fn(|k| (a.at[k] + b.at[k]) / 2.0),
                    _ => pose.nodes[*node].turn = between(a.turn, b.turn, 0.5),
                }
            }
            ready.iter().any(|contact| contact.slip(model, &pose, time).is_some_and(|slip| slip > SLIP))
        };
        // The moments still to come, with the next one at the end.
        let mut ahead = times.iter().rev().map(|time| Ok((*time, solve(*time)?))).collect::<Result<Vec<_>, Problem>>()?;
        let mut solved: Vec<(f64, Solved)> = ahead.pop().into_iter().collect();
        while let (Some((from, (before, short))), Some((to, (after, short_after)))) = (solved.last(), ahead.last()) {
            let middle = (from + to) / 2.0;
            // One that does not get there at a key slips anyway, and is refused below.
            let there = short.iter().chain(short_after).all(|missing| *missing <= CLOSE);
            if there && to - from > SHORTEST && slips(middle, before, after) {
                ahead.push((middle, solve(middle)?));
            } else {
                solved.extend(ahead.pop());
            }
        }

        let times: Vec<f64> = solved.iter().map(|(time, _)| *time).collect();
        let mut keys = vec![Vec::with_capacity(4 * times.len()); wanted.len()];
        let mut worst: Vec<Option<Missed>> = vec![None; ready.len()];
        for (time, (places, short)) in &solved {
            for ((contact, missing), worst) in ready.iter().zip(short).zip(&mut worst) {
                if *missing > worst.as_ref().map_or(CLOSE, |worst| worst.missing) {
                    *worst = Some(Missed { clip: name.into(), contact: contact.contact.name.clone(), time: *time, missing: *missing });
                }
            }
            for (((_, what), place), keys) in wanted.iter().zip(places).zip(&mut keys) {
                if *what == What::At {
                    keys.extend(place.at);
                    continue;
                }
                let mut turn = place.turn;
                // A player goes the short way on its own, but not every one does.
                if keys.last_chunk::<4>().is_some_and(|last| last.iter().zip(turn).map(|(a, b)| a * b).sum::<f64>() < 0.0) {
                    turn = turn.map(|v: f64| -v);
                }
                keys.extend(turn);
            }
        }
        let channels = &mut model.clips[clip].channels;
        for ((node, what), values) in wanted.into_iter().zip(keys) {
            let index = channels.iter().position(|channel| channel.node == node && channel.what == what);
            let width = if what == What::At { 3 } else { 4 };
            let new = Channel { index: index.and_then(|at| channels[at].index), node, what, way: Way::Linear, times: times.clone(), values, width, changed: true };
            match index {
                Some(at) => channels[at] = new,
                None => channels.push(new),
            }
        }
        Ok(worst.into_iter().flatten().collect())
    }
}

/// The new places at a moment, and how far each hand and foot is from what it holds.
type Solved = (Vec<Place>, Vec<f64>);

/// The tangents of a spline would need another calculation for each edit.
fn plain(channel: &Channel) -> Result<(), Problem> {
    match channel.way {
        Way::Spline => Err(Problem::Other("this clip has spline keys, which an edit cannot change yet. Save it with linear keys".into())),
        Way::Step | Way::Linear => Ok(()),
    }
}
