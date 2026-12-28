//! A scene that moves: where each part, copy and camera is at each moment.
//!
//! The scene itself is the first moment, with the meshes. A track says how a node moves from there, so a
//! mesh is stored once, and the screen and the file read the same numbers. A part keeps its track until a
//! script makes the part again.

use super::{CachedPart, Scene, SceneCamera};
use crate::instancing::{mat3_mul, select_canonical_frame, solve_trs_between, SceneExportNode, Trs};
use crate::invariants::MeshInvariants;
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use crate::person::{Deed, People, Things, Verb};
use crate::rig::Motion;
use std::borrow::Cow;
use std::sync::Arc;

/// How often the places are calculated. Between two of them, a node goes straight.
pub const MOMENTS_PER_SECOND: f64 = 30.0;

/// Where every moment takes a node from the first one, in the world. After the last one it waits there.
pub type Track = Arc<[Trs]>;

/// The movement of a scene. It starts again when it ends. The parts and the copies have their own tracks.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Timeline {
    pub seconds: f64,
    /// The cameras at every moment, or nothing when they stand still
    pub cameras: Vec<Vec<SceneCamera>>,
    pub(crate) people: People,
    taken: Things,
}

impl Timeline {
    /// How many moments there are, with the first and the last one. The last one is at the end, which can be
    /// a little less than a whole step after the one before.
    pub fn moments(seconds: f64) -> usize {
        // A length such as 0.1 * 3 is not one more moment.
        (seconds * MOMENTS_PER_SECOND - 1e-6).ceil() as usize + 1
    }

    /// The two moments around a time, and how far it is from the first to the second.
    fn around(&self, seconds: f64) -> (usize, usize, f64) {
        let seconds = seconds.clamp(0.0, self.seconds);
        let last = Self::moments(self.seconds) - 1;
        let before = ((seconds * MOMENTS_PER_SECOND + 1e-9) as usize).min(last);
        let after = (before + 1).min(last);
        let (from, to) = (second(self.seconds, before), second(self.seconds, after));
        (before, after, if to > from { ((seconds - from) / (to - from)).clamp(0.0, 1.0) } else { 0.0 })
    }
}

/// What a track has at a moment.
pub(crate) fn on<T>(track: &[T], moment: usize) -> &T {
    &track[moment.min(track.len() - 1)]
}

pub fn second(length: f64, moment: usize) -> f64 {
    (moment as f64 / MOMENTS_PER_SECOND).min(length)
}

/// The same as a glTF player: straight for the origin of the node and the size, and around one axis for the turn.
fn between(from: &Trs, to: &Trs, part: f64, origin: Vec3) -> Trs {
    if part == 0.0 {
        return *from;
    }
    let mix = |a: [f64; 3], b: [f64; 3]| std::array::from_fn(|i| a[i] + (b[i] - a[i]) * part);
    let mut now = Trs { translation: [0.0; 3], rotation: slerp(from.rotation, to.rotation, part), scale: mix(from.scale, to.scale) };
    let place = Vec3::from_array(mix(from.apply_point(origin).to_array(), to.apply_point(origin).to_array()));
    now.translation = (place - now.apply_point(origin)).to_array();
    now
}

/// The turn at a part of the short way between two, around one axis.
pub(crate) fn slerp(from: [f64; 4], to: [f64; 4], part: f64) -> [f64; 4] {
    let dot: f64 = from.iter().zip(to).map(|(a, b)| a * b).sum();
    let angle = dot.abs().min(1.0).acos();
    let (a, b) = match angle < 1e-6 {
        true => (1.0 - part, part),
        false => (((1.0 - part) * angle).sin() / angle.sin(), (part * angle).sin() / angle.sin()),
    };
    let b = b.copysign(dot);
    let turn: [f64; 4] = std::array::from_fn(|i| a * from[i] + b * to[i]);
    let length = turn.iter().map(|side| side * side).sum::<f64>().sqrt();
    turn.map(|side| side / length)
}

/// First `inner`, and then `outer`. The turn of these can also change the size.
pub(crate) fn after(outer: &Motion, inner: &Motion) -> Motion {
    let shift = Vec3::from_array(inner.shift).mul_mat3(&outer.turn) + Vec3::from_array(outer.shift);
    Motion { turn: mat3_mul(&outer.turn, &inner.turn), shift: shift.to_array() }
}

