//! The movement of a scene as the animation of a glTF file.
//!
//! The file is written as for a still scene, and this adds the animation at its end. So the meshes, the
//! materials and the nodes of a scene that moves are the ones of its first moment.

use crate::instancing::Trs;
use crate::scene::{moved_by, on, Instant, Timeline};
use serde_json::Value;

/// Where a node of the file is at each moment, in the space of its parent. `None` when it would lean.
pub(crate) fn places(node: &Value, track: &[Trs], parent: &Trs, yup: bool, scale: f64) -> Option<Vec<Trs>> {
    // A node with a mesh has numbers of 32 bits, in as few digits as they need. The motion goes on from the same number.
    let is_short = node.get("mesh").is_some();
    let read = |name: &str, side: usize, usual: f64| {
        node[name][side].as_f64().map_or(usual, |number| if is_short { f64::from(number as f32) } else { number })
    };
    let still = Trs {
        translation: std::array::from_fn(|side| read("translation", side, 0.0)),
        rotation: std::array::from_fn(|side| read("rotation", side, if side == 3 { 1.0 } else { 0.0 })),
        scale: std::array::from_fn(|side| read("scale", side, 1.0)),
    };
    let place = |motion: &Trs| match motion.is_identity() {
        true => Some(still),
        false => moved_by(&motion.to_gltf_space(yup, scale), parent, &still),
    };
    track.iter().map(place).collect()
}

/// The nodes that move, by their number in the file, with their place at every moment.
pub(crate) type NodeTracks = Vec<(usize, Vec<Trs>)>;

/// What moves in a file. The bones of the people have a place for each moment, and the nodes one for each instant.
pub(crate) struct Tracks {
    pub people: NodeTracks,
    pub nodes: NodeTracks,
}

/// Adds the animation to a binary glTF file. `tracks` gets the nodes of the file.
pub(crate) fn add_animation(
    glb: &[u8],
    timeline: &Timeline,
    tracks: &mut dyn FnMut(&[Value]) -> Result<Tracks, String>,
) -> Result<Vec<u8>, String> {
    append(glb, &mut |root, added| {
        let nodes = root["nodes"].as_array().map_or(&[][..], Vec::as_slice);
        let tracks = tracks(nodes)?;
        added.animate(root, timeline, &tracks)
    })
}

/// Lets `write` add to a file: its numbers go at the end, and `write` changes the rest.
pub(crate) fn append(glb: &[u8], write: &mut dyn FnMut(&mut Value, &mut Added) -> Result<(), String>) -> Result<Vec<u8>, String> {
    let mut added = Added::default();
    let mut result = Ok(());
    // The last chunk is the binary one, so what is new goes at its end.
    let binary = |glb: &[u8]| 20 + u32::from_le_bytes([glb[12], glb[13], glb[14], glb[15]]) as usize;
    let mut out = crate::export_opts::patch_glb_json(glb, |root| {
        added.start = glb.len() - binary(glb) - 8;
        result = write(root, &mut added).and_then(|()| added.finish(root));
    })?;
    result?;
    let at = binary(&out);
    out.extend(&added.bytes);
    let sizes = [(at, out.len() - at - 8), (8, out.len())];
    for (at, size) in sizes {
        out[at..at + 4].copy_from_slice(&(size as u32).to_le_bytes());
    }
    Ok(out)
}

/// What goes at the end of a file. It is written as text, which takes less code than one value at a time.
#[derive(Default)]
pub(crate) struct Added {
    /// Where the bytes begin in the binary chunk
    start: usize,
    bytes: Vec<u8>,
    views: Vec<String>,
    accessors: Vec<String>,
}

impl Added {
    /// Adds bytes that a file has already, and says where they begin.
    pub(crate) fn raw(&mut self, bytes: &[u8]) -> usize {
        self.bytes.resize((self.start + self.bytes.len()).next_multiple_of(4) - self.start, 0);
        let at = self.start + self.bytes.len();
        self.bytes.extend(bytes);
        self.bytes.resize(self.bytes.len().next_multiple_of(4), 0);
        at
    }

