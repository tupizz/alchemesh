//! What an exported file leaves out. Read only materials that a face still uses.

use crate::convert::Format;
use crate::export::{color_losses, corner_color, obj_conflict};
use crate::{Material, PolyMesh, Scene, SceneError};

/// What to export or draw.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Selection<'a> {
    /// The named part or instance, or the last modified part when there is no name.
    Part(Option<&'a str>),
    /// Every part and instance.
    Scene,
}

impl Selection<'_> {
    fn one<'a>(&'a self, scene: &'a Scene) -> Option<&'a str> {
        match self {
            Self::Part(name) => name.or_else(|| scene.last_part_name()),
            Self::Scene => None,
        }
    }

    /// Its triangles, where the joints of the scene take them.
    pub fn mesh(self, scene: &Scene) -> Result<PolyMesh, SceneError> {
        let scene = scene.posed();
        match self {
            Self::Part(name) => scene.merged_mesh(name),
            Self::Scene => scene.merged_scene_mesh(),
        }
    }
}

/// A sentence for the person who gets the STEP file of `what`, when round faces are flat facets in it.
/// `without` is for the whole scene.
pub fn faceted_in_step(scene: &Scene, what: Selection<'_>, without: &[String]) -> Option<String> {
    in_words(scene.faceted_in_step(what.one(scene), without)).map(|who| format!("The STEP file has flat facets in place of round faces of {who}"))
}

/// The three formats that preserve some of the paint on a part.
#[derive(Default)]
pub struct MaterialFiles {
    pub obj: bool,
    pub print: bool,
    pub usd: bool,
}

impl From<Format> for MaterialFiles {
    fn from(format: Format) -> Self {
        Self {
            obj: format == Format::Obj,
            print: format == Format::ThreeMf,
            usd: matches!(format, Format::Usda | Format::Usdz),
        }
    }
}

#[derive(Default)]
struct Finish {
    metal: bool,
    roughness: bool,
    glow: bool,
}

/// Parts with the same missing properties share one clause.
#[derive(Default)]
struct Finishes(Vec<(&'static str, Vec<String>)>);

impl Finishes {
    fn record(&mut self, name: &str, lost: Finish) {
        let words = match [lost.metal, lost.roughness, lost.glow] {
            [false, false, false] => return,
            [true, false, false] => "metal",
            [false, true, false] => "roughness",
            [false, false, true] => "glow",
            [true, true, false] => "metal and roughness",
            [true, false, true] => "metal and glow",
            [false, true, true] => "roughness and glow",
            [true, true, true] => "metal, roughness and glow",
        };
        if let Some((_, names)) = self.0.iter_mut().find(|(same, _)| *same == words) {
            names.push(name.to_owned());
        } else {
            self.0.push((words, vec![name.to_owned()]));
        }
    }

    fn tell(self, notes: &mut Vec<String>, prefix: &str, preposition: &str) {
        for (words, parts) in self.0 {
            if let Some(who) = in_words(parts) {
                notes.push(format!("{prefix}{words} {preposition} {who}"));
            }
        }
    }
}

/// A USD mesh takes one finish. With copies and no named part, an implicit export
/// joins the copies, so keep the same reference across their meshes.
#[derive(Default)]
struct UsdMesh<'a> {
    first: Option<&'a Material>,
    color: Option<[f32; 4]>,
    different: Finish,
    colors: bool,
    opacity: bool,
}

impl UsdMesh<'_> {
    fn record(self, name: &str, finishes: &mut Finishes, colors: &mut Vec<String>, opacity: &mut Vec<String>) {
        if self.colors {
            colors.push(name.to_owned());
        }
        if self.opacity {
            opacity.push(name.to_owned());
        }
        finishes.record(name, self.different);
    }
}

