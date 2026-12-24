//! Reads a GLB for comparison, keeping what the file says about each node.
//!
//! This reader is separate from `alchemesh-core` on purpose. The importer there bakes node
//! transforms into vertices, so a check built on it could not see a lost pivot.
//! Anything this reader does not understand becomes an explicit reason, never a guess.
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub(crate) type V3 = [f64; 3];

/// Column vectors of the linear part, then the translation. Metres, glTF axes.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Affine {
    pub cols: [V3; 3],
    pub origin: V3,
}

impl Affine {
    pub fn vector(&self, v: V3) -> V3 {
        [0, 1, 2].map(|i| (0..3).map(|c| self.cols[c][i] * v[c]).sum())
    }

    pub fn point(&self, p: V3) -> V3 {
        add(self.vector(p), self.origin)
    }

    fn then(&self, child: &Self) -> Self {
        Self {
            cols: child.cols.map(|c| self.vector(c)),
            origin: self.point(child.origin),
        }
    }

    pub fn determinant(&self) -> f64 {
        dot(self.cols[0], cross(self.cols[1], self.cols[2]))
    }

    /// Transforms a surface normal. Its length is not preserved, and a mirroring transform
    /// turns it around.
    pub fn normal(&self, n: V3) -> V3 {
        let [x, y, z] = self.cols;
        let cofactors = Self {
            cols: [cross(y, z), cross(z, x), cross(x, y)],
            origin: [0.0; 3],
        };
        cofactors.vector(n)
    }
}

pub(crate) fn add(a: V3, b: V3) -> V3 {
    [0, 1, 2].map(|i| a[i] + b[i])
}

pub(crate) fn sub(a: V3, b: V3) -> V3 {
    [0, 1, 2].map(|i| a[i] - b[i])
}

pub(crate) fn dot(a: V3, b: V3) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}

pub(crate) fn cross(a: V3, b: V3) -> V3 {
    [0, 1, 2].map(|i| a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3])
}

pub(crate) fn length(a: V3) -> f64 {
    dot(a, a).sqrt()
}

/// Largest coordinate in absolute value.
pub(crate) fn reach(a: V3) -> f64 {
    a.iter().fold(0.0, |m, v| m.max(v.abs()))
}

pub(crate) struct Node {
    pub name: Option<String>,
    /// Names from the root, joined with `/`. `None` when any of them is missing.
    pub path: Option<String>,
    pub parent: Option<usize>,
    /// Relative to the parent.
    pub local: Affine,
    pub world: Affine,
    /// `world` for a reader that does not normalize rotations first.
    pub as_written: Affine,
    /// Its `matrix` is skewed, which glTF does not allow and readers resolve differently.
    pub skewed: bool,
    /// Largest coordinate that took part in placing this node, for the `f32` error bound.
    pub reach: f64,
    pub mesh: Option<usize>,
    pub camera: Value,
    pub extras: Value,
    pub unsupported: Option<String>,
}

#[derive(Clone, Copy)]
pub(crate) struct Triangle {
    pub primitive: usize,
    pub corners: [usize; 3],
}

pub(crate) struct Primitive {
    pub positions: Vec<V3>,
    /// Every attribute except `POSITION`.
    pub attributes: BTreeMap<String, Vec<[f64; 4]>>,
    pub material: Option<usize>,
}

pub(crate) struct Mesh {
    pub primitives: Vec<Primitive>,
    pub triangles: Vec<Triangle>,
}

pub(crate) struct Document {
    /// Nodes of the scene, parents before children.
    pub nodes: Vec<Node>,
    pub meshes: Vec<Result<Mesh, String>>,
    /// Features outside a static GLB that this check does not cover.
    pub unsupported: Vec<String>,
    json: Value,
    bin: Vec<u8>,
}

