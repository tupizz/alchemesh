//! The scene as a screen draws it: where each part is, and its triangles.
//!
//! A mesh has a name made from its content. A page that already has a mesh of that name does not ask
//! for it again, so after a small change it receives only what is new.
//!
//! The triangles are the ones of the GLB file, but in the space of the script: Z is up, and lengths
//! are in its unit.

use crate::export::{pack_glb_primitives, srgb_rgba_to_linear, srgb_to_linear};
use crate::export_opts::{prepare_part, ExportSettings};
use crate::instancing::Trs;
use crate::mesh::{Material, PolyMesh};
use crate::op_cache::OpKeyBuilder;
use crate::person::Skin;
use crate::rig::{Node, Rig};
use crate::scene::Scene;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;

/// A part, or a copy that `inst(...)` made, in the scene.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScreenNode {
    pub name: String,
    pub group: Option<String>,
    /// The set of copies that it is in: the `name=` of its `inst(...)`, or the name of the part
    pub copy_of: Option<String>,
    /// The name of its [`ScreenMesh`]
    pub mesh: String,
    /// From the mesh to the scene, column by column
    pub matrix: [f64; 16],
}

/// Triangles with one normal for each vertex.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ScreenMesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    /// Linear RGBA, or nothing when no vertex has a colour of its own
    pub colors: Vec<[f32; 4]>,
    pub indices: Vec<u32>,
    /// For someone who moves: the bones that each vertex follows, and how much in parts of 255
    pub follows: Vec<[u8; 8]>,
    pub groups: Vec<ScreenGroup>,
    pub materials: Vec<ScreenMaterial>,
}

/// Indices that one material draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ScreenGroup {
    pub start: usize,
    pub count: usize,
    pub material: usize,
}

/// A material with linear colours, as glTF has them. Images are only in the exported files.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenMaterial {
    pub name: String,
    pub color: [f32; 3],
    pub opacity: f32,
    pub metallic: f32,
    pub roughness: f32,
    pub emissive: [f32; 3],
    pub transmission: f32,
    pub double_sided: bool,
}

impl ScreenMaterial {
    fn new(material: &Material) -> Self {
        let [r, g, b, opacity] = srgb_rgba_to_linear(material.color);
        let strength = if material.has_emissive() { material.emissive_strength.max(0.0) } else { 0.0 };
        Self {
            name: material.name.clone(),
            color: [r, g, b],
            opacity,
            metallic: material.metallic.clamp(0.0, 1.0),
            roughness: material.roughness.clamp(0.0, 1.0),
            emissive: [0, 1, 2].map(|channel| srgb_to_linear(material.emissive[channel]) * strength),
            transmission: material.transmission.clamp(0.0, 1.0),
            double_sided: material.double_sided,
        }
    }

    /// For a part that asks for none
    fn plain() -> Self {
        Self {
            name: String::new(),
            color: [0.6; 3],
            opacity: 1.0,
            metallic: 0.0,
            roughness: 0.5,
            emissive: [0.0; 3],
            transmission: 0.0,
            double_sided: false,
        }
    }
}

/// A scene on the screen.
#[derive(Debug, Clone, PartialEq)]
pub struct Shown {
    /// Every part and copy, where the joints take it
    pub nodes: Vec<ScreenNode>,
    /// What moves some of them. `None` in a scene without joints.
    pub rig: Option<Rig>,
}

/// A mesh of the scene, ready for the screen.
struct Prepared {
    /// Keeps the mesh alive, so that no other one can take its address
    _source: Arc<PolyMesh>,
    mesh: Arc<PolyMesh>,
    pivot: Trs,
    id: String,
    /// Someone who moves, and where they are in the space of `mesh`
    person: Option<(Arc<Skin>, Trs)>,
}

/// The numbers of the people who move, for a player.
#[derive(Default)]
pub struct Performance {
    pub people: Vec<Performer>,
    pub numbers: Vec<f32>,
}

/// Someone who moves. The numbers are twelve that take the body to the mesh, row by row, then for each bone
/// the one that carries it (-1 for none) and its place before any pose, and then for each moment the place of
/// the first bone and the turn of every one from the bone that carries it, as a quaternion.
#[derive(Serialize)]
pub struct Performer {
    /// The name of the [`ScreenMesh`], which is the first moment
    pub mesh: String,
    pub bones: usize,
    /// Where their numbers begin and how many there are
    pub numbers: [usize; 2],
}

/// What the screen shows now. It remembers the names of the meshes that did not change.
#[derive(Default)]
pub struct Screen {
    settings: ExportSettings,
    prepared: HashMap<Key, Prepared>,
}

/// The address of a mesh, and whether a copy shows it
type Key = (*const PolyMesh, bool);