impl MaterialFiles {
    /// One sentence per batch, with the same selection as the writer.
    pub fn note(self, scene: &Scene, what: Selection<'_>, without: &[String]) -> Option<String> {
        let Self { obj, print, usd } = self;
        let formats = match (obj, print, usd) {
            (false, false, false) => return None,
            (true, false, false) => "OBJ omits",
            (false, true, false) => "3MF omits",
            (false, false, true) => "USD omits",
            (true, true, false) => "OBJ and 3MF omit",
            (true, false, true) => "OBJ and USD omit",
            (false, true, true) => "3MF and USD omit",
            (true, true, true) => "OBJ, 3MF and USD omit",
        };
        let one = what.one(scene);
        let joined = usd && what == Selection::Part(None) && one.is_none();
        let mut glass = Vec::new();
        let mut alpha = Vec::new();
        let mut images = Vec::new();
        let mut seams = Vec::new();
        let mut gradients = Vec::new();
        let mut seams_with_gradients = Vec::new();
        let mut multiple = Vec::new();
        let mut opacities = Vec::new();
        let mut strengths = Vec::new();
        let mut omitted = Finishes::default();
        let mut uniform = Finishes::default();
        let mut part = UsdMesh::default();
        let plain = Material::default();
        for node in scene.placed_nodes() {
            if one.is_some_and(|name| name != node.name) || without.iter().any(|name| name == node.name) {
                continue;
            }
            let mesh = node.mesh;
            let Some(face) = mesh.faces.first() else { continue };
            if joined {
                let next = corner_color(mesh, face, 0);
                let first = part.color.get_or_insert(next);
                part.colors |= first[..3] != next[..3];
                part.opacity |= first[3] != next[3];
            }
            let (mut clear, mut translucent, mut image) = (false, false, false);
            let mut lost = Finish::default();
            let mut strength = false;
            let mut last = None;
            for face in &mesh.faces {
                translucent |= obj && face.colors.iter().any(|c| c[3] < 1.0);
                if last == Some(face.mat_id) {
                    continue;
                }
                last = Some(face.mat_id);
                let m = mesh.materials.get(usize::from(face.mat_id)).unwrap_or(&plain);
                clear |= m.transmission > 0.0;
                translucent |= m.color[3] < 1.0;
                image |= m.base_color_tex.is_some() || m.emissive_tex.is_some();
                if obj || print {
                    lost.metal |= m.metallic > 0.0;
                    // mat() and color() use 0.5. An unpainted mesh uses 0.55.
                    lost.roughness |= m.roughness != 0.5 && m.roughness != plain.roughness;
                    lost.glow |= m.has_emissive();
                }
                if usd {
                    let base = part.first.get_or_insert(m);
                    part.different.metal |= base.metallic != m.metallic;
                    part.different.roughness |= base.roughness != m.roughness;
                    part.different.glow |= base.emissive != m.emissive;
                    // USD writes the RGB channels directly, even when the strength turns them off.
                    strength |= m.emissive_strength != 1.0 && m.emissive != [0.0; 3];
                }
            }
            if clear {
                glass.push(node.name.to_owned());
            }
            if obj && translucent {
                alpha.push(node.name.to_owned());
            }
            if image {
                images.push(node.name.to_owned());
            }
            if strength {
                strengths.push(node.name.to_owned());
            }
            // Roughness alone is routine for printing. OBJ still reports it, also in a batch.
            lost.roughness &= obj || lost.metal || lost.glow;
            omitted.record(node.name, lost);
            let loss = color_losses(mesh);
            if print && loss.gradient {
                gradients.push(node.name.to_owned());
            }
            if obj && obj_conflict(mesh) {
                let parts = if loss.gradient { &mut seams_with_gradients } else { &mut seams };
                parts.push(node.name.to_owned());
            }
            if usd {
                part.colors |= loss.colors;
                part.opacity |= loss.opacity;
                if !joined {
                    std::mem::take(&mut part).record(node.name, &mut uniform, &mut multiple, &mut opacities);
                }
            }
        }
        if joined {
            part.record("the merged copies", &mut uniform, &mut multiple, &mut opacities);
        }
        let mut notes = Vec::new();
        // Give a single-format export one subject and one verb, even for several losses.
        let mut losses = Vec::new();
        let only_print = print && !obj && !usd;
        for (parts, loss) in [(glass, "light transmission"), (images, "images")] {
            if let Some(who) = in_words(parts) {
                if only_print || (obj && !print && !usd) {
                    losses.push(format!("{loss} for {who}"));
                    continue;
                }
                notes.push(format!("{formats} {loss} for {who}"));
            }
        }
        if let Some(who) = in_words(gradients) {
            if only_print {
                losses.push(format!("gradients for {who}"));
            } else {
                notes.push(format!("3MF omits gradients for {who}"));
            }
        }
        let has_seams = !seams.is_empty();
        if let Some(who) = in_words(seams) {
            losses.push(format!("colors for {who} (3MF keeps them)"));
        }
        if let Some(who) = in_words(seams_with_gradients) {
            losses.push(format!("colors for {who}"));
        }
        if let Some(who) = in_words(alpha) {
            losses.push(format!("opacity for {who}"));
        }
        if print && !only_print {
            let prefix = if obj { "OBJ and 3MF omit " } else { "3MF omits " };
            omitted.tell(&mut notes, prefix, "for");
        } else {
            omitted.tell(&mut losses, "", "for");
        }
        if let Some(who) = in_words(strengths) {
            notes.push(format!("USD omits glow strength for {who}"));
        }
        uniform.tell(&mut notes, "USD keeps one setting for ", "on");
        let only_seams = has_seams && losses.len() == 1 && notes.is_empty() && multiple.is_empty() && opacities.is_empty();
        if !losses.is_empty() {
            let format = if only_print { "3MF" } else { "OBJ" };
            notes.push(format!("{format} omits {}", losses.join(", ")));
        }
        if let Some(who) = in_words(multiple) {
            notes.push(format!("USD keeps one color for {who}"));
        }
        if let Some(who) = in_words(opacities) {
            notes.push(format!("USD keeps one opacity for {who}"));
        }
        if notes.is_empty() {
            return None;
        }
        let hint = if only_seams { "" } else { " (use GLB)" };
        Some(format!("{}{hint}", notes.join(", ")))
    }
}

pub fn in_words(mut names: Vec<String>) -> Option<String> {
    if names.len() > 3 {
        let more = format!("{} more", names.len() - 2);
        names.truncate(2);
        names.push(more);
    }
    let last = names.pop()?;
    Some(if names.is_empty() { last } else { format!("{} and {last}", names.join(", ")) })
}
