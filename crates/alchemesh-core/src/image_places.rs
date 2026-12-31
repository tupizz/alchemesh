//! Where the image goes on a face that has no place in it, such as the new one of a cut.
//!
//! The files, the page and the pictures of the native program all ask here, so that they show the same.

use crate::analytic::ortho_ref_dir;
use crate::math::Vec3;
use crate::pattern_places::lay_new_faces;
use crate::mesh::{Face, PolyMesh, TangentMode, Texture};
use std::borrow::Cow;
use std::f64::consts::PI;

/// How much larger or smaller the image may be on a new face than on another one before a person sees it. A face that
/// is slanted to all three axes has it up to 1.73 times as large.
const SIZES: f64 = 2.0;
/// The part of the faces that may have it at another size than that.
const FEW: f64 = 0.1;
/// The number of glTF for an image that does not repeat: past its border, only the last pixels go on.
const ONLY_ONCE: u16 = 33071;

/// What a face shows.
#[derive(Clone, Copy, Default)]
struct Shown {
    /// How many images per unit to the right and up, times twice their area, and that.
    images: [f64; 2],
    area: f64,
    /// How much of the image, twice.
    share: f64,
}

pub(crate) fn has_place(face: &Face) -> bool {
    !face.uvs.is_empty() && face.uvs.len() == face.verts.len()
}

/// The number of the material of a face.
fn material(mesh: &PolyMesh, face: &Face) -> usize {
    usize::from(face.mat_id).min(mesh.materials.len().saturating_sub(1))
}

impl Shown {
    fn new(mesh: &PolyMesh, face: usize) -> Self {
        let mut shown = Self::default();
        let Face { verts, uvs, .. } = &mesh.faces[face];
        for [a, b, c] in mesh.triangulate_face_corners(face) {
            let [side, other] = [b, c].map(|corner| mesh.verts[verts[corner]] - mesh.verts[verts[a]]);
            let ways = [0, 1].map(|k| [b, c].map(|corner| f64::from(uvs[corner][k] - uvs[a][k])));
            for (images, [along, across]) in shown.images.iter_mut().zip(ways) {
                // The slope of this coordinate on the triangle, times twice its area
                *images += (other * along - side * across).len();
            }
            shown.area += side.cross(other).len();
            shown.share += (ways[0][0] * ways[1][1] - ways[0][1] * ways[1][0]).abs();
        }
        shown
    }
}

/// The axis that a face with this normal looks along most. The image is on the other two.
fn axis(n: Vec3) -> usize {
    let [x, y, z] = [n.x.abs(), n.y.abs(), n.z.abs()];
    if z >= x && z >= y {
        2
    } else {
        usize::from(x < y)
    }
}

/// For each material, whether it has faces without a place in the image, and faces with one.
fn kinds(mesh: &PolyMesh) -> Vec<[bool; 2]> {
    let mut kinds = vec![[false; 2]; mesh.materials.len().max(1)];
    for face in &mesh.faces {
        kinds[material(mesh, face)][usize::from(has_place(face))] = true;
    }
    kinds
}

/// Whether a material has an image of this kind.
fn has_image(mesh: &PolyMesh, which: usize, is_so: fn(&Texture) -> bool) -> bool {
    mesh.materials.get(which).is_some_and(|its| [&its.base_color_tex, &its.emissive_tex].into_iter().any(|image| image.as_ref().is_some_and(is_so)))
}

/// The faces of a material that have a place in the image, and what each of them shows.
fn placed(mesh: &PolyMesh, which: usize) -> Vec<(usize, Shown)> {
    let mut placed = Vec::new();
    for (at, face) in mesh.faces.iter().enumerate() {
        if has_place(face) && material(mesh, face) == which {
            placed.push((at, Shown::new(mesh, at)));
        }
    }
    placed
}

/// How many images per unit these faces show to the right and up, on average. `None` when there is no such number.
fn steps(faces: &[(usize, Shown)]) -> Option<[f64; 2]> {
    let (mut images, mut area) = ([0.0; 2], 0.0);
    for (_, shown) in faces {
        images = [images[0] + shown.images[0], images[1] + shown.images[1]];
        area += shown.area;
    }
    let steps = images.map(|images: f64| images / area);
    steps.iter().all(|step| step.is_finite()).then_some(steps)
}