impl Screen {
    /// Look at a scene again. The meshes that it no longer has are forgotten.
    pub fn show(&mut self, scene: &Scene) -> Shown {
        let mut before = std::mem::take(&mut self.prepared);
        if self.settings != scene.export_settings {
            before.clear();
            self.settings = scene.export_settings;
        }
        let mut pose = scene.pose();
        let mut place = |held: &str, node: &str, rest: [f64; 16]| {
            let Some((joint, motion)) = pose.joint_of(held) else { return rest };
            let moved = motion.of(&rest);
            pose.rig.nodes.push(Node { name: node.to_string(), joint, rest });
            moved
        };
        let mut nodes = Vec::new();
        for (name, group, mesh) in scene.shown_parts() {
            let Some(prepared) = self.prepare(&mut before, scene, mesh, false) else { continue };
            nodes.push(ScreenNode {
                name: name.to_string(),
                group: group.map(str::to_string),
                copy_of: None,
                mesh: prepared.id.clone(),
                matrix: place(name, name, prepared.pivot.to_matrix()),
            });
        }
        for (set, copies) in scene.shown_copies() {
            for copy in copies {
                let Some(prepared) = self.prepare(&mut before, scene, &copy.mesh, true) else { continue };
                nodes.push(ScreenNode {
                    name: copy.name.clone(),
                    group: copy.group.clone(),
                    copy_of: Some(set.to_string()),
                    mesh: prepared.id.clone(),
                    matrix: place(set, &copy.name, copy.trs.to_matrix()),
                });
            }
        }
        let rig = (!pose.rig.joints.is_empty()).then_some(pose.rig);
        Shown { nodes, rig }
    }

    /// The triangles of a mesh of the last scene.
    pub fn mesh(&self, id: &str) -> Option<ScreenMesh> {
        let prepared = self.prepared.values().find(|prepared| prepared.id == id)?;
        let skin = prepared.person.as_ref().map(|(skin, _)| &**skin);
        Some(ScreenMesh::new(&prepared.mesh, skin))
    }

    /// The people of the last scene who move.
    pub fn performance(&self) -> Performance {
        let mut all = Performance::default();
        for Prepared { id, person, .. } in self.prepared.values() {
            let Some((skin, place)) = person.as_ref().filter(|_| all.people.iter().all(|known| known.mesh != *id)) else { continue };
            let start = all.numbers.len();
            skin.numbers(place, &mut all.numbers);
            all.people.push(Performer { mesh: id.clone(), bones: skin.bones.len(), numbers: [start, all.numbers.len() - start] });
        }
        all
    }
}

impl Screen {
    /// `None` for a mesh without triangles.
    fn prepare(&mut self, before: &mut HashMap<Key, Prepared>, scene: &Scene, source: &Arc<PolyMesh>, is_copy: bool) -> Option<&Prepared> {
        if source.faces.is_empty() || source.verts.is_empty() {
            return None;
        }
        let key = (Arc::as_ptr(source), is_copy);
        let settings = self.settings;
        Some(self.prepared.entry(key).or_insert_with(|| {
            before.remove(&key).unwrap_or_else(|| {
                // A copy keeps the origin of its part, whatever the pivot is.
                let (mesh, pivot) = match is_copy {
                    true => (Arc::clone(source), Trs::IDENTITY),
                    false => {
                        let (mesh, pivot) = prepare_part(source, &settings);
                        (mesh, Trs::from_translation(pivot))
                    }
                };
                let person = scene.timeline().and_then(|timeline| timeline.person(&mesh)).map(|(skin, place)| (Arc::clone(skin), place));
                Prepared { _source: Arc::clone(source), id: content_id(&mesh), mesh, pivot, person }
            })
        }))
    }
}

fn content_id(mesh: &PolyMesh) -> String {
    let mut key = OpKeyBuilder::default();
    key.mesh(mesh);
    // The mesh leaves its materials out when they have images.
    key.debug(&mesh.materials.iter().map(ScreenMaterial::new).collect::<Vec<_>>());
    format!("{:032x}", key.content())
}

impl ScreenMesh {
    fn new(mesh: &PolyMesh, skin: Option<&Skin>) -> Self {
        let mut all = Self::default();
        let primitives = pack_glb_primitives(mesh, false, 1.0);
        let has_colors = primitives.iter().any(|primitive| !primitive.colors.is_empty());
        for primitive in primitives {
            let material = match mesh.materials.get(primitive.gid) {
                Some(material) => ScreenMaterial::new(material),
                // The colours of the vertices are the whole colour.
                None if !primitive.colors.is_empty() => ScreenMaterial { color: [1.0; 3], ..ScreenMaterial::plain() },
                None => ScreenMaterial::plain(),
            };
            let known = all.materials.iter().position(|other| *other == material);
            let first = all.positions.len() as u32;
            all.groups.push(ScreenGroup {
                start: all.indices.len(),
                count: primitive.indices.len(),
                material: known.unwrap_or(all.materials.len()),
            });
            if known.is_none() {
                all.materials.push(material);
            }
            all.indices.extend(primitive.indices.iter().map(|index| index + first));
            if has_colors {
                all.colors.extend(primitive.colors.iter().map(|color| color.map(|channel| f32::from(channel) / f32::from(u16::MAX))));
            }
            if let Some(skin) = skin {
                all.follows.extend(primitive.verts.iter().map(|vert| skin.follows[*vert as usize]));
            }
            all.positions.extend(primitive.positions);
            all.normals.extend(primitive.normals);
            if has_colors {
                all.colors.resize(all.positions.len(), [1.0; 4]);
            }
        }
        all
    }
}
