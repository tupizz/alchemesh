//! The scene as a screen draws it: where each part is, and its triangles.
//!
//! A mesh has a name made from its content. A page that already has a mesh of that name does not ask
//! for it again, so after a small change it receives only what is new.
//!
//! The triangles are the ones of the GLB file, but in the space of the script: Z is up, and lengths
//! are in its unit.

use crate::export::{pack_glb_primitives, prim_has_translucent_vcolor, srgb_rgba_to_linear, srgb_to_linear};
use crate::export_opts::{prepare_part, ExportSettings};
use crate::instancing::Trs;
use crate::look;
use crate::mesh::{AlphaRule, FileBytes, Material, PolyMesh, Texture};
use crate::op_cache::OpKeyBuilder;
use crate::person::Skin;
use crate::recording::{recording_of, Recording};
use crate::rig::{Motion, Node, Rig};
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
    /// Where each vertex is in an image, or nothing when no material has one
    pub uvs: Vec<[f32; 2]>,
    pub indices: Vec<u32>,
    /// For someone who moves: the bones that each vertex follows, and how much in parts of 255
    pub follows: Vec<[u8; 8]>,
    /// For a file that moves
    pub recorded: Option<Box<ScreenRecorded>>,
    pub groups: Vec<ScreenGroup>,
    pub materials: Vec<ScreenMaterial>,
}

/// What a player needs of a file that moves, for each vertex.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ScreenRecorded {
    /// Before the bones take it anywhere
    pub positions: Vec<[f32; 3]>,
    /// The bones that it follows, and how much in parts of 65535
    pub follows: Vec<[u16; 8]>,
    /// How far each shape moves it, one shape after the other
    pub shapes: Vec<f32>,
}

/// Indices that one material draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ScreenGroup {
    pub start: usize,
    pub count: usize,
    pub material: usize,
}

/// An image of a material. [`Screen::image`] has its bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ScreenImage {
    /// Made from its content
    pub id: String,
    /// What is beside it in each direction, as glTF writes it. `0` is the same image again.
    pub wrap: [u16; 2],
}

/// The ids of the images that were seen. Reading a large one takes longer than the rest of a step.
#[derive(Default)]
struct ImageIds(Vec<(FileBytes, String)>);

impl ImageIds {
    fn painted(id: &str, texture: &Texture) -> String {
        match crate::look::under(texture) {
            Some(paint) => {
                let [r, g, b] = paint.color;
                let pattern = paint.pattern.map_or(0, |drawing| drawing as u8 + 1);
                format!("{id}{r:08x}{g:08x}{b:08x}{pattern:02x}")
            }
            None => id.to_owned(),
        }
    }

    fn of(&mut self, texture: &Texture) -> ScreenImage {
        let [_, _, u, v] = texture.sampler;
        if let Some((_, id)) = self.0.iter().find(|(data, _)| Arc::ptr_eq(data, &texture.data)) {
            return ScreenImage { id: Self::painted(id, texture), wrap: [u, v] };
        }
        let mut key = OpKeyBuilder::default();
        key.bytes(&texture.data);
        let id = format!("{:032x}", key.content());
        self.0.push((Arc::clone(&texture.data), id.clone()));
        ScreenImage { id: Self::painted(&id, texture), wrap: [u, v] }
    }
}

/// A material with linear colours, as glTF has them.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenMaterial {
    pub name: String,
    pub color: [f32; 3],
    pub opacity: f32,
    /// What is behind it shows, by `opacity` and the alpha of its image and of the vertices
    pub blends: bool,
    /// Whole where the same alpha is this or more, and not there below it
    pub cutoff: Option<f32>,
    pub metallic: f32,
    pub roughness: f32,
    pub emissive: [f32; 3],
    pub transmission: f32,
    /// How much it bends the light, from 1 to 3
    pub ior: f32,
    pub double_sided: bool,
    /// It multiplies the colour.
    pub image: Option<ScreenImage>,
    /// A built-in drawing has set its own texture coordinates.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub patterned: bool,
    /// The colour that a person gave it, when that is in the image and `color` is white
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<[f32; 3]>,
    /// It multiplies `emissive`.
    pub glow: Option<ScreenImage>,
    /// Linear RGB as in glTF, for transmission, roughness and metalness.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finish: Option<ScreenImage>,
}