    /// Adds a list of `count` things, which `kind` describes, and gives the number of its accessor.
    pub(crate) fn bytes(&mut self, file: &Value, bytes: &[u8], count: usize, kind: &str) -> usize {
        let last = |name: &str| file[name].as_array().map_or(0, Vec::len) + self.views.len();
        let (view, accessor) = (last("bufferViews"), last("accessors"));
        let at = self.start + self.bytes.len();
        self.bytes.extend(bytes);
        self.views.push(format!(r#"{{"buffer":0,"byteOffset":{at},"byteLength":{}}}"#, bytes.len()));
        self.accessors.push(format!(r#"{{"bufferView":{view},"count":{count},{kind}}}"#));
        accessor
    }

    /// Adds a list of numbers, `width` for each moment.
    pub(crate) fn numbers(&mut self, width: usize, numbers: &[f64], file: &Value, limits: &str) -> usize {
        let kind = ["SCALAR", "", "VEC3", "VEC4"][width - 1];
        let bytes: Vec<u8> = numbers.iter().flat_map(|number| (*number as f32).to_le_bytes()).collect();
        self.bytes(file, &bytes, numbers.len() / width, &format!(r#""componentType":5126,"type":"{kind}"{limits}"#))
    }

    /// Puts what was added in the lists of the file.
    fn finish(&mut self, root: &mut Value) -> Result<(), String> {
        for (name, new) in [("bufferViews", &self.views), ("accessors", &self.accessors)] {
            let new: Value = serde_json::from_str(&format!("[{}]", new.join(","))).map_err(|why| format!("glTF JSON: {why}"))?;
            if let (Some(list), Value::Array(new)) = (root[name].as_array_mut(), new) {
                list.extend(new);
            }
        }
        root["buffers"][0]["byteLength"] = (self.start + self.bytes.len()).into();
        Ok(())
    }

    /// The seconds of an animation, which a sampler goes by.
    pub(crate) fn seconds(&mut self, seconds: &[f64], root: &Value) -> usize {
        let end = seconds.last().copied().unwrap_or(0.0) as f32;
        self.numbers(1, seconds, root, &format!(r#","min":[0],"max":[{end}]"#))
    }

    fn animate(&mut self, root: &mut Value, timeline: &Timeline, tracks: &Tracks) -> Result<(), String> {
        let instants = timeline.instants();
        let moments: Vec<Instant> = instants.iter().copied().filter(|instant| instant.is_moment).collect();
        let apart = apart(&instants);
        let (mut samplers, mut channels) = (Vec::new(), Vec::new());
        // Without a cut they are the same seconds, and they are in the file once.
        let mut inputs: [Option<usize>; 2] = [None; 2];
        let both = tracks.people.iter().map(|track| (0, track)).chain(tracks.nodes.iter().map(|track| (usize::from(!timeline.cuts.is_empty()), track)));
        for (kind, (node, places)) in both {
            let instants = if kind == 0 { &moments } else { &instants };
            for (path, width) in [("translation", 3), ("rotation", 4), ("scale", 3)] {
                let mut numbers: Vec<f64> = Vec::with_capacity(width * instants.len());
                for moment in 0..instants.len() {
                    let place = on(places, moment);
                    let now: &[f64] = match path {
                        "translation" => &place.translation,
                        "rotation" => &place.rotation,
                        _ => &place.scale,
                    };
                    // The same turn has two quaternions, and a player goes straight from one to the next.
                    let before = &numbers[numbers.len().saturating_sub(width)..];
                    let flips = width == 4 && before.iter().zip(now).map(|(a, b)| a * b).sum::<f64>() < 0.0;
                    numbers.extend(now.iter().map(|side| if flips { -side } else { *side }));
                }
                // What stays as the node has it needs no numbers.
                if (width..numbers.len()).all(|at| numbers[at] as f32 == numbers[at - width] as f32) {
                    continue;
                }
                let changes: Vec<usize> = (1..instants.len()).filter(|at| (0..width).any(|side| numbers[at * width + side] as f32 != numbers[(at - 1) * width + side] as f32)).collect();
                // What only jumps needs one key for each place. The last one says how long the motion is.
                let only_jumps = changes.iter().all(|at| instants[*at].is_cut);
                let (input, interpolation) = if only_jumps {
                    let mut keys = [&[0], &changes[..]].concat();
                    if changes.last() != Some(&(instants.len() - 1)) {
                        keys.push(instants.len() - 1);
                    }
                    numbers = keys.iter().flat_map(|at| numbers[at * width..][..width].to_vec()).collect();
                    (self.seconds(&keys.iter().map(|at| instants[*at].second).collect::<Vec<_>>(), root), "STEP")
                } else {
                    if kind == 1 {
                        numbers = apart.iter().flat_map(|(at, _)| numbers[at * width..][..width].to_vec()).collect();
                    }
                    let input = match inputs[kind] {
                        Some(input) => input,
                        None if kind == 1 => *inputs[kind].insert(self.seconds(&apart.iter().map(|(_, second)| *second).collect::<Vec<_>>(), root)),
                        None => *inputs[kind].insert(self.seconds(&instants.iter().map(|instant| instant.second).collect::<Vec<_>>(), root)),
                    };
                    (input, "LINEAR")
                };
                let output = self.numbers(width, &numbers, root, "");
                channels.push(format!(r#"{{"sampler":{},"target":{{"node":{node},"path":"{path}"}}}}"#, samplers.len()));
                samplers.push(format!(r#"{{"input":{input},"output":{output},"interpolation":"{interpolation}"}}"#));
            }
        }
        if channels.is_empty() {
            *self = Self { start: self.start, ..Self::default() };
            return Ok(());
        }
        let text = format!(r#"[{{"name":"motion","samplers":[{}],"channels":[{}]}}]"#, samplers.join(","), channels.join(","));
        root["animations"] = serde_json::from_str(&text).map_err(|why| format!("glTF JSON: {why}"))?;
        Ok(())
    }
}

/// How long before a cut the key before it is, in seconds. Blender makes one key of two that are less than a
/// hundredth of a frame apart, and then what moves goes straight through the cut.
const BEFORE_A_CUT: f64 = 5e-4;

/// The instants that get a key, with its second. A moment that is too close to a cut has none: the keys of the
/// cut say the same.
fn apart(instants: &[Instant]) -> Vec<(usize, f64)> {
    let mut keys: Vec<(usize, f64)> = Vec::with_capacity(instants.len());
    let is_free = |at: usize| at > 0 && at + 1 < instants.len() && instants[at].is_moment && !instants[at].is_cut;
    for (at, instant) in instants.iter().enumerate() {
        let is_before = !instant.is_cut && !instant.is_moment;
        let Some(&(last, known)) = keys.last() else {
            keys.push((at, instant.second));
            continue;
        };
        if !is_before {
            if !(is_free(at) && instants[last].is_cut && instant.second - known < BEFORE_A_CUT) {
                keys.push((at, instant.second));
            }
            continue;
        }
        let second = instant.second - BEFORE_A_CUT;
        if is_free(last) && second - known < BEFORE_A_CUT {
            keys.pop();
        }
        let known = keys.last().map_or(0.0, |(_, second)| *second);
        keys.push((at, if second > known { second } else { 0.5 * (known + instant.second) }));
    }
    keys
}
