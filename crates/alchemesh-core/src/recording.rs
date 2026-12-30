//! A file that moves: `load("fig.glb", clip="Walk")`.
//!
//! The part has the shape of the first moment that has one, so whatever measures or draws a scene needs to know nothing of
//! this. Beside it the scene keeps the file as it came, and what a point of the part follows. A player gets the
//! matrices of the bones, and a `.glb` gets the skeleton, the weights and the clips of the file itself.
//!
//! The mesh of the part carries all of this along. Where it went is read from its points, as for a person, so every
//! step that keeps the shape keeps the movement.

use crate::import::{matrix_of, node_local_matrix, parts_of, Rows};
use crate::instancing::{mat3_to_quat, Trs};
use crate::math::Vec3;
use crate::mesh::{Face, FileBytes, Material, PolyMesh, CLIP};
use crate::op_cache::OpKeyBuilder;
use crate::person::to_file;
use crate::rig::Motion;
use crate::scene::{after, back, in_order, slerp, MAX_SECONDS};
use serde_json::Value;
use std::sync::Arc;

/// The importer leaves out what hangs deeper than this. A circle has no end.
const DEEPEST: usize = 64;
/// A player goes straight from one place of a bone to the next, so there are at least this many in a second.
const PLACES_PER_SECOND: f64 = 60.0;
/// Two moments that are closer than this are one.
const NEAR: f64 = 2e-5;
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

/// The rows of numbers of an accessor, one after the other, as the format says that they are read.
pub(crate) fn numbers(root: &Value, bin: &[u8], accessor: &Value, width: usize) -> Option<Vec<f64>> {
    let accessor = root["accessors"].get(index(accessor)?)?;
    let count = index(&accessor["count"]).filter(|count| *count <= crate::import::max_import_faces().saturating_mul(3))?;
    let wide = match accessor["type"].as_str()? { "SCALAR" => 1, "VEC3" => 3, "VEC4" => 4, "MAT4" => 16, _ => 0 };
    if wide != width {
        return None;
    }
    let (kind, is_share) = (&accessor["componentType"], accessor["normalized"] == true);
    let read = |of: &Value, kind: &Value, count: usize, width: usize| Rows::of(list(root, "bufferViews"), &[bin], of, kind, is_share, count, width);
    // The file has to be as large as it says, before there is room for it.
    let rows = if accessor["bufferView"].is_null() || count == 0 { None } else { Some(read(accessor, kind, count, width)?) };
    let mut all = vec![0.0; count * width];
    if let Some(rows) = rows {
        for (at, row) in all.chunks_exact_mut(width).enumerate() {
            rows.fill(at, 0, row);
        }
    }
    let some = &accessor["sparse"];
    if let Some(changes) = index(&some["count"]).filter(|changes| (1..=count).contains(changes)) {
        let (places, rows) = (read(&some["indices"], &some["indices"]["componentType"], changes, 1)?, read(&some["values"], kind, changes, width)?);
        for at in 0..changes {
            let mut place = [0.0];
            places.fill(at, 0, &mut place);
            rows.fill(at, 0, all.get_mut(place[0] as usize * width..)?.get_mut(..width)?);
        }
    }
    all.iter().all(|number| number.is_finite()).then_some(all)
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
    /// For one that has no parts
    matrix: Option<Motion>,
    /// Its shift, turn and size, which a clip changes
    parts: [f64; 10],
}

