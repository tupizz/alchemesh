//! Which parts are round and still come out of [`crate::step_brep`] in flat facets.
//!
//! A STEP file has a round face as one exact surface, or as a row of flats that turn a little from each to the next.
//! Nothing in the file says that such a row was meant to be round, and a prism is a row of flats too. The kernel has a
//! line between the two, [`MIN_ANALYTIC_CURVED_SEGS`], and this is the same one.

use crate::analytic::{AnalyticSurface, MIN_ANALYTIC_CURVED_SEGS};
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use crate::scene::Scene;

/// Flats that turn by less are one flat, in degrees. A circle would need 3,600 sides for that.
const ONE_FLAT: f64 = 0.1;
/// The most that a side of the coarsest round face turns, with room for rounding and a slight stretch.
const COARSE: f64 = 360.0 / MIN_ANALYTIC_CURVED_SEGS as f64 + 0.5;
/// Nobody makes a row of sides that turn by this little to have them flat, so three are enough.
const FINE: f64 = COARSE / 2.0;

impl Scene {
    /// The parts and copies whose round faces are flat facets in a STEP file of the scene: `one`, or all without the ones
    /// with these names.
    pub fn faceted_in_step(&self, one: Option<&str>, without: &[String]) -> Vec<String> {
        let mut faceted = Vec::new();
        for node in self.placed_nodes() {
            if one.is_none_or(|name| name == node.name) && !without.iter().any(|name| name == node.name) {
                let mesh = node.world_mesh();
                // The writer gives up the exact faces of a part that it cannot close, and only it knows.
                if has_round_row(&mesh, false) || !crate::export::has_curved_step_faces(&mesh) && has_round_row(&mesh, true) {
                    faceted.push(node.name.to_string());
                }
            }
        }
        faceted
    }
}

/// Whether enough flats follow each other in small turns. The faces of an exact round surface are flats only `with_exact`.
fn has_round_row(mesh: &PolyMesh, with_exact: bool) -> bool {
    let is_flat = |face: usize| with_exact || matches!(mesh.surface_of(&mesh.faces[face]), None | Some(AnalyticSurface::Plane { .. }));
    let normals: Vec<Vec3> = (0..mesh.faces.len()).map(|face| mesh.face_normal(face)).collect();
    let mut flat: Vec<usize> = (0..mesh.faces.len()).collect();
    let mut turns = Vec::new();
    for faces in mesh.build_adjacency().edge_faces.values() {
        if let [one, other] = faces[..] {
            let turn = angle(normals[one], normals[other]);
            if turn < COARSE && is_flat(one) && is_flat(other) {
                if turn < ONE_FLAT {
                    let (one, other) = (first_of(&mut flat, one), first_of(&mut flat, other));
                    flat[one] = other;
                } else {
                    turns.push((one, other));
                }
            }
        }
    }

    // Each two flats that are side by side, from both.
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    for (one, other) in turns {
        let (one, other) = (first_of(&mut flat, one), first_of(&mut flat, other));
        pairs.extend([(one, other), (other, one)]);
    }
    pairs.sort_unstable();
    pairs.dedup();
    // The next flats of its row on both sides, for each one that has them.
    let mut row: Vec<Option<(usize, usize)>> = vec![None; flat.len()];
    for beside in pairs.chunk_by(|one, other| one.0 == other.0) {
        let mut fine = 0;
        for (k, &(at, one)) in beside.iter().enumerate() {
            fine += usize::from(angle(normals[at], normals[one]) < FINE);
            for &(_, other) in &beside[k + 1..] {
                let step = widest_step(normals[one], normals[at], normals[other]);
                // A flat inside two coarse rows is on a ball.
                if step < FINE || step < COARSE && row[at].is_some() {
                    return true;
                }
                if step < COARSE {
                    row[at] = Some((one, other));
                }
            }
        }
        // The triangles of a ball turn to three sides, and none of their rows is straight.
        if fine > 2 {
            return true;
        }
    }
    // Five in a row. A roof, or an edge that is cut in two steps, has fewer.
    row.iter().flatten().any(|&(one, other)| row[one].is_some() && row[other].is_some())
}

/// How far one goes around at most from `one` to `at` or from there to `other`, on the circle through the three.
/// The sides of a low cone lean little to each other, and a cone of 12 sides still has 12 of these steps.
fn widest_step(one: Vec3, at: Vec3, other: Vec3) -> f64 {
    2.0 * angle(one - at, one - other).max(angle(other - at, other - one))
}

/// In degrees.
fn angle(one: Vec3, other: Vec3) -> f64 {
    one.cross(other).len().atan2(one.dot(other)).to_degrees()
}

/// The face that stands for all that were joined to this one.
fn first_of(joined: &mut [usize], mut at: usize) -> usize {
    while joined[at] != at {
        joined[at] = joined[joined[at]];
        at = joined[at];
    }
    at
}
