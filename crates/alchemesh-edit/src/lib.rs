//! Moves one node of a GLB by rewriting the numbers of its translation and nothing else.
//!
//! The JSON is edited as text, so every other value keeps its spelling, and what follows
//! the JSON (geometry, images, unknown chunks) is copied byte for byte.
//!
//! This crate only writes. Whether the result is right is decided by `alchemesh-verify`, which
//! reads the file with code of its own. `move_node` does not call it: a caller that keeps
//! the bytes has to verify them first. `proposal` does that, and it is the only way from here
//! to a file on disk.
//!
//! `motion` edits a recorded character, and `rig` makes one from a still scene. `alchemesh-character` makes
//! both files.
mod motion;
mod placement;
pub mod proposal;
mod rig;
mod save;

use placement::{add, distance, single, Affine, V3};
use alchemesh_verify::{Request, Up};
use serde::{Deserialize, Deserializer};
use serde_json::value::RawValue;

#[derive(Deserialize)]
struct Root<'a> {
    #[serde(borrow, default)]
    nodes: Vec<&'a RawValue>,
}

/// The fields that place a node. Each number of a position keeps its place in the text.
/// A field given twice is an error here, because readers disagree on which one counts.
#[derive(Deserialize)]
struct Node<'a> {
    #[serde(default, deserialize_with = "present")]
    name: Option<String>,
    #[serde(default)]
    children: Vec<usize>,
    #[serde(borrow, default, deserialize_with = "present")]
    translation: Option<[&'a RawValue; 3]>,
    #[serde(default, deserialize_with = "present")]
    rotation: Option<[f64; 4]>,
    #[serde(default, deserialize_with = "present")]
    scale: Option<V3>,
    #[serde(borrow, default, deserialize_with = "present")]
    matrix: Option<[&'a RawValue; 16]>,
}

/// Accepts an absent field and refuses a null one.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(from: D) -> Result<Option<T>, D::Error> {
    T::deserialize(from).map(Some)
}

fn number(raw: &RawValue) -> Result<f64, String> {
    let value = raw.get().parse().ok().filter(|v: &f64| v.is_finite());
    value.ok_or(format!("has '{}' for a number", raw.get()))
}

fn numbers<const N: usize>(raw: &[&RawValue; N]) -> Result<[f64; N], String> {
    let mut out = [0.0; N];
    for (slot, raw) in out.iter_mut().zip(raw) {
        *slot = number(raw)?;
    }
    Ok(out)
}

impl<'a> Node<'a> {
    fn placement(&self) -> Result<Affine, String> {
        let translation = self.translation.as_ref().map(numbers).transpose()?;
        match &self.matrix {
            None => Affine::from_parts(
                translation.unwrap_or([0.0; 3]),
                self.rotation.unwrap_or([0.0, 0.0, 0.0, 1.0]),
                self.scale.unwrap_or([1.0; 3]),
            ),
            Some(_) if translation.is_some() || self.rotation.is_some() || self.scale.is_some() => {
                Err("has a matrix and also a translation, rotation or scale".into())
            }
            Some(matrix) => Affine::from_matrix(numbers(matrix)?),
        }
    }

    /// The three numbers of the position, wherever this node stores them.
    fn position(&self) -> Option<[&'a RawValue; 3]> {
        let from_matrix = self.matrix.map(|m| [m[12], m[13], m[14]]);
        from_matrix.or(self.translation)
    }
}

struct Scene<'a> {
    text: &'a str,
    raw: Vec<&'a RawValue>,
    nodes: Vec<Node<'a>>,
    parents: Vec<Option<usize>>,
}

impl<'a> Scene<'a> {
    fn parse(text: &'a str) -> Result<Self, String> {
        let root: Root =
            serde_json::from_str(text).map_err(|e| format!("invalid JSON chunk: {e}"))?;
        let nodes = root.nodes.iter().enumerate().map(|(i, raw)| {
            serde_json::from_str(raw.get()).map_err(|e| format!("node {i} is not valid: {e}"))
        });
        let nodes: Vec<Node> = nodes.collect::<Result<_, _>>()?;
        let mut parents = vec![None; nodes.len()];
        for (i, node) in nodes.iter().enumerate() {
            for child in &node.children {
                let slot = parents
                    .get_mut(*child)
                    .ok_or(format!("node {i} has a child {child} that does not exist"))?;
                if slot.replace(i).is_some() {
                    return Err(format!("node {child} hangs from two parents"));
                }
            }
        }
        Ok(Self {
            text,
            raw: root.nodes,
            nodes,
            parents,
        })
    }

    /// From the root to the node, both included.
    fn line(&self, node: usize) -> Result<Vec<usize>, String> {
        let mut line = vec![node];
        let mut at = node;
        while let Some(parent) = self.parents[at] {
            if line.len() == self.nodes.len() {
                return Err(format!("node {node} is inside a cycle"));
            }
            line.push(parent);
            at = parent;
        }
        line.reverse();
        Ok(line)
    }

    /// Finds the only node with this name, or with a path that ends like this.
    fn find(&self, wanted: &str) -> Result<usize, String> {
        let suffix = format!("/{wanted}");
        let mut hits = Vec::new();
        for (i, node) in self.nodes.iter().enumerate() {
            let line = self.line(i)?;
            let names: Option<Vec<&str>> = line
                .iter()
                .map(|i| self.nodes[*i].name.as_deref())
                .collect();
            let path = names.map(|names| names.join("/"));
            let named = node.name.as_deref() == Some(wanted);
            if named
                || path
                    .as_ref()
                    .is_some_and(|p| p == wanted || p.ends_with(&suffix))
            {
                hits.push((
                    i,
                    path.unwrap_or(format!("{wanted} (node {i}, a parent has no name)")),
                ));
            }
        }
        match hits.as_slice() {
            [] => Err(format!(
                "no object is called '{wanted}', and list shows the names in this file"
            )),
            [(node, _)] => Ok(*node),
            several => {
                let paths: Vec<&str> = several.iter().map(|(_, path)| path.as_str()).collect();
                Err(format!(
                    "several objects match '{wanted}', name one of them by its path: {}",
                    paths.join(", ")
                ))
            }
        }
    }

