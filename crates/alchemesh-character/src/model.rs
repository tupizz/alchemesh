//! A file with its bones, skin and clips, and any moment of them.

use crate::bind::Bone;
use crate::file::Glb;
use crate::place::{between, unit, Place, STILL};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// The longest clip that gets new keys, in seconds. A wrong number asks for hours, and would never end.
pub(crate) const LONGEST: f64 = 600.0;

/// Every node of a file at one moment, each in its parent, and the shapes of its faces.
#[derive(Debug, Clone, PartialEq)]
pub struct Pose {
    pub(crate) nodes: Vec<Place>,
    /// For each node, how much of each shape of its mesh
    pub(crate) shapes: Vec<Vec<f64>>,
}

pub(crate) struct Node {
    pub name: String,
    pub parent: Option<usize>,
    pub rest: Place,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum What {
    At,
    Turn,
    Scale,
    Shapes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Way {
    Step,
    Linear,
    Spline,
}

#[derive(Clone)]
pub(crate) struct Channel {
    /// Its place in the file. A new one has none.
    pub index: Option<usize>,
    pub node: usize,
    pub what: What,
    pub way: Way,
    pub times: Vec<f64>,
    pub values: Vec<f64>,
    pub width: usize,
    pub changed: bool,
}

pub(crate) struct Clip {
    pub name: String,
    pub channels: Vec<Channel>,
}

struct Mesh {
    node: usize,
    skin: Option<usize>,
    points: Vec<[f64; 3]>,
    triangles: Vec<[usize; 3]>,
    /// Named parts of the skin, as the palm of a hand
    regions: BTreeMap<String, Vec<usize>>,
    shapes: Vec<Vec<[f64; 3]>>,
    bones: Vec<Vec<(usize, f64)>>,
}

struct Skin {
    joints: Vec<usize>,
    inverse: Vec<[f64; 16]>,
}

/// A GLB with a character.
pub struct Model {
    pub(crate) glb: Glb,
    pub(crate) nodes: Vec<Node>,
    /// Parents before children
    order: Vec<usize>,
    pub(crate) clips: Vec<Clip>,
    meshes: Vec<Mesh>,
    skins: Vec<Skin>,
    /// The names that a project has already found
    pub(crate) bound: BTreeMap<String, usize>,
}

pub(crate) fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map_or(&[], Vec::as_slice)
}

fn index(value: &Value, count: usize) -> Option<usize> {
    value.as_u64().map(|v| v as usize).filter(|v| *v < count)
}

fn floats<const N: usize>(value: &Value, default: [f64; N]) -> Result<[f64; N], String> {
    if value.is_null() {
        return Ok(default);
    }
    let read: Option<Vec<f64>> = value.as_array().and_then(|all| all.iter().map(Value::as_f64).collect());
    read.and_then(|all| all.try_into().ok()).ok_or_else(|| format!("{value} is not {N} numbers"))
}

pub(crate) fn rows<const N: usize>(numbers: &[f64]) -> Vec<[f64; N]> {
    numbers.chunks_exact(N).map(|row| std::array::from_fn(|k| row[k])).collect()
}

/// Every three numbers are the same, up to the last digits of a file. A spline has its slopes among them.
fn is_even(scales: &[f64]) -> bool {
    let largest = scales.iter().fold(0.0, |most: f64, value| most.max(value.abs()));
    scales.chunks_exact(3).all(|scale| scale.iter().all(|value| (value - scale[0]).abs() <= 1e-5 * largest))
}

impl Model {
    pub fn open(file: &[u8]) -> Result<Self, String> {
        Self::from_glb(Glb::open(file)?)
    }

    pub(crate) fn from_glb(glb: Glb) -> Result<Self, String> {
        let (nodes, order) = nodes(&glb.json)?;
        let mut model = Self { nodes, order, clips: Vec::new(), meshes: Vec::new(), skins: Vec::new(), bound: BTreeMap::new(), glb };
        model.read_skins()?;
        model.read_meshes()?;
        model.read_clips()?;
        model.refuse_shears()?;
        Ok(model)
    }

