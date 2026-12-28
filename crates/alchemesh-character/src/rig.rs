//! From a still scene to a character with clips.
//!
//! The nodes of the scene are the bones, so a file says nothing about them: a part that hangs from one goes
//! with it. A [`Rig`] has only what the scene cannot say, which is the parts that bend and the clips.

use crate::file::Glb;
use crate::model::{list, rows, Channel, Model, Way, What, LONGEST};
use crate::place::{after, around, back, between, rotate, Place, Turn};
use alchemesh_geometry::math::Vec3;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// How far the keys of the file can be from the curve, in metres, in degrees and as a part of the size.
const OFF: (f64, f64, f64) = (5e-5, 0.05, 1e-3);
/// Between two keys a player goes the short way around, so they are never further apart than this.
const WIDEST: f64 = 90.0;
/// The shortest time between two keys that nobody asked for.
const SHORTEST: f64 = 1.0 / 960.0;
/// The most keys of one track, which is 80 a second in the longest clip.
const MOST_KEYS: usize = 48_000;

/// What makes a still scene move.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rig {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bends: Vec<Bend>,
    pub clips: Vec<Recorded>,
}

/// A part that bends between two bones. The two places are in the scene at rest: up to `start` a point goes
/// with `from`, past `end` with `to`, and between them more and more with the second one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bend {
    pub part: String,
    pub from: String,
    pub to: String,
    pub start: [f64; 3],
    pub end: [f64; 3],
}

/// A clip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recorded {
    pub clip: String,
    /// The end goes on to the start.
    #[serde(default)]
    pub repeats: bool,
    pub tracks: Vec<Track>,
}

/// What a node does, as times in seconds and how far it is from its rest. Between the keys it goes along a
/// curve without overshoot, which stops only where the direction changes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub node: String,
    /// Metres, in the axes of its parent
    #[serde(default, rename = "move", skip_serializing_if = "Vec::is_empty")]
    pub moves: Vec<(f64, [f64; 3])>,
    /// Around X, then Y, then Z, in its own axes
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub degrees: Vec<(f64, [f64; 3])>,
    /// How many times as large, along its own axes
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub scale: Vec<(f64, [f64; 3])>,
}

impl Rig {
    /// A new file with the scene, its skins and its clips.
    pub fn record(&self, scene: &[u8]) -> Result<Vec<u8>, String> {
        let mut model = Model::open(scene)?;
        model.glb.editable()?;
        if ["animations", "skins"].iter().any(|key| !list(model.json(), key).is_empty()) {
            return Err("the file already has clips or a skin, and a rig starts from a still scene".into());
        }
        if list(model.json(), "scenes").len() != 1 {
            return Err("a rig needs a file with one scene".into());
        }
        if self.clips.is_empty() {
            return Err("a rig needs at least one clip".into());
        }
        let bent = self.bends.iter().map(|bend| model.find(&bend.part)).collect::<Result<Vec<_>, _>>()?;
        if let Some(at) = (1..bent.len()).find(|at| bent[..*at].contains(&bent[*at])) {
            return Err(format!("there are two bends for '{}'", self.bends[at].part));
        }
        let mut clips = Vec::new();
        for (at, clip) in self.clips.iter().enumerate() {
            if clip.clip.trim().is_empty() {
                return Err("every clip needs a name".into());
            }
            if self.clips[..at].iter().any(|other| other.clip == clip.clip) {
                return Err(format!("there are two clips '{}'", clip.clip));
            }
            clips.push(clip.channels(&model, &bent).map_err(|why| format!("in the clip '{}', {why}", clip.clip))?);
        }
        for (bend, part) in self.bends.iter().zip(bent) {
            bend.write(&mut model, part).map_err(|why| format!("'{}' cannot bend: {why}", bend.part))?;
        }
        for (clip, mut channels) in self.clips.iter().zip(clips) {
            let index = model.glb.push("animations", json!({"name": clip.clip, "channels": [], "samplers": []}));
            Model::write_channels(&mut model.glb, index, &mut channels);
        }
        let file = model.glb.save();
        Model::open(&file)?;
        Ok(file)
    }