    /// The transforms from the root to the node, both included.
    fn placements(&self, node: usize) -> Result<Vec<Affine>, String> {
        let place = |i: usize| {
            let node = &self.nodes[i];
            let name = node.name.as_deref().unwrap_or("(unnamed)");
            node.placement()
                .map_err(|why| format!("node {i} '{name}' {why}"))
        };
        self.line(node)?.into_iter().map(place).collect()
    }

    /// The JSON text with new numbers for the position of a node.
    fn with_position(&self, node: usize, old: V3, new: V3) -> String {
        let start = |raw: &RawValue| raw.get().as_ptr() as usize - self.text.as_ptr() as usize;
        let Some(numbers) = self.nodes[node].position() else {
            // The node has a name, so its first field can follow this one.
            let at = start(self.raw[node]) + 1;
            let (before, after) = self.text.split_at(at);
            let [x, y, z] = new;
            return format!("{before}\"translation\":[{x},{y},{z}],{after}");
        };
        let mut out = String::with_capacity(self.text.len() + 64);
        let mut copied = 0;
        for (i, raw) in numbers.into_iter().enumerate() {
            // A number that stays the same keeps its spelling.
            if new[i] != single(old[i]) {
                out.push_str(&self.text[copied..start(raw)]);
                out.push_str(&new[i].to_string());
                copied = start(raw) + raw.get().len();
            }
        }
        out.push_str(&self.text[copied..]);
        out
    }
}

fn word(bytes: &[u8], at: usize) -> Option<usize> {
    let raw = bytes.get(at..at + 4)?.try_into().ok()?;
    usize::try_from(u32::from_le_bytes(raw)).ok()
}

/// Splits a GLB into the text of its JSON chunk and everything after that chunk.
fn split(glb: &[u8]) -> Result<(&str, &[u8]), String> {
    if glb.get(..4) != Some(b"glTF") {
        return Err("not a GLB file".into());
    }
    if word(glb, 4) != Some(2) {
        return Err("not GLB version 2".into());
    }
    if word(glb, 8) != Some(glb.len()) {
        return Err("the length in the header does not match the file".into());
    }
    let size = word(glb, 12).filter(|_| glb.get(16..20) == Some(b"JSON"));
    let size = size.ok_or("the first chunk is not JSON")?;
    let (text, rest) = glb[20..]
        .split_at_checked(size)
        .ok_or("truncated JSON chunk")?;
    let text = std::str::from_utf8(text).map_err(|_| "the JSON chunk is not UTF-8")?;
    Ok((text, rest))
}

fn join(text: &str, rest: &[u8]) -> Result<Vec<u8>, String> {
    let text = text.trim_end_matches(' ');
    let size = text.len().next_multiple_of(4);
    let total =
        u32::try_from(20 + size + rest.len()).map_err(|_| "the file is too large for GLB")?;
    let mut out = Vec::with_capacity(20 + size + rest.len());
    out.extend(b"glTF");
    for word in [2, total, size as u32] {
        out.extend(word.to_le_bytes());
    }
    out.extend(b"JSON");
    out.extend(text.as_bytes());
    out.resize(20 + size, b' ');
    out.extend(rest);
    Ok(out)
}

/// From the axes and unit of the request to glTF axes in metres.
fn to_gltf(request: &Request) -> V3 {
    let [x, y, z] = request.translation.map(|c| c * request.unit.metres());
    match request.up {
        Up::Z => [x, z, -y],
        Up::Y => [x, y, z],
    }
}

/// Where the last transform of the list ends up in a reader that works in `f32`.
fn seen_in_single(placements: &[Affine]) -> V3 {
    let world = placements.iter().fold(Affine::IDENTITY, |above, own| {
        above.then(&own.single()).single()
    });
    world.origin
}

/// The file with one node moved, or the reason it cannot be done safely.
pub fn move_node(request: &Request, original: &[u8]) -> Result<Vec<u8>, String> {
    let (text, rest) = split(original)?;
    let scene = Scene::parse(text)?;
    let node = scene.find(&request.node)?;
    let mut placements = scene.placements(node)?;
    let own = placements.len() - 1;
    let above = placements[..own]
        .iter()
        .fold(Affine::IDENTITY, |above, own| above.then(own));
    let by = to_gltf(request);
    let step = above
        .undo(by)
        .ok_or("the parents flatten this object, so no local move matches the request")?;

    let old = placements[own].origin;
    // Rounded to what readers keep, so that the check below and the verifier judge the
    // numbers the next editor will use.
    let new = add(old, step).map(single);
    let before = seen_in_single(&placements);
    placements[own].origin = new;
    let off = distance(seen_in_single(&placements), add(before, by));
    let metres = request.unit.metres();
    if off.is_nan() || off > request.tolerance * metres {
        return Err(format!(
            "single precision, which most readers use, would misplace this object by {:.6} {unit}, more than the tolerance of {} {unit}",
            off / metres,
            request.tolerance,
            unit = request.unit.name(),
        ));
    }
    join(&scene.with_position(node, old, new), rest)
}
