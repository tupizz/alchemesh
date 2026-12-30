//! A file that moves: `load("fig.glb", clip="Walk")`.
//!
//! The part has the shape of the first moment, so whatever measures or draws a scene needs to know nothing of
//! this. Beside it the scene keeps the file as it came, and what a point of the part follows. A player gets the
//! matrices of the bones, and a `.glb` gets the skeleton, the weights and the clips of the file itself.
//!
//! The part keeps the name of the file and of the clip in its intents. Where it went is read from its points, as
//! for a person, so every step that keeps the shape keeps the movement.

use crate::import::{node_local_matrix, trs_matrix};
use crate::instancing::Trs;
use crate::math::Vec3;
use crate::mesh::{FileBytes, Material, PolyMesh, CLIP, CUT};
use crate::op_cache::OpKeyBuilder;
use crate::rig::Motion;
use crate::scene::{after, back, slerp, Timeline};
use crate::sorting::SharedSort as _;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;

/// How long a scene can be, in seconds.
pub const LONGEST: f64 = 120.0;
/// A player goes straight from one place of a bone to the next, so there are at least this many in a second.
const PLACES_PER_SECOND: f64 = 60.0;
/// Two moments that are closer than this are one.
const NEAR: f64 = 1e-6;
/// The bones that a point follows, and how much of the whole is one, for a player.
const MOST: usize = 4;
pub(crate) const WHOLE: f64 = 65535.0;

type Matrix = [[f64; 4]; 4];

pub(crate) fn index(value: &Value) -> Option<usize> {
    value.as_u64().and_then(|number| usize::try_from(number).ok())
}

pub(crate) fn list<'a>(of: &'a Value, name: &str) -> &'a [Value] {
    of[name].as_array().map_or(&[], Vec::as_slice)
}

/// The text of a `.glb` and its numbers.
pub(crate) fn chunks(file: &[u8]) -> Option<(Value, &[u8])> {
    let word = |at: usize| Some(u32::from_le_bytes(file.get(at..at + 4)?.try_into().ok()?) as usize);
    let end = word(12)?.checked_add(20)?;
    let root = serde_json::from_slice(file.get(20..end)?).ok()?;
    Some((root, file.get(end + 8..)?.get(..word(end)?)?))
}

/// The rows of numbers of an accessor, one after the other, as the format says that they are read.
fn numbers(root: &Value, bin: &[u8], accessor: &Value, width: usize) -> Option<Vec<f64>> {
    let accessor = root["accessors"].get(index(accessor)?)?;
    let count = index(&accessor["count"]).filter(|count| *count <= crate::import::max_import_faces().saturating_mul(3))?;
    let wide = match accessor["type"].as_str()? { "SCALAR" => 1, "VEC3" => 3, "VEC4" => 4, "MAT4" => 16, _ => 0 };
    if wide != width {
        return None;
    }
    let is_share = accessor["normalized"] == true;
    let read = |of: &Value, count: usize, width: usize| -> Option<Vec<f64>> {
        let view = root["bufferViews"].get(index(&of["bufferView"])?)?;
        let start = index(&view["byteOffset"]).unwrap_or(0).checked_add(index(&of["byteOffset"]).unwrap_or(0))?;
        let kind = index(&of["componentType"])?;
        let size = match kind { 5120 | 5121 => 1, 5122 | 5123 => 2, 5125 | 5126 => 4, _ => return None };
        let stride = index(&view["byteStride"]).unwrap_or(size * width);
        let mut all = Vec::with_capacity(count * width);
        for row in 0..count {
            let raw = bin.get(row.checked_mul(stride)?.checked_add(start)?..)?.get(..size * width)?;
            for raw in raw.chunks_exact(size) {
                let (number, whole) = match (kind, raw) {
                    (5120, [a]) => (f64::from(*a as i8), 127.0),
                    (5122, [a, b]) => (f64::from(i16::from_le_bytes([*a, *b])), 32767.0),
                    (_, [a]) => (f64::from(*a), 255.0),
                    (_, [a, b]) => (f64::from(u16::from_le_bytes([*a, *b])), 65535.0),
                    (5125, [a, b, c, d]) => (f64::from(u32::from_le_bytes([*a, *b, *c, *d])), 1.0),
                    (_, [a, b, c, d]) => (f64::from(f32::from_le_bytes([*a, *b, *c, *d])), 1.0),
                    _ => return None,
                };
                all.push(if is_share { (number / whole).max(-1.0) } else { number });
            }
        }
        all.iter().all(|number| number.is_finite()).then_some(all)
    };
    let mut all = if accessor["bufferView"].is_null() { vec![0.0; count * width] } else { read(accessor, count, width)? };
    if let some @ Value::Object(_) = &accessor["sparse"] {
        let changes = index(&some["count"]).filter(|changes| *changes <= count)?;
        let mut values = some["values"].clone();
        values["componentType"] = accessor["componentType"].clone();
        for (at, row) in read(&some["indices"], changes, 1)?.iter().zip(read(&values, changes, width)?.chunks_exact(width)) {
            all.get_mut(*at as usize * width..)?.get_mut(..width)?.copy_from_slice(row);
        }
    }
    Some(all)
}