/// What takes everything back. `None` when it has no size.
pub(crate) fn back(motion: &Motion) -> Option<Motion> {
    let [a, b, c] = motion.turn.map(Vec3::from_array);
    let size = a.dot(b.cross(c));
    if size.abs() < 1e-18 {
        return None;
    }
    let [x, y, z] = [b.cross(c), c.cross(a), a.cross(b)].map(|column| column * (1.0 / size));
    let turn = [[x.x, y.x, z.x], [x.y, y.y, z.y], [x.z, y.z, z.z]];
    let shift = Vec3::from_array(motion.shift).mul_mat3(&turn) * -1.0;
    Some(Motion { turn, shift: shift.to_array() })
}

pub(crate) fn motion_of(trs: &Trs) -> Motion {
    Motion { turn: trs.linear_mat3(), shift: trs.translation }
}

/// Where a node goes, in the space of its parent, when it moves in the world. `None` when it would lean.
pub(crate) fn moved_by(world: &Trs, parent: &Trs, node: &Trs) -> Option<Trs> {
    let parent = motion_of(parent);
    let whole = after(&back(&parent)?, &after(&motion_of(world), &after(&parent, &motion_of(node))));
    Trs::from_mat3_translation(whole.turn, Vec3::from_array(whole.shift))
}

/// A mesh that a script put somewhere: the mesh before that, and how it went from there.
pub type Origin = (Arc<PolyMesh>, Motion);

/// A node of the first moment.
struct Node {
    mesh: Arc<PolyMesh>,
    origin: Origin,
    /// Where the scene has it, with the joint that holds it
    place: Motion,
    /// Empty until it moves
    track: Vec<Trs>,
}

struct Holder {
    name: String,
    /// The part or the list of copies, which the recorder keeps, so nothing else gets this address
    address: usize,
    joint: Option<Motion>,
    nodes: Vec<Node>,
}

/// Why a moment cannot be a movement of the first one.
pub struct Misfit {
    pub node: String,
    pub why: &'static str,
}

/// Compares the scene of each moment with the first one, and writes down how every node moves.
#[derive(Default)]
pub struct Recorder {
    first: Option<Scene>,
    /// The parts and then the sets of copies, in the order of the scene
    holders: Vec<Holder>,
    cameras: Vec<Vec<SceneCamera>>,
    /// The nodes that have another material or another light at another moment
    pub repainted: Vec<String>,
}

impl Recorder {
    /// Takes the scene of the next moment. `origin` says where a mesh came from.
    pub fn take(&mut self, scene: &Scene, origin: &dyn Fn(&Arc<PolyMesh>) -> Origin) -> Result<(), Misfit> {
        let pose = scene.pose();
        let moment = self.cameras.len();
        self.cameras.push(scene.meta.cameras.clone());
        let first = self.first.get_or_insert_with(|| scene.clone());
        for light in &scene.meta.lights {
            if !first.meta.lights.contains(light) {
                add_once(&mut self.repainted, &light.name);
            }
        }
        let misfit = |node: &str, why| Err(Misfit { node: node.to_string(), why });
        let is_there = |first: &Holder| scene.parts.contains_key(&first.name) || scene.instances.contains_key(&first.name);
        if let Some(gone) = self.holders.iter().find(|first| !is_there(first)) {
            return misfit(&gone.name, COMES_AND_GOES);
        }
        let parts = scene.parts.iter().map(|(name, part)| (name, Arc::as_ptr(part) as usize, Some(&part.mesh), &[][..]));
        let sets = scene.instances.iter().map(|(name, copies)| (name, Arc::as_ptr(copies) as usize, None, copies.as_slice()));
        for (at, (name, address, part, copies)) in parts.chain(sets).enumerate() {
            let joint = pose.of(name);
            if moment > 0 {
                match self.holders.get(at) {
                    // Thousands of copies that stand still cost nothing.
                    Some(first) if first.name == *name && first.joint == joint && first.address == address => continue,
                    Some(first) if first.name == *name => {}
                    _ => return misfit(name, COMES_AND_GOES),
                }
            }
            let node = |mesh: &Arc<PolyMesh>, place: Motion| {
                let place = joint.map_or(place, |joint| after(&joint, &place));
                Node { mesh: Arc::clone(mesh), origin: origin(mesh), place, track: Vec::new() }
            };
            let mut nodes: Vec<Node> = copies.iter().map(|copy| node(&copy.mesh, motion_of(&copy.trs))).collect();
            nodes.extend(part.map(|mesh| node(mesh, Motion::REST)));
            if moment == 0 {
                self.holders.push(Holder { name: name.clone(), address, joint, nodes });
                continue;
            }
            let first = &mut self.holders[at].nodes;
            if first.len() != nodes.len() {
                return misfit(name, "has another number of copies");
            }
            for (at, (first, now)) in first.iter_mut().zip(&nodes).enumerate() {
                let name = copies.get(at).map_or(name, |copy| &copy.name);
                match step(name, first, now, &mut self.repainted) {
                    Ok(None) => {}
                    Ok(Some(step)) => {
                        first.track.resize(moment, Trs::IDENTITY);
                        first.track.push(step);
                    }
                    Err(why) => return misfit(name, why),
                }
            }
        }
        Ok(())
    }
}

