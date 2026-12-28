//! The two chunks of a GLB, and the numbers in them.

use serde_json::{json, Value};

pub(crate) struct Glb {
    /// As it came, for a file that nobody changes
    original: Vec<u8>,
    changed: bool,
    pub json: Value,
    bytes: Vec<u8>,
}

fn number(bytes: &[u8], at: usize) -> Option<usize> {
    let four = bytes.get(at..at.checked_add(4)?)?;
    Some(u32::from_le_bytes([four[0], four[1], four[2], four[3]]) as usize)
}

impl Glb {
    pub fn open(file: &[u8]) -> Result<Self, String> {
        if !file.starts_with(b"glTF") || number(file, 4) != Some(2) {
            return Err("this is not a GLB of glTF 2.0".into());
        }
        let cut = || "the GLB is cut before its end".to_string();
        let whole = number(file, 8).and_then(|size| file.get(..size)).ok_or_else(cut)?;
        let text = number(whole, 12).filter(|_| whole.get(16..20) == Some(b"JSON")).ok_or_else(cut)?;
        let end = text.checked_add(20).ok_or_else(cut)?;
        let json = serde_json::from_slice(whole.get(20..end).ok_or_else(cut)?).map_err(|error| format!("the JSON of the GLB: {error}"))?;
        let bytes = match number(whole, end) {
            Some(size) => {
                let start = end.checked_add(8).ok_or_else(cut)?;
                whole.get(start..start.checked_add(size).ok_or_else(cut)?).ok_or_else(cut)?.to_vec()
            }
            None => Vec::new(),
        };
        Ok(Self { original: file.to_vec(), changed: false, json, bytes })
    }

    /// Refuse to rewrite a container whose extra data would be lost on save.
    pub fn editable(&self) -> Result<(), String> {
        let at = 20 + number(&self.original, 12).ok_or("missing JSON chunk")?;
        if number(&self.original, 8) != Some(self.original.len())
            || self.original.get(at + 4..at + 8) != Some(b"BIN\0")
            || Some(self.original.len()) != number(&self.original, at).and_then(|len| len.checked_add(at + 8))
        {
            return Err("editing requires just the JSON and BIN chunks; keep the original GLB".into());
        }
        if !self.json["buffers"].as_array().is_some_and(|buffers| buffers.len() == 1)
            || self.json["buffers"][0].get("uri").is_some()
            || self.json["buffers"][0]["byteLength"].as_u64().is_none_or(|n| n > self.bytes.len() as u64)
        {
            return Err("pack the character into one embedded GLB buffer before editing".into());
        }
        for field in ["nodes", "meshes", "skins", "animations", "accessors", "bufferViews"] {
            if self.json.get(field).is_some_and(|list| !list.is_array()) {
                return Err(format!("expected a list of {field} in the GLB"));
            }
        }
        Ok(())
    }

    /// Snapshot only at export. Editing a key never copies mesh data.
    pub fn snapshot(&self) -> Self {
        Self { original: Vec::new(), changed: true, json: self.json.clone(), bytes: self.bytes.clone() }
    }

    /// The numbers of an accessor, and how many go together. Whole numbers of a `normalized` one are
    /// parts of 1, as the skin weights and the turns of a small file.
    pub fn numbers(&self, index: usize) -> Result<(Vec<f64>, usize), String> {
        let fail = |what: &str| format!("accessor {index} {what}");
        let accessor = &self.json["accessors"][index];
        if accessor.get("sparse").is_some() {
            return Err(fail("is sparse, and that is not supported yet"));
        }
        let whole = |value: &Value| value.as_u64().map(|v| v as usize);
        let width = match accessor["type"].as_str() {
            Some("SCALAR") => 1,
            Some("VEC2") => 2,
            Some("VEC3") => 3,
            Some("VEC4") => 4,
            Some("MAT4") => 16,
            _ => return Err(fail("has a type that is not supported")),
        };
        let normalized = accessor["normalized"].as_bool() == Some(true);
        let (size, top) = match whole(&accessor["componentType"]) {
            Some(5120) => (1, 127.0),
            Some(5121) => (1, 255.0),
            Some(5122) => (2, 32767.0),
            Some(5123) => (2, 65535.0),
            Some(5125) => (4, f64::from(u32::MAX)),
            Some(5126) => (4, 1.0),
            _ => return Err(fail("has numbers of a kind that is not supported")),
        };
        let component = whole(&accessor["componentType"]);
        let read = |four: &[u8]| match component {
            Some(5120) => f64::from(four[0] as i8),
            Some(5121) => f64::from(four[0]),
            Some(5122) => f64::from(i16::from_le_bytes([four[0], four[1]])),
            Some(5123) => f64::from(u16::from_le_bytes([four[0], four[1]])),
            Some(5125) => f64::from(u32::from_le_bytes([four[0], four[1], four[2], four[3]])),
            _ => f64::from(f32::from_le_bytes([four[0], four[1], four[2], four[3]])),
        };
        let view = whole(&accessor["bufferView"]).map(|view| &self.json["bufferViews"][view]).ok_or_else(|| fail("has no numbers"))?;
        if whole(&view["buffer"]).unwrap_or(0) != 0 || view.get("extensions").is_some() {
            return Err(fail("is outside the GLB or compressed, and that is not supported"));
        }
        let count = whole(&accessor["count"]).ok_or_else(|| fail("has no count"))?;
        let stride = whole(&view["byteStride"]).unwrap_or(width * size);
        if stride < width * size {
            return Err(fail("has a stride smaller than one element"));
        }
        let start = whole(&view["byteOffset"]).unwrap_or(0);
        let part = whole(&view["byteLength"]).and_then(|length| self.bytes.get(start..start.checked_add(length)?));
        let first = whole(&accessor["byteOffset"]).unwrap_or(0);
        let mut numbers = Vec::new();
        for row in 0..count {
            let at = row.checked_mul(stride).and_then(|at| at.checked_add(first));
            let bytes = at.and_then(|at| part?.get(at..at.checked_add(width * size)?)).ok_or_else(|| fail("goes past the end of its numbers"))?;
            numbers.extend(bytes.chunks_exact(size).map(|four| if normalized { (read(four) / top).max(-1.0) } else { read(four) }));
        }
        if numbers.iter().any(|number| !number.is_finite()) {
            return Err(fail("has a number that is not finite"));
        }
        Ok((numbers, width))
    }