fn motion_of(matrix: &Matrix) -> Motion {
    Motion { turn: std::array::from_fn(|row| std::array::from_fn(|column| matrix[row][column])), shift: std::array::from_fn(|row| matrix[row][3]) }
}

/// Where a motion takes a point.
fn to(motion: &Motion, point: Vec3) -> Vec3 {
    point.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift)
}

struct Node {
    parent: Option<usize>,
    still: Motion,
    /// Its shift, turn and size, for a clip that changes some of them
    parts: ([f64; 3], [f64; 4], [f64; 3]),
}

#[derive(Clone, Copy, PartialEq)]
enum What {
    Shift,
    Turn,
    Size,
    Shapes,
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Way {
    Jumps,
    Straight,
    Spline,
}

/// What a clip does to one side of a node.
pub(crate) struct Channel {
    pub node: usize,
    what: What,
    pub way: Way,
    pub width: usize,
    times: Vec<f64>,
    values: Vec<f64>,
}

impl Channel {
    /// What the format calls that side.
    pub fn path(&self) -> &'static str {
        match self.what { What::Shift => "translation", What::Turn => "rotation", What::Size => "scale", What::Shapes => "weights" }
    }

    /// The numbers at a second, as every player of the format calculates them.
    pub fn at(&self, second: f64) -> Vec<f64> {
        let Self { times, values, width, way, .. } = self;
        let key = |at: usize, part: usize| {
            let row = if *way == Way::Spline { 3 * at + part } else { at };
            &values[row * width..][..*width]
        };
        let next = times.partition_point(|time| *time <= second);
        let mut now = if next == 0 || next == times.len() || *way == Way::Jumps {
            key(next.saturating_sub(1), 1).to_vec()
        } else {
            let (from, span) = (next - 1, times[next] - times[next - 1]);
            let part = (second - times[from]) / span;
            match way {
                Way::Spline => {
                    let (two, three) = (part * part, part * part * part);
                    let shares = [2.0 * three - 3.0 * two + 1.0, span * (three - 2.0 * two + part), 3.0 * two - 2.0 * three, span * (three - two)];
                    let sides = [key(from, 1), key(from, 2), key(next, 1), key(next, 0)];
                    (0..*width).map(|k| shares.iter().zip(sides).map(|(share, side)| share * side[k]).sum()).collect()
                }
                _ if self.what == What::Turn => slerp(four(key(from, 1)), four(key(next, 1)), part).to_vec(),
                _ => key(from, 1).iter().zip(key(next, 1)).map(|(a, b)| a + (b - a) * part).collect(),
            }
        };
        if self.what == What::Turn {
            let long = now.iter().map(|side| side * side).sum::<f64>().sqrt().max(1e-12);
            now.iter_mut().for_each(|side| *side /= long);
        }
        now
    }

    /// The seconds that a player needs to go straight between them, up to the end of the clip.
    fn seconds(&self, length: f64, step: f64) -> Vec<f64> {
        let mut all: Vec<f64> = self.times.iter().copied().filter(|time| *time > 0.0 && *time < length).collect();
        if self.way == Way::Spline {
            all.extend((1..(length / step) as usize + 1).map(|at| at as f64 * step).filter(|time| *time < length));
        }
        all.sort_shared_by(f64::total_cmp);
        all.dedup_by(|next, known| *next - *known < NEAR);
        all
    }

    /// The same clip again and again until a second, as keys to go straight between or to jump at.
    pub fn repeated(&self, length: f64, seconds: f64) -> (Vec<f64>, Vec<f64>) {
        /// The last key of a round comes this much before the first one of the next.
        const BEFORE: f64 = 5e-4;
        let own = self.seconds(length, 1.0 / PLACES_PER_SECOND);
        let (mut times, mut values) = (Vec::new(), Vec::new());
        let mut start = 0.0;
        while start < seconds - NEAR {
            let left = seconds - start;
            let mut round = vec![0.0];
            round.extend(own.iter().copied().filter(|time| *time < left - NEAR && *time < length - 2.0 * BEFORE));
            round.push(if left <= length + NEAR { left.min(length) } else { length - BEFORE });
            for time in round {
                times.push(start + time);
                values.extend(self.at(time));
            }
            start += length;
        }
        (times, values)
    }
}

fn four(numbers: &[f64]) -> [f64; 4] {
    std::array::from_fn(|side| numbers[side])
}

/// What moves a point: a node, from where the point is in the space of its mesh.
struct Bone {
    node: usize,
    back: Motion,
}

/// The shapes of a mesh, which come together with some of each.
struct Face {
    node: usize,
    first: usize,
    amounts: Vec<f64>,
}

/// A piece of the file that has one material, and the faces of the part that came from it.
pub(crate) struct Piece {
    pub mesh: usize,
    pub primitive: usize,
    pub faces: std::ops::Range<usize>,
    pub look: Option<Material>,
    pub is_painted: bool,
}