    /// The places in `nodes` of the parts that bend.
    pub fn parts(&self, scene: &[u8]) -> Result<Vec<usize>, String> {
        let model = Model::open(scene)?;
        self.bends.iter().map(|bend| model.find(&bend.part)).collect()
    }

    /// How far each part of a recorded file is from its place in the scene, in metres, before anything moves.
    pub fn gaps(&self, scene: &[u8], file: &[u8]) -> Result<Vec<(String, f64)>, String> {
        let (before, after) = (Model::open(scene)?, Model::open(file)?);
        let (still, rest) = (before.surfaces(), after.surfaces());
        if still.len() != rest.len() {
            return Err("the file has other parts than the scene".into());
        }
        still.into_iter().zip(rest).map(|((node, points), (other, moved))| {
            if node != other || points.len() != moved.len() {
                return Err(format!("the file has another '{}' than the scene", before.path(node)));
            }
            let far = points.iter().zip(moved).map(|(a, b)| (Vec3::from_array(*a) - Vec3::from_array(b)).len());
            Ok((before.path(node), far.fold(0.0, f64::max)))
        }).collect()
    }
}

impl Recorded {
    fn channels(&self, model: &Model, bent: &[usize]) -> Result<Vec<Channel>, String> {
        let mut channels: Vec<Channel> = Vec::new();
        let ends = self.tracks.iter().flat_map(Track::curves).filter_map(|(_, keys)| Some((keys.first()?.0, keys.last()?.0)));
        let whole = ends.reduce(|a, b| (a.0.min(b.0), a.1.max(b.1))).unwrap_or_default();
        for track in &self.tracks {
            let name = &track.node;
            let node = model.find(name)?;
            if bent.contains(&node) {
                return Err(format!("'{name}' bends, so move its bones and not the part"));
            }
            if channels.iter().any(|channel| channel.node == node) {
                return Err(format!("there are two tracks for '{name}'"));
            }
            let before = channels.len();
            for (what, keys) in track.curves().into_iter().filter(|(_, keys)| !keys.is_empty()) {
                let curve = Curve::new(what, keys, self.repeats.then_some(whole)).map_err(|why| format!("'{name}' {why}"))?;
                let (times, values) = curve.fit(&model.nodes[node].rest).ok_or_else(|| {
                    format!("'{name}' needs more than {MOST_KEYS} keys, because it goes too fast for too long")
                })?;
                let width = if what == What::Turn { 4 } else { 3 };
                channels.push(Channel { index: None, node, what, way: Way::Linear, times, values, width, changed: true });
            }
            if channels.len() == before {
                return Err(format!("'{name}' has no keys"));
            }
        }
        if channels.is_empty() {
            return Err(format!("'{}' moves nothing", self.clip));
        }
        Ok(channels)
    }
}

type Keys = [(f64, [f64; 3])];

impl Track {
    fn curves(&self) -> [(What, &Keys); 3] {
        [(What::At, &self.moves), (What::Turn, &self.degrees), (What::Scale, &self.scale)]
    }
}

struct Curve<'a> {
    what: What,
    keys: &'a Keys,
    repeats: bool,
}

impl<'a> Curve<'a> {
    /// `whole` has the ends of a clip that repeats.
    fn new(what: What, keys: &'a Keys, whole: Option<(f64, f64)>) -> Result<Self, String> {
        if keys.iter().any(|(time, _)| !(0.0..=LONGEST).contains(time)) {
            return Err(format!("needs times from 0 to {LONGEST} seconds"));
        }
        // The file has the times in single precision, where two of them can become the same.
        if let Some(two) = keys.windows(2).find(|two| two[0].0 as f32 >= two[1].0 as f32) {
            return Err(format!("needs each key later than the one before, and {} s is followed by {} s", two[0].0, two[1].0));
        }
        let values = || keys.iter().flat_map(|(_, value)| value);
        if values().any(|value| !(*value as f32).is_finite()) {
            return Err("has a number that is too large".into());
        }
        if what == What::Scale && values().any(|value| *value as f32 <= 0.0) {
            return Err("needs scales of more than 0".into());
        }
        if let (Some(whole), Some((from, first)), Some((to, last))) = (whole, keys.first(), keys.last()) {
            let turns = |apart: f64| if what == What::Turn { apart - 360.0 * (apart / 360.0).round() } else { apart };
            if first.iter().zip(last).any(|(a, b)| turns(b - a).abs() > 1e-6) {
                return Err("needs a last key that ends where it starts, because the clip repeats".into());
            }
            if (*from, *to) != whole || whole.0 != 0.0 {
                return Err(format!("needs keys from 0 to {} s: all tracks of a clip that repeats have the same length", whole.1));
            }
        }
        Ok(Self { what, keys, repeats: whole.is_some() })
    }