    /// Under an uneven scale a child that turns is sheared, and a [`Place`] cannot say that.
    fn refuse_shears(&self) -> Result<(), String> {
        let has_children = |node: usize| self.nodes.iter().any(|other| other.parent == Some(node));
        let advice = "Apply the scale to its mesh, or make it the same along the three axes";
        if let Some((_, node)) = self.nodes.iter().enumerate().find(|(at, node)| !is_even(&node.rest.scale) && has_children(*at)) {
            return Err(format!("'{}' has an uneven scale, which would shear what hangs from it. {advice}", node.name));
        }
        for clip in &self.clips {
            if let Some(channel) = clip.channels.iter().find(|channel| channel.what == What::Scale && !is_even(&channel.values) && has_children(channel.node)) {
                return Err(format!("'{}' gets an uneven scale in the clip '{}', which would shear what hangs from it. {advice}", self.nodes[channel.node].name, clip.name));
            }
        }
        Ok(())
    }

    fn read_skins(&mut self) -> Result<(), String> {
        for skin in list(&self.glb.json, "skins") {
            let joints: Option<Vec<usize>> = list(skin, "joints").iter().map(|joint| index(joint, self.nodes.len())).collect();
            let joints = joints.ok_or("a skin has a bone that is not a node")?;
            let mut inverse = vec![[1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.]; joints.len()];
            if let Some(accessor) = skin["inverseBindMatrices"].as_u64() {
                inverse = rows(&self.glb.numbers(accessor as usize)?.0);
            }
            if inverse.len() < joints.len() {
                return Err("a skin has fewer matrices than bones".into());
            }
            self.skins.push(Skin { joints, inverse });
        }
        Ok(())
    }

    fn read_meshes(&mut self) -> Result<(), String> {
        for (at, node) in list(&self.glb.json, "nodes").iter().enumerate() {
            let Some(mesh) = node["mesh"].as_u64() else { continue };
            let skin = node["skin"].as_u64().map(|skin| skin as usize);
            let bones_of = skin.map(|skin| self.skins.get(skin).map(|skin| skin.joints.len()).ok_or("a mesh asks for a skin that is not there")).transpose()?;
            let mut all = Mesh { node: at, skin, points: Vec::new(), triangles: Vec::new(), regions: BTreeMap::new(), shapes: Vec::new(), bones: Vec::new() };
            for part in list(&self.glb.json["meshes"][mesh as usize], "primitives") {
                let read = |value: &Value| value.as_u64().map(|accessor| self.glb.numbers(accessor as usize)).transpose();
                let attributes = &part["attributes"];
                let first = all.points.len();
                all.points.extend(rows::<3>(&read(&attributes["POSITION"])?.ok_or("a mesh has no points")?.0));
                let corners = match read(&part["indices"])? {
                    Some((corners, _)) => corners.iter().map(|corner| *corner as usize).collect(),
                    None => (0..all.points.len() - first).collect::<Vec<_>>(),
                };
                if corners.iter().any(|corner| *corner >= all.points.len() - first) {
                    return Err("a triangle has a corner that is not in its mesh".into());
                }
                // Lines, points and strips have no triangles to measure, and they stay in the file.
                if part["mode"].as_u64().unwrap_or(4) == 4 {
                    all.triangles.extend(corners.chunks_exact(3).map(|three| [0, 1, 2].map(|k| first + three[k])));
                }
                for (name, points) in part["extras"]["regions"].as_object().into_iter().flatten() {
                    let points = points.as_array().into_iter().flatten().filter_map(Value::as_u64).filter_map(|point| first.checked_add(point as usize));
                    all.regions.entry(name.clone()).or_default().extend(points.filter(|point| *point < all.points.len()));
                }
                let targets = list(part, "targets");
                all.shapes.resize(all.shapes.len().max(targets.len()), vec![[0.0; 3]; first]);
                for (shape, target) in all.shapes.iter_mut().zip(targets) {
                    shape.extend(rows::<3>(&read(&target["POSITION"])?.unwrap_or_default().0));
                }
                for shape in &mut all.shapes {
                    shape.resize(all.points.len(), [0.0; 3]);
                }
                let Some(bones_of) = bones_of else { continue };
                let mut bones: Vec<Vec<(usize, f64)>> = vec![Vec::new(); all.points.len() - first];
                for set in 0.. {
                    let [joints, weights] = [format!("JOINTS_{set}"), format!("WEIGHTS_{set}")].map(|name| read(&attributes[&*name]));
                    let (Some((joints, _)), Some((weights, _))) = (joints?, weights?) else { break };
                    for (point, (joints, weights)) in bones.iter_mut().zip(joints.chunks_exact(4).zip(weights.chunks_exact(4))) {
                        point.extend(joints.iter().map(|joint| *joint as usize).zip(weights.iter().copied()).filter(|(_, weight)| *weight != 0.0));
                    }
                }
                for point in &mut bones {
                    let sum: f64 = point.iter().map(|(_, weight)| weight).sum();
                    if sum <= 0.0 || point.iter().any(|(bone, _)| *bone >= bones_of) {
                        return Err("a point of the skin has no bone, or one that is not in the skin".into());
                    }
                    point.iter_mut().for_each(|(_, weight)| *weight /= sum);
                }
                all.bones.extend(bones);
            }
            self.meshes.push(all);
        }
        Ok(())
    }