/// What the points of a piece follow, and a name for each that two points share when they are the same everywhere.
pub(crate) struct Bound {
    pub names: Vec<(i64, i64, i64)>,
    /// Whether the piece is inside out at the first moment
    pub is_mirrored: bool,
    follows: Vec<[u16; 2 * MOST]>,
    shapes: Vec<Vec<f64>>,
    first_shape: usize,
}

/// A file and one of its clips.
#[derive(Default)]
pub(crate) struct Recording {
    /// What the intent of its parts says
    pub asked: String,
    pub file: FileBytes,
    /// Whether its Y goes up, and not its Z
    pub is_yup: bool,
    pub clips: Vec<String>,
    pub clip: usize,
    /// How long the clip takes
    pub seconds: f64,
    nodes: Vec<Node>,
    /// Parents before children
    order: Vec<usize>,
    channels: Vec<Channel>,
    bones: Vec<Bone>,
    faces: Vec<Face>,
    /// Each point in the space of its mesh
    points: Vec<Vec3>,
    pub follows: Vec<[u16; 2 * MOST]>,
    /// For each shape, the points that it moves
    pub shapes: Vec<Vec<(u32, Vec3)>>,
    pub pieces: Vec<Piece>,
    /// Every point at the first moment, in the space of the file, and four of them that are far apart
    first: Vec<Vec3>,
    corners: [usize; 4],
}

impl PartialEq for Recording {
    fn eq(&self, other: &Self) -> bool {
        self.asked == other.asked
    }
}

impl std::fmt::Debug for Recording {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.asked)
    }
}

/// What a script calls the clips of a file: their names, `clip 2` for the third one when it has none, and
/// `Walk (2)` for the second `Walk`.
pub(crate) fn names_of(root: &Value) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for (at, clip) in list(root, "animations").iter().enumerate() {
        // A text of a script has no way to write these.
        let own: String = clip["name"].as_str().unwrap_or_default().chars().filter(|c| !c.is_control()).map(|c| if c == '"' { '\'' } else { c }).collect();
        let own = if own.trim().is_empty() { format!("clip {at}") } else { own };
        let mut name = own.clone();
        let mut next = 2;
        while names.contains(&name) {
            name = format!("{own} ({next})");
            next += 1;
        }
        names.push(name);
    }
    names
}

pub(crate) fn quoted(names: &[String]) -> String {
    names.iter().map(|name| format!("\"{name}\"")).collect::<Vec<_>>().join(", ")
}

const UNREADABLE: &str = "its movement has numbers that nobody can read";

impl Recording {
    /// Opens a `.glb` at a clip. The points come with [`Self::bind`].
    pub fn open(file: &FileBytes, clip: &str) -> Result<Self, String> {
        let (root, bin) = chunks(file).ok_or("it is not a .glb of glTF 2.0")?;
        let clips = names_of(&root);
        if clips.is_empty() {
            return Err("it has no clips. Take clip= out".to_string());
        }
        let at = clips.iter().position(|name| name == clip).ok_or_else(|| format!("it has no clip \"{clip}\". It has {}", quoted(&clips)))?;
        let mut all = Self { file: Arc::clone(file), clips, clip: at, ..Self::default() };
        all.read_nodes(&root).ok_or("its nodes hang from each other in a circle")?;
        all.read_clip(&root, bin).ok_or(UNREADABLE)?;
        if all.seconds > LONGEST {
            return Err(format!("\"{clip}\" takes {:.0} s, and a motion takes at most {LONGEST}", all.seconds));
        }
        Ok(all)
    }

    fn read_nodes(&mut self, root: &Value) -> Option<()> {
        fn three<const N: usize>(node: &Value, name: &str, usual: [f64; N]) -> [f64; N] {
            std::array::from_fn(|side| node[name][side].as_f64().unwrap_or(usual[side]))
        }
        let nodes = list(root, "nodes");
        self.nodes = nodes.iter().map(|node| Node {
            parent: None,
            still: motion_of(&node_local_matrix(node)),
            parts: (three(node, "translation", [0.0; 3]), three(node, "rotation", [0.0, 0.0, 0.0, 1.0]), three(node, "scale", [1.0; 3])),
        }).collect();
        for (parent, node) in nodes.iter().enumerate() {
            for child in list(node, "children") {
                self.nodes.get_mut(index(child)?)?.parent = Some(parent);
            }
        }
        self.order = (0..nodes.len()).filter(|node| self.nodes[*node].parent.is_none()).collect();
        let mut next = 0;
        while let Some(parent) = self.order.get(next).copied() {
            self.order.extend(list(&nodes[parent], "children").iter().filter_map(index).filter(|child| self.nodes[*child].parent == Some(parent)));
            next += 1;
            // A child that is there twice, or a circle.
            if self.order.len() > nodes.len() {
                return None;
            }
        }
        (self.order.len() == nodes.len()).then_some(())
    }