const COMES_AND_GOES: &str = "is in the scene only for a part of the time";

fn add_once(names: &mut Vec<String>, name: &str) {
    if !names.iter().any(|known| known == name) {
        names.push(name.to_string());
    }
}

/// The places of a node that moves. `None` when it always stands where it began.
fn track_of(node: Option<Node>, moments: usize) -> Option<Track> {
    let mut track = node?.track;
    if track.iter().all(Trs::is_identity) {
        return None;
    }
    track.resize(moments, Trs::IDENTITY);
    let mut before = track[0].rotation;
    for now in &mut track {
        // The same turn has two quaternions, and a player goes straight from one to the next.
        if before.iter().zip(now.rotation).map(|(a, b)| a * b).sum::<f64>() < 0.0 {
            now.rotation = now.rotation.map(|side| -side);
        }
        before = now.rotation;
    }
    Some(track.into())
}

/// How a node moves from the first moment to this one. `None` when it is where it was.
fn step(name: &str, first: &Node, now: &Node, repainted: &mut Vec<String>) -> Result<Option<Trs>, &'static str> {
    const NO_SIZE: &str = "gets no size, leans or turns inside out";
    let mesh = if Arc::ptr_eq(&first.origin.0, &now.origin.0) {
        if first.origin.1 == now.origin.1 && first.place == now.place {
            return Ok(None);
        }
        after(&now.origin.1, &back(&first.origin.1).ok_or(NO_SIZE)?)
    } else {
        if first.mesh.materials != now.mesh.materials {
            add_once(repainted, name);
        }
        let (trs, _) = solve_trs_between(&first.mesh, select_canonical_frame(&first.mesh), &now.mesh).ok_or("changes its shape")?;
        motion_of(&trs)
    };
    let whole = after(&now.place, &after(&mesh, &back(&first.place).ok_or(NO_SIZE)?));
    Trs::from_mat3_translation(whole.turn, Vec3::from_array(whole.shift)).map(Some).ok_or(NO_SIZE)
}

impl Scene {
    pub fn timeline(&self) -> Option<&Timeline> {
        self.meta.timeline.as_deref()
    }

    /// Every part and copy with its track, when it moves.
    pub fn nodes_in_time(&self) -> impl Iterator<Item = (SceneExportNode<'_>, Option<&Track>)> {
        let copies = self.instances.values().flat_map(|copies| copies.iter()).map(|copy| copy.track.as_ref());
        self.placed_nodes().zip(self.parts.values().map(|part| part.track.as_ref()).chain(copies))
    }

    /// What moves, for a player. Each node has the point of its mesh that goes straight between two moments, and
    /// then ten numbers for every moment: a shift, a turn as a quaternion and a size, from the first moment.
    pub fn motion_numbers(&self) -> Option<(f64, Vec<&str>, Vec<f32>)> {
        let seconds = self.timeline()?.seconds;
        let settings = self.settings_of_file();
        let (mut names, mut numbers) = (Vec::new(), Vec::new());
        for (at, (node, track)) in self.nodes_in_time().enumerate() {
            let Some(track) = track else { continue };
            names.push(node.name);
            let is_part = at < self.parts.len();
            let origin = if is_part { crate::export_opts::effective_pivot(node.mesh, &settings) } else { Vec3::ZERO };
            let mut add = |some: &[f64]| numbers.extend(some.iter().map(|number| *number as f32));
            add(&origin.to_array());
            for moment in 0..Timeline::moments(seconds) {
                let now = on(track, moment);
                add(&now.translation);
                add(&now.rotation);
                add(&now.scale);
            }
        }
        Some((seconds, names, numbers))
    }