    fn read_clips(&mut self) -> Result<(), String> {
        for (at, animation) in list(&self.glb.json, "animations").iter().enumerate() {
            let name = animation["name"].as_str().map_or_else(|| format!("clip {at}"), String::from);
            let mut channels = Vec::new();
            for (index_of, channel) in list(animation, "channels").iter().enumerate() {
                let target = &channel["target"];
                let (what, wide) = match target["path"].as_str() {
                    Some("translation") => (What::At, 3),
                    Some("rotation") => (What::Turn, 4),
                    Some("scale") => (What::Scale, 3),
                    Some("weights") => (What::Shapes, 0),
                    // An extension moves something else, as the colour of a lamp. It stays in the file.
                    _ => continue,
                };
                let Some(node) = index(&target["node"], self.nodes.len()) else { continue };
                let wrong = || format!("'{name}' has a channel with keys that do not match");
                let sampler = channel["sampler"].as_u64().map(|sampler| &animation["samplers"][sampler as usize]).ok_or_else(wrong)?;
                let numbers = |key: &str| self.glb.numbers(sampler[key].as_u64().ok_or_else(wrong)? as usize).map(|(numbers, _)| numbers);
                let (times, values) = (numbers("input")?, numbers("output")?);
                let way = match sampler["interpolation"].as_str() {
                    None | Some("LINEAR") => Way::Linear,
                    Some("STEP") => Way::Step,
                    Some("CUBICSPLINE") => Way::Spline,
                    Some(other) => return Err(format!("'{name}' goes between its keys by {other}, which glTF does not have")),
                };
                let each = if way == Way::Spline { 3 } else { 1 };
                let width = if wide > 0 { wide } else { values.len() / (each * times.len().max(1)) };
                if times.is_empty() || width == 0 || values.len() != each * width * times.len() || times.windows(2).any(|two| two[0] >= two[1]) {
                    return Err(wrong());
                }
                channels.push(Channel { index: Some(index_of), node, what, way, times, values, width, changed: false });
            }
            self.clips.push(Clip { name, channels });
        }
        Ok(())
    }

    /// The base document. Pending clip edits are materialized by [`Self::save`].
    pub fn json(&self) -> &Value {
        &self.glb.json
    }

    /// A node by its name, or by enough of its path to be the only one: `arm_l/elbow`.
    pub(crate) fn find(&self, name: &str) -> Result<usize, String> {
        if let Some(node) = self.bound.get(name) {
            return Ok(*node);
        }
        let mut found: Vec<usize> = (0..self.nodes.len()).filter(|node| self.nodes[*node].name == name).collect();
        if found.is_empty() && name.contains('/') {
            let end = format!("/{name}");
            found = (0..self.nodes.len()).filter(|node| format!("/{}", self.path(*node)).ends_with(&end)).collect();
        }
        match found[..] {
            [] => Err(format!("there is no node '{name}' in the file")),
            [node] => Ok(node),
            [a, b, ..] => Err(format!("there are two nodes '{name}' in the file, so the name does not say which: '{}' or '{}'", self.path(a), self.path(b))),
        }
    }

    /// The names from the top of the scene to a node.
    pub(crate) fn path(&self, node: usize) -> String {
        let mut names: Vec<&str> = std::iter::successors(Some(node), |node| self.nodes[*node].parent).map(|node| &*self.nodes[node].name).collect();
        names.reverse();
        names.join("/")
    }

