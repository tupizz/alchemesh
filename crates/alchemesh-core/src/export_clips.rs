//! The files of a scene that move, in the glTF file of the scene.
//!
//! Each of them goes in as it came: its numbers are copied and nothing is calculated again, so the skeleton, the
//! weights, the shapes and every clip are the ones of the original. A node of the scene carries it to its place.
//! Two of the same file have their own nodes and skins, and the rest is there once.
//!
//! The first animation is what the scene plays, because many players show only that one.

use crate::export::build_gltf_material;
use crate::export_motion::{append, Added};
use crate::instancing::Trs;
use crate::mesh::{Material, PolyMesh};
use crate::import::glb_chunks;
use crate::recording::{index, list, Recording, Way};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::sync::Arc;

/// A part or a copy that is a file, by its place among all of them.
pub(crate) struct Cast<'a> {
    pub at: usize,
    pub recording: &'a Recording,
    /// Where its node has to be
    pub trs: Trs,
    /// A turn that comes before the placement of the node
    pub inner: Option<[f64; 4]>,
    pub mesh: &'a Arc<PolyMesh>,
}

/// The lists of a file whose things others name by their number.
const LISTS: [&str; 10] = ["bufferViews", "accessors", "images", "samplers", "textures", "materials", "meshes", "skins", "nodes", "animations"];
const VIEWS: usize = 0;
const ACCESSORS: usize = 1;
const IMAGES: usize = 2;
const SAMPLERS: usize = 3;
const TEXTURES: usize = 4;
const MATERIALS: usize = 5;
const MESHES: usize = 6;
const SKINS: usize = 7;
const NODES: usize = 8;
const CLIPS: usize = 9;
/// Not a list: where the bytes of the file begin in the new one.
const BYTES: usize = 10;

/// In which list a word counts. Every other number of a file is only a number.
fn list_of(word: &str) -> Option<usize> {
    const WORDS: [(&str, usize); 18] = [
        ("bufferView", VIEWS), ("attributes", ACCESSORS), ("indices", ACCESSORS), ("targets", ACCESSORS), ("inverseBindMatrices", ACCESSORS), ("input", ACCESSORS), ("output", ACCESSORS), ("source", IMAGES), ("sampler", SAMPLERS), ("index", TEXTURES),
        ("material", MATERIALS), ("mesh", MESHES), ("skin", SKINS), ("node", NODES), ("nodes", NODES), ("children", NODES), ("joints", NODES), ("skeleton", NODES),
    ];
    WORDS.iter().find(|(known, _)| *known == word).map(|(_, list)| *list).or((word == "byteOffset").then_some(BYTES))
}

/// A thing of a file for another one, where each list begins at `first`. What a scene does not take along stays out.
fn renumbered(value: &Value, by: Option<usize>, first: &[usize; 11], keeps_extensions: bool) -> Value {
    match value {
        Value::Array(all) => {
            let mut new = Vec::with_capacity(all.len());
            for one in all {
                new.push(renumbered(one, by, first, keeps_extensions));
            }
            Value::Array(new)
        }
        Value::Object(all) => {
            let mut new = Map::new();
            for (name, one) in all {
                if name == "camera" || name == "extensions" && !keeps_extensions {
                    continue;
                }
                // An attribute has a name such as POSITION, and counts as the word above it.
                let by = list_of(name).map(|list| first[list]).or(by.filter(|_| !name.starts_with(|c: char| c.is_ascii_lowercase())));
                let one = if name == "extras" { one.clone() } else { renumbered(one, by, first, keeps_extensions) };
                new.insert(name.clone(), one);
            }
            Value::Object(new)
        }
        _ => match (index(value), by) {
            (Some(at), Some(by)) => (at + by).into(),
            _ => value.clone(),
        },
    }
}

fn array<'a>(root: &'a mut Value, name: &str) -> &'a mut Vec<Value> {
    if !root[name].is_array() {
        root[name] = Value::Array(Vec::new());
    }
    root[name].as_array_mut().expect("it is a list now")
}

/// What is written as text takes less code than one value at a time. Returns its place in the list.
fn push(root: &mut Value, name: &str, text: &str) -> usize {
    let all = array(root, name);
    all.push(serde_json::from_str(text).unwrap_or(Value::Null));
    all.len() - 1
}

/// Puts the things of a list behind those that another one has.
fn append_to(root: &mut Value, name: &str, new: &[Value]) {
    let all = array(root, name);
    for one in new {
        all.push(one.clone());
    }
}

/// The same thing without one of its words. Nothing else in the engine takes a word out, and the code for that is large.
fn without(value: &Value, word: &str) -> Value {
    let mut new = Map::new();
    if let Some(all) = value.as_object() {
        for (name, one) in all {
            // An empty list is not allowed in a file.
            if name != word && one.as_array().is_none_or(|all| !all.is_empty()) {
                new.insert(name.clone(), one.clone());
            }
        }
    }
    Value::Object(new)
}

