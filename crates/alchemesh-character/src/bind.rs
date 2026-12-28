//! Which node of which file a name of the motion means.
//!
//! A name is for people. Viewers change names, and two nodes can have the same one, so a project also
//! keeps the number of each node and the SHA-256 of the file that the number is for. In that file the
//! number decides. In any other one each node has to be found again in the same place, or nothing changes.

use crate::model::Model;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

/// Where a node is in a list of bones. `JOINTS_0` counts there, and not in the nodes of the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bone {
    pub skin: usize,
    /// Its place in `skins[skin].joints`
    pub at: usize,
}

/// A node that the motion or an edit names.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bound {
    /// Its place in `nodes` of the file
    pub node: usize,
    /// The names from the top of the scene to it, with a slash between them
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bone: Option<Bone>,
}

/// The nodes that a project uses, in one exact file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Binding {
    pub sha256: String,
    pub nodes: BTreeMap<String, Bound>,
}

impl Binding {
    /// Finds every name in a file. With a binding of before, the same file keeps its numbers, and another
    /// one has to have each node in the same place, once, and still as a bone if it was one.
    pub fn new(source: &[u8], model: &Model, names: BTreeSet<String>, before: Option<&Self>) -> Result<Self, String> {
        let sha256: String = Sha256::digest(source).iter().map(|byte| format!("{byte:02x}")).collect();
        let same = before.filter(|before| before.sha256 == sha256);
        let nodes = names.into_iter().map(|name| {
            let known = before.and_then(|before| before.nodes.get(&name));
            let node = match (known, same) {
                (Some(bound), Some(_)) if bound.node < model.nodes.len() => bound.node,
                (Some(bound), Some(_)) => return Err(format!("the project has '{name}' as node {}, and the file has {} nodes", bound.node, model.nodes.len())),
                (Some(bound), None) => again(model, &name, bound)?,
                (None, _) => model.find(&name)?,
            };
            Ok((name, Bound { node, path: model.path(node), bone: model.bone(node) }))
        });
        Ok(Self { nodes: nodes.collect::<Result<_, _>>()?, sha256 })
    }
}

fn again(model: &Model, name: &str, bound: &Bound) -> Result<usize, String> {
    let path = &bound.path;
    let mut found = (0..model.nodes.len()).filter(|node| model.path(*node) == *path);
    let node = found.next().ok_or_else(|| format!("the new file has no '{path}', so '{name}' could be anything in it"))?;
    if found.next().is_some() {
        return Err(format!("the new file has two nodes at '{path}', so '{name}' could be either"));
    }
    if model.bone(node).is_some() != bound.bone.is_some() {
        return Err(format!("'{name}' {} a bone of the skin in the new file", if bound.bone.is_some() { "is no longer" } else { "is now" }));
    }
    Ok(node)
}