    /// Gives the scene the movement of the script that just ran. What an earlier script moves still moves,
    /// when this one did not make it again. `before` is the scene that the script started from.
    pub fn set_motion(&mut self, before: &Self, seconds: f64, new: Recorder) {
        let moments = new.cameras.len();
        let mut holders = new.holders.into_iter();
        let mut nodes_of = |name: &str| holders.next().filter(|holder| holder.name == name).map_or(Vec::new(), |holder| holder.nodes).into_iter();
        let now = self.clone();
        let (was, is) = (before.pose(), now.pose());
        for (name, part) in &mut self.parts {
            let track = track_of(nodes_of(name).next(), moments);
            // An earlier track counts from where the joint had the part.
            if track.is_some() || part.track.is_some() && was.of(name) != is.of(name) {
                Arc::make_mut(part).track = track;
            }
        }
        for (name, copies) in &mut self.instances {
            let tracks: Vec<_> = nodes_of(name).map(|node| track_of(Some(node), moments)).collect();
            let is_lost = was.of(name) != is.of(name) && copies.iter().any(|copy| copy.track.is_some());
            if is_lost || tracks.iter().any(Option::is_some) {
                let mut tracks = tracks.into_iter();
                Arc::make_mut(copies).iter_mut().for_each(|copy| copy.track = tracks.next().flatten());
            }
        }
        let mut timeline = Timeline { seconds, cameras: new.cameras, people: People::new(), taken: Things::new() };
        if timeline.cameras.iter().all(|cameras| *cameras == timeline.cameras[0]) {
            timeline.cameras.clear();
        }
        if let Some(old) = before.timeline() {
            timeline.taken.clone_from(&old.taken);
            timeline.seconds = seconds.max(old.seconds);
            if timeline.cameras.is_empty() && before.meta.cameras == self.meta.cameras {
                timeline.cameras.clone_from(&old.cameras);
            }
        }
        let moves = !timeline.cameras.is_empty() || self.nodes_in_time().any(|(_, track)| track.is_some());
        self.meta.timeline = moves.then(|| Arc::new(timeline));
    }

    /// Whether someone in it does something.
    pub fn has_people(&self) -> bool {
        self.timeline().is_some_and(|timeline| !timeline.people.is_empty())
    }

    pub(crate) fn set_people(&mut self, people: People) {
        if people.is_empty() && self.timeline().is_none_or(|timeline| timeline.people.is_empty() && timeline.taken.is_empty()) {
            return;
        }
        let mut timeline = self.timeline().cloned().unwrap_or_default();
        let longest = people.iter().map(|(_, skin)| skin.moments() - 1).max().unwrap_or(0);
        timeline.seconds = timeline.seconds.max(longest as f64 / MOMENTS_PER_SECOND);
        timeline.people = people;
        timeline.taken.clear();
        let moves = !timeline.people.is_empty() || !timeline.cameras.is_empty() || self.nodes_in_time().any(|(_, track)| track.is_some());
        self.meta.timeline = moves.then(|| Arc::new(timeline));
    }

    /// Takes away the tracks that people gave to the things in their hands.
    pub(crate) fn let_go(&mut self) {
        let taken = self.timeline().map(|timeline| timeline.taken.clone()).unwrap_or_default();
        for (name, track) in taken {
            if let Some(part) = self.parts.get_mut(&name).filter(|part| part.track.as_ref().is_some_and(|own| Arc::ptr_eq(own, &track))) {
                Arc::make_mut(part).track = None;
            }
        }
    }

    /// Gives the things that people take their tracks.
    pub(crate) fn set_taken(&mut self, taken: Things) {
        for (name, track) in &taken {
            if let Some(part) = self.parts.get_mut(name) {
                Arc::make_mut(part).track = Some(Arc::clone(track));
            }
        }
        if let Some(timeline) = self.meta.timeline.as_mut().filter(|_| !taken.is_empty()) {
            Arc::make_mut(timeline).taken = taken;
        }
    }

    pub(crate) fn is_on_a_joint(&self, part: &str) -> bool {
        self.pose().of(part).is_some()
    }