    pub(crate) fn bone(&self, node: usize) -> Option<Bone> {
        self.skins.iter().enumerate().find_map(|(skin, Skin { joints, .. })| Some(Bone { skin, at: joints.iter().position(|joint| *joint == node)? }))
    }

    pub(crate) fn clip(&self, name: &str) -> Result<usize, String> {
        self.clips.iter().position(|clip| clip.name == name).ok_or_else(|| {
            let names: Vec<_> = self.clips.iter().map(|clip| &*clip.name).collect();
            format!("there is no clip '{name}' in the file. It has: {}", names.join(", "))
        })
    }

    pub fn clips(&self) -> impl Iterator<Item = &str> {
        self.clips.iter().map(|clip| &*clip.name)
    }

    /// How long a clip is.
    pub fn seconds(&self, clip: &str) -> Option<f64> {
        let at = self.clip(clip).ok()?;
        self.clips[at].channels.iter().filter_map(|channel| channel.times.last().copied()).reduce(f64::max)
    }

    /// A moment of a clip. Before its start and after its end the first and the last pose stay.
    pub fn pose(&self, clip: &str, time: f64) -> Result<Pose, String> {
        if !time.is_finite() {
            return Err("pose time must be finite seconds".into());
        }
        Ok(self.pose_of(&self.clips[self.clip(clip)?].channels, time))
    }

    pub(crate) fn pose_of(&self, channels: &[Channel], time: f64) -> Pose {
        let mut pose = Pose { nodes: self.nodes.iter().map(|node| node.rest).collect(), shapes: vec![Vec::new(); self.nodes.len()] };
        for mesh in &self.meshes {
            pose.shapes[mesh.node] = self.rest_shapes(mesh);
        }
        for channel in channels {
            let value = channel.at(time);
            let node = &mut pose.nodes[channel.node];
            match (channel.what, &value[..]) {
                (What::At, [x, y, z]) => node.at = [*x, *y, *z],
                (What::Scale, [x, y, z]) => node.scale = [*x, *y, *z],
                (What::Turn, [x, y, z, w]) => node.turn = unit([*x, *y, *z, *w]),
                _ => pose.shapes[channel.node] = value,
            }
        }
        pose
    }

    fn rest_shapes(&self, mesh: &Mesh) -> Vec<f64> {
        let node = &self.glb.json["nodes"][mesh.node];
        let of_mesh = node["mesh"].as_u64().map_or(&Value::Null, |mesh| &self.glb.json["meshes"][mesh as usize]);
        let given = [node, of_mesh].into_iter().find_map(|owner| owner["weights"].as_array());
        (0..mesh.shapes.len()).map(|at| given.and_then(|all| all.get(at)?.as_f64()).unwrap_or(0.0)).collect()
    }

    /// Every node in the scene.
    pub(crate) fn places(&self, pose: &Pose) -> Vec<Place> {
        let mut places = vec![Place::ORIGIN; self.nodes.len()];
        for node in &self.order {
            places[*node] = self.nodes[*node].parent.map_or(pose.nodes[*node], |parent| places[parent].of(&pose.nodes[*node]));
        }
        places
    }

    /// Whether a node hangs from another one, at any depth, or is that one.
    pub(crate) fn hangs(&self, node: usize, from: usize) -> bool {
        std::iter::successors(Some(node), |node| self.nodes[*node].parent).any(|node| node == from)
    }

    /// Where a node is in the scene.
    pub fn place(&self, node: &str, pose: &Pose) -> Option<Place> {
        let node = self.find(node).ok()?;
        self.places(pose).get(node).copied()
    }

    /// The points of a mesh in the scene, moved by the shapes and by the weights of the bones, as they are
    /// on the screen. `node` is the one that has the mesh, and the order is the one of the file.
    pub fn surface(&self, node: &str, pose: &Pose) -> Option<Vec<[f64; 3]>> {
        let count = self.mesh(node)?.points.len();
        self.points(node, pose, 0..count)
    }

    fn mesh(&self, node: &str) -> Option<&Mesh> {
        let node = self.find(node).ok()?;
        self.meshes.iter().find(|mesh| mesh.node == node)
    }