/// Extensions whose effect is compared through materials or through decoded accessors.
fn is_known_extension(name: &str) -> bool {
    name.starts_with("KHR_materials_") && name != "KHR_materials_variants"
        || matches!(name, "KHR_texture_transform" | "KHR_mesh_quantization")
}

fn list<'a>(json: &'a Value, key: &str) -> &'a [Value] {
    json[key].as_array().map_or(&[], Vec::as_slice)
}

fn index(value: &Value) -> Option<usize> {
    value.as_u64().and_then(|v| usize::try_from(v).ok())
}

/// An optional index: absent is fine, anything else must be a valid number.
fn optional_index(value: &Value, what: &str) -> Result<Option<usize>, String> {
    match value {
        Value::Null => Ok(None),
        v => index(v)
            .map(Some)
            .ok_or(format!("invalid {what} index {v}")),
    }
}

fn has_extensions(value: &Value) -> Option<String> {
    let names: Vec<&str> = value["extensions"]
        .as_object()?
        .keys()
        .map(String::as_str)
        .collect();
    (!names.is_empty()).then(|| names.join(", "))
}

fn numbers<const N: usize>(value: &Value, default: [f64; N]) -> Result<[f64; N], String> {
    if value.is_null() {
        return Ok(default);
    }
    let parsed: Option<Vec<f64>> = value
        .as_array()
        .and_then(|items| items.iter().map(Value::as_f64).collect());
    parsed
        .and_then(|items| items.try_into().ok())
        .ok_or(format!("expected {N} numbers, found {value}"))
}

fn word(bytes: &[u8], at: usize) -> Option<u32> {
    let raw = bytes.get(at..at.checked_add(4)?)?;
    Some(u32::from_le_bytes(raw.try_into().ok()?))
}

/// Splits the container into its JSON and binary chunks.
fn chunks(bytes: &[u8]) -> Result<(Value, Vec<u8>), String> {
    if bytes.get(..4) != Some(b"glTF") {
        return Err("not a GLB file".into());
    }
    if word(bytes, 4) != Some(2) {
        return Err("not GLB version 2".into());
    }
    if word(bytes, 8).map(|n| n as usize) != Some(bytes.len()) {
        return Err("the length in the header does not match the file".into());
    }
    let mut found: Vec<(&[u8], &[u8])> = Vec::new();
    let mut at = 12;
    while at < bytes.len() {
        let size = word(bytes, at).ok_or("truncated chunk header")? as usize;
        let kind = bytes.get(at + 4..at + 8).ok_or("truncated chunk header")?;
        let end = (at + 8).checked_add(size).ok_or("chunk too large")?;
        found.push((kind, bytes.get(at + 8..end).ok_or("truncated chunk")?));
        at = end;
    }
    let (kind, text) = *found.first().ok_or("no JSON chunk")?;
    if kind != b"JSON" {
        return Err("the first chunk is not JSON".into());
    }
    let json = serde_json::from_slice(text).map_err(|e| format!("invalid JSON chunk: {e}"))?;
    let bin = found.get(1).filter(|(kind, _)| *kind == b"BIN\0");
    Ok((json, bin.map_or_else(Vec::new, |(_, data)| data.to_vec())))
}

/// The transform of a node, and the same one with its rotation taken as written. They differ
/// when the rotation is not exactly a unit quaternion, which files with rounded numbers have.
fn local_transform(node: &Value) -> Result<[Affine; 2], String> {
    if !node["matrix"].is_null() {
        let m: [f64; 16] = numbers(&node["matrix"], [0.0; 16])?;
        if [m[3], m[7], m[11], m[15]] != [0.0, 0.0, 0.0, 1.0] {
            return Err("matrix is not affine".into());
        }
        let matrix = Affine {
            cols: [0, 4, 8].map(|c| [m[c], m[c + 1], m[c + 2]]),
            origin: [m[12], m[13], m[14]],
        };
        return Ok([matrix; 2]);
    }
    let q: [f64; 4] = numbers(&node["rotation"], [0.0, 0.0, 0.0, 1.0])?;
    let scale: V3 = numbers(&node["scale"], [1.0; 3])?;
    let norm = q.iter().map(|v| v * v).sum::<f64>().sqrt();
    if (norm - 1.0).abs() > 1e-3 {
        return Err("rotation is not a unit quaternion".into());
    }
    let origin = numbers(&node["translation"], [0.0; 3])?;
    Ok([q.map(|v| v / norm), q].map(|q| {
        let turn = rotation(q);
        Affine {
            cols: [0, 1, 2].map(|c| turn[c].map(|v| v * scale[c])),
            origin,
        }
    }))
}