/// Says once that the file uses an extension.
fn add_name(root: &mut Value, list_of_names: &str, name: &str) {
    if list(root, list_of_names).iter().all(|known| known.as_str() != Some(name)) {
        array(root, list_of_names).push(name.into());
    }
}

/// A file that is in the new one already.
struct Copied<'a> {
    recording: &'a Recording,
    root: Value,
    first: [usize; 11],
    /// Where the meshes of each part are, which can have other colours
    looks: Vec<(&'a Arc<PolyMesh>, usize)>,
    clips: Vec<Value>,
}

/// Copies what all the copies of a file have in common.
fn copy<'a>(root: &mut Value, added: &mut Added, recording: &'a Recording) -> Result<Copied<'a>, String> {
    let (text, bin) = glb_chunks(&recording.file)?;
    let old: Value = serde_json::from_slice(text).map_err(|why| format!("glTF JSON: {why}"))?;
    let mut first = [0; 11];
    first[BYTES] = added.raw(bin);
    for (at, name) in LISTS.iter().enumerate() {
        first[at] = list(root, name).len();
    }
    for name in &LISTS[..MESHES] {
        let mut lists = first;
        if *name != LISTS[VIEWS] {
            lists[BYTES] = 0;
        }
        for one in list(&old, name) {
            let mut one = renumbered(one, None, &lists, true);
            if *name == LISTS[VIEWS] && one["byteOffset"].is_null() {
                one["byteOffset"] = first[BYTES].into();
            }
            array(root, name).push(one);
        }
    }
    first[BYTES] = 0;
    for name in ["extensionsUsed", "extensionsRequired"] {
        for one in list(&old, name) {
            // What is about nodes, cameras and lights stays behind.
            let is_kept = one.as_str().is_some_and(|one| one.contains("_materials_") && !one.ends_with("variants") || one.contains("_texture_") || one.contains("quantization"));
            if is_kept {
                add_name(root, name, one.as_str().unwrap_or_default());
            }
        }
    }
    if old["asset"]["copyright"].is_string() && root["asset"]["copyright"].is_null() {
        root["asset"]["copyright"] = old["asset"]["copyright"].clone();
    }
    Ok(Copied { recording, root: old, first, looks: Vec::new(), clips: Vec::new() })
}