    /// Every mesh at rest, by the node that has it.
    pub(crate) fn surfaces(&self) -> Vec<(usize, Vec<[f64; 3]>)> {
        let rest = self.pose_of(&[], 0.0);
        self.meshes.iter().map(|mesh| (mesh.node, self.placed(mesh, &rest, 0..mesh.points.len()))).collect()
    }

    /// Some points of a [`Model::surface`], without the work for the other ones.
    pub fn points(&self, node: &str, pose: &Pose, which: impl IntoIterator<Item = usize>) -> Option<Vec<[f64; 3]>> {
        Some(self.placed(self.mesh(node)?, pose, which))
    }

    fn placed(&self, mesh: &Mesh, pose: &Pose, which: impl IntoIterator<Item = usize>) -> Vec<[f64; 3]> {
        let node = mesh.node;
        let places = self.places(pose);
        let which: Vec<usize> = which.into_iter().filter(|at| *at < mesh.points.len()).collect();
        let shaped = which.iter().map(|at| {
            let (at, mut point) = (*at, mesh.points[*at]);
            for (shape, much) in mesh.shapes.iter().zip(&pose.shapes[node]) {
                (0..3).for_each(|k| point[k] += much * shape[at][k]);
            }
            point
        });
        let Some(skin) = mesh.skin.and_then(|skin| self.skins.get(skin)) else {
            return shaped.map(|point| places[node].point(point)).collect();
        };
        let bent = shaped.zip(&which).map(|([x, y, z], at)| {
            let bones = &mesh.bones[*at];
            let mut sum = [0.0; 3];
            for (bone, weight) in bones {
                let m = &skin.inverse[*bone];
                let inside = [0, 1, 2].map(|k| m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]);
                let placed = places[skin.joints[*bone]].point(inside);
                (0..3).for_each(|k| sum[k] += weight * placed[k]);
            }
            sum
        });
        bent.collect()
    }

    /// The corners of the triangles of a mesh, as places in its [`Model::surface`].
    pub fn triangles(&self, node: &str) -> Option<&[[usize; 3]]> {
        self.mesh(node).map(|mesh| &mesh.triangles[..])
    }

    /// The points of a named part of a mesh, as places in its [`Model::surface`]. A file names them in the
    /// `extras.regions` of a primitive.
    pub fn region(&self, node: &str, name: &str) -> Option<&[usize]> {
        self.mesh(node)?.regions.get(name).map(|points| &points[..])
    }

    /// Puts another place of a node at rest in the file.
    pub(crate) fn move_rest(&mut self, node: usize, by: [f64; 3]) {
        let at = &mut self.nodes[node].rest.at;
        (0..3).for_each(|k| at[k] += by[k]);
        let at = *at;
        self.glb.change()["nodes"][node]["translation"] = json!(at);
    }

    /// Writes the channels that changed, and leaves everything else of the file as it is.
    pub(crate) fn write_clips(&mut self) {
        for (animation, clip) in self.clips.iter_mut().enumerate() {
            Self::write_channels(&mut self.glb, animation, &mut clip.channels);
        }
    }

    pub(crate) fn write_channels(glb: &mut Glb, animation: usize, channels: &mut [Channel]) {
        let mut inputs: Vec<(Vec<f64>, usize)> = Vec::new();
        for channel in channels.iter_mut().filter(|channel| channel.changed) {
            let input = match inputs.iter().find(|(times, _)| *times == channel.times) {
                Some((_, input)) => *input,
                None => {
                    let input = glb.add(&channel.times, 1);
                    inputs.push((channel.times.clone(), input));
                    input
                }
            };
            let output = glb.add(&channel.values, if channel.what == What::Shapes { 1 } else { channel.width });
            let way = match channel.way { Way::Step => "STEP", Way::Linear => "LINEAR", Way::Spline => "CUBICSPLINE" };
            let path = match channel.what { What::At => "translation", What::Turn => "rotation", What::Scale => "scale", What::Shapes => "weights" };
            let animation = &mut glb.change()["animations"][animation];
            let mut push = |list: &str, value: Value| animation[list].as_array_mut().map_or(0, |all| { all.push(value); all.len() - 1 });
            let sampler = push("samplers", json!({"input": input, "output": output, "interpolation": way}));
            match channel.index {
                Some(index) => animation["channels"][index]["sampler"] = json!(sampler),
                None => channel.index = Some(push("channels", json!({"sampler": sampler, "target": {"node": channel.node, "path": path}}))),
            }
            channel.changed = false;
        }
    }

