//! The numbers of a GLB file, and the file around them.
//!
//! Two writers make GLB files, one for a part and one for a scene. The bytes of both are laid out here, and
//! each writer says in its own JSON what is where.

use crate::export::PackedGlbPrim;
use serde_json::{Map, Value};

/// An object of JSON. `json!` makes the same one, with about four times the code for each field.
pub(crate) fn object(fields: &mut [(&str, Value)]) -> Value {
    let mut all = Map::new();
    for (name, value) in fields {
        all.insert((*name).to_string(), value.take());
    }
    Value::Object(all)
}

/// A list of numbers in the file. It has a view and an accessor of its own, and both have its number.
struct List {
    start: usize,
    bytes: usize,
    count: usize,
    /// The number that glTF gives the type of the numbers
    component: u32,
    kind: &'static str,
    /// What a graphics card reads it as, by the number of glTF
    target: Option<u32>,
    /// Whole numbers that stand for 0 to 1
    normalized: bool,
    bounds: Option<([f32; 3], [f32; 3])>,
}

const F32: u32 = 5126;
const U16: u32 = 5123;
const U32: u32 = 5125;
const VERTICES: Option<u32> = Some(34962);
const TRIANGLES: Option<u32> = Some(34963);

#[derive(Default)]
pub(crate) struct Numbers {
    pub bin: Vec<u8>,
    lists: Vec<List>,
}

impl Numbers {
    /// Each list begins at a multiple of four.
    pub(crate) fn align(&mut self) {
        self.bin.resize(self.bin.len().next_multiple_of(4), 0);
    }

    /// Describes what is in the file from `start` on, and returns its number.
    fn list(&mut self, start: usize, count: usize, component: u32, kind: &'static str, target: Option<u32>) -> usize {
        let bytes = self.bin.len() - start;
        self.lists.push(List { start, bytes, count, component, kind, target, normalized: false, bounds: None });
        self.lists.len() - 1
    }

    /// Adds a number for each instance or vertex, or several of them in a row.
    pub(crate) fn rows<const N: usize>(&mut self, rows: &[[f32; N]], target: Option<u32>) -> usize {
        self.floats(rows.as_flattened(), N, target)
    }

    fn floats(&mut self, numbers: &[f32], width: usize, target: Option<u32>) -> usize {
        let start = self.bin.len();
        for number in numbers {
            self.bin.extend_from_slice(&number.to_le_bytes());
        }
        self.list(start, numbers.len() / width, F32, ["SCALAR", "VEC2", "VEC3", "VEC4"][width - 1], target)
    }

    /// Adds a primitive, and returns its attributes and the list of its triangles.
    pub(crate) fn primitive(&mut self, p: &PackedGlbPrim) -> (Vec<(&'static str, usize)>, usize) {
        self.align();
        self.bin.reserve(p.positions.len() * 32 + p.indices.len() * 4);
        let places = self.rows(&p.positions, VERTICES);
        self.lists[places].bounds = Some((p.bmin, p.bmax));
        let mut attributes = vec![("POSITION", places), ("NORMAL", self.rows(&p.normals, VERTICES))];
        for (name, numbers, width) in [("TEXCOORD_0", p.uvs.as_flattened(), 2), ("TANGENT", p.tangents.as_flattened(), 4)] {
            if !numbers.is_empty() {
                attributes.push((name, self.floats(numbers, width, VERTICES)));
            }
        }
        if !p.colors.is_empty() {
            let start = self.bin.len();
            for number in p.colors.as_flattened() {
                self.bin.extend_from_slice(&number.to_le_bytes());
            }
            let colors = self.list(start, p.colors.len(), U16, "VEC4", VERTICES);
            self.lists[colors].normalized = true;
            attributes.push(("COLOR_0", colors));
        }

        let start = self.bin.len();
        let component = if p.positions.len() < u16::MAX as usize {
            for at in &p.indices {
                self.bin.extend_from_slice(&(*at as u16).to_le_bytes());
            }
            U16
        } else {
            for at in &p.indices {
                self.bin.extend_from_slice(&at.to_le_bytes());
            }
            U32
        };
        let triangles = self.list(start, p.indices.len(), component, "SCALAR", TRIANGLES);
        self.align();
        (attributes, triangles)
    }

    /// How many lists there are, which is the number of the next view.
    pub(crate) fn count(&self) -> usize {
        self.lists.len()
    }

    /// The views and the accessors as text, with the words in the order of the writer of a part.
    pub(crate) fn as_text(&self) -> (Vec<String>, Vec<String>) {
        let describe = |(at, list): (usize, &List)| {
            let List { start, bytes, count, component, kind, .. } = list;
            let target = list.target.map_or_else(String::new, |target| format!(r#","target":{target}"#));
            let normalized = if list.normalized { r#""normalized":true,"# } else { "" };
            let bounds = list.bounds.map_or_else(String::new, |([x, y, z], [u, v, w])| format!(r#","min":[{x},{y},{z}],"max":[{u},{v},{w}]"#));
            (
                format!(r#"{{"buffer":0,"byteOffset":{start},"byteLength":{bytes}{target}}}"#),
                format!(r#"{{"bufferView":{at},"componentType":{component},{normalized}"count":{count},"type":"{kind}"{bounds}}}"#),
            )
        };
        self.lists.iter().enumerate().map(describe).unzip()
    }

    /// The views and the accessors for the writer of a scene. Its limits have the 64 bits of JSON, which text would lose.
    pub(crate) fn as_values(&self) -> (Vec<Value>, Vec<Value>) {
        let describe = |(at, list): (usize, &List)| {
            let mut view = object(&mut [("buffer", 0.into()), ("byteOffset", list.start.into()), ("byteLength", list.bytes.into())]);
            if let Some(target) = list.target {
                view["target"] = target.into();
            }
            let mut accessor = object(&mut [("bufferView", at.into()), ("componentType", list.component.into()), ("count", list.count.into()), ("type", list.kind.into())]);
            if list.normalized {
                accessor["normalized"] = true.into();
            }
            if let Some((min, max)) = list.bounds {
                accessor["min"] = min.into();
                accessor["max"] = max.into();
            }
            (view, accessor)
        };
        self.lists.iter().enumerate().map(describe).unzip()
    }

    /// The file: its header, the JSON and the numbers.
    pub(crate) fn file(&self, json: String) -> Vec<u8> {
        let mut json = json.into_bytes();
        json.resize(json.len().next_multiple_of(4), b' ');
        let size = |bytes: usize| (bytes as u32).to_le_bytes();
        let total = 12 + 8 + json.len() + 8 + self.bin.len();
        let mut out = Vec::with_capacity(total);
        for part in [&b"glTF"[..], &size(2), &size(total), &size(json.len()), b"JSON", &json, &size(self.bin.len()), b"BIN\0", &self.bin] {
            out.extend_from_slice(part);
        }
        out
    }
}