    /// The speed at a key. It is zero where the direction changes, so a hold is still.
    fn slope(&self, at: usize, k: usize) -> f64 {
        let way = |at: usize| {
            let ((from, a), (to, b)) = (self.keys[at], self.keys[at + 1]);
            (b[k] - a[k]) / (to - from)
        };
        let last = self.keys.len() - 1;
        let (left, right) = match at {
            _ if 0 < at && at < last => (way(at - 1), way(at)),
            _ if self.repeats && last > 0 => (way(last - 1), way(0)),
            _ => return 0.0,
        };
        if left * right <= 0.0 { 0.0 } else { 2.0 * left * right / (left + right) }
    }

    fn at(&self, time: f64) -> [f64; 3] {
        let next = self.keys.partition_point(|(key, _)| *key <= time);
        if next == 0 || next == self.keys.len() {
            return self.keys[next.saturating_sub(1)].1;
        }
        let ((from, a), (to, b)) = (self.keys[next - 1], self.keys[next]);
        let (span, t) = (to - from, (time - from) / (to - from));
        let (t2, t3) = (t * t, t * t * t);
        std::array::from_fn(|k| {
            let speeds = (t3 - 2.0 * t2 + t) * self.slope(next - 1, k) + (t3 - t2) * self.slope(next, k);
            (2.0 * t3 - 3.0 * t2 + 1.0) * a[k] + (3.0 * t2 - 2.0 * t3) * b[k] + span * speeds
        })
    }

    /// Straight keys that stay close to the curve: more where it bends, and none where it does not.
    /// Nothing when they are too many.
    fn fit(&self, rest: &Place) -> Option<(Vec<f64>, Vec<f64>)> {
        // The times still to come, with the next one at the end.
        let mut ahead: Vec<f64> = self.keys.iter().rev().map(|(time, _)| *time).collect();
        let mut times: Vec<f64> = ahead.pop().into_iter().collect();
        while let (Some(from), Some(to)) = (times.last().copied(), ahead.last().copied()) {
            if to - from > SHORTEST && self.leaves(from, to, rest) {
                ahead.push((from + to) / 2.0);
            } else {
                times.extend(ahead.pop());
            }
            if times.len() > MOST_KEYS {
                return None;
            }
        }
        let mut values: Vec<f64> = Vec::new();
        for time in &times {
            match self.value(*time, rest) {
                Reached::Along(value) => values.extend(value),
                Reached::Turned(mut turn) => {
                    // A player goes the short way on its own, but not every one does.
                    if values.last_chunk::<4>().is_some_and(|last| last.iter().zip(turn).map(|(a, b)| a * b).sum::<f64>() < 0.0) {
                        turn = turn.map(|v| -v);
                    }
                    values.extend(turn);
                }
            }
        }
        Some((times, values))
    }

    /// Whether one straight way between two times is too far from the curve. The difference of a cubic and
    /// a line is zero at most once between its ends, so three looks cannot all miss it.
    fn leaves(&self, from: f64, to: f64, rest: &Place) -> bool {
        let wide = self.what == What::Turn && self.at(from).iter().zip(self.at(to)).any(|(a, b)| (b - a).abs() > WIDEST);
        wide || [0.25, 0.5, 0.75].iter().any(|part| {
            match (self.value(from, rest), self.value(to, rest), self.value(from + part * (to - from), rest)) {
                (Reached::Turned(a), Reached::Turned(b), Reached::Turned(there)) => {
                    let [x, y, z, _] = after(back(between(a, b, *part)), there);
                    2.0 * Vec3::new(x, y, z).len().min(1.0).asin().to_degrees() > OFF.1
                }
                (Reached::Along(a), Reached::Along(b), Reached::Along(there)) => {
                    let most = if self.what == What::At { OFF.0 } else { OFF.2 };
                    (0..3).any(|k| (a[k] + (b[k] - a[k]) * part - there[k]).abs() > most)
                }
                _ => false,
            }
        })
    }