    fn read_clip(&mut self, root: &Value, bin: &[u8]) -> Option<()> {
        let clip = &root["animations"][self.clip];
        for channel in list(clip, "channels") {
            let target = &channel["target"];
            let (what, width) = match target["path"].as_str() {
                Some("translation") => (What::Shift, 3),
                Some("rotation") => (What::Turn, 4),
                Some("scale") => (What::Size, 3),
                Some("weights") => (What::Shapes, 1),
                _ => continue,
            };
            let Some(node) = index(&target["node"]) else { continue };
            let sampler = clip["samplers"].get(index(&channel["sampler"])?)?;
            let way = match sampler["interpolation"].as_str() { Some("STEP") => Way::Jumps, Some("CUBICSPLINE") => Way::Spline, _ => Way::Straight };
            let times = numbers(root, bin, &sampler["input"], 1)?;
            let values = numbers(root, bin, &sampler["output"], width)?;
            let each = times.len() * if way == Way::Spline { 3 } else { 1 };
            let width = if what == What::Shapes { values.len().checked_div(each)? } else { width };
            if node >= self.nodes.len() || times.is_empty() || width == 0 || values.len() != each * width || times.windows(2).any(|two| two[0] >= two[1]) {
                return None;
            }
            self.seconds = self.seconds.max(times[times.len() - 1]);
            self.channels.push(Channel { node, what, way, width, times, values });
        }
        Some(())
    }

    /// The clip as its channels, in the order of the file, with the number of each node.
    pub fn channels(&self) -> &[Channel] {
        &self.channels
    }

    /// Whether a jump is among what the clip does.
    fn jumps(&self) -> Vec<f64> {
        let mut all: Vec<f64> = self.channels.iter().filter(|channel| channel.way == Way::Jumps).flat_map(|channel| channel.times.iter().copied().filter(|time| *time > 0.0)).collect();
        all.sort_shared_by(f64::total_cmp);
        all.dedup_by(|next, known| *next - *known < NEAR);
        all
    }

    /// Where every bone is at a second, and how much there is of each shape.
    fn pose(&self, second: f64) -> (Vec<Motion>, Vec<f64>) {
        let mut parts: Vec<_> = self.nodes.iter().map(|node| (node.parts, false)).collect();
        let mut amounts: Vec<f64> = self.faces.iter().flat_map(|face| face.amounts.iter().copied()).collect();
        for channel in &self.channels {
            let now = channel.at(second);
            let ((shift, turn, size), is_moved) = &mut parts[channel.node];
            match channel.what {
                What::Shift => shift.copy_from_slice(&now),
                What::Turn => turn.copy_from_slice(&now),
                What::Size => size.copy_from_slice(&now),
                What::Shapes => {
                    for face in self.faces.iter().filter(|face| face.node == channel.node) {
                        amounts[face.first..][..face.amounts.len()].iter_mut().zip(&now).for_each(|(amount, now)| *amount = *now);
                    }
                    continue;
                }
            }
            *is_moved = true;
        }
        let mut places = vec![Motion::REST; self.nodes.len()];
        for node in &self.order {
            let ((shift, turn, size), is_moved) = parts[*node];
            let own = if is_moved { motion_of(&trs_matrix(shift, turn, size)) } else { self.nodes[*node].still };
            places[*node] = self.nodes[*node].parent.map_or(own, |parent| after(&places[parent], &own));
        }
        (self.bones.iter().map(|bone| after(&places[bone.node], &bone.back)).collect(), amounts)
    }

    fn bone(&mut self, node: usize, back: Motion) -> Option<u16> {
        let at = self.bones.iter().position(|bone| bone.node == node && bone.back == back).unwrap_or(self.bones.len());
        if at == self.bones.len() {
            self.bones.push(Bone { node, back });
        }
        u16::try_from(at).ok()
    }

    /// Finds what the points of a piece follow. `inner` is where a copy is in its node.
    pub fn bind(&mut self, root: &Value, bin: &[u8], node: usize, inner: Option<&Matrix>, piece: &Value, points: &mut [Vec3]) -> Result<Bound, String> {
        self.try_bind(root, bin, node, inner, piece, points).ok_or_else(|| UNREADABLE.to_string())
    }

