//! The files of a scene that move, in the glTF file of the scene.
//!
//! Each of them goes in as it came: its numbers are copied and nothing is calculated again, so the skeleton, the
//! weights, the shapes and every clip are the ones of the original. A node of the scene carries it to its place.
//! Two of the same file have their own nodes and skins, and the rest is there once.
//!
//! The first animation is what the scene plays, because many players show only that one.

use crate::export::add_material;
use crate::export_motion::{append, Added};
use crate::mesh::{FileBytes, PolyMesh};
use crate::recording::{chunks, index, list, Recording, Way};
use serde_json::{json, Value};
use std::sync::Arc;

/// A part that is a file, by the node that the scene has for it.
pub(crate) struct Cast<'a> {
    pub node: usize,
    pub recording: &'a Recording,
    /// A turn that comes before the placement of the node
    pub inner: Option<[f64; 4]>,
    pub mesh: &'a Arc<PolyMesh>,
}

/// What a file still needs for each of its copies, with every number as the new file counts.
struct Copied<'a> {
    file: &'a FileBytes,
    nodes: Vec<Value>,
    roots: Vec<usize>,
    skins: Vec<Value>,
    meshes: Vec<Value>,
    /// Where the meshes of each part are, which can have other colours
    looks: Vec<(&'a Arc<PolyMesh>, usize)>,
    clips: Vec<Value>,
}

fn array<'a>(root: &'a mut Value, name: &str) -> &'a mut Vec<Value> {
    if !root[name].is_array() {
        root[name] = json!([]);
    }
    root[name].as_array_mut().expect("it is a list now")
}

fn take(root: &mut Value, name: &str) -> Vec<Value> {
    match root[name].take() {
        Value::Array(all) => all,
        _ => Vec::new(),
    }
}

/// Counts on from another number, in a number or in everything that a list or an object has.
fn shift(value: &mut Value, by: usize) {
    match value {
        Value::Array(all) => all.iter_mut().for_each(|one| shift(one, by)),
        Value::Object(all) => all.values_mut().for_each(|one| shift(one, by)),
        number => {
            if let Some(at) = index(number) {
                *number = (at + by).into();
            }
        }
    }
}

/// The same for the places with this name, if they are there.
fn shift_at(owner: &mut Value, names: &[&str], by: usize) {
    for name in names {
        if let Some(value) = owner.get_mut(*name) {
            shift(value, by);
        }
    }
}

/// The textures that a material names, also in its extensions.
fn shift_textures(value: &mut Value, by: usize) {
    for (name, one) in value.as_object_mut().into_iter().flatten() {
        match name.as_str() {
            "index" => shift(one, by),
            "extras" => {}
            _ => shift_textures(one, by),
        }
    }
}

