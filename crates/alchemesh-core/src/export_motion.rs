//! The movement of a scene as the animation of a glTF file.
//!
//! The file is written as for a still scene, and this adds the animation at its end. So the meshes, the
//! materials and the nodes of a scene that moves are the ones of its first moment.

use crate::instancing::Trs;
use crate::scene::{moved_by, on, second, Timeline};
use serde_json::Value;

/// Where a node of the file is at each moment, in the space of its parent. `None` when it would lean.
pub(crate) fn places(node: &Value, track: &[Trs], parent: &Trs, yup: bool, scale: f64) -> Option<Vec<Trs>> {
    let read = |name: &str, side: usize, usual: f64| node[name][side].as_f64().unwrap_or(usual);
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
type Tracks = Vec<(usize, Vec<Trs>)>;

/// Adds the animation to a binary glTF file. `tracks` gets the nodes of the file.
pub(crate) fn add_animation(
    glb: &[u8],
    seconds: f64,
    tracks: &mut dyn FnMut(&[Value]) -> Result<Tracks, String>,
) -> Result<Vec<u8>, String> {
    let mut added = Added::default();
    let mut result = Ok(());
    // The last chunk is the binary one, and the animation goes at its end.
    let binary = |glb: &[u8]| 20 + u32::from_le_bytes([glb[12], glb[13], glb[14], glb[15]]) as usize;
    let mut out = crate::export_opts::patch_glb_json(glb, |root| {
        added.start = glb.len() - binary(glb) - 8;
        let nodes = root["nodes"].as_array().map_or(&[][..], Vec::as_slice);
        result = tracks(nodes).and_then(|tracks| added.write(root, seconds, &tracks));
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
struct Added {
    /// Where the bytes begin in the binary chunk
    start: usize,
    bytes: Vec<u8>,
    views: Vec<String>,
    accessors: Vec<String>,
}

impl Added {
    /// Adds a list of numbers, `width` for each moment. `first` is how many accessors the file had.
    fn numbers(&mut self, width: usize, numbers: &[f64], file: &Value, limits: &str) -> usize {
        let count = |name: &str| file[name].as_array().map_or(0, Vec::len) + self.views.len();
        let (view, accessor) = (count("bufferViews"), count("accessors"));
        let at = self.start + self.bytes.len();
        self.bytes.extend(numbers.iter().flat_map(|number| (*number as f32).to_le_bytes()));
        self.views.push(format!(r#"{{"buffer":0,"byteOffset":{at},"byteLength":{}}}"#, 4 * numbers.len()));
        let kind = ["SCALAR", "", "VEC3", "VEC4"][width - 1];
        let length = numbers.len() / width;
        self.accessors.push(format!(r#"{{"bufferView":{view},"componentType":5126,"count":{length},"type":"{kind}"{limits}}}"#));
        accessor
    }

    fn write(&mut self, root: &mut Value, length: f64, tracks: &[(usize, Vec<Trs>)]) -> Result<(), String> {
        let seconds: Vec<f64> = (0..Timeline::moments(length)).map(|moment| second(length, moment)).collect();
        let input = self.numbers(1, &seconds, root, &format!(r#","min":[0],"max":[{}]"#, length as f32));
        let (mut samplers, mut channels) = (Vec::new(), Vec::new());
        for (node, places) in tracks {
            for (path, width) in [("translation", 3), ("rotation", 4), ("scale", 3)] {
                let mut numbers: Vec<f64> = Vec::with_capacity(width * seconds.len());
                for moment in 0..seconds.len() {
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
                let output = self.numbers(width, &numbers, root, "");
                channels.push(format!(r#"{{"sampler":{},"target":{{"node":{node},"path":"{path}"}}}}"#, samplers.len()));
                samplers.push(format!(r#"{{"input":{input},"output":{output},"interpolation":"LINEAR"}}"#));
            }
        }
        if channels.is_empty() {
            self.bytes.clear();
            return Ok(());
        }
        let (views, accessors, samplers, channels) = (self.views.join(","), self.accessors.join(","), samplers.join(","), channels.join(","));
        let text = format!(r#"[[{views}],[{accessors}],[{{"name":"motion","samplers":[{samplers}],"channels":[{channels}]}}]]"#);
        let mut new: Value = serde_json::from_slice(text.as_bytes()).map_err(|why| format!("glTF JSON: {why}"))?;
        for (at, name) in ["bufferViews", "accessors"].into_iter().enumerate() {
            if let (Some(list), Value::Array(new)) = (root[name].as_array_mut(), new[at].take()) {
                list.extend(new);
            }
        }
        root["animations"] = new[2].take();
        root["buffers"][0]["byteLength"] = (self.start + self.bytes.len()).into();
        Ok(())
    }
}