    /// Adds numbers to the file, and gives the index of their accessor. The old ones stay.
    pub fn add(&mut self, numbers: &[f64], width: usize) -> usize {
        let floats: Vec<f32> = numbers.iter().map(|number| *number as f32).collect();
        let kind = match width { 1 => "SCALAR", 3 => "VEC3", 16 => "MAT4", _ => "VEC4" };
        let mut accessor = json!({"componentType": 5126, "count": floats.len() / width, "type": kind});
        if width == 1 {
            // glTF asks for the ends of the times.
            accessor["min"] = json!([floats.iter().copied().fold(f32::INFINITY, f32::min)]);
            accessor["max"] = json!([floats.iter().copied().fold(f32::NEG_INFINITY, f32::max)]);
        }
        self.append(floats.iter().flat_map(|number| number.to_le_bytes()), accessor)
    }

    /// Adds the points of a mesh. glTF asks for the corners of the box around them.
    pub fn add_points(&mut self, points: &[[f64; 3]]) -> usize {
        let index = self.add(points.as_flattened(), 3);
        let end = |pick: fn(f32, f32) -> f32| [0, 1, 2].map(|k| points.iter().map(|point| point[k] as f32).reduce(pick));
        let (min, max) = (end(f32::min), end(f32::max));
        self.json["accessors"][index]["min"] = json!(min);
        self.json["accessors"][index]["max"] = json!(max);
        index
    }

    /// Adds the bones of each point of a skin, as places in its list of joints.
    pub fn add_bones(&mut self, bones: &[[u8; 4]]) -> usize {
        let accessor = json!({"componentType": 5121, "count": bones.len(), "type": "VEC4"});
        self.append(bones.as_flattened().iter().copied(), accessor)
    }

    fn append(&mut self, bytes: impl Iterator<Item = u8>, mut accessor: Value) -> usize {
        self.changed = true;
        self.bytes.resize(self.bytes.len().next_multiple_of(4), 0);
        let start = self.bytes.len();
        self.bytes.extend(bytes);
        let view = json!({"buffer": 0, "byteOffset": start, "byteLength": self.bytes.len() - start});
        accessor["bufferView"] = json!(self.push("bufferViews", view));
        self.json["buffers"][0]["byteLength"] = json!(self.bytes.len());
        self.push("accessors", accessor)
    }

    pub fn change(&mut self) -> &mut Value {
        self.changed = true;
        &mut self.json
    }

    pub fn push(&mut self, list: &str, value: Value) -> usize {
        self.changed = true;
        let Value::Array(all) = &mut self.json[list] else {
            self.json[list] = json!([value]);
            return 0;
        };
        all.push(value);
        all.len() - 1
    }

    pub fn save(&self) -> Vec<u8> {
        if !self.changed {
            return self.original.clone();
        }
        let mut text = self.json.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let padded = self.bytes.len().next_multiple_of(4);
        let length = 28 + text.len() + padded;
        let mut file = Vec::with_capacity(length);
        file.extend(b"glTF");
        for number in [2, length, text.len()] {
            file.extend((number as u32).to_le_bytes());
        }
        file.extend(b"JSON");
        file.extend(text);
        file.extend((padded as u32).to_le_bytes());
        file.extend(b"BIN\0");
        file.extend_from_slice(&self.bytes);
        file.resize(length, 0);
        file
    }
}