/// Columns of the matrix of a quaternion, with the formula that is exact for unit ones.
fn rotation([x, y, z, w]: [f64; 4]) -> [V3; 3] {
    [
        [
            1.0 - 2.0 * (y * y + z * z),
            2.0 * (x * y + z * w),
            2.0 * (x * z - y * w),
        ],
        [
            2.0 * (x * y - z * w),
            1.0 - 2.0 * (x * x + z * z),
            2.0 * (y * z + x * w),
        ],
        [
            2.0 * (x * z + y * w),
            2.0 * (y * z - x * w),
            1.0 - 2.0 * (x * x + y * y),
        ],
    ]
}

impl Document {
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let (json, bin) = chunks(bytes)?;
        let mut doc = Self {
            nodes: Vec::new(),
            meshes: Vec::new(),
            unsupported: Vec::new(),
            json,
            bin,
        };
        doc.find_unsupported();
        doc.read_nodes()?;
        doc.meshes = list(&doc.json, "meshes")
            .iter()
            .map(|m| doc.mesh(m))
            .collect();
        for node in &doc.nodes {
            if node.mesh.is_some_and(|m| m >= doc.meshes.len()) {
                return Err("a node points to a mesh that does not exist".into());
            }
        }
        Ok(doc)
    }

    fn find_unsupported(&mut self) {
        for key in ["animations", "skins"] {
            if !list(&self.json, key).is_empty() {
                self.unsupported.push(key.into());
            }
        }
        for name in list(&self.json, "extensionsRequired") {
            if !name.as_str().is_some_and(is_known_extension) {
                self.unsupported.push(format!("required extension {name}"));
            }
        }
        if list(&self.json, "scenes").len() > 1 {
            self.unsupported.push("more than one scene".into());
        }
    }

    fn read_nodes(&mut self) -> Result<(), String> {
        let all = list(&self.json, "nodes");
        let scene = optional_index(&self.json["scene"], "scene")?.unwrap_or(0);
        let scene = list(&self.json, "scenes").get(scene).ok_or("no scene")?;
        let children_of = |v: &Value, key: &str| -> Result<Vec<usize>, String> {
            list(v, key)
                .iter()
                .map(|i| index(i).ok_or(format!("invalid node index {i}")))
                .collect()
        };
        let mut nodes: Vec<Node> = Vec::with_capacity(all.len());
        let mut seen = vec![false; all.len()];
        let mut stack: Vec<(usize, Option<usize>)> = children_of(scene, "nodes")?
            .into_iter()
            .rev()
            .map(|i| (i, None))
            .collect();
        while let Some((at, parent)) = stack.pop() {
            let source = all.get(at).ok_or("a node index is out of range")?;
            if std::mem::replace(&mut seen[at], true) {
                return Err("a node is reached twice".into());
            }
            let node = read_node(source, parent.map(|p| (p, &nodes[p])))?;
            for child in children_of(source, "children")?.into_iter().rev() {
                stack.push((child, Some(nodes.len())));
            }
            nodes.push(node);
        }
        if seen.contains(&false) {
            self.unsupported.push("nodes outside the scene".into());
        }
        for node in &mut nodes {
            if let Some(camera) = index(&node.camera) {
                node.camera = list(&self.json, "cameras")
                    .get(camera)
                    .cloned()
                    .ok_or("a camera index is out of range")?;
            }
        }
        self.nodes = nodes;
        Ok(())
    }

    fn view(&self, at: &Value) -> Result<(&[u8], &Value), String> {
        let view = index(at)
            .and_then(|i| list(&self.json, "bufferViews").get(i))
            .ok_or("missing buffer view")?;
        if let Some(names) = has_extensions(view) {
            return Err(format!("buffer view extension {names}"));
        }
        let buffer = index(&view["buffer"]).and_then(|i| list(&self.json, "buffers").get(i));
        let buffer = buffer.ok_or("missing buffer")?;
        if index(&view["buffer"]) != Some(0) || !buffer["uri"].is_null() {
            return Err("data outside the GLB binary chunk".into());
        }
        let start = optional_index(&view["byteOffset"], "byte")?.unwrap_or(0);
        let size = index(&view["byteLength"]).ok_or("missing byte length")?;
        let data = start
            .checked_add(size)
            .and_then(|end| self.bin.get(start..end));
        Ok((data.ok_or("a buffer view is out of range")?, view))
    }

    /// Decodes an accessor. Unused components stay zero.
    fn accessor(&self, at: &Value) -> Result<Vec<[f64; 4]>, String> {
        let accessor = index(at)
            .and_then(|i| list(&self.json, "accessors").get(i))
            .ok_or("missing accessor")?;
        if !accessor["sparse"].is_null() {
            return Err("sparse accessor".into());
        }
        if let Some(names) = has_extensions(accessor) {
            return Err(format!("accessor extension {names}"));
        }
        let width = match accessor["type"].as_str() {
            Some("SCALAR") => 1,
            Some("VEC2") => 2,
            Some("VEC3") => 3,
            Some("VEC4") => 4,
            _ => return Err(format!("accessor type {}", accessor["type"])),
        };
        let normalized = accessor["normalized"].as_bool().unwrap_or(false);
        let (size, largest) = match accessor["componentType"].as_u64() {
            Some(5120) => (1, f64::from(i8::MAX)),
            Some(5121) => (1, f64::from(u8::MAX)),
            Some(5122) => (2, f64::from(i16::MAX)),
            Some(5123) => (2, f64::from(u16::MAX)),
            Some(5125) => (4, f64::from(u32::MAX)),
            Some(5126) => (4, 1.0),
            _ => return Err(format!("component type {}", accessor["componentType"])),
        };
        let kind = accessor["componentType"].as_u64();
        let read = |raw: &[u8]| -> f64 {
            let value = match (kind, raw) {
                (Some(5120), [a]) => f64::from(i8::from_le_bytes([*a])),
                (Some(5121), [a]) => f64::from(*a),
                (Some(5122), [a, b]) => f64::from(i16::from_le_bytes([*a, *b])),
                (Some(5123), [a, b]) => f64::from(u16::from_le_bytes([*a, *b])),
                (Some(5125), [a, b, c, d]) => f64::from(u32::from_le_bytes([*a, *b, *c, *d])),
                (_, [a, b, c, d]) => f64::from(f32::from_le_bytes([*a, *b, *c, *d])),
                _ => f64::NAN,
            };
            if normalized {
                (value / largest).max(-1.0)
            } else {
                value
            }
        };
        let (data, view) = self.view(&accessor["bufferView"])?;
        let start = optional_index(&accessor["byteOffset"], "byte")?.unwrap_or(0);
        let count = index(&accessor["count"]).ok_or("missing accessor count")?;
        let stride = optional_index(&view["byteStride"], "stride")?.unwrap_or(size * width);
        if stride < size * width {
            return Err("byte stride smaller than one element".into());
        }
        let end = count
            .checked_sub(1)
            .and_then(|n| n.checked_mul(stride))
            .and_then(|n| n.checked_add(start)?.checked_add(size * width));
        if end.is_none_or(|end| end > data.len()) {
            return Err("an accessor is empty or out of range".into());
        }
        let mut rows = Vec::with_capacity(count);
        for i in 0..count {
            let first = start + i * stride;
            let mut row = [0.0; 4];
            for (c, slot) in row.iter_mut().take(width).enumerate() {
                *slot = read(&data[first + c * size..first + (c + 1) * size]);
                if !slot.is_finite() {
                    return Err("an accessor holds a value that is not finite".into());
                }
            }
            rows.push(row);
        }
        Ok(rows)
    }

    fn mesh(&self, mesh: &Value) -> Result<Mesh, String> {
        if let Some(names) = has_extensions(mesh) {
            return Err(format!("mesh extension {names}"));
        }
        let mut out = Mesh {
            primitives: Vec::new(),
            triangles: Vec::new(),
        };
        for source in list(mesh, "primitives") {
            if let Some(names) = has_extensions(source) {
                return Err(format!("primitive extension {names}"));
            }
            if !source["targets"].is_null() {
                return Err("morph targets".into());
            }
            if !matches!(source["mode"].as_u64(), None | Some(4)) {
                return Err("primitives that are not triangle lists".into());
            }
            let mut attributes = BTreeMap::new();
            for (name, at) in source["attributes"].as_object().ok_or("no attributes")? {
                attributes.insert(name.clone(), self.accessor(at)?);
            }
            let positions: Vec<V3> = attributes
                .remove("POSITION")
                .ok_or("a primitive has no positions")?
                .into_iter()
                .map(|[x, y, z, _]| [x, y, z])
                .collect();
            if attributes
                .values()
                .any(|rows| rows.len() != positions.len())
            {
                return Err("attributes of one primitive differ in length".into());
            }
            let order: Vec<usize> = if source["indices"].is_null() {
                (0..positions.len()).collect()
            } else {
                let rows = self.accessor(&source["indices"])?;
                rows.iter().map(|row| row[0] as usize).collect()
            };
            if order.len() % 3 != 0 || order.iter().any(|i| *i >= positions.len()) {
                return Err("vertex indices are incomplete or out of range".into());
            }
            let primitive = out.primitives.len();
            out.triangles
                .extend(order.chunks_exact(3).map(|t| Triangle {
                    primitive,
                    corners: [t[0], t[1], t[2]],
                }));
            out.primitives.push(Primitive {
                positions,
                attributes,
                material: optional_index(&source["material"], "material")?,
            });
        }
        if out.triangles.is_empty() {
            return Err("a mesh without triangles".into());
        }
        Ok(out)
    }

    /// Everything a material says, with glTF defaults filled in and textures replaced by
    /// their content, so that two files can be compared whatever their numbering.
    pub fn material(&self, at: Option<usize>) -> Result<Value, String> {
        let source = match at {
            None => Value::Object(Map::new()),
            Some(i) => list(&self.json, "materials")
                .get(i)
                .cloned()
                .ok_or("a material index is out of range")?,
        };
        let mut out = serde_json::json!({
            "pbrMetallicRoughness":
                {"baseColorFactor": [1.0, 1.0, 1.0, 1.0], "metallicFactor": 1.0, "roughnessFactor": 1.0},
            "emissiveFactor": [0.0, 0.0, 0.0], "alphaMode": "OPAQUE", "doubleSided": false,
        });
        if source["alphaMode"] == "MASK" {
            out["alphaCutoff"] = 0.5.into();
        }
        overlay(&mut out, source);
        if let Some(fields) = out.as_object_mut() {
            fields.remove("extras");
            if fields["alphaMode"] != "MASK" {
                fields.remove("alphaCutoff");
            }
        }
        self.resolve_textures(&mut out)?;
        Ok(out)
    }

    fn resolve_textures(&self, value: &mut Value) -> Result<(), String> {
        let Some(fields) = value.as_object_mut() else {
            return Ok(());
        };
        for (key, field) in fields {
            if key.ends_with("Texture") && field["index"].is_u64() {
                let mut texture = serde_json::json!({"texCoord": 0});
                match key.as_str() {
                    "normalTexture" => texture["scale"] = 1.0.into(),
                    "occlusionTexture" => texture["strength"] = 1.0.into(),
                    _ => {}
                }
                let picture = self.texture(&field["index"])?;
                overlay(&mut texture, field.take());
                texture["index"] = picture;
                *field = texture;
            } else {
                self.resolve_textures(field)?;
            }
        }
        Ok(())
    }

    fn texture(&self, at: &Value) -> Result<Value, String> {
        let texture = index(at)
            .and_then(|i| list(&self.json, "textures").get(i))
            .ok_or("missing texture")?;
        if let Some(names) = has_extensions(texture) {
            return Err(format!("texture extension {names}"));
        }
        let image = index(&texture["source"])
            .and_then(|i| list(&self.json, "images").get(i))
            .ok_or("missing image")?;
        let (data, _) = self.view(&image["bufferView"])?;
        let mut sampler = serde_json::json!({"wrapS": 10497, "wrapT": 10497});
        if let Some(i) = optional_index(&texture["sampler"], "sampler")? {
            let source = list(&self.json, "samplers")
                .get(i)
                .ok_or("missing sampler")?;
            overlay(&mut sampler, source.clone());
            sampler["name"].take();
        }
        Ok(serde_json::json!({"image sha256": sha256(data), "sampler": sampler}))
    }
}