    fn try_bind(&mut self, root: &Value, bin: &[u8], node: usize, inner: Option<&Matrix>, piece: &Value, points: &mut [Vec3]) -> Option<Bound> {
        let count = points.len();
        if let Some(inner) = inner {
            let inner = motion_of(inner);
            points.iter_mut().for_each(|point| *point = to(&inner, *point));
        }
        let mut follows = Vec::with_capacity(count);
        if let Some(skin) = index(&root["nodes"][node]["skin"]) {
            let skin = root["skins"].get(skin)?;
            let backs = match &skin["inverseBindMatrices"] {
                Value::Null => None,
                accessor => Some(numbers(root, bin, accessor, 16)?),
            };
            let mut bones = Vec::new();
            for (at, joint) in list(skin, "joints").iter().enumerate() {
                let back = match &backs {
                    Some(all) => {
                        let all = all.get(16 * at..)?.get(..16)?;
                        Motion { turn: std::array::from_fn(|row| std::array::from_fn(|column| all[4 * column + row])), shift: std::array::from_fn(|row| all[12 + row]) }
                    }
                    None => Motion::REST,
                };
                let joint = index(joint).filter(|joint| *joint < self.nodes.len())?;
                bones.push(self.bone(joint, back)?);
            }
            let sets: Vec<[Vec<f64>; 2]> = (0..).map_while(|set| {
                let read = |name: &str| numbers(root, bin, &piece["attributes"][format!("{name}_{set}")], 4);
                Some([read("JOINTS")?, read("WEIGHTS")?])
            }).collect();
            if sets.is_empty() || sets.iter().flatten().any(|all| all.len() != 4 * count) {
                return None;
            }
            for point in 0..count {
                let mut all: Vec<(u16, f64)> = Vec::with_capacity(4 * sets.len());
                for [joints, shares] in &sets {
                    for side in 4 * point..4 * point + 4 {
                        if shares[side] > 0.0 {
                            all.push((*bones.get(joints[side] as usize)?, shares[side]));
                        }
                    }
                }
                all.sort_shared_by(|a, b| b.1.total_cmp(&a.1));
                all.truncate(MOST);
                if all.is_empty() {
                    all.push((*bones.first()?, 1.0));
                }
                let sum: f64 = all.iter().map(|(_, share)| share).sum();
                let mut own = [0; 2 * MOST];
                let mut left = WHOLE;
                for (side, (bone, share)) in all.iter().enumerate().rev() {
                    // The largest one comes last and takes what the others leave.
                    let share = if side == 0 { left } else { (WHOLE * share / sum).round() };
                    left -= share;
                    (own[side], own[MOST + side]) = (*bone, share as u16);
                }
                follows.push(own);
            }
        } else {
            let own = [self.bone(node, Motion::REST)?, 0, 0, 0, u16::MAX, 0, 0, 0];
            follows.resize(count, own);
        }

        let targets = list(piece, "targets");
        let first_shape = match self.faces.iter().find(|face| face.node == node) {
            Some(face) => face.first,
            None => {
                let first = self.shapes.len();
                let given = [&root["nodes"][node], &root["meshes"][index(&root["nodes"][node]["mesh"])?]].into_iter().find_map(|owner| owner["weights"].as_array());
                if !targets.is_empty() {
                    let amounts = (0..targets.len()).map(|at| given.and_then(|all| all.get(at)?.as_f64()).unwrap_or(0.0)).collect();
                    self.faces.push(Face { node, first, amounts });
                    self.shapes.resize_with(first + targets.len(), Vec::new);
                }
                first
            }
        };
        if first_shape + targets.len() > self.shapes.len() {
            return None;
        }
        let shapes = targets.iter().map(|target| match &target["POSITION"] {
            Value::Null => Some(Vec::new()),
            accessor => numbers(root, bin, accessor, 3).filter(|all| all.len() == 3 * count),
        }).collect::<Option<Vec<_>>>()?;

        let names = (0..count).map(|at| {
            let mut name = OpKeyBuilder::default();
            name.word(node as u64);
            points[at].to_array().iter().chain(shapes.iter().flat_map(|shape| shape.get(3 * at..3 * at + 3).unwrap_or_default())).for_each(|number| name.word(number.to_bits()));
            follows[at].iter().for_each(|number: &u16| name.word(u64::from(*number)));
            let name = name.content();
            (name as i64, (name >> 64) as i64, 0)
        }).collect();
        let (bones, _) = self.pose(0.0);
        let [x, y, z] = bones[usize::from(follows.first()?[0])].turn.map(Vec3::from_array);
        Some(Bound { names, is_mirrored: x.dot(y.cross(z)) < 0.0, follows, shapes, first_shape })
    }

    /// Takes the points of a piece that the part has, in the order that it has them.
    pub fn keep(&mut self, bound: &Bound, points: &[Vec3], which: &[usize]) {
        for at in which {
            let new = self.points.len() as u32;
            self.points.push(points[*at]);
            self.follows.push(bound.follows[*at]);
            for (shape, all) in bound.shapes.iter().enumerate() {
                if let Some(&[x, y, z]) = all.get(3 * at..3 * at + 3).filter(|by| by.iter().any(|side| *side != 0.0)) {
                    self.shapes[bound.first_shape + shape].push((new, Vec3::new(x, y, z)));
                }
            }
        }
    }

    /// Every point at a second, in the space of the file.
    fn points_at(&self, second: f64) -> Vec<Vec3> {
        let (bones, amounts) = self.pose(second);
        let mut points = self.points.clone();
        for (shape, amount) in self.shapes.iter().zip(amounts).filter(|(_, amount)| *amount != 0.0) {
            shape.iter().for_each(|(at, by)| points[*at as usize] = points[*at as usize] + *by * amount);
        }
        for (point, follows) in points.iter_mut().zip(&self.follows) {
            *point = (0..MOST).filter(|side| follows[MOST + side] > 0).fold(Vec3::ZERO, |sum, side| sum + to(&bones[usize::from(follows[side])], *point) * (f64::from(follows[MOST + side]) / WHOLE));
        }
        points
    }