    /// The same scene with everybody as they are at a time.
    fn with_people_at(&self, timeline: &Timeline, seconds: f64) -> Cow<'_, Self> {
        if timeline.people.is_empty() {
            return Cow::Borrowed(self);
        }
        let mut scene = self.clone();
        let now = |mesh: &PolyMesh| timeline.person(mesh).map(|(skin, place)| skin.mesh_at(mesh, &place, Some(seconds)));
        for part in scene.parts.values_mut() {
            let Some(mesh) = now(&part.mesh) else { continue };
            let inv = MeshInvariants::compute(&mesh);
            let bent = CachedPart::new(Arc::new(mesh), inv, part.certs, None, None);
            *part = Arc::new(CachedPart { track: part.track.clone(), ..bent });
        }
        for copy in scene.instances.values_mut().flat_map(Arc::make_mut) {
            if let Some(mesh) = now(&copy.mesh) {
                copy.mesh = Arc::new(mesh);
            }
        }
        Cow::Owned(scene)
    }

    /// What the answer to a script says about the movement.
    pub fn motion_text(&self) -> Option<String> {
        const SHOWN: usize = 6;
        let timeline = self.timeline()?;
        let (mut count, mut names, mut reaches, mut farthest) = (0, String::new(), String::new(), (0.0, ""));
        for (node, track) in self.nodes_in_time() {
            let person = timeline.person(node.mesh);
            if track.is_none() && person.is_none() {
                continue;
            }
            count += 1;
            if count <= SHOWN {
                names += if count > 1 { ", " } else { "" };
                names += node.name;
                if let Some(deeds) = person.and_then(|(skin, _)| words_of(&skin.deeds)) {
                    reaches += &format!("; {} {deeds}", node.name);
                }
            }
            let Some(track) = track else { continue };
            let bounds = node.mesh.aabb();
            let last = on(track, usize::MAX);
            for point in [bounds.min, bounds.max, (bounds.min + bounds.max) * 0.5] {
                let point = node.trs.apply_point(point);
                let far = (last.apply_point(point) - point).len();
                if far > 1e-3 * bounds.size().len() && far > farthest.0 {
                    farthest = (far, node.name);
                }
            }
        }
        let mut text = format!("motion: {} s", short(timeline.seconds));
        if count > 0 {
            let (moves, more) = (if count == 1 { "part moves" } else { "parts move" }, if count > SHOWN { ", ..." } else { "" });
            text += &format!(", {count} {moves} ({names}{more})");
        }
        if !timeline.cameras.is_empty() {
            text += ", the camera moves";
        }
        text += &reaches;
        if farthest.0 > 0.0 {
            text += &format!("; at the end {} jumps {} back to its start", farthest.1, short(farthest.0));
        }
        Some(text)
    }

    /// The scene as it is seen at a time, with every joint and every movement in the meshes.
    pub fn at(&self, seconds: f64) -> Cow<'_, Self> {
        let Some(timeline) = self.timeline() else { return self.posed() };
        let mut scene = match self.with_people_at(timeline, seconds) {
            Cow::Borrowed(scene) => scene.posed(),
            Cow::Owned(scene) => Cow::Owned(scene.posed().into_owned()),
        };
        let (before, after, part) = timeline.around(seconds);
        let now = |track: Track, origin: Vec3| between(on(&track, before), on(&track, after), part, origin);
        let settings = self.settings_of_file();
        let moved = scene.to_mut();
        for part in moved.parts.values_mut() {
            let Some(track) = part.track.clone() else { continue };
            let mesh = now(track, crate::export_opts::effective_pivot(&part.mesh, &settings)).transform_mesh(&part.mesh);
            let inv = MeshInvariants::compute(&mesh);
            *part = Arc::new(CachedPart::new(Arc::new(mesh), inv, part.certs, None, None));
        }
        for copy in moved.instances.values_mut().flat_map(Arc::make_mut) {
            let Some(track) = copy.track.take() else { continue };
            copy.trs = now(track, Vec3::from_array(copy.trs.translation)).compose(&copy.trs).unwrap_or(copy.trs);
        }
        if !timeline.cameras.is_empty() {
            let (from, to) = (on(&timeline.cameras, before), on(&timeline.cameras, after));
            let mix = |a: Vec3, b: Vec3| a + (b - a) * part;
            for (camera, (from, to)) in moved.meta.cameras.iter_mut().zip(from.iter().zip(to)) {
                (camera.eye, camera.target, camera.up) = (mix(from.eye, to.eye), mix(from.target, to.target), mix(from.up, to.up));
            }
        }
        moved.meta.timeline = None;
        scene
    }
}

/// What the hands of someone do, as in "reaches with the left hand, then takes cup with the right hand".
fn words_of(deeds: &[Deed]) -> Option<String> {
    let mut words: Vec<String> = Vec::new();
    let mut before = None;
    for deed in deeds.iter().filter(|deed| deed.verb == Verb::Reach || deed.far == 0.0) {
        let (hand, thing) = (&deed.hand, deed.thing.as_deref().unwrap_or_default());
        words.push(match deed.verb {
            Verb::Reach if before == Some(Verb::Reach) => format!("the {hand}"),
            Verb::Reach => format!("reaches with the {hand}"),
            Verb::Take => format!("takes {thing} with the {hand}"),
            Verb::Put if before == Some(Verb::Take) => "puts it down".to_string(),
            Verb::Put => format!("puts {thing} down"),
        });
        before = Some(deed.verb);
    }
    (!words.is_empty()).then(|| words.join(", then "))
}

fn short(number: f64) -> String {
    let digits = if number >= 100.0 { 0 } else { 2 };
    let text = format!("{number:.digits$}");
    match text.contains('.') {
        true => text.trim_end_matches('0').trim_end_matches('.').to_string(),
        false => text,
    }
}