/// Copies what all the copies of a file have in common.
fn copy<'a>(root: &mut Value, added: &mut Added, file: &'a FileBytes) -> Result<Copied<'a>, String> {
    let (mut old, bin) = chunks(file).ok_or("a file that moves is cut short")?;
    let start = added.raw(bin);
    let [views, accessors, images, samplers, textures, materials] = ["bufferViews", "accessors", "images", "samplers", "textures", "materials"].map(|name| {
        let new = take(&mut old, name);
        let all = array(root, name);
        let first = all.len();
        all.extend(new);
        first
    });
    for view in &mut array(root, "bufferViews")[views..] {
        view["buffer"] = 0.into();
        view["byteOffset"] = (start + index(&view["byteOffset"]).unwrap_or(0)).into();
    }
    for accessor in &mut array(root, "accessors")[accessors..] {
        shift_at(accessor, &["bufferView"], views);
        for side in ["indices", "values"] {
            if let Some(side) = accessor.get_mut("sparse").and_then(|sparse| sparse.get_mut(side)) {
                shift_at(side, &["bufferView"], views);
            }
        }
    }
    array(root, "images")[images..].iter_mut().for_each(|image| shift_at(image, &["bufferView"], views));
    for texture in &mut array(root, "textures")[textures..] {
        shift_at(texture, &["source"], images);
        shift_at(texture, &["sampler"], samplers);
        texture.get_mut("extensions").and_then(Value::as_object_mut).into_iter().flatten().for_each(|(_, other)| shift_at(other, &["source"], images));
    }
    array(root, "materials")[materials..].iter_mut().for_each(|material| shift_textures(material, textures));
    // An empty list is not allowed.
    for name in ["images", "samplers", "textures", "materials"] {
        if root[name].as_array().is_some_and(Vec::is_empty) {
            root.as_object_mut().and_then(|root| root.remove(name));
        }
    }
    for name in ["extensionsUsed", "extensionsRequired"] {
        // What is about nodes, cameras and lights stays behind.
        let new: Vec<Value> = take(&mut old, name).into_iter().filter(|one| one.as_str().is_some_and(|one| one.contains("_materials_") && !one.ends_with("variants") || one.contains("_texture_") || one.contains("quantization") || one.contains("gpu_instancing"))).collect();
        for one in new {
            if !list(root, name).contains(&one) {
                array(root, name).push(one);
            }
        }
    }
    if let Some(owner) = old["asset"]["copyright"].as_str() {
        let known = root["asset"]["copyright"].as_str().map_or(String::new(), |known| format!("{known}; "));
        if !known.contains(owner) {
            root["asset"]["copyright"] = format!("{known}{owner}").into();
        }
    }

    let mut meshes = take(&mut old, "meshes");
    for piece in meshes.iter_mut().filter_map(|mesh| mesh["primitives"].as_array_mut()).flatten() {
        shift_at(piece, &["attributes", "indices", "targets"], accessors);
        shift_at(piece, &["material"], materials);
        piece.as_object_mut().and_then(|piece| piece.remove("extensions"));
    }
    let mut skins = take(&mut old, "skins");
    skins.iter_mut().for_each(|skin| shift_at(skin, &["inverseBindMatrices"], accessors));
    let mut nodes = take(&mut old, "nodes");
    for node in &mut nodes {
        let copies = node["extensions"]["EXT_mesh_gpu_instancing"].take();
        if let Some(node) = node.as_object_mut() {
            node.remove("camera");
            node.remove("extensions");
        }
        if copies.is_object() {
            node["extensions"] = json!({"EXT_mesh_gpu_instancing": copies});
            shift_at(&mut node["extensions"]["EXT_mesh_gpu_instancing"], &["attributes"], accessors);
        }
    }
    let scene = &old["scenes"][index(&old["scene"]).unwrap_or(0)];
    let mut roots: Vec<usize> = list(scene, "nodes").iter().filter_map(index).filter(|node| *node < nodes.len()).collect();
    if scene.is_null() {
        let children: Vec<usize> = nodes.iter().flat_map(|node| list(node, "children")).filter_map(index).collect();
        roots = (0..nodes.len()).filter(|node| !children.contains(node)).collect();
    }
    let mut clips = take(&mut old, "animations");
    for clip in &mut clips {
        clip["samplers"].as_array_mut().into_iter().flatten().for_each(|sampler| shift_at(sampler, &["input", "output"], accessors));
        if let Some(channels) = clip["channels"].as_array_mut() {
            channels.retain(|channel| matches!(channel["target"]["path"].as_str(), Some("translation" | "rotation" | "scale" | "weights")) && channel["target"]["node"].is_u64());
        }
    }
    Ok(Copied { file, nodes, roots, skins, meshes, looks: Vec::new(), clips })
}

/// Adds the meshes of a part, with the colours that the script gave it, and says where the first one is.
fn add_meshes<'a>(root: &mut Value, added: &mut Added, copied: &mut Copied<'a>, cast: &Cast<'a>) -> usize {
    let changes = cast.recording.changes(cast.mesh);
    let same = copied.looks.iter().find(|(mesh, _)| Arc::ptr_eq(mesh, cast.mesh) || changes.is_empty() && cast.recording.changes(mesh).is_empty());
    if let Some((_, first)) = same {
        return *first;
    }
    let first = array(root, "meshes").len();
    let mut meshes = copied.meshes.clone();
    for ((mesh, piece), (look, is_plain)) in changes {
        let piece = &mut meshes[mesh]["primitives"][piece];
        if is_plain {
            piece["attributes"].as_object_mut().and_then(|attributes| attributes.remove("COLOR_0"));
        }
        match look {
            Some(look) => piece["material"] = add_material(root, added, look, piece["attributes"].get("TEXCOORD_0").is_some()).into(),
            None => drop(piece.as_object_mut().and_then(|piece| piece.remove("material"))),
        }
    }
    array(root, "meshes").extend(meshes);
    copied.looks.push((cast.mesh, first));
    first
}

