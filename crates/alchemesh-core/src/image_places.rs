//! Where the image goes on a face that has no place in it, such as the new one of a cut.
//!
//! The files, the page and the pictures of the native program all ask here, so that they show the same.

use crate::analytic::ortho_ref_dir;
use crate::math::Vec3;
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

/// How a part shows the image of each of its materials.
pub(crate) struct ImagePlaces {
    /// For each material, how many images per unit its new faces show to the right and up. `None` when no face has a
    /// place in the image, and then it shows nowhere.
    steps: Vec<Option<[f64; 2]>>,
    /// The middle of a spun part, its axis, and two directions across it.
    spun: Option<[Vec3; 4]>,
    scale: f64,
}

/// What some faces show together.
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
    fn add(&mut self, mesh: &PolyMesh, face: usize) {
        let Face { verts, uvs, .. } = &mesh.faces[face];
        for [a, b, c] in mesh.triangulate_face_corners(face) {
            let [side, other] = [b, c].map(|corner| mesh.verts[verts[corner]] - mesh.verts[verts[a]]);
            let ways = [0, 1].map(|k| [b, c].map(|corner| f64::from(uvs[corner][k] - uvs[a][k])));
            for (images, [along, across]) in self.images.iter_mut().zip(ways) {
                // The slope of this coordinate on the triangle, times twice its area
                *images += (other * along - side * across).len();
            }
            self.area += side.cross(other).len();
            self.share += (ways[0][0] * ways[1][1] - ways[0][1] * ways[1][0]).abs();
        }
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

impl ImagePlaces {
    /// `scale` is how long a unit is in the file.
    pub(crate) fn new(mesh: &PolyMesh, scale: f64) -> Self {
        let mode = mesh.tangent_mode();
        let count = mesh.materials.len().max(1);
        let mut has = vec![[false; 2]; count];
        for face in &mesh.faces {
            has[material(mesh, face)][usize::from(has_place(face))] = true;
        }
        let mut sums = vec![Shown::default(); count];
        for (at, face) in mesh.faces.iter().enumerate() {
            let its = material(mesh, face);
            // Only a material with faces of both kinds needs the size.
            if has[its] == [true; 2] && has_place(face) {
                sums[its].add(mesh, at);
            }
        }
        let steps = has.iter().zip(sums).map(|([_, is_placed], Shown { images, area, .. })| {
            let steps = images.map(|images| images / area);
            let is_known = steps.iter().all(|step: &f64| step.is_finite());
            (*is_placed || mode.is_some()).then_some(if is_known { steps } else { [scale; 2] })
        });
        let spun = match mode {
            Some(TangentMode::Radial { origin, axis }) => {
                let axis = if axis.len_sq() > 1e-18 { axis.normalized() } else { Vec3::Z };
                let across = ortho_ref_dir(axis, None);
                Some([origin, axis, across, axis.cross(across).normalized()])
            }
            _ => None,
        };
        Self { steps: steps.collect(), spun, scale }
    }

    /// Whether an image on this material shows at all.
    pub(crate) fn shows(&self, material: usize) -> bool {
        self.steps.get(material).is_some_and(Option::is_some)
    }

    /// The place in the image of a corner of a face that looks along `n`, from the lowest row up.
    pub(crate) fn at(&self, mesh: &PolyMesh, face: &Face, corner: usize, n: Vec3) -> [f32; 2] {
        if has_place(face) {
            return face.uvs[corner].map(|at| if at.is_finite() { at } else { 0.0 });
        }
        let p = mesh.verts[face.verts[corner]];
        if let Some([middle, axis, across, beside]) = self.spun {
            let from = p * self.scale - middle * self.scale;
            let [x, y] = [from.dot(across), from.dot(beside)];
            let far = x.hypot(y);
            let turn = if far > 1e-9 { (y.atan2(x) + PI) / (2.0 * PI) } else { 0.0 };
            return [far as f32, (turn + from.dot(axis)) as f32];
        }
        let [right, up] = self.steps[material(mesh, face)].unwrap_or([self.scale; 2]);
        let (x, y) = [(p.y, p.z), (p.x, p.z), (p.x, p.y)][self::axis(n)];
        [(x * right) as f32, (y * up) as f32]
    }

    /// Whether the faces of a material without a place in its image show it as the others do: about as large, and as a
    /// pattern that goes on. An image that was laid out once over the part, as `unwrap` does, has nothing for a new face.
    fn is_alike(&self, mesh: &PolyMesh, which: usize) -> bool {
        let Some(steps) = self.steps[which] else { return false };
        let (mut area, mut other_size) = (0.0, 0.0);
        // Along each axis, how much of the image its faces show together, and between which places.
        let mut seen = [(0.0, [f32::INFINITY; 2], [f32::NEG_INFINITY; 2]); 3];
        for (at, face) in mesh.faces.iter().enumerate() {
            if material(mesh, face) != which || !has_place(face) {
                continue;
            }
            let mut on = Shown::default();
            on.add(mesh, at);
            area += on.area;
            let is_near = |(images, step): (f64, f64)| images < SIZES * step * on.area && images * SIZES > step * on.area;
            if !on.images.into_iter().zip(steps).all(is_near) {
                other_size += on.area;
            }
            let (share, low, high) = &mut seen[axis(mesh.face_normal(at))];
            *share += 0.5 * on.share;
            for uv in &face.uvs {
                *low = [low[0].min(uv[0]), low[1].min(uv[1])];
                *high = [high[0].max(uv[0]), high[1].max(uv[1])];
            }
        }
        // More than there is between these places is there twice, as on the front and on the back.
        let repeats = |&(share, low, high): &(f64, [f32; 2], [f32; 2])| share > 1.01 * f64::from(high[0] - low[0]) * f64::from(high[1] - low[1]);
        other_size <= FEW * area && seen.iter().filter(|(share, ..)| *share > 0.0).any(repeats)
    }
}

fn images(mesh: &PolyMesh, which: usize) -> impl Iterator<Item = &Texture> {
    [&mesh.materials[which].base_color_tex, &mesh.materials[which].emissive_tex].into_iter().flatten()
}

/// For each material, whether it has an image and a face without a place in it. `None` when there is no such one.
fn bare(mesh: &PolyMesh) -> Option<Vec<bool>> {
    let has_image: Vec<bool> = (0..mesh.materials.len()).map(|which| images(mesh, which).next().is_some()).collect();
    if !has_image.contains(&true) {
        return None;
    }
    let mut is_bare = vec![false; has_image.len()];
    for face in mesh.faces.iter().filter(|face| !has_place(face)) {
        let which = usize::from(face.mat_id);
        if has_image.get(which) == Some(&true) {
            is_bare[which] = true;
        }
    }
    is_bare.contains(&true).then_some(is_bare)
}

/// Whether a person misses the image on some faces of a part: `Some(true)` when it is on others, and `Some(false)` when it
/// shows nowhere.
#[must_use]
pub fn lost_image(mesh: &PolyMesh) -> Option<bool> {
    let is_bare = bare(mesh)?;
    let places = ImagePlaces::new(mesh, 1.0);
    let is_once = |which: usize| images(mesh, which).any(|image| image.sampler[2..].contains(&ONLY_ONCE));
    let is_lost = |which: usize| is_bare[which] && (is_once(which) || !places.is_alike(mesh, which));
    let is_seen = |face: &Face| has_place(face) && mesh.materials.get(usize::from(face.mat_id)).is_some_and(|m| m.base_color_tex.is_some() || m.emissive_tex.is_some());
    (0..is_bare.len()).any(is_lost).then(|| mesh.faces.iter().any(is_seen))
}

/// The part with a place in the image for each face that shows one. What joins parts asks for this first: together, two
/// parts of one material would have one size for the new faces of both.
pub(crate) fn with_places(mesh: &PolyMesh) -> Cow<'_, PolyMesh> {
    let Some(is_bare) = bare(mesh) else { return Cow::Borrowed(mesh) };
    let places = ImagePlaces::new(mesh, 1.0);
    let mut out = mesh.clone();
    for (at, face) in mesh.faces.iter().enumerate() {
        let which = usize::from(face.mat_id);
        if !has_place(face) && is_bare.get(which) == Some(&true) && places.shows(which) {
            let normal = mesh.face_normal(at);
            out.faces[at].uvs = (0..face.verts.len()).map(|corner| places.at(mesh, face, corner, normal)).collect();
        }
    }
    Cow::Owned(out)
}