/// The number of a material that the script gave a piece, which was `old` in its file.
fn add_look(root: &mut Value, added: &mut Added, look: &Material, before: Option<&Material>, old: Option<usize>) -> usize {
    let mut used = BTreeSet::new();
    let mut material = build_gltf_material(look, &mut used);
    for name in used {
        add_name(root, "extensionsUsed", name);
    }
    for (image, known, path) in [
        (look.base_color_tex.as_ref(), before.and_then(|before| before.base_color_tex.as_ref()), "/pbrMetallicRoughness/baseColorTexture"),
        (look.finish_tex.as_deref(), before.and_then(|before| before.finish_tex.as_deref()), "/pbrMetallicRoughness/metallicRoughnessTexture"),
        (look.emissive_tex.as_ref(), before.and_then(|before| before.emissive_tex.as_ref()), "/emissiveTexture"),
    ] {
        let Some(image) = image else { continue };
        let mut texture = Value::Null;
        if known == Some(image) {
            texture = root["materials"][old.unwrap_or(usize::MAX)].pointer(path).cloned().unwrap_or_default();
        }
        if texture.is_null() {
            let data = crate::look::pixels(image);
            let start = added.raw(&data);
            let view = push(root, "bufferViews", &format!(r#"{{"buffer":0,"byteOffset":{start},"byteLength":{}}}"#, data.len()));
            let at = push(root, "images", &format!(r#"{{"bufferView":{view},"mimeType":"{}"}}"#, image.mime));
            texture["index"] = push(root, "textures", &format!(r#"{{"source":{at}}}"#)).into();
        }
        match path {
            "/emissiveTexture" => material["emissiveTexture"] = texture,
            "/pbrMetallicRoughness/baseColorTexture" => material["pbrMetallicRoughness"]["baseColorTexture"] = texture,
            _ => crate::export::attach_finish(&mut material, texture),
        }
    }
    let all = array(root, "materials");
    all.push(material);
    all.len() - 1
}

/// Adds the meshes of a part, with the colours that the script gave it, and says where the first one is.
fn add_meshes<'a>(root: &mut Value, added: &mut Added, copied: &mut Copied<'a>, cast: &Cast<'a>) -> usize {
    let changed = cast.recording.changed(cast.mesh);
    for (mesh, first) in &copied.looks {
        if Arc::ptr_eq(mesh, cast.mesh) || changed.is_empty() && cast.recording.changed(mesh).is_empty() {
            return *first;
        }
    }
    let first = list(root, "meshes").len();
    let mut meshes = renumbered(&copied.root["meshes"], None, &copied.first, false);
    // Pieces with one material before and after have one in the file.
    let mut known: Vec<(Option<usize>, u16, usize)> = Vec::new();
    for at in changed {
        let piece = &cast.recording.pieces[at];
        let face = &cast.mesh.faces[piece.faces.start];
        let one = &mut meshes[piece.mesh]["primitives"][piece.primitive];
        let mut new = without(one, "material");
        if let Some(look) = cast.mesh.materials.get(usize::from(face.mat_id)) {
            let old = index(&one["material"]);
            let mut material = None;
            for (before, now, at) in &known {
                if (*before, *now) == (old, face.mat_id) {
                    material = Some(*at);
                }
            }
            let material = material.unwrap_or_else(|| add_look(root, added, look, piece.look.as_ref(), old));
            known.push((old, face.mat_id, material));
            new["material"] = material.into();
        }
        if piece.is_painted() && face.colors.is_empty() {
            new["attributes"] = without(&one["attributes"], "COLOR_0");
        }
        *one = new;
    }
    append_to(root, "meshes", meshes.as_array().map_or(&[], Vec::as_slice));
    copied.looks.push((cast.mesh, first));
    first
}

/// Puts the files in a scene that takes `seconds`. `nodes` has one for each of them, which is there already.
pub(crate) fn add_files(glb: &[u8], casts: &[Cast<'_>], nodes: &[usize], seconds: f64) -> Result<Vec<u8>, String> {
    append(glb, &mut |root, added| {
        let mut files: Vec<Copied<'_>> = Vec::new();
        // For each part, its file and its first node.
        let mut places = Vec::new();
        for (cast, carrier) in casts.iter().zip(nodes) {
            let at = match files.iter().position(|known| known.recording.file == cast.recording.file) {
                Some(at) => at,
                None => {
                    files.push(copy(root, added, cast.recording)?);
                    files.len() - 1
                }
            };
            let copied = &mut files[at];
            let mut lists = copied.first;
            lists[MESHES] = add_meshes(root, added, copied, cast);
            (lists[SKINS], lists[NODES], lists[SAMPLERS]) = (list(root, "skins").len(), list(root, "nodes").len(), 0);
            for name in &LISTS[SKINS..CLIPS] {
                let new = renumbered(&copied.root[*name], None, &lists, false);
                append_to(root, name, new.as_array().map_or(&[], Vec::as_slice));
            }
            let scene = &copied.root["scenes"][index(&copied.root["scene"]).unwrap_or(0)];
            let mut children = renumbered(&scene["nodes"], Some(lists[NODES]), &lists, false);
            if let Some(turn) = cast.inner {
                let at = push(root, "nodes", &format!(r#"{{"name":"turn","rotation":{turn:?}}}"#));
                root["nodes"][at]["children"] = children;
                children = Value::Array(vec![at.into()]);
            }
            let node = &mut root["nodes"][*carrier];
            *node = without(node, "mesh");
            node["children"] = children;

            // Every clip of a file moves all of its copies.
            let clips = renumbered(&copied.root["animations"], None, &lists, false);
            for (at, clip) in clips.as_array().into_iter().flatten().enumerate() {
                match copied.clips.get_mut(at) {
                    Some(known) => append_to(known, "channels", list(clip, "channels")),
                    None => copied.clips.push(clip.clone()),
                }
            }
            places.push((at, lists));
        }

        let is_one = casts.iter().zip(&places).all(|(cast, (file, _))| *file == 0 && cast.recording.clip == casts[0].recording.clip);
        let mut all: Vec<Value> = Vec::new();
        if root["animations"].is_null() && is_one {
            all.push(files[0].clips.remove(casts[0].recording.clip));
        } else {
            let mut motion = Value::Null;
            if let Some(known) = root["animations"].get(0) {
                motion = known.clone();
            } else {
                motion["name"] = "motion".into();
            }
            for (cast, (file, lists)) in casts.iter().zip(&mut places) {
                let recording = cast.recording;
                lists[SAMPLERS] = list(&motion, "samplers").len();
                if (recording.seconds - seconds).abs() < 1e-6 {
                    let clip = renumbered(&files[*file].root["animations"][recording.clip], None, lists, false);
                    append_to(&mut motion, "samplers", list(&clip, "samplers"));
                    append_to(&mut motion, "channels", list(&clip, "channels"));
                    continue;
                }
                for channel in &recording.channels {
                    let (times, values) = channel.repeated(recording.seconds, seconds);
                    let path = channel.path();
                    let input = added.seconds(&times, root);
                    let output = added.numbers(if path == "weights" { 1 } else { channel.width }, &values, root, "");
                    let way = if channel.way == Way::Jumps { "STEP" } else { "LINEAR" };
                    let sampler = push(&mut motion, "samplers", &format!(r#"{{"input":{input},"output":{output},"interpolation":"{way}"}}"#));
                    push(&mut motion, "channels", &format!(r#"{{"sampler":{sampler},"target":{{"node":{},"path":"{path}"}}}}"#, lists[NODES] + channel.node));
                }
            }
            all.push(motion);
        }
        for file in files {
            all.extend(file.clips);
        }
        root["animations"] = Value::Array(all);
        // Without what the file has none of.
        *root = without(root, "");
        Ok(())
    })
}