    /// The file. Without a change it has the same bytes as the one that opened.
    pub fn save(&self) -> Vec<u8> {
        let mut output = None;
        for (index, clip) in self.clips.iter().enumerate() {
            let mut changes: Vec<_> = clip.channels.iter().filter(|c| c.changed).cloned().collect();
            if changes.is_empty() {
                continue;
            }
            let glb = output.get_or_insert_with(|| self.glb.snapshot());
            if glb.json["animations"][index].is_null() {
                glb.push("animations", json!({"name":clip.name,"channels":[],"samplers":[]}));
            }
            Self::write_channels(glb, index, &mut changes);
        }
        output.as_ref().unwrap_or(&self.glb).save()
    }
}

impl Channel {
    /// The value at a time, by the rules of glTF.
    pub fn at(&self, time: f64) -> Vec<f64> {
        let Self { times, values, width, way, .. } = self;
        let key = |at: usize, part: usize| {
            let start = if *way == Way::Spline { (3 * at + part) * width } else { at * width };
            &values[start..start + width]
        };
        let next = times.partition_point(|key| *key <= time);
        if next == 0 || next == times.len() || *way == Way::Step {
            return key(next.saturating_sub(1), 1).to_vec();
        }
        let (a, b, span) = (next - 1, next, times[next] - times[next - 1]);
        let t = (time - times[a]) / span;
        match (way, self.what) {
            (Way::Spline, _) => {
                let (t2, t3) = (t * t, t * t * t);
                let [p0, m0, p1, m1] = [key(a, 1), key(a, 2), key(b, 1), key(b, 0)];
                (0..*width).map(|k| (2.0 * t3 - 3.0 * t2 + 1.0) * p0[k] + span * (t3 - 2.0 * t2 + t) * m0[k] + (3.0 * t2 - 2.0 * t3) * p1[k] + span * (t3 - t2) * m1[k]).collect()
            }
            (_, What::Turn) => {
                let turn = |at| std::array::from_fn(|k| key(at, 1)[k]);
                between(turn(a), turn(b), t).to_vec()
            }
            _ => key(a, 1).iter().zip(key(b, 1)).map(|(a, b)| a + (b - a) * t).collect(),
        }
    }
}

pub(crate) fn nodes(json: &Value) -> Result<(Vec<Node>, Vec<usize>), String> {
    let all = list(json, "nodes");
    let mut nodes: Vec<Node> = Vec::new();
    for (at, node) in all.iter().enumerate() {
        let name = node["name"].as_str().map_or_else(|| format!("node {at}"), String::from);
        if node.get("matrix").is_some() {
            return Err(format!("'{name}' has a matrix, and a clip needs its place, turn and scale apart"));
        }
        let rest = Place { at: floats(&node["translation"], [0.0; 3])?, turn: unit(floats(&node["rotation"], STILL)?), scale: floats(&node["scale"], [1.0; 3])? };
        nodes.push(Node { name, parent: None, rest });
    }
    for (parent, node) in all.iter().enumerate() {
        for child in list(node, "children") {
            let child = index(child, nodes.len()).ok_or("a node has a child that is not there")?;
            if nodes[child].parent.replace(parent).is_some() {
                return Err(format!("'{}' has two parents", nodes[child].name));
            }
        }
    }
    let mut order: Vec<usize> = (0..nodes.len()).filter(|node| nodes[*node].parent.is_none()).collect();
    let mut next = 0;
    while let Some(parent) = order.get(next).copied() {
        // All child indices were checked above. Visit each edge only once.
        order.extend(list(&all[parent], "children").iter().filter_map(|child| index(child, nodes.len())));
        next += 1;
    }
    if order.len() == nodes.len() {
        return Ok((nodes, order));
    }
    match (0..nodes.len()).find(|node| !order.contains(node)) {
        Some(lost) => Err(format!("'{}' hangs from itself", nodes[lost].name)),
        None => Ok((nodes, order)),
    }
}