/// The part with a place in the image for each face of a material that shows one: on its other faces, or around the
/// middle of a spun part. With `only_images`, only for the materials that have an image. `scale` is how long a unit is.
///
/// What joins parts asks for this first: together, two parts of one material would have one size for the new faces of both.
pub(crate) fn with_places(mesh: &PolyMesh, scale: f64, only_images: bool) -> Cow<'_, PolyMesh> {
    if mesh.faces.iter().any(|face| !has_place(face) && mesh.materials.get(usize::from(face.mat_id)).is_some_and(|its| its.pattern.is_some())) {
        let mut laid = mesh.clone();
        if lay_new_faces(&mut laid) {
            return Cow::Owned(with_places(&laid, scale, only_images).into_owned());
        }
    }
    let mode = mesh.tangent_mode();
    let mut new_steps = Vec::new();
    let mut is_any = false;
    for (which, [is_bare, is_placed]) in kinds(mesh).into_iter().enumerate() {
        let is_wanted = is_bare && (is_placed || mode.is_some()) && (!only_images || has_image(mesh, which, |_| true));
        is_any |= is_wanted;
        new_steps.push(is_wanted.then(|| steps(&placed(mesh, which)).unwrap_or([scale; 2])));
    }
    if !is_any {
        return Cow::Borrowed(mesh);
    }
    let spun = match mode {
        Some(TangentMode::Radial { origin, axis }) => {
            let axis = if axis.len_sq() > 1e-18 { axis.normalized() } else { Vec3::Z };
            let across = ortho_ref_dir(axis, None);
            Some([origin * scale, axis, across, axis.cross(across).normalized()])
        }
        _ => None,
    };
    let mut out = mesh.clone();
    for (at, face) in mesh.faces.iter().enumerate() {
        let Some([right, up]) = new_steps[material(mesh, face)].filter(|_| !has_place(face)) else { continue };
        let looks = axis(mesh.face_normal(at));
        let place = |&v: &usize| {
            let p = mesh.verts[v];
            let Some([middle, axis, across, beside]) = spun else {
                let (x, y) = [(p.y, p.z), (p.x, p.z), (p.x, p.y)][looks];
                return [(x * right) as f32, (y * up) as f32];
            };
            let from = p * scale - middle;
            let [x, y] = [from.dot(across), from.dot(beside)];
            let far = x.hypot(y);
            let turn = if far > 1e-9 { (y.atan2(x) + PI) / (2.0 * PI) } else { 0.0 };
            [far as f32, (turn + from.dot(axis)) as f32]
        };
        out.faces[at].uvs = face.verts.iter().map(place).collect();
    }
    Cow::Owned(out)
}

/// Whether the new faces of a material show its image as the others do: about as large, and as a pattern that goes on.
/// An image that was laid out once over the part, as `unwrap` does, has nothing for a new face.
fn is_alike(mesh: &PolyMesh, which: usize) -> bool {
    let faces = placed(mesh, which);
    let Some(steps) = steps(&faces) else { return false };
    let (mut area, mut other_size) = (0.0, 0.0);
    // Along each axis, how much of the image its faces show together, and between which places.
    let mut seen = [(0.0, [f32::INFINITY; 2], [f32::NEG_INFINITY; 2]); 3];
    for (at, shown) in faces {
        area += shown.area;
        for k in 0..2 {
            let ratio = shown.images[k] / (steps[k] * shown.area);
            if !(1.0 / SIZES..=SIZES).contains(&ratio) {
                other_size += shown.area;
                break;
            }
        }
        let (share, low, high) = &mut seen[axis(mesh.face_normal(at))];
        *share += 0.5 * shown.share;
        for uv in &mesh.faces[at].uvs {
            for k in 0..2 {
                low[k] = low[k].min(uv[k]);
                high[k] = high[k].max(uv[k]);
            }
        }
    }
    // More than there is between these places is there twice, as on the front and on the back.
    let repeats = |(share, low, high): (f64, [f32; 2], [f32; 2])| share > 0.0 && share > 1.01 * f64::from(high[0] - low[0]) * f64::from(high[1] - low[1]);
    other_size <= FEW * area && seen.into_iter().any(repeats)
}

/// Whether a person misses the image on some faces of a part: `Some(true)` when it is on others, and `Some(false)` when it
/// shows nowhere.
#[must_use]
pub fn lost_image(mesh: &PolyMesh) -> Option<bool> {
    let (mut is_lost, mut is_seen) = (false, false);
    for (which, [is_bare, is_placed]) in kinds(mesh).into_iter().enumerate() {
        // The engine lays its own patterns on new faces.
        if mesh.materials.get(which).is_some_and(|its| its.pattern.is_none()) && has_image(mesh, which, |_| true) {
            let is_once = has_image(mesh, which, |image| image.sampler[2..].contains(&ONLY_ONCE));
            is_seen |= is_placed;
            is_lost |= is_bare && (is_once || !is_alike(mesh, which));
        }
    }
    is_lost.then_some(is_seen)
}