    /// Gives the part the points of the first moment. `space` goes from the file to the script.
    pub fn finish(&mut self, mesh: &mut PolyMesh, space: &Motion) {
        self.first = self.points_at(0.0);
        self.corners = corners(&self.first);
        mesh.verts = self.first.iter().map(|point| to(space, *point)).collect();
        for piece in &mut self.pieces {
            let face = mesh.faces.get(piece.faces.start).filter(|_| !piece.faces.is_empty());
            piece.look = face.and_then(|face| mesh.materials.get(usize::from(face.mat_id))).cloned();
            piece.is_painted = face.is_some_and(|face| !face.colors.is_empty());
        }
        mesh.intents.insert(self.asked.clone());
    }

    /// From the space of the file to a part that was made from it. `None` when it has another shape.
    pub fn place_in(&self, mesh: &PolyMesh) -> Option<Motion> {
        if mesh.verts.len() != self.first.len() {
            return None;
        }
        let place = after(&sides(&mesh.verts, self.corners)?, &back(&sides(&self.first, self.corners)?)?);
        let size = place.turn.iter().flatten().fold(0.0, |most: f64, side| most.max(side.abs())) * self.corners.iter().map(|at| (self.first[*at] - self.first[0]).len()).fold(0.0, f64::max);
        let near = 1e-5 * size;
        self.first.iter().zip(&mesh.verts).all(|(from, there)| (to(&place, *from) - *there).len_sq() <= near * near).then_some(place)
    }

    /// The part with every point in the space of its mesh, which is where the bones take it from.
    pub fn mesh_at_rest(&self, mesh: &PolyMesh, place: &Motion) -> PolyMesh {
        with_points(mesh, self.points.iter().map(|point| to(place, *point)).collect())
    }

    /// The part at a second of a scene, in which the clip starts again when it ends.
    pub fn mesh_at(&self, mesh: &PolyMesh, place: &Motion, second: f64) -> PolyMesh {
        let now = if second > self.seconds { second % self.seconds.max(NEAR) } else { second.max(0.0) };
        with_points(mesh, self.points_at(now).iter().map(|point| to(place, *point)).collect())
    }

    /// What a player needs: the seconds, and then for each of them the matrix of every bone, row by row, and the
    /// amount of every shape. Between two of them it goes straight. Returns how many bones there are, and seconds.
    pub fn numbers(&self, place: &Motion, out: &mut Vec<f32>) -> [usize; 2] {
        let home = back(place).unwrap_or(Motion::REST);
        let width = 12 * self.bones.len() + self.shapes.len();
        // A long clip of many bones takes at most 64 MB, with fewer places in a second.
        let step = (self.seconds * width as f64 / 16e6).max(1.0 / PLACES_PER_SECOND);
        let mut seconds: Vec<(f64, f64)> = (0..=(self.seconds / step) as usize).map(|at| at as f64 * step).chain([self.seconds]).map(|second| (second, second)).collect();
        if self.channels.iter().map(|channel| channel.times.len()).max().unwrap_or(0) * width < 16_000_000 {
            seconds.extend(self.channels.iter().flat_map(|channel| channel.times.iter().map(|second| (*second, *second))));
        }
        let jumps = self.jumps();
        seconds.extend(jumps.iter().map(|jump| (*jump, *jump)));
        seconds.sort_shared_by(|a, b| a.0.total_cmp(&b.0));
        seconds.dedup_by(|next, known| next.0 - known.0 < NEAR);
        // Right before a jump everything is where it was, at the same second.
        seconds.extend(jumps.iter().map(|jump| (*jump, jump - NEAR)));
        seconds.sort_shared_by(|a, b| a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)));
        out.extend(seconds.iter().map(|(second, _)| *second as f32));
        for (_, second) in &seconds {
            let (bones, amounts) = self.pose(*second);
            for bone in bones {
                let Motion { turn, shift } = after(&after(place, &bone), &home);
                turn.iter().zip(shift).for_each(|(row, shift)| out.extend(row.iter().chain([&shift]).map(|number| *number as f32)));
            }
            out.extend(amounts.iter().map(|amount| *amount as f32));
        }
        [self.bones.len(), seconds.len()]
    }

    /// The way that the surface looks at each point that `of` names, at the first moment, from the way at rest.
    pub fn turned(&self, place: &Motion, of: &[u32], ways: &[[f32; 3]]) -> Vec<[f32; 3]> {
        let (home, (bones, _)) = (back(place).unwrap_or(Motion::REST), self.pose(0.0));
        let bones: Vec<Motion> = bones.iter().map(|bone| after(&after(place, bone), &home)).collect();
        of.iter().zip(ways).map(|(at, way)| {
            let follows = &self.follows[*at as usize];
            let way = Vec3::new(way[0].into(), way[1].into(), way[2].into());
            let sum = (0..MOST).fold(Vec3::ZERO, |sum, side| sum + way.mul_mat3(&bones[usize::from(follows[side])].turn) * f64::from(follows[MOST + side]));
            sum.normalized().to_f32_array()
        }).collect()
    }
}

fn with_points(mesh: &PolyMesh, points: Vec<Vec3>) -> PolyMesh {
    let mut mesh = mesh.clone();
    mesh.verts = points;
    mesh
}

