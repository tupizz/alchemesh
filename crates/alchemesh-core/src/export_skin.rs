//! The people of a scene in a glTF file: a skeleton for each one, and what their skin follows.
//!
//! The file is written as for a still scene, with the bodies before any pose. This gives those meshes their
//! joints and weights, and adds a node with the bones beside each of them.

use crate::export::pack_glb_primitives;
use crate::export_motion::{append, Added, NodeTracks};
use crate::glb::object;
use crate::instancing::Trs;
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use crate::person::{bind, to_file, Skin};
use serde_json::Value;
use std::sync::Arc;

/// Someone who moves, by the node of the file that has the body.
pub(crate) struct Performer {
    pub node: usize,
    pub skin: Arc<Skin>,
    /// Where the body is in the space of the mesh, and the mesh in the scene
    pub place: Trs,
    pub world: Trs,
    /// What the file has as the mesh of the node
    pub mesh: Arc<PolyMesh>,
}

/// Adds the skeletons. `bones` gets every bone with its places, and the result has for each person the node
/// that carries the bones.
pub(crate) fn add_people(glb: &[u8], people: &[Performer], yup: bool, scale: f64, bones: &mut NodeTracks) -> Result<(Vec<u8>, Vec<usize>), String> {
    let mut carriers = Vec::new();
    let out = append(glb, &mut |root, added| {
        for person in people {
            carriers.push(add(root, added, person, yup, scale, bones).ok_or("a person has no place in the glTF file")?);
        }
        Ok(())
    })?;
    Ok((out, carriers))
}

fn list<'a>(root: &'a mut Value, name: &str) -> Option<&'a mut Vec<Value>> {
    if root[name].is_null() {
        root[name] = Value::Array(Vec::new());
    }
    root[name].as_array_mut()
}

fn add(root: &mut Value, added: &mut Added, person: &Performer, yup: bool, scale: f64, tracks: &mut NodeTracks) -> Option<usize> {
    let Performer { node, skin, place, world, mesh } = person;
    let own = root["nodes"][*node]["mesh"].as_u64()? as usize;
    // Copies of someone share a mesh.
    if root["meshes"][own]["primitives"][0]["attributes"]["JOINTS_0"].is_null() {
        let primitives = pack_glb_primitives(mesh, yup, scale);
        if primitives.len() != root["meshes"][own]["primitives"].as_array()?.len() {
            return None;
        }
        for (at, primitive) in primitives.iter().enumerate() {
            let follows: Vec<[u8; 8]> = primitive.verts.iter().map(|vert| skin.follows[*vert as usize]).collect();
            for (name, first) in [("JOINTS_0", 0), ("WEIGHTS_0", 4)] {
                let bytes: Vec<u8> = follows.iter().flat_map(|all| {
                    // A joint without a weight is the first one, as the format asks.
                    std::array::from_fn::<u8, 4, _>(|k| if all[4 + k] == 0 { 0 } else { all[first + k] })
                }).collect();
                let accessor = added.bytes(root, &bytes, follows.len(), &format!(r#""componentType":5121,"type":"VEC4","normalized":{}"#, first == 4));
                root["meshes"][own]["primitives"][at]["attributes"][name] = accessor.into();
            }
        }
    }

    let space = to_file(place, yup, scale);
    let binds: Vec<f64> = skin.bones.iter().map(|bone| bind(&space, bone)).collect::<Option<Vec<_>>>()?.concat();
    let binds: Vec<u8> = binds.iter().flat_map(|number| (*number as f32).to_le_bytes()).collect();
    let binds = added.bytes(root, &binds, skin.bones.len(), r#""componentType":5126,"type":"MAT4""#);

    let whole = to_file(&world.compose(place)?, yup, scale);
    let carrier = Trs::from_mat3_translation(whole.turn, Vec3::from_array(whole.shift))?;
    let name = root["nodes"][*node]["name"].as_str().unwrap_or("person").to_string();
    let nodes = list(root, "nodes")?;
    let first = nodes.len() + 1;
    let children = |of: Option<usize>| -> Vec<usize> { (0..skin.bones.len()).filter(|at| skin.bones[*at].parent == of).map(|at| first + at).collect() };
    nodes.push(object(&mut [
        ("name", format!("{name} bones").into()), ("children", children(None).into()),
        ("translation", carrier.translation.into()), ("rotation", carrier.rotation.into()), ("scale", carrier.scale.into()),
    ]));
    let (hips, turns) = skin.pose(0);
    for (at, bone) in skin.bones.iter().enumerate() {
        let translation = if bone.parent.is_some() { skin.offset(at) } else { hips };
        let mut node = object(&mut [("name", bone.name.as_str().into()), ("translation", translation.to_array().into()), ("rotation", turns[at].into())]);
        let children = children(Some(at));
        if !children.is_empty() {
            node["children"] = children.into();
        }
        nodes.push(node);
    }
    let mut places: NodeTracks = (0..skin.bones.len()).map(|at| (first + at, Vec::with_capacity(skin.moments()))).collect();
    for moment in 0..skin.moments() {
        let (hips, turns) = skin.pose(moment);
        for (at, (_, places)) in places.iter_mut().enumerate() {
            let translation = if skin.bones[at].parent.is_some() { skin.offset(at) } else { hips };
            places.push(Trs { translation: translation.to_array(), rotation: turns[at], ..Trs::IDENTITY });
        }
    }
    tracks.extend(places);

    let skins = list(root, "skins")?;
    let joints: Vec<usize> = (first..first + skin.bones.len()).collect();
    skins.push(object(&mut [("name", name.into()), ("joints", joints.into()), ("skeleton", first.into()), ("inverseBindMatrices", binds.into())]));
    let number = skins.len() - 1;
    root["nodes"][*node]["skin"] = number.into();
    root["scenes"][0]["nodes"].as_array_mut()?.push((first - 1).into());
    Some(first - 1)
}