    fn value(&self, time: f64, rest: &Place) -> Reached {
        let value = self.at(time);
        match self.what {
            What::Turn => {
                let [x, y, z] = value;
                let turn = after(around([0.0, 0.0, 1.0], z), after(around([0.0, 1.0, 0.0], y), around([1.0, 0.0, 0.0], x)));
                Reached::Turned(after(rest.turn, turn))
            }
            What::Scale => Reached::Along([0, 1, 2].map(|k| rest.scale[k] * value[k])),
            _ => Reached::Along([0, 1, 2].map(|k| rest.at[k] + value[k])),
        }
    }
}

enum Reached {
    Along([f64; 3]),
    Turned(Turn),
}

impl Bend {
    fn write(&self, model: &mut Model, part: usize) -> Result<(), String> {
        let node = &model.json()["nodes"][part];
        let mesh = node["mesh"].as_u64().ok_or_else(|| format!("'{}' has no mesh", self.part))? as usize;
        if !list(node, "children").is_empty() || node["extensions"].get("EXT_mesh_gpu_instancing").is_some() {
            return Err("it has to be one part, with nothing that hangs from it".into());
        }
        let bones = [model.find(&self.from)?, model.find(&self.to)?];
        if bones[0] == bones[1] {
            return Err("it needs two different bones".into());
        }
        if bones.contains(&part) {
            return Err("a part cannot be its own bone".into());
        }
        let top = |node: usize| std::iter::successors(Some(node), |node| model.nodes[*node].parent).last();
        if top(bones[0]) != top(bones[1]) {
            return Err(format!("'{}' and '{}' need a group in common", self.from, self.to));
        }
        let places = model.places(&model.pose_of(&[], 0.0));
        let place = places[part];
        if place.scale.iter().product::<f64>() <= 0.0 {
            return Err("it is mirrored or flat, so apply its scale to its mesh".into());
        }
        let inverse = bones.map(|bone| undo(&places[bone])).into_iter().collect::<Option<Vec<_>>>().ok_or("one of its bones has a scale of 0")?;

        let shared = list(model.json(), "nodes").iter().enumerate().any(|(at, node)| at != part && node["mesh"] == mesh);
        let mut new = model.json()["meshes"][mesh].clone();
        self.weigh(&mut model.glb, &mut new, &place)?;
        let mesh = if shared {
            model.glb.push("meshes", new)
        } else {
            model.glb.change()["meshes"][mesh] = new;
            mesh
        };
        let inverse = model.glb.add(inverse.as_flattened(), 16);
        let skin = model.glb.push("skins", json!({"name": self.part, "joints": bones, "inverseBindMatrices": inverse}));

        // The bones place a skin and its own node does not, so it goes to the top, where no reader wonders.
        let parent = model.nodes[part].parent;
        let json = model.glb.change();
        if let Some(parent) = parent {
            take_out(&mut json["nodes"][parent], part);
            json["scenes"][0]["nodes"].as_array_mut().ok_or("the scene has no nodes")?.push(json!(part));
        }
        let node = json["nodes"][part].as_object_mut().ok_or("it is not a node")?;
        ["translation", "rotation", "scale"].iter().for_each(|key| drop(node.remove(*key)));
        node.insert("mesh".into(), json!(mesh));
        node.insert("skin".into(), json!(skin));
        Ok(())
    }