/// Four points that are far from each other: the first one, and each time the one that is furthest from the point, the line and
/// the plane of the others. The first one again when there is no such point.
fn corners(points: &[Vec3]) -> [usize; 4] {
    let mut all = [0; 4];
    let mut sides: Vec<Vec3> = Vec::new();
    let Some(start) = points.first().copied() else { return all };
    let mut size = 0.0;
    for corner in &mut all[1..] {
        let beside = |at: usize| sides.iter().fold(points[at] - start, |left, side| left - *side * side.dot(left));
        let Some((at, far)) = (0..points.len()).map(|at| (at, beside(at).len())).max_by(|a, b| a.1.total_cmp(&b.1)) else { break };
        size = f64::max(size, far);
        if far <= 1e-6 * size {
            break;
        }
        *corner = at;
        sides.push(beside(at).normalized());
    }
    all
}

/// The three ways from the first of four points to the others, and where it is. What is flat gets a third way that is as long as
/// the other two are wide. `None` for a line.
fn sides(points: &[Vec3], corners: [usize; 4]) -> Option<Motion> {
    let [start, a, b, c] = corners.map(|at| points[at]);
    let (a, b) = (a - start, b - start);
    let across = a.cross(b);
    if across.len_sq() == 0.0 {
        return None;
    }
    let c = if corners[3] == 0 { across * (1.0 / across.len().sqrt()) } else { c - start };
    Some(Motion { turn: [[a.x, b.x, c.x], [a.y, b.y, c.y], [a.z, b.z, c.z]], shift: start.to_array() })
}

/// The files of a scene that move, by what the intent of their parts says.
pub(crate) type Recordings = Vec<(String, Arc<Recording>)>;

fn asked_of(mesh: &PolyMesh) -> Option<&String> {
    mesh.intents.iter().find(|intent| intent.starts_with(CLIP))
}

impl Timeline {
    /// The file that a part is, and how it went from there to the part.
    pub(crate) fn recording(&self, mesh: &PolyMesh) -> Option<(&Arc<Recording>, Motion)> {
        let asked = asked_of(mesh)?;
        let (_, recording) = self.recordings.iter().find(|(known, _)| known == asked)?;
        Some((recording, recording.place_in(mesh)?))
    }
}

/// A placement as a file can have it: a shift, a turn and a size, and before them another turn, when a turn came after a size
/// that is not the same to every side.
pub(crate) fn split(place: &Motion) -> (Trs, Option<[f64; 4]>) {
    let shift = Vec3::from_array(place.shift);
    if let Some(one) = Trs::from_mat3_translation(place.turn, shift) {
        let is_same = one.linear_mat3().iter().flatten().zip(place.turn.iter().flatten()).all(|(a, b)| (a - b).abs() < 1e-9 * one.scale[0]);
        if is_same {
            return (one, None);
        }
    }
    // The turn that comes first leaves three ways that stay square to each other. It is found two of them at a time.
    let mut ways: [Vec3; 3] = std::array::from_fn(|side| Vec3::new(place.turn[0][side], place.turn[1][side], place.turn[2][side]));
    let mut first = Motion::REST.turn.map(Vec3::from_array);
    for _ in 0..30 {
        for (a, b) in [(0, 1), (0, 2), (1, 2)] {
            let (x, y) = (ways[a], ways[b]);
            let angle = 0.5 * (2.0 * x.dot(y)).atan2(x.len_sq() - y.len_sq());
            let (sin, cos) = angle.sin_cos();
            for all in [&mut ways, &mut first] {
                (all[a], all[b]) = (all[a] * cos + all[b] * sin, all[b] * cos - all[a] * sin);
            }
        }
    }
    let mut scale = ways.map(Vec3::len);
    let mut turn: [Vec3; 3] = std::array::from_fn(|side| ways[side] * (1.0 / scale[side].max(1e-12)));
    if turn[0].cross(turn[1]).dot(turn[2]) < 0.0 {
        // Inside out
        (scale[2], turn[2]) = (-scale[2], turn[2] * -1.0);
    }
    let columns = |all: [Vec3; 3]| [[all[0].x, all[1].x, all[2].x], [all[0].y, all[1].y, all[2].y], [all[0].z, all[1].z, all[2].z]];
    let outer = Trs { translation: place.shift, rotation: crate::instancing::mat3_to_quat(&columns(turn)), scale };
    (outer, Some(crate::instancing::mat3_to_quat(&first.map(Vec3::to_array))))
}