/// Puts the files in a scene that takes `seconds`. The nodes of the scene are there already.
pub(crate) fn add_files(glb: &[u8], casts: &[Cast<'_>], seconds: f64) -> Result<Vec<u8>, String> {
    append(glb, &mut |root, added| {
        let mut files: Vec<Copied<'_>> = Vec::new();
        // For each part, its file and its first node.
        let mut places = Vec::new();
        for cast in casts {
            let at = match files.iter().position(|known| *known.file == cast.recording.file) {
                Some(at) => at,
                None => {
                    files.push(copy(root, added, &cast.recording.file)?);
                    files.len() - 1
                }
            };
            let copied = &mut files[at];
            let mesh = add_meshes(root, added, copied, cast);
            let skin = array(root, "skins").len();
            let nodes = array(root, "nodes");
            let first = nodes.len();
            for node in &copied.nodes {
                let mut node = node.clone();
                shift_at(&mut node, &["children"], first);
                shift_at(&mut node, &["mesh"], mesh);
                shift_at(&mut node, &["skin"], skin);
                nodes.push(node);
            }
            let mut children: Vec<usize> = copied.roots.iter().map(|node| first + node).collect();
            if let Some(turn) = cast.inner {
                nodes.push(json!({"name": format!("{} turn", nodes[cast.node]["name"].as_str().unwrap_or_default()), "rotation": turn, "children": children}));
                children = vec![nodes.len() - 1];
            }
            if let Some(node) = nodes[cast.node].as_object_mut() {
                node.remove("mesh");
                node.insert("children".into(), children.into());
            }
            for skin in &copied.skins {
                let mut skin = skin.clone();
                shift_at(&mut skin, &["joints", "skeleton"], first);
                array(root, "skins").push(skin);
            }
            places.push((at, first));
        }
        if root["skins"].as_array().is_some_and(Vec::is_empty) {
            root.as_object_mut().and_then(|root| root.remove("skins"));
        }

        // Every clip of a file moves all of its copies.
        let channels_of = |clip: &Value, first: usize, sampler: usize| -> Vec<Value> {
            list(clip, "channels").iter().map(|channel| {
                let mut channel = channel.clone();
                shift_at(&mut channel, &["sampler"], sampler);
                shift_at(&mut channel["target"], &["node"], first);
                channel
            }).collect()
        };
        let mut clips: Vec<Vec<Value>> = files.iter().enumerate().map(|(file, copied)| copied.clips.iter().map(|clip| {
            let channels: Vec<Value> = places.iter().filter(|(at, _)| *at == file).flat_map(|(_, first)| channels_of(clip, *first, 0)).collect();
            let mut clip = clip.clone();
            clip["channels"] = channels.into();
            clip
        }).collect()).collect();

        let played = |at: usize| (places[at].0, casts[at].recording.clip);
        let first = if root["animations"].is_null() && (1..casts.len()).all(|at| played(at) == played(0)) {
            clips[0].remove(casts[0].recording.clip)
        } else {
            let mut motion = take(root, "animations").pop().unwrap_or_else(|| json!({"name": "motion", "samplers": [], "channels": []}));
            for (cast, (file, first)) in casts.iter().zip(&places) {
                let mut samplers = take(&mut motion, "samplers");
                let mut channels = take(&mut motion, "channels");
                let recording = cast.recording;
                if (recording.seconds - seconds).abs() < 1e-6 {
                    let clip = &files[*file].clips[recording.clip];
                    channels.extend(channels_of(clip, *first, samplers.len()));
                    samplers.extend(list(clip, "samplers").iter().cloned());
                } else {
                    for channel in recording.channels() {
                        let (times, values) = channel.repeated(recording.seconds, seconds);
                        let input = added.seconds(&times, root);
                        let output = added.numbers(if channel.path() == "weights" { 1 } else { channel.width }, &values, root, "");
                        channels.push(json!({"sampler": samplers.len(), "target": {"node": first + channel.node, "path": channel.path()}}));
                        samplers.push(json!({"input": input, "output": output, "interpolation": if channel.way == Way::Jumps { "STEP" } else { "LINEAR" }}));
                    }
                }
                (motion["samplers"], motion["channels"]) = (samplers.into(), channels.into());
            }
            motion
        };
        let all: Vec<Value> = [first].into_iter().chain(clips.into_iter().flatten()).filter(|clip| !list(clip, "channels").is_empty()).collect();
        if all.is_empty() {
            root.as_object_mut().and_then(|root| root.remove("animations"));
        } else {
            root["animations"] = all.into();
        }
        Ok(())
    })
}