    /// Gives every point of a mesh its bones, with the points and their directions where they are in the scene.
    fn weigh(&self, glb: &mut Glb, mesh: &mut Value, place: &Place) -> Result<(), String> {
        let (start, along) = (Vec3::from_array(self.start), Vec3::from_array(self.end) - Vec3::from_array(self.start));
        if !(along.len_sq().is_finite() && along.len_sq() > 0.0) {
            return Err("it starts and ends at the same place".into());
        }
        let still = is_origin(place);
        let (mut least, mut most) = (1.0_f64, 0.0_f64);
        for part in mesh["primitives"].as_array_mut().into_iter().flatten() {
            if part.get("targets").is_some() {
                return Err("it has shapes, which a rig does not take yet".into());
            }
            let read = |name: &str| part["attributes"][name].as_u64().map(|at| glb.numbers(at as usize)).transpose();
            let (points, _) = read("POSITION")?.ok_or("a mesh has no points")?;
            let (normals, tangents) = (read("NORMAL")?, read("TANGENT")?);
            let points: Vec<[f64; 3]> = rows(&points).into_iter().map(|point| place.point(point)).collect();
            let weights: Vec<f64> = points.iter().map(|point| {
                let t = ((Vec3::from_array(*point) - start).dot(along) / along.len_sq()).clamp(0.0, 1.0);
                f64::from((t * t * (3.0 - 2.0 * t)) as f32)
            }).collect();
            (least, most) = weights.iter().fold((least, most), |(least, most), weight| (least.min(*weight), most.max(*weight)));
            // A bone without a weight is written as the first one.
            let bones: Vec<[u8; 4]> = weights.iter().map(|weight| [0, u8::from(*weight > 0.0), 0, 0]).collect();
            let weights: Vec<[f64; 4]> = weights.iter().map(|weight| [1.0 - weight, *weight, 0.0, 0.0]).collect();
            let attributes = &mut part["attributes"];
            attributes["JOINTS_0"] = json!(glb.add_bones(&bones));
            attributes["WEIGHTS_0"] = json!(glb.add(weights.as_flattened(), 4));
            if still {
                continue;
            }
            attributes["POSITION"] = json!(glb.add_points(&points));
            let turned = |direction: [f64; 3], scale: fn(f64, f64) -> f64| {
                let scaled = [0, 1, 2].map(|k| scale(direction[k], place.scale[k]));
                rotate(place.turn, Vec3::from_array(scaled)).normalized().to_array()
            };
            if let Some((normals, _)) = normals {
                let normals: Vec<_> = rows(&normals).into_iter().map(|normal| turned(normal, |v, scale| v / scale)).collect();
                attributes["NORMAL"] = json!(glb.add(normals.as_flattened(), 3));
            }
            if let Some((tangents, _)) = tangents {
                let tangents: Vec<[f64; 4]> = rows(&tangents).into_iter().map(|[x, y, z, side]| {
                    let [x, y, z] = turned([x, y, z], |v, scale| v * scale);
                    [x, y, z, side]
                }).collect();
                attributes["TANGENT"] = json!(glb.add(tangents.as_flattened(), 4));
            }
        }
        let alone = |bone: &str| format!("none of its points goes with '{bone}', so check 'start' and 'end', or hang it from the other bone");
        match (least, most) {
            (_, 0.0) => Err(alone(&self.to)),
            (1.0, _) => Err(alone(&self.from)),
            _ => Ok(()),
        }
    }
}

/// Whether the points of a node are where the scene has them, up to the last digits of a file.
fn is_origin(place: &Place) -> bool {
    let near = |a: f64, b: f64| (a - b).abs() < 1e-7;
    place.at.iter().all(|v| near(*v, 0.0)) && place.scale.iter().all(|v| near(*v, 1.0)) && place.turn[..3].iter().all(|v| near(*v, 0.0))
}

fn take_out(parent: &mut Value, node: usize) {
    let Some(children) = parent["children"].as_array_mut() else { return };
    children.retain(|child| *child != node);
    // glTF has no empty lists.
    if let (true, Some(parent)) = (children.is_empty(), parent.as_object_mut()) {
        parent.remove("children");
    }
}

/// The matrix from the scene into a place.
fn undo(place: &Place) -> Option<[f64; 16]> {
    let inside = |v: Vec3| {
        let turned = rotate(back(place.turn), v).to_array();
        [0, 1, 2].map(|k| turned[k] / place.scale[k])
    };
    let axes = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]].map(|axis| inside(Vec3::from_array(axis)));
    let at = inside(Vec3::from_array(place.at.map(|v| -v)));
    let mut matrix = [0.0; 16];
    for (column, value) in axes.iter().chain([&at]).enumerate() {
        matrix[4 * column..4 * column + 3].copy_from_slice(value);
    }
    matrix[15] = 1.0;
    matrix.iter().all(|v| v.is_finite()).then_some(matrix)
}