impl crate::Scene {
    /// Loads a file at one of its clips, as `load()` with `clip=` does, with the text about what stays out of the part.
    ///
    /// # Errors
    /// Says why the file has no such clip, or why nobody can read it.
    pub fn load_clip(&self, path: &str, yup: Option<bool>, clip: &str) -> Result<(PolyMesh, Option<String>), String> {
        let file = self.glb_of(path)?;
        let mut name = OpKeyBuilder::default();
        name.bytes(&file);
        let turned = yup.map_or("", |yup| if yup { "y" } else { "z" });
        let asked = format!("{CLIP}{:032x}{turned} \"{clip}\" of {path}", name.content());
        let mut key = OpKeyBuilder::default();
        key.text(&asked);
        key.word(self.unit as u64);
        key.op_id(0);
        let key = self.op_key(key);
        if self.recordings().iter().any(|(known, _)| *known == asked) {
            if let Some(hit) = key.as_ref().and_then(|key| self.lock_op_cache()?.get(key)) {
                return Ok((hit.mesh, hit.notes.into_iter().next()));
            }
        }
        let (recording, mesh, said) = self.read_clip(&file, asked, yup, clip).map_err(|why| format!("{path}: {why}"))?;
        self.recordings().push((recording.asked.clone(), Arc::new(recording)));
        if let Some((key, mut cache)) = key.zip(self.lock_op_cache()) {
            cache.put(key, (&mesh, None, (None, None)), said.as_slice(), 0);
        }
        Ok((mesh, said))
    }

    fn read_clip(&self, file: &FileBytes, asked: String, yup: Option<bool>, clip: &str) -> Result<(Recording, PolyMesh, Option<String>), String> {
        let mut recording = Recording { asked, ..Recording::open(file, clip)? };
        let mut warnings = crate::import::GlbImportWarnings::default();
        let mut mesh = crate::import::read_glb_that_moves(file, yup, &mut recording, &mut warnings)?;
        let size = 1.0 / self.unit.meters_per_unit();
        let turn = if recording.is_yup { [[1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]] } else { Motion::REST.turn };
        recording.finish(&mut mesh, &Motion { turn: turn.map(|row| row.map(|side| side * size)), shift: [0.0; 3] });
        Ok((recording, mesh, warnings.message_of_clip()))
    }

    /// Finds the files of the scene that move, and makes the motion of the scene as long as the longest of their clips.
    pub(crate) fn gather_recordings(&mut self) -> Result<(), String> {
        let (mut all, mut said) = (Recordings::new(), Vec::new());
        for node in self.placed_nodes() {
            if let Some(clip) = node.mesh.intents.iter().find_map(|intent| intent.strip_prefix(CUT)?.strip_prefix(CLIP)) {
                said.push(format!("'{}' has another shape than its file, so it stands still, without the skeleton and the clip {}. Give the other shapes a name of their own", node.name, clip.split_once(' ').map_or("", |(_, clip)| clip)));
            }
            let Some(asked) = asked_of(node.mesh) else { continue };
            if all.iter().all(|(known, _)| known != asked) {
                let known = self.recordings().iter().find(|(known, _)| known == asked).map(|(_, recording)| Arc::clone(recording));
                let recording = match known {
                    Some(recording) => recording,
                    None => self.read_again(asked)?,
                };
                all.push((asked.clone(), recording));
            }
            let recording = all.iter().find(|(known, _)| known == asked).map(|(_, recording)| recording);
            if recording.is_some_and(|recording| recording.place_in(node.mesh).is_none()) {
                said.push(format!("'{}' has another shape than its file, so it stands still, without its skeleton and clips. Give the other shapes a name of their own", node.name));
            }
        }
        said.into_iter().for_each(|words| self.push_warning(words));
        // What an earlier scene still has stays, so that nobody reads its file again after an undo.
        self.recordings().retain(|(asked, recording)| all.iter().any(|(known, _)| known == asked) || Arc::strong_count(recording) > 1);
        self.set_recordings(all);
        Ok(())
    }

    /// Reads a file that no scene has any more, for a part that came back.
    fn read_again(&self, asked: &str) -> Result<Arc<Recording>, String> {
        let gone = || "a file that moves is not there any more. Run its load() again".to_string();
        let (first, rest) = asked.strip_prefix(CLIP).and_then(|rest| rest.split_once(' ')).ok_or_else(gone)?;
        let (clip, path) = rest[1..].split_once("\" of ").ok_or_else(gone)?;
        let yup = match first.as_bytes().last() { Some(b'y') => Some(true), Some(b'z') => Some(false), _ => None };
        let (recording, ..) = self.read_clip(&self.glb_of(path)?, asked.to_string(), yup, clip).map_err(|why| format!("{path}: {why}"))?;
        let recording = Arc::new(recording);
        self.recordings().push((asked.to_string(), Arc::clone(&recording)));
        Ok(recording)
    }
}

/// Which piece of the file each changed colour is for.
pub(crate) type Looks<'a> = HashMap<(usize, usize), (Option<&'a Material>, bool)>;

impl Recording {
    /// The pieces that have another material in the part than in the file, and whether each of those is one colour again.
    pub fn changes<'a>(&self, mesh: &'a PolyMesh) -> Looks<'a> {
        let mut changes = Looks::new();
        for piece in self.pieces.iter().filter(|piece| !piece.faces.is_empty()) {
            let Some(face) = mesh.faces.get(piece.faces.start) else { continue };
            let look = mesh.materials.get(usize::from(face.mat_id));
            let is_plain = piece.is_painted && face.colors.is_empty();
            if look != piece.look.as_ref() || is_plain {
                changes.entry((piece.mesh, piece.primitive)).or_insert((look, is_plain));
            }
        }
        changes
    }
}