/// The numbers say where it begins in the parts of a node.
#[derive(Clone, Copy, PartialEq)]
enum What {
    Shift = 0,
    Turn = 3,
    Size = 7,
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
        let next = times.partition_point(|time| *time <= second);
        let (from, to) = (next.saturating_sub(1), next.min(times.len() - 1));
        let span = times[to] - times[from];
        let part = if span > 0.0 && *way != Way::Jumps { ((second - times[from]) / span).clamp(0.0, 1.0) } else { 0.0 };
        // How much of each row there is: a spline has the slope before a key, the key and the slope after it.
        let (two, three) = (part * part, part * part * part);
        let rows = match way {
            Way::Spline => [(3 * from + 1, 2.0 * three - 3.0 * two + 1.0), (3 * from + 2, span * (three - 2.0 * two + part)), (3 * to + 1, 3.0 * two - 2.0 * three), (3 * to, span * (three - two))],
            _ => [(from, 1.0 - part), (to, part), (0, 0.0), (0, 0.0)],
        };
        let mut now = vec![0.0; *width];
        if self.what == What::Turn && *way == Way::Straight {
            now.copy_from_slice(&slerp(four(&values[4 * from..]), four(&values[4 * to..]), part));
            return now;
        }
        for (row, share) in rows {
            for (side, now) in now.iter_mut().enumerate() {
                *now += share * values[row * width + side];
            }
        }
        if self.what == What::Turn {
            let long = now.iter().map(|side| side * side).sum::<f64>().sqrt().max(1e-12);
            now.iter_mut().for_each(|side| *side /= long);
        }
        now
    }

    /// The same clip again and again until a second, as keys to go straight between or to jump at.
    pub fn repeated(&self, length: f64, seconds: f64) -> (Vec<f64>, Vec<f64>) {
        /// The last key of a round comes this much before the first one of the next.
        const BEFORE: f64 = 5e-4;
        // A pose takes no time, and nothing comes after it.
        if length < 4.0 * BEFORE {
            return (vec![0.0], self.at(0.0));
        }
        let own = seconds_of(std::slice::from_ref(self), length, if self.way == Way::Spline { 1.0 / PLACES_PER_SECOND } else { length }, false);
        let (mut times, mut values) = (Vec::new(), Vec::new());
        let mut start = 0.0;
        while start < seconds - NEAR {
            let end = if seconds - start <= length + NEAR { seconds - start } else { length - BEFORE };
            for time in [0.0].iter().chain(own.iter().filter(|time| **time < end - NEAR)).chain([&end]) {
                times.push(start + time);
                values.extend(self.at(*time));
            }
            start += length;
        }
        (times, values)
    }
}