/// Writes `over` on top of `base`, field by field.
fn overlay(base: &mut Value, over: Value) {
    match (base, over) {
        (Value::Object(base), Value::Object(over)) => {
            for (key, value) in over {
                overlay(base.entry(key).or_insert(Value::Null), value);
            }
        }
        (base, over) => *base = over,
    }
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Whether two axes are out of square by more than `f32` noise, so that no translation,
/// rotation and scale give this transform.
fn is_skewed(m: &Affine) -> bool {
    (0..3).any(|i| {
        let (a, b) = (m.cols[i], m.cols[(i + 1) % 3]);
        dot(a, b).abs() > 1e-6 * length(a) * length(b)
    })
}

fn read_node(source: &Value, parent: Option<(usize, &Node)>) -> Result<Node, String> {
    let [local, written] = local_transform(source)?;
    let name = source["name"]
        .as_str()
        .filter(|n| !n.is_empty())
        .map(str::to_owned);
    let (world, as_written, path, above) = match parent {
        None => (local, written, name.clone(), 0.0),
        Some((_, p)) => (
            p.world.then(&local),
            p.as_written.then(&written),
            p.path
                .as_ref()
                .zip(name.as_ref())
                .map(|(p, n)| format!("{p}/{n}")),
            p.reach,
        ),
    };
    // Written so that NaN fails too.
    let usable = world.determinant().abs() > 0.0
        && [world.cols[0], world.cols[1], world.cols[2], world.origin]
            .iter()
            .all(|v| v.iter().all(|c| c.abs() < 1e30));
    let unsupported = if let Some(names) = has_extensions(source) {
        Some(format!("node extension {names}"))
    } else if !source["skin"].is_null() || !source["weights"].is_null() {
        Some("skin or morph weights".into())
    } else if !usable {
        Some("a transform that flattens or overflows the object".into())
    } else {
        None
    };
    Ok(Node {
        name,
        path,
        parent: parent.map(|(i, _)| i),
        reach: above.max(reach(world.origin)),
        world,
        as_written,
        skewed: !source["matrix"].is_null() && is_skewed(&local),
        local,
        mesh: optional_index(&source["mesh"], "mesh")?,
        camera: source["camera"].clone(),
        extras: source["extras"].clone(),
        unsupported,
    })
}
