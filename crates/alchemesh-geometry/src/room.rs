//! Room between the faces of a solid: what makes the answer "no face crosses another" true at every place.
//!
//! The checks in [`crate::boolean`] measure in a frame scaled to the box of the shape. A turn changes the box,
//! so a gap near their tolerance can pass at one angle and fail at another (#830). With clear room between
//! every two faces that share no corner, no angle and no rounding changes the answer.

use crate::bvh4::Bvh4;
use crate::math::{Aabb, Vec3};
use crate::mesh::PolyMesh;

/// The room to ask for, as a part of the longest side of the shape. The checks compare with 1e-7 of that side,
/// and a turn makes it at most 1.74 times longer.
const ROOM: f64 = 1e-6;
/// Pairs of triangles to look at before giving up
const MOST_PAIRS: u64 = 6_000_000;
/// Rounding can turn a triangle that is thinner than this, for its length, out of its plane.
const THINNEST: f64 = 1e-8;
/// Two diagonals closer than this, for their length, can change places by rounding.
const SAME_LENGTH: f64 = 1e-9;

/// Whether every two faces that share no corner have room between them. `false` also when that is not known.
pub fn has_room_between_faces(mesh: &PolyMesh) -> bool {
    let bounds = mesh.aabb();
    let size = bounds.size();
    let longest = size.x.max(size.y).max(size.z);
    if !longest.is_finite() || longest <= 0.0 {
        return false;
    }
    let center = bounds.center();
    let corners: Vec<Vec3> = mesh.verts.iter().map(|&corner| (corner - center) * (1.0 / longest)).collect();
    let mut triangles: Vec<[usize; 3]> = Vec::with_capacity(mesh.faces.len() * 2);
    for face in 0..mesh.faces.len() {
        if !add_every_cut(mesh, &corners, face, &mut triangles) {
            return false;
        }
    }
    let points = |triangle: usize| triangles[triangle].map(|corner| corners[corner]);
    let tree = Bvh4::build(
        triangles.len(),
        |triangle| {
            let [a, b, c] = points(triangle);
            Aabb { min: a.min(b).min(c), max: a.max(b).max(c) }
        },
        |triangle| {
            let [a, b, c] = points(triangle);
            a + b + c
        },
    );
    let (mut has_room, mut pairs) = (true, 0u64);
    tree.for_each_self_overlap_leaf_pair(ROOM, |some, others, is_same_leaf| {
        for (at, &one) in some.iter().enumerate() {
            for &other in &others[if is_same_leaf { at + 1 } else { 0 }..] {
                pairs += 1;
                let (one, other) = (one as usize, other as usize);
                let meet = triangles[one].iter().any(|corner| triangles[other].contains(corner));
                if pairs > MOST_PAIRS || !meet && !are_apart(&points(one), &points(other)) {
                    has_room = false;
                    return false;
                }
            }
        }
        true
    });
    has_room
}

/// The triangles of the faces with more than four corners, which are cut again at each place.
pub fn cuts_of_wide_faces(mesh: &PolyMesh) -> Vec<[usize; 3]> {
    (0..mesh.faces.len()).filter(|&face| mesh.faces[face].verts.len() > 4).flat_map(|face| mesh.triangulate_face(face)).collect()
}

/// Adds the triangles of a face. A face of four corners can be cut along the other diagonal at another place, so
/// it adds both ways when they are close. `false` for a triangle that is almost a line.
fn add_every_cut(mesh: &PolyMesh, corners: &[Vec3], face: usize, triangles: &mut Vec<[usize; 3]>) -> bool {
    let first = triangles.len();
    match mesh.faces[face].verts[..] {
        [a, b, c, d] => {
            let normal = mesh.face_normal(face);
            let turns = |[a, b, c]: [usize; 3]| {
                let across = (corners[b] - corners[a]).cross(corners[c] - corners[a]);
                across.dot(normal) / longest_side_sq([a, b, c].map(|corner| corners[corner])).max(f64::MIN_POSITIVE)
            };
            let (one, other) = ([[a, b, c], [a, c, d]], [[b, c, d], [b, d, a]]);
            let is_sure = |cut: [[usize; 3]; 2]| cut.iter().all(|&triangle| turns(triangle) > THINNEST);
            let is_wrong = |cut: [[usize; 3]; 2]| cut.iter().any(|&triangle| turns(triangle) < -THINNEST);
            let (long, short) = ((corners[a] - corners[c]).len_sq(), (corners[b] - corners[d]).len_sq());
            let are_different = (long - short).abs() > SAME_LENGTH * long.max(short);
            if is_sure(one) && (is_wrong(other) || is_sure(other) && are_different && long < short) {
                triangles.extend(one);
            } else if is_sure(other) && (is_wrong(one) || is_sure(one) && are_different && short < long) {
                triangles.extend(other);
            } else {
                triangles.extend(one);
                triangles.extend(other);
            }
        }
        _ => triangles.extend(mesh.triangulate_face(face)),
    }
    triangles.len() > first
        && triangles[first..].iter().all(|triangle| {
            let [a, b, c] = triangle.map(|corner| corners[corner]);
            (b - a).cross(c - a).len() > THINNEST * longest_side_sq([a, b, c])
        })
}

fn longest_side_sq([a, b, c]: [Vec3; 3]) -> f64 {
    (b - a).len_sq().max((c - b).len_sq()).max((a - c).len_sq())
}

/// Whether a direction shows more than [`ROOM`] between two triangles. The room that it shows is never more
/// than their distance, so a wrong answer can only be `false`.
fn are_apart(one: &[Vec3; 3], other: &[Vec3; 3]) -> bool {
    let shows_room = |direction: Vec3| {
        let ends = |triangle: &[Vec3; 3]| {
            let [a, b, c] = triangle.map(|corner| corner.dot(direction));
            (a.min(b).min(c), a.max(b).max(c))
        };
        let (one, other) = (ends(one), ends(other));
        let gap = (one.0 - other.1).max(other.0 - one.1);
        gap > 0.0 && gap * gap > ROOM * ROOM * direction.len_sq()
    };
    let sides = |[a, b, c]: &[Vec3; 3]| [*b - *a, *c - *b, *a - *c];
    let (one_sides, other_sides) = (sides(one), sides(other));
    let normals = [one_sides[0].cross(one_sides[1]), other_sides[0].cross(other_sides[1])];
    [Vec3::X, Vec3::Y, Vec3::Z].into_iter().chain(normals).any(shows_room)
        || one_sides.iter().any(|&side| shows_room(normals[0].cross(side)))
        || other_sides.iter().any(|&side| shows_room(normals[1].cross(side)))
        || one_sides.iter().any(|&one| other_sides.iter().any(|&other| shows_room(one.cross(other))))
}