/// The seconds of all keys, and one at every `step`, from after zero to the end. Or only the seconds of the jumps.
fn seconds_of(channels: &[Channel], length: f64, step: f64, is_for_jumps: bool) -> Vec<f64> {
    let mut all = Vec::new();
    let mut at = step;
    while at < length && !is_for_jumps {
        all.push(at);
        at += step;
    }
    for channel in channels {
        if !is_for_jumps || channel.way == Way::Jumps {
            all.extend_from_slice(&channel.times);
        }
    }
    all.push(length);
    in_order(all)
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
struct Shapes {
    node: usize,
    first: usize,
    count: usize,
}

/// A piece of the file that has one material, and the faces of the part that came from it.
pub(crate) struct Piece {
    pub mesh: usize,
    pub primitive: usize,
    pub faces: std::ops::Range<usize>,
    pub look: Option<Material>,
    /// The first of those faces, as the file has it
    pub face: Option<Face>,
}

impl Piece {
    pub fn is_painted(&self) -> bool {
        self.face.as_ref().is_some_and(|face| !face.colors.is_empty())
    }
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
    pub file: FileBytes,
    /// Whether its Y goes up, and not its Z
    pub is_yup: bool,
    /// The name that the script gave
    pub wanted: String,
    pub clips: Vec<String>,
    pub clip: usize,
    /// How long the clip takes
    pub seconds: f64,
    nodes: Vec<Node>,
    pub channels: Vec<Channel>,
    bones: Vec<Bone>,
    faces: Vec<Shapes>,
    /// How much there is of each shape while no clip says it
    amounts: Vec<f64>,
    /// Each point in the space of its mesh
    points: Vec<Vec3>,
    pub follows: Vec<[u16; 2 * MOST]>,
    /// For each shape, the points that it moves
    pub shapes: Vec<Vec<(u32, Vec3)>>,
    pub pieces: Vec<Piece>,
    faces_of_part: usize,
    /// When the part has the shape that the scene knows
    pub start: f64,
    /// Every point at that moment, in the space of the file, and four of them that are far apart
    first: Vec<Vec3>,
    corners: [usize; 4],
}

/// What a script calls the clips of a file: their names, `clip 2` for the third one when it has none, and
/// `Walk (2)` for the second `Walk`.
pub(crate) fn names_of(root: &Value) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    // Every name is compared with the ones before it, and no person has as many.
    for (at, clip) in list(root, "animations").iter().enumerate().take(4096) {
        let mut own = String::new();
        for c in clip["name"].as_str().unwrap_or_default().chars().filter(|c| !c.is_control()) {
            // A text of a script has no way to write it.
            own.push(if c == '"' { '\'' } else { c });
        }
        if own.trim().is_empty() {
            own = format!("clip {at}");
        }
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

/// The names for a sentence. A file can have hundreds.
pub(crate) fn quoted(names: &[String], most: usize) -> String {
    let mut all = String::new();
    for name in names.iter().take(most) {
        all += if all.is_empty() { "\"" } else { ", \"" };
        all += name;
        all += "\"";
    }
    if names.len() > most {
        all += &format!(", and {} more", names.len() - most);
    }
    all
}

const UNREADABLE: &str = "its movement has numbers that nobody can read";

impl Recording {
    /// Reads the skeleton and a clip of a file. The points come with [`Self::bind`].
    pub fn read(&mut self, root: &Value, bin: &[u8]) -> Result<(), String> {
        self.clips = names_of(root);
        let clip = &self.wanted;
        if self.clips.is_empty() {
            return Err("it has no clips. Take clip= out".to_string());
        }
        self.clip = self.clips.iter().position(|name| name == clip).ok_or_else(|| format!("it has no clip \"{clip}\". It has {}", quoted(&self.clips, 40)))?;
        if list(root, "extensionsRequired").iter().any(|name| name.as_str() == Some("EXT_mesh_gpu_instancing")) {
            return Err("it has copies that a graphics card makes, and clip= does not read those".to_string());
        }
        self.read_nodes(root).ok_or("its nodes hang from each other in a circle, or too deep")?;
        self.read_clip(root, bin).ok_or(UNREADABLE)?;
        if self.seconds > MAX_SECONDS {
            return Err(format!("the clip takes {:.0} s, and a motion takes at most {MAX_SECONDS} seconds", self.seconds));
        }
        Ok(())
    }

    fn read_nodes(&mut self, root: &Value) -> Option<()> {
        let nodes = list(root, "nodes");
        self.nodes = nodes.iter().map(|node| Node { parent: None, matrix: node.get("matrix").map(|_| motion_of(&node_local_matrix(node))), parts: parts_of(node) }).collect();
        for (parent, node) in nodes.iter().enumerate() {
            for child in list(node, "children") {
                self.nodes.get_mut(index(child)?)?.parent = Some(parent);
            }
        }
        for node in &self.nodes {
            let (mut carrier, mut deep) = (node.parent, 0);
            while let Some(at) = carrier {
                deep += 1;
                if deep > DEEPEST {
                    return None;
                }
                carrier = self.nodes[at].parent;
            }
        }
        Some(())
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

    /// Where every bone is at a second, and how much there is of each shape.
    fn pose(&self, second: f64) -> (Vec<Motion>, Vec<f64>) {
        let mut parts: Vec<[f64; 10]> = self.nodes.iter().map(|node| node.parts).collect();
        let mut amounts = self.amounts.clone();
        for channel in &self.channels {
            let now = channel.at(second);
            if channel.what == What::Shapes {
                for face in &self.faces {
                    if face.node == channel.node {
                        let count = face.count.min(now.len());
                        amounts[face.first..][..count].copy_from_slice(&now[..count]);
                    }
                }
                continue;
            }
            parts[channel.node][channel.what as usize..][..now.len()].copy_from_slice(&now);
        }
        let own: Vec<Motion> = self.nodes.iter().zip(&parts).map(|(node, parts)| node.matrix.unwrap_or_else(|| motion_of(&matrix_of(parts)))).collect();
        let mut bones = Vec::with_capacity(self.bones.len());
        for bone in &self.bones {
            let mut whole = bone.back;
            let mut node = Some(bone.node);
            while let Some(at) = node {
                whole = after(&own[at], &whole);
                node = self.nodes[at].parent;
            }
            bones.push(whole);
        }
        (bones, amounts)
    }

    fn bone(&mut self, node: usize, back: Motion) -> Option<f64> {
        let at = self.bones.iter().position(|bone| bone.node == node && bone.back == back).unwrap_or(self.bones.len());
        if at == self.bones.len() {
            self.bones.push(Bone { node, back });
        }
        // Each new one is compared with all of them.
        (at < 4096).then_some(at as f64)
    }

    /// Finds what the points of a piece follow.
    pub fn bind(&mut self, root: &Value, bin: &[u8], node: usize, piece: &Value, points: &[Vec3]) -> Result<Bound, String> {
        self.try_bind(root, bin, node, piece, points).ok_or_else(|| UNREADABLE.to_string())
    }

    fn try_bind(&mut self, root: &Value, bin: &[u8], node: usize, piece: &Value, points: &[Vec3]) -> Option<Bound> {
        let count = points.len();
        // For each point the bones that it follows most, the largest one first, and how much.
        let mut most = vec![0.0; 2 * MOST * count];
        if let Some(skin) = index(&root["nodes"][node]["skin"]) {
            let skin = root["skins"].get(skin)?;
            let has_backs = !skin["inverseBindMatrices"].is_null();
            let backs = if has_backs { numbers(root, bin, &skin["inverseBindMatrices"], 16)? } else { Vec::new() };
            let mut bones = Vec::new();
            for (at, joint) in list(skin, "joints").iter().enumerate() {
                let mut back = Motion::REST;
                if has_backs {
                    let all = backs.get(16 * at..)?.get(..16)?;
                    for row in 0..3 {
                        for column in 0..3 {
                            back.turn[row][column] = all[4 * column + row];
                        }
                        back.shift[row] = all[12 + row];
                    }
                }
                bones.push(self.bone(index(joint).filter(|joint| *joint < self.nodes.len())?, back)?);
            }
            for set in 0.. {
                let read = |name: &str| numbers(root, bin, &piece["attributes"][format!("{name}_{set}")], 4).filter(|all| all.len() == 4 * count);
                let (Some(joints), Some(shares)) = (read("JOINTS"), read("WEIGHTS")) else {
                    if set == 0 {
                        return None;
                    }
                    break;
                };
                for at in 0..4 * count {
                    let mut one = [bones.get(joints[at] as usize).copied().or((shares[at] <= 0.0).then_some(0.0))?, shares[at]];
                    for known in 2 * MOST * (at / 4)..2 * MOST * (at / 4) + MOST {
                        if one[1] > most[known + MOST] {
                            for (side, one) in one.iter_mut().enumerate() {
                                std::mem::swap(one, &mut most[known + side * MOST]);
                            }
                        }
                    }
                }
            }
            // A point that follows nothing goes with the first bone.
            for all in most.chunks_exact_mut(2 * MOST) {
                if all[MOST] == 0.0 {
                    (all[0], all[MOST]) = (*bones.first()?, 1.0);
                }
            }
        } else {
            let bone = self.bone(node, Motion::REST)?;
            for all in most.chunks_exact_mut(2 * MOST) {
                (all[0], all[MOST]) = (bone, 1.0);
            }
        }
        let mut follows = Vec::with_capacity(count);
        for all in most.chunks_exact(2 * MOST) {
            let sum: f64 = all[MOST..].iter().sum();
            let mut own = [0; 2 * MOST];
            let mut left = WHOLE;
            // The largest one comes last and takes what the others leave.
            for side in (0..MOST).rev() {
                let share = if side == 0 { left } else { (WHOLE * all[MOST + side] / sum).round() };
                left -= share;
                (own[side], own[MOST + side]) = (all[side] as u16, share as u16);
            }
            follows.push(own);
        }

        let targets = list(piece, "targets");
        let mut first_shape = self.shapes.len();
        if let Some(face) = self.faces.iter().find(|face| face.node == node) {
            first_shape = face.first;
        } else if !targets.is_empty() {
            self.faces.push(Shapes { node, first: first_shape, count: targets.len() });
            let own = &root["nodes"][node];
            let given = if own["weights"].is_array() { &own["weights"] } else { &root["meshes"][index(&own["mesh"])?]["weights"] };
            for at in 0..targets.len() {
                self.amounts.push(given[at].as_f64().unwrap_or(0.0));
                self.shapes.push(Vec::new());
            }
        }
        if first_shape + targets.len() > self.shapes.len() {
            return None;
        }
        let mut shapes = Vec::new();
        for target in targets {
            let accessor = &target["POSITION"];
            shapes.push(if accessor.is_null() { vec![0.0; 3 * count] } else { numbers(root, bin, accessor, 3).filter(|all| all.len() == 3 * count)? });
        }
        let mut names = Vec::with_capacity(count);
        for (at, follows) in follows.iter().enumerate() {
            let mut words = vec![node as u64];
            for side in points[at].to_array().iter().chain(shapes.iter().flat_map(|shape| &shape[3 * at..][..3])) {
                words.push(side.to_bits());
            }
            words.extend(follows.iter().map(|number| u64::from(*number)));
            let mut name = OpKeyBuilder::default();
            for word in words {
                name.word(word);
            }
            let name = name.content();
            names.push((name as i64, (name >> 64) as i64, 0));
        }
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
            shape.iter().for_each(|(at, by)| points[*at as usize] += *by * amount);
        }
        for (point, follows) in points.iter_mut().zip(&self.follows) {
            *point = (0..MOST).filter(|side| follows[MOST + side] > 0).fold(Vec3::ZERO, |sum, side| sum + to(&bones[usize::from(follows[side])], *point) * (f64::from(follows[MOST + side]) / WHOLE));
        }
        points
    }

    /// Gives the part the points of the first moment. `space` goes from the file to the script. What has no size there,
    /// because it grows from nothing, is taken a little later: a single point does not say where the part goes.
    pub fn finish(&mut self, mesh: &mut PolyMesh, space: &Motion) {
        for step in 0..10 {
            self.start = 0.1 * f64::from(step) * self.seconds;
            self.first = self.points_at(self.start);
            self.corners = corners(&self.first);
            if self.corners[2] > 0 {
                break;
            }
        }
        mesh.verts = self.first.iter().map(|point| to(space, *point)).collect();
        self.faces_of_part = mesh.faces.len();
        for piece in &mut self.pieces {
            let face = mesh.faces.get(piece.faces.start).filter(|_| !piece.faces.is_empty());
            piece.look = face.and_then(|face| mesh.materials.get(usize::from(face.mat_id))).cloned();
            piece.face = face.cloned();
        }
    }

    /// From the space of the file to a part that was made from it. `None` when it has another shape.
    pub fn place_in(&self, mesh: &PolyMesh) -> Option<Motion> {
        if mesh.verts.len() != self.first.len() || mesh.faces.len() != self.faces_of_part {
            return None;
        }
        let place = after(&sides(&mesh.verts, self.corners)?, &back(&sides(&self.first, self.corners)?)?);
        let near = 1e-5 * self.corners.iter().map(|at| (mesh.verts[*at] - mesh.verts[0]).len()).fold(0.0, f64::max);
        self.first.iter().zip(&mesh.verts).all(|(from, there)| (to(&place, *from) - *there).len_sq() <= near * near).then_some(place)
    }

    /// Where a player has these points before a bone takes them anywhere, and how far each shape moves them.
    pub fn starts(&self, place: &Motion, which: &[u32]) -> (Vec<[f32; 3]>, Vec<f32>) {
        let points = which.iter().map(|at| to(place, self.points[*at as usize]).to_f32_array()).collect();
        let mut shapes = Vec::with_capacity(3 * which.len() * self.shapes.len());
        let mut moved = vec![Vec3::ZERO; self.points.len()];
        for shape in &self.shapes {
            for (at, by) in shape {
                moved[*at as usize] = by.mul_mat3(&place.turn);
            }
            for at in which {
                shapes.extend(moved[*at as usize].to_f32_array());
            }
            for (at, _) in shape {
                moved[*at as usize] = Vec3::ZERO;
            }
        }
        (points, shapes)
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
        // A long clip of many bones takes at most 64 MB, with fewer places in a second.
        let width = 12 * self.bones.len() + self.shapes.len();
        let step = (self.seconds * width as f64 / 16e6).max(1.0 / PLACES_PER_SECOND);
        let jumps = seconds_of(&self.channels, 0.0, step, true);
        let mut next = 0;
        let mut seconds = vec![(0.0, 0.0)];
        for second in seconds_of(&self.channels, self.seconds, step, false) {
            while jumps.get(next).is_some_and(|jump| *jump < second - NEAR) {
                next += 1;
            }
            // Right before a jump everything is where it was, at the same second.
            if jumps.get(next).is_some_and(|jump| *jump <= second + NEAR) {
                seconds.push((second, second - NEAR));
                seconds.push((second, second + NEAR));
            } else {
                seconds.push((second, second));
            }
        }
        out.extend(seconds.iter().map(|(second, _)| *second as f32));
        for (_, second) in &seconds {
            let (bones, amounts) = self.pose(*second);
            for bone in &bones {
                let Motion { turn, shift } = after(&after(place, bone), &home);
                for row in 0..3 {
                    turn[row].iter().chain([&shift[row]]).for_each(|number| out.push(*number as f32));
                }
            }
            amounts.iter().for_each(|amount| out.push(*amount as f32));
        }
        [self.bones.len(), seconds.len()]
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
    let mut sides = [Vec3::ZERO; 3];
    let mut size = 0.0;
    for corner in 0..3 {
        let (mut far, mut way) = (0.0, Vec3::ZERO);
        for (at, point) in points.iter().enumerate() {
            let mut left = *point - points[0];
            for side in &sides {
                left = left - *side * side.dot(left);
            }
            if left.len() > far {
                (far, way, all[corner + 1]) = (left.len(), left, at);
            }
        }
        size = f64::max(size, far);
        if far <= 1e-6 * size {
            all[corner + 1] = 0;
            break;
        }
        sides[corner] = way.normalized();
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

/// The file that a part is, and how it went from there to the part. `None` when the part has another shape by now.
pub(crate) fn recording_of(mesh: &PolyMesh) -> Option<(&Recording, Motion)> {
    let recording = mesh.recording.as_ref()?.downcast_ref::<Recording>()?;
    Some((recording, recording.place_in(mesh)?))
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
    for round in 0..90 {
        let (a, b) = [(0, 1), (0, 2), (1, 2)][round % 3];
        let angle = 0.5 * (2.0 * ways[a].dot(ways[b])).atan2(ways[a].len_sq() - ways[b].len_sq());
        let (sin, cos) = angle.sin_cos();
        for all in [&mut ways, &mut first] {
            (all[a], all[b]) = (all[a] * cos + all[b] * sin, all[b] * cos - all[a] * sin);
        }
    }
    let mut scale = [0.0; 3];
    let mut turn = [[0.0; 3]; 3];
    // Inside out is a size below zero.
    let is_mirrored = ways[0].cross(ways[1]).dot(ways[2]) < 0.0;
    for side in 0..3 {
        scale[side] = if is_mirrored && side == 2 { -ways[side].len() } else { ways[side].len() };
        let way = (ways[side] * (1.0 / scale[side])).to_array();
        for row in 0..3 {
            turn[row][side] = way[row];
        }
    }
    let outer = Trs { translation: place.shift, rotation: mat3_to_quat(&turn), scale };
    (outer, Some(mat3_to_quat(&first.map(Vec3::to_array))))
}

impl crate::Scene {
    /// Loads a file at one of its clips, as `load()` with `clip=` does, with the text about what stays out of the part.
    ///
    /// # Errors
    /// Says why the file has no such clip, or why nobody can read it.
    pub fn load_clip(&self, path: &str, yup: Option<bool>, clip: &str) -> Result<(PolyMesh, Option<String>), String> {
        let file = self.glb_of(path)?;
        let mut warnings = crate::import::GlbImportWarnings::default();
        let mut recording = Recording { file: Arc::clone(&file), wanted: clip.to_string(), ..Recording::default() };
        let mut mesh = crate::import::read_glb_that_moves(&file, yup, &mut recording, &mut warnings).map_err(|why| format!("{path}: {why}"))?;
        let space = back(&to_file(&Trs::IDENTITY, recording.is_yup, self.unit.meters_per_unit())).unwrap_or(Motion::REST);
        recording.finish(&mut mesh, &space);
        let mut name = OpKeyBuilder::default();
        name.bytes(&file);
        mesh.intents.insert(format!("{CLIP}{:x} {}", name.content(), recording.clip));
        mesh.recording = Some(Arc::new(recording));
        Ok((mesh, warnings.message_of_clip()))
    }

    /// Finds the files of the scene that move, and makes the motion of the scene as long as the longest of their clips.
    pub(crate) fn gather_recordings(&mut self) {
        let (mut longest, mut said) = (None, Vec::new());
        for node in self.placed_nodes() {
            match recording_of(node.mesh) {
                Some((recording, _)) => {
                    longest = Some(recording.seconds.max(longest.unwrap_or(0.0)));
                    if recording.is_spotted(node.mesh) {
                        said.push(format!("'{}' has colors or a place for an image that its file does not have, so the .glb has it without them", node.name));
                    }
                }
                None if node.mesh.intents.iter().any(|intent| intent.starts_with(CLIP)) => said.push(format!("'{}' has another shape than the file that moves, so it stands still, without the skeleton and the clips. Give the other shapes a name of their own", node.name)),
                None => {}
            }
        }
        said.into_iter().for_each(|words| self.push_warning(words));
        self.set_recorded(longest);
    }
}

impl Recording {
    /// Whether the script put something on the faces that one material for each piece cannot say.
    fn is_spotted(&self, mesh: &PolyMesh) -> bool {
        self.pieces.iter().any(|piece| {
            let Some(old) = &piece.face else { return false };
            let faces = &mesh.faces[piece.faces.clone()];
            let first = &faces[0];
            first.uvs != old.uvs || !first.colors.is_empty() && first.colors != old.colors || faces.iter().any(|face| face.mat_id != first.mat_id)
        })
    }

    /// The pieces that have another material in the part than in the file, by their place.
    pub fn changed(&self, mesh: &PolyMesh) -> Vec<usize> {
        (0..self.pieces.len()).filter(|at| {
            let piece = &self.pieces[*at];
            mesh.faces.get(piece.faces.start).is_some_and(|face| {
                !piece.faces.is_empty() && (mesh.materials.get(usize::from(face.mat_id)) != piece.look.as_ref() || piece.is_painted() && face.colors.is_empty())
            })
        }).collect()
    }
}
