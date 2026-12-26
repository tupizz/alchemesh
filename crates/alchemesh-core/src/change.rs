//! What is different between two versions of a part, decided in one place.
//!
//! The warning of an operation that did nothing, the `unchanged(...)` line and the `diff:` line of an
//! observation all read it from here, so they cannot disagree.

use crate::invariants::{point_text, DisplayVolume};
use crate::math::Vec3;
use crate::mesh::{Material, PolyMesh};
use crate::scene::{CachedPart, Scene};
use std::collections::BTreeMap;
use std::fmt::{self, Write as _};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::slice::from_ref;
use std::sync::{Arc, LazyLock};

/// What a solid looks like, however its flat sides are divided into faces.
#[derive(Debug, Clone, Copy)]
pub struct ShapePrint {
    /// Its corners, in any order. A point inside a flat side or along an edge is not a corner.
    corners: u64,
    volume: f64,
    area: f64,
}

impl ShapePrint {
    pub fn of(mesh: &PolyMesh) -> Self {
        // The first two directions that the faces around each point have. A corner has a third one.
        let mut around: Vec<(Vec3, Vec3, bool)> = vec![(Vec3::ZERO, Vec3::ZERO, false); mesh.verts.len()];
        let mut area = 0.0;
        for (fi, face) in mesh.faces.iter().enumerate() {
            let normal = mesh.face_normal(fi);
            area += mesh.face_area(fi);
            for &v in &face.verts {
                let (first, second, corner) = &mut around[v];
                if *first == Vec3::ZERO {
                    *first = normal;
                } else if normal.dot(*first) <= SAME_DIRECTION {
                    if *second == Vec3::ZERO {
                        *second = normal;
                    }
                    *corner |= normal.dot(*second) <= SAME_DIRECTION;
                }
            }
        }
        let corners = mesh.verts.iter().zip(&around).filter(|(_, (_, _, corner))| *corner);
        let corners = corners.fold(0, |sum: u64, (p, _)| {
            // An `f32`, which is what a file holds, hides the noise of the arithmetic. Adding zero
            // turns -0 into 0.
            let mut hasher = DefaultHasher::new();
            [p.x, p.y, p.z].map(|c| (c as f32 + 0.0).to_bits()).hash(&mut hasher);
            sum.wrapping_add(hasher.finish())
        });
        Self { corners, volume: mesh.signed_volume(), area }
    }

    pub fn is_same(&self, other: &Self) -> bool {
        self.corners == other.corners
            && relative_delta(self.volume, other.volume) == 0.0
            && relative_delta(self.area, other.area) == 0.0
    }
}

/// The cosine of the angle below which two faces are the same flat side.
const SAME_DIRECTION: f64 = 1.0 - 1e-9;

/// A list of changes, as text.
#[derive(Default)]
struct Changes(String);

impl Changes {
    fn add(&mut self, separator: &str, change: fmt::Arguments<'_>) {
        if !self.0.is_empty() {
            self.0.push_str(separator);
        }
        let _ = self.0.write_fmt(change);
    }
}

/// The parts and copies that look different or are in another place in the second scene, or that only
/// one of the two has.
pub fn changed_nodes(old: &Scene, new: &Scene) -> Vec<String> {
    let [before, after] = [old, new].map(|scene| {
        let pose = scene.pose();
        let parts = scene.shown_parts().map(|(name, _, mesh)| (name, (pose.of(name), None, mesh)));
        let copies = scene.shown_copies().flat_map(|(set, copies)| copies.iter().map(move |copy| (set, copy)));
        parts.chain(copies.map(|(set, copy)| (copy.name.as_str(), (pose.of(set), Some(copy.trs), &copy.mesh)))).collect::<Vec<_>>()
    });
    let mut gone: BTreeMap<_, _> = before.into_iter().collect();
    let mut changed: Vec<String> = after
        .into_iter()
        .filter(|(name, (pose, place, mesh))| {
            let known = gone.remove(name);
            !known.is_some_and(|(old_pose, old_place, old_mesh)| (old_pose, old_place) == (*pose, *place) && is_same_picture(old_mesh, mesh))
        })
        .map(|(name, _)| name.to_string())
        .collect();
    changed.extend(gone.into_keys().map(str::to_string));
    changed
}

/// Whether two meshes are the same for a person who looks at them. The operation that made a face and
/// its tags are not in the picture.
fn is_same_picture(a: &Arc<PolyMesh>, b: &Arc<PolyMesh>) -> bool {
    Arc::ptr_eq(a, b)
        || (a.verts == b.verts
            && a.faces.len() == b.faces.len()
            && (a.smooth_angle_deg, a.weighted_normals, a.pivot) == (b.smooth_angle_deg, b.weighted_normals, b.pivot)
            && a.faces.iter().zip(&b.faces).all(|(fa, fb)| {
                fa.verts == fb.verts && fa.colors == fb.colors && fa.uvs == fb.uvs && material(a, fa.mat_id) == material(b, fb.mat_id)
            }))
}

/// What changed in a part, for the `diff:` line. Empty when nothing did.
pub(crate) fn part_changes(old: &CachedPart, new: &CachedPart, moved: bool) -> String {
    let mut changes = mesh_changes(old, new);
    if moved {
        changes.add(" | ", format_args!("pose changed"));
    }
    changes.0
}