impl ScreenMaterial {
    fn new(material: &Material, images: &mut ImageIds) -> Self {
        let [r, g, b, opacity] = srgb_rgba_to_linear(material.tint());
        let pattern = material.pattern.as_ref();
        let strength = if material.has_emissive() { material.emissive_strength.max(0.0) } else { 0.0 };
        Self {
            // The ends of a grain are of the same material to a person.
            name: material.name.strip_suffix(look::END).filter(|_| pattern.is_some_and(|its| its.is_end)).unwrap_or(&material.name).to_owned(),
            color: [r, g, b],
            opacity,
            blends: material.is_alpha_blended(),
            cutoff: if let Some(AlphaRule::Mask(level)) = material.alpha_rule { Some(level) } else { None },
            metallic: material.metallic.clamp(0.0, 1.0),
            roughness: material.roughness.clamp(0.0, 1.0),
            emissive: [0, 1, 2].map(|channel| srgb_to_linear(material.emissive[channel]) * strength),
            transmission: material.transmission.clamp(0.0, 1.0),
            ior: material.ior.clamp(1.0, 3.0),
            double_sided: material.double_sided,
            image: material.base_color_tex.as_ref().map(|texture| images.of(texture)),
            patterned: pattern.is_some(),
            tone: (material.label || pattern.is_some_and(|its| its.drawing.has_color())).then(|| [0, 1, 2].map(|channel| srgb_to_linear(material.color[channel]))),
            finish: material.finish_tex.as_ref().map(|texture| images.of(texture)),
            glow: material.emissive_tex.as_ref().map(|texture| images.of(texture)),
        }
    }

    /// For a part that asks for none
    fn plain() -> Self {
        Self {
            name: String::new(),
            color: [0.6; 3],
            opacity: 1.0,
            blends: false,
            cutoff: None,
            metallic: 0.0,
            roughness: 0.5,
            emissive: [0.0; 3],
            transmission: 0.0,
            ior: 1.5,
            double_sided: false,
            image: None,
            patterned: false,
            tone: None,
            glow: None,
            finish: None,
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
    /// Those of the mesh, in its order
    materials: Vec<ScreenMaterial>,
    pivot: Trs,
    id: String,
    /// Someone who moves, and where they are in the space of `mesh`
    person: Option<(Arc<Skin>, Trs)>,
    is_recorded: bool,
    /// How many others the scene shows first
    after: usize,
}

/// The numbers of the people who move, for a player.
#[derive(Default)]
pub struct Performance {
    pub people: Vec<Performer>,
    pub numbers: Vec<f32>,
}

/// Someone who moves, or a file. The numbers of a person are twelve that take the body to the mesh, row by row, then for each bone
/// the one that carries it (-1 for none) and its place before any pose, and then for each moment the place of
/// the first bone and the turn of every one from the bone that carries it, as a quaternion.
/// The ones of a file are the seconds of its moments, and then for each moment the matrix of every bone, row by row, and
/// how much there is of each shape.
pub struct Performer {
    /// The name of the [`ScreenMesh`], which is the first moment
    pub mesh: String,
    pub bones: usize,
    /// Where their numbers begin and how many there are
    pub numbers: [usize; 2],
    pub recorded: Option<Recorded>,
}

/// What else a file that moves has.
pub struct Recorded {
    /// How long its clip takes. It then starts again.
    pub seconds: f64,
    pub moments: usize,
    pub shapes: usize,
    /// The second at which the mesh is the part
    pub start: f64,
    /// The one that plays, and all of the file, as `clip=` calls them
    pub clip: String,
    pub clips: Vec<String>,
}

/// What the screen shows now. It remembers the names of the meshes that did not change.
#[derive(Default)]
pub struct Screen {
    settings: ExportSettings,
    prepared: HashMap<Key, Prepared>,
    images: ImageIds,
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
        // Nobody else has the images that are gone.
        self.images.0.retain(|(data, _)| Arc::strong_count(data) > 1);
        let rig = (!pose.rig.joints.is_empty()).then_some(pose.rig);
        Shown { nodes, rig }
    }

    /// The triangles of a mesh of the last scene.
    pub fn mesh(&self, id: &str) -> Option<ScreenMesh> {
        let prepared = self.prepared.values().find(|prepared| prepared.id == id)?;
        if let Some((recording, place)) = prepared.mesh.recording.as_ref().and_then(|_| recording_of(&prepared.mesh)) {
            return Some(ScreenMesh::of_recording(recording, &place, &prepared.mesh, &prepared.materials));
        }
        let skin = prepared.person.as_ref().map(|(skin, _)| &**skin);
        Some(ScreenMesh::new(&prepared.mesh, &prepared.materials, skin, &mut Vec::new()))
    }

    /// An image of the last scene.
    pub fn image(&self, id: &str) -> Option<&Texture> {
        let is_it = |texture: &&Texture| self.images.0.iter().any(|(data, known)| Arc::ptr_eq(data, &texture.data) && ImageIds::painted(known, texture) == id);
        let materials = self.prepared.values().flat_map(|prepared| &prepared.mesh.materials);
        materials.flat_map(|material| [material.base_color_tex.as_ref(), material.emissive_tex.as_ref(), material.finish_tex.as_deref()]).flatten().find(is_it)
    }

    /// The people and the files of the last scene that move, in its order.
    pub fn performance(&self) -> Performance {
        let mut all = Performance::default();
        let mut next = 0;
        // They are few, so to look for each one costs less than a list in order.
        while let Some(Prepared { id, mesh, person, after, .. }) =
            self.prepared.values().filter(|prepared| (prepared.person.is_some() || prepared.is_recorded) && prepared.after >= next).min_by_key(|prepared| prepared.after)
        {
            next = after + 1;
            if all.people.iter().any(|known| known.mesh == *id) {
                continue;
            }
            let start = all.numbers.len();
            let (mut bones, mut recorded) = (0, None);
            if let Some((skin, place)) = person {
                skin.numbers(place, &mut all.numbers);
                bones = skin.bones.len();
            } else if let Some((recording, place)) = recording_of(mesh) {
                let moments;
                [bones, moments] = recording.numbers(&place, &mut all.numbers);
                let clips = recording.clips.clone();
                recorded = Some(Recorded { start: recording.start, seconds: recording.seconds, moments, shapes: recording.shapes.len(), clip: clips[recording.clip].clone(), clips });
            }
            all.people.push(Performer { mesh: id.clone(), bones, numbers: [start, all.numbers.len() - start], recorded });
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
        let images = &mut self.images;
        let after = self.prepared.len();
        Some(self.prepared.entry(key).or_insert_with(|| {
            let known = before.remove(&key).unwrap_or_else(|| {
                // A copy keeps the origin of its part, whatever the pivot is.
                let (mesh, pivot) = match is_copy {
                    true => (Arc::clone(source), Trs::IDENTITY),
                    false => {
                        let (mesh, pivot) = prepare_part(source, &settings);
                        (mesh, Trs::from_translation(pivot))
                    }
                };
                let materials: Vec<_> = mesh.materials.iter().map(|material| ScreenMaterial::new(material, images)).collect();
                let person = scene.timeline().and_then(|timeline| timeline.person(&mesh)).map(|(skin, place)| (Arc::clone(skin), place));
                let is_recorded = recording_of(&mesh).is_some();
                Prepared { _source: Arc::clone(source), id: content_id(&mesh, &materials), mesh, materials, pivot, person, is_recorded, after }
            });
            Prepared { after, ..known }
        }))
    }
}

fn content_id(mesh: &PolyMesh, materials: &[ScreenMaterial]) -> String {
    let mut key = OpKeyBuilder::default();
    key.mesh(mesh);
    // The mesh leaves its materials out when they have images.
    key.debug(&materials);
    format!("{:032x}", key.content())
}

impl ScreenMesh {
    /// The mesh is the first moment, and a player starts from where the file has the points.
    fn of_recording(recording: &Recording, place: &Motion, mesh: &PolyMesh, materials: &[ScreenMaterial]) -> Self {
        let mut which = Vec::new();
        let mut all = Self::new(mesh, materials, None, &mut which);
        let (positions, shapes) = recording.starts(place, &which);
        let follows = which.iter().map(|at| recording.follows[*at as usize]).collect();
        all.recorded = Some(Box::new(ScreenRecorded { positions, follows, shapes }));
        all
    }

    /// `which` gets the point of the mesh that each vertex is.
    fn new(mesh: &PolyMesh, materials: &[ScreenMaterial], skin: Option<&Skin>, which: &mut Vec<u32>) -> Self {
        let mut all = Self::default();
        let primitives = pack_glb_primitives(mesh, false, 1.0);
        let has_colors = primitives.iter().any(|primitive| !primitive.colors.is_empty());
        let has_images = materials.iter().any(|material| material.image.is_some() || material.glow.is_some());
        for primitive in primitives {
            let mut material = match materials.get(primitive.gid) {
                Some(material) => material.clone(),
                // The colours of the vertices are the whole colour.
                None if !primitive.colors.is_empty() => ScreenMaterial { color: [1.0; 3], ..ScreenMaterial::plain() },
                None => ScreenMaterial::plain(),
            };
            // As in a GLB, a colour of a vertex that lets something through does so unless the material cuts out.
            material.blends |= material.cutoff.is_none() && prim_has_translucent_vcolor(&primitive);
            // As in a GLB, there is nothing to look an image up with.
            if primitive.uvs.is_empty() {
                (material.image, material.glow, material.finish) = (None, None, None);
            }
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
            which.extend(&primitive.verts);
            all.positions.extend(primitive.positions);
            all.normals.extend(primitive.normals);
            if has_images {
                all.uvs.extend(primitive.uvs);
                all.uvs.resize(all.positions.len(), [0.0; 2]);
            }
            if has_colors {
                all.colors.resize(all.positions.len(), [1.0; 4]);
            }
        }
        all
    }
}