fn mesh_changes(old: &CachedPart, new: &CachedPart) -> Changes {
    let mut changes = Changes::default();
    let (a, b) = (&*old.mesh, &*new.mesh);
    if std::ptr::eq(a, b) {
        return changes;
    }
    shape_change(old, new, &mut changes);
    let same_shape = changes.0.is_empty();
    material_changes(a, b, &mut changes);
    // The faces of another shape have no one to be compared with.
    if !same_shape {
        return changes;
    }
    let same_materials = changes.0.is_empty();
    let (mut painted, mut colored, mut mapped) = (false, false, false);
    for (fa, fb) in a.faces.iter().zip(&b.faces) {
        painted |= same_materials && material(a, fa.mat_id) != material(b, fb.mat_id);
        colored |= fa.colors != fb.colors;
        mapped |= fa.uvs != fb.uvs;
    }
    let shaded = (a.smooth_angle_deg, a.weighted_normals) != (b.smooth_angle_deg, b.weighted_normals);
    for (changed, what) in [
        (painted, "material on other faces"),
        (colored, "vertex colors"),
        (mapped, "UVs"),
        (old.inv.tags != new.inv.tags, "tags"),
        (shaded, "shading"),
        (a.pivot != b.pivot, "pivot"),
    ] {
        if changed {
            changes.add(" | ", format_args!("{what} changed"));
        }
    }
    changes
}

fn shape_change(old: &CachedPart, new: &CachedPart, changes: &mut Changes) {
    let (a, b) = (&old.inv, &new.inv);
    let volume = relative_delta(a.volume, b.volume);
    let faces = b.faces as i64 - a.faces as i64;
    let moved = |a: &[f64; 3], b: &[f64; 3]| a.iter().zip(b).any(|(a, b)| (a - b).abs() > 1e-5);
    if volume != 0.0 || faces != 0 {
        changes.add("", format_args!("vol {:+} -> {} | F {faces:+}", DisplayVolume(volume), DisplayVolume(b.volume)));
    } else if moved(&a.bbox_min, &b.bbox_min) || moved(&a.bbox_max, &b.bbox_max) {
        changes.add("", format_args!("bbox={}..{}", point_text(&b.bbox_min, &b.size), point_text(&b.bbox_max, &b.size)));
    } else if !ShapePrint::of(&old.mesh).is_same(&ShapePrint::of(&new.mesh)) {
        changes.add("", format_args!("shape changed (same volume, faces and size)"));
    }
}

/// The difference, or zero when it is only noise at this size.
fn relative_delta(previous: f64, current: f64) -> f64 {
    let delta = current - previous;
    let tolerance = previous.abs().max(current.abs()) * 1e-9;
    if delta.abs() > tolerance {
        delta
    } else {
        0.0
    }
}

/// The material of the faces of a part that has no list of them.
static UNPAINTED: LazyLock<Material> = LazyLock::new(Material::default);

fn material(mesh: &PolyMesh, id: u16) -> &Material {
    mesh.materials.get(usize::from(id)).unwrap_or(&UNPAINTED)
}

/// The materials that faces use, each one once.
fn used_materials(mesh: &PolyMesh) -> Vec<&Material> {
    let mut used = Vec::new();
    let mut last = None;
    for face in &mesh.faces {
        if last != Some(face.mat_id) {
            last = Some(face.mat_id);
            let material = material(mesh, face.mat_id);
            if !used.contains(&material) {
                used.push(material);
            }
        }
    }
    used
}

/// `material red -> blue`, or `material red: color (1, 0, 0) -> (0, 0, 1)` when the name stays.
fn material_changes(old: &PolyMesh, new: &PolyMesh, changes: &mut Changes) {
    let (before, mut came) = (used_materials(old), used_materials(new));
    let mut gone = Changes::default();
    let known = came.clone();
    came.retain(|m| !before.contains(m));
    for was in before {
        if known.contains(&was) {
            continue;
        }
        if let Some(at) = came.iter().position(|is| is.name == was.name) {
            changes.add(" | ", format_args!("material {}: {}", was.name, property_changes(was, came.remove(at))));
        } else {
            gone.add(", ", format_args!("{}", was.name));
        }
    }
    let mut names = Changes::default();
    for material in came {
        names.add(", ", format_args!("{}", material.name));
    }
    let sign = match (gone.0.is_empty(), names.0.is_empty()) {
        (true, true) => return,
        (true, false) => "+",
        (false, true) => "-",
        (false, false) => " -> ",
    };
    // `red -> blue`, `+blue` or `-red`.
    let (left, right) = if sign == "-" { (names.0, gone.0) } else { (gone.0, names.0) };
    changes.add(" | ", format_args!("material {left}{sign}{right}"));
}

/// `0.5`, or `(1, 0, 0)` for more than one.
struct Numbers<'a>(&'a [f32]);

impl fmt::Display for Numbers<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if let [one] = self.0 {
            return write!(f, "{one}");
        }
        for (i, number) in self.0.iter().enumerate() {
            write!(f, "{}{number}", if i == 0 { "(" } else { ", " })?;
        }
        f.write_str(")")
    }
}

fn property_changes(old: &Material, new: &Material) -> String {
    let mut changes = Changes::default();
    for (name, a, b) in [
        ("color", &old.color[..3], &new.color[..3]),
        ("alpha", &old.color[3..], &new.color[3..]),
        ("metallic", from_ref(&old.metallic), from_ref(&new.metallic)),
        ("roughness", from_ref(&old.roughness), from_ref(&new.roughness)),
        ("emissive", &old.emissive[..], &new.emissive[..]),
        ("emissive_strength", from_ref(&old.emissive_strength), from_ref(&new.emissive_strength)),
        ("transmission", from_ref(&old.transmission), from_ref(&new.transmission)),
        ("ior", from_ref(&old.ior), from_ref(&new.ior)),
    ] {
        if a != b {
            changes.add(", ", format_args!("{name} {} -> {}", Numbers(a), Numbers(b)));
        }
    }
    // Neither has a number to show.
    if changes.0.is_empty() {
        changes.0.push_str(if old.double_sided == new.double_sided { "texture changed" } else { "double_sided changed" });
    }
    changes.0
}
