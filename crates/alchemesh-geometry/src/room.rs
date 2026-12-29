//! The faces of a solid that are close to each other: all that has to be looked at again at another place.
//!
//! The checks in [`crate::boolean`] measure in a frame scaled to the box of the shape. A turn changes the box,
//! so a gap near their tolerance can pass at one angle and fail at another (#830). Two faces with clear room
//! between them give the same answer at every angle. The others are few, and [`CloseFaces::cross`] asks them again.

use crate::boolean::{close_faces_cross, connected_face_groups, self_intersection_budget, OVERLAP_WORLD_BUDGET};
use crate::bvh4::Bvh4;
use crate::math::{Aabb, Vec3};
use crate::mesh::{GeomHasher, PolyMesh};
use smallvec::SmallVec;

/// Room enough, as a part of the longest side of the shape. The checks compare with 1e-7 of that side, and a
/// turn makes it at most 1.74 times longer.
const ROOM: f64 = 1e-6;
/// More close faces than this take as long as the whole check.
const MOST_CLOSE: usize = 4096;
/// Rounding can turn a triangle that is thinner than this, for its length, out of its plane.
const THINNEST: f64 = 1e-8;
/// Two diagonals closer than this, for their length, can change places by rounding.
const SAME_LENGTH: f64 = 1e-9;

/// Two faces that share no corner or are cut so that a part of them shares none, with less than [`ROOM`] between
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct ClosePair {
    pub(crate) faces: [u32; 2],
    pub(crate) is_one_shell: bool,
}

/// Every two faces of a shape that are close. The same ones are close wherever it is moved or turned, and at any
/// equal size.
#[derive(Debug, Default)]
pub struct CloseFaces {
    pairs: Vec<ClosePair>,
    /// The checks turn a shape with this many neighbours, and measure at other angles too.
    is_crowded: bool,
    /// How the faces with more than four corners were cut
    cut: u128,
}

impl CloseFaces {
    /// `None` when there are too many of them to be worth it, or a triangle is almost a line.
    pub fn of(mesh: &PolyMesh) -> Option<Self> {
        let bounds = mesh.aabb();
        let size = bounds.size();
        let longest = size.x.max(size.y).max(size.z);
        if !longest.is_finite() || longest <= 0.0 {
            return None;
        }
        let center = bounds.center();
        let corners: Vec<Vec3> = mesh.verts.iter().map(|&corner| (corner - center) * (1.0 / longest)).collect();
        let mut triangles: Vec<[usize; 3]> = Vec::with_capacity(mesh.faces.len() * 2);
        let mut face_of: Vec<u32> = Vec::with_capacity(mesh.faces.len() * 2);
        let mut cut = GeomHasher::new();
        for face in 0..mesh.faces.len() {
            let first = triangles.len();
            if !add_every_cut(mesh, &corners, face, &mut triangles) {
                return None;
            }
            if mesh.faces[face].verts.len() > 4 {
                count_in(&mut cut, &triangles[first..]);
            }
            face_of.resize(triangles.len(), face as u32);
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
        // Each one is a pair of faces, the lower one in the high half. A pair can come once for each pair of triangles.
        let budget = self_intersection_budget(mesh);
        let (mut close, mut looked) = (Vec::<u64>::new(), 0u64);
        tree.for_each_self_overlap_leaf_pair(ROOM, |some, others, is_same_leaf| {
            for (at, &one) in some.iter().enumerate() {
                for &other in &others[if is_same_leaf { at + 1 } else { 0 }..] {
                    looked += 1;
                    let (one, other) = (one as usize, other as usize);
                    let meet = triangles[one].iter().any(|corner| triangles[other].contains(corner));
                    if !meet && !are_apart(&points(one), &points(other)) {
                        let (one, other) = (u64::from(face_of[one]), u64::from(face_of[other]));
                        close.push(one.min(other) << 32 | one.max(other));
                    }
                }
            }
            if close.len() > 4 * MOST_CLOSE {
                keep_each_once(&mut close);
                if close.len() > MOST_CLOSE {
                    return false;
                }
            }
            looked <= budget
        });
        keep_each_once(&mut close);
        if looked > budget || close.len() > MOST_CLOSE {
            return None;
        }
        let mut shell_of = vec![0u32; if close.is_empty() { 0 } else { mesh.faces.len() }];
        if !close.is_empty() {
            for (shell, faces) in connected_face_groups(mesh).iter().enumerate() {
                faces.iter().for_each(|&face| shell_of[face] = shell as u32);
            }
        }
        let pair = |faces: u64| {
            let faces = [(faces >> 32) as u32, faces as u32];
            ClosePair { faces, is_one_shell: shell_of[faces[0] as usize] == shell_of[faces[1] as usize] }
        };
        let pairs = close.into_iter().map(pair).collect();
        // The rest of the checks look at each pair of neighbours from both sides.
        Some(Self { pairs, is_crowded: looked > OVERLAP_WORLD_BUDGET / 4, cut: cut.finish() })
    }

    pub fn count(&self) -> usize {
        self.pairs.len()
    }

    /// Whether two of them cross, for `mesh`, which is the shape at another place. It says yes in doubt.
    pub fn cross(&self, mesh: &PolyMesh) -> bool {
        let mut cut = GeomHasher::new();
        for face in (0..mesh.faces.len()).filter(|&face| mesh.faces[face].verts.len() > 4) {
            count_in(&mut cut, &mesh.triangulate_face(face));
        }
        if cut.finish() != self.cut {
            return true;
        }
        let mut faces: Vec<u64> = self.pairs.iter().flat_map(|pair| pair.faces).map(u64::from).collect();
        keep_each_once(&mut faces);
        let cuts: Cuts = faces.into_iter().map(|face| (face as u32, mesh.triangulate_face(face as usize))).collect();
        !self.pairs.is_empty() && close_faces_cross(mesh, &self.pairs, &cuts, self.is_crowded)
    }
}

/// The triangles of the faces that [`CloseFaces::cross`] looks at, each face cut once, in the order of the faces.
pub(crate) type Cuts = Vec<(u32, SmallVec<[[usize; 3]; 2]>)>;

fn keep_each_once(numbers: &mut Vec<u64>) {
    numbers.sort_unstable();
    numbers.dedup();
}

/// Counts in a face with more than four corners. Rounding can cut it in another way at another place.
fn count_in(cut: &mut GeomHasher, triangles: &[[usize; 3]]) {
    cut.word(triangles.len() as u64);
    triangles.iter().flatten().for_each(|&corner| cut.word(corner as u64));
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
            let both = [[a, b, c], [a, c, d], [b, c, d], [b, d, a]];
            let turns = both.map(turns);
            let is_sure = |cut: usize| turns[cut].min(turns[cut + 1]) > THINNEST;
            let is_wrong = |cut: usize| turns[cut].min(turns[cut + 1]) < -THINNEST;
            let (one, other) = (0, 2);
            let (long, short) = ((corners[a] - corners[c]).len_sq(), (corners[b] - corners[d]).len_sq());
            let are_different = (long - short).abs() > SAME_LENGTH * long.max(short);
            triangles.extend_from_slice(
                if is_sure(one) && (is_wrong(other) || is_sure(other) && are_different && long < short) {
                    &both[..2]
                } else if is_sure(other) && (is_wrong(one) || is_sure(one) && are_different && short < long) {
                    &both[2..]
                } else {
                    &both
                },
            );
        }
        _ => triangles.extend_from_slice(&mesh.triangulate_face(face)),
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
/// than their distance, so in doubt they are close.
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
    // The cheap directions first: most triangles are apart along an axis.
    (0..20).any(|at| {
        shows_room(match at {
            0 => Vec3::X,
            1 => Vec3::Y,
            2 => Vec3::Z,
            3 | 4 => normals[at - 3],
            5..=7 => normals[0].cross(one_sides[at - 5]),
            8..=10 => normals[1].cross(other_sides[at - 8]),
            _ => one_sides[(at - 11) / 3].cross(other_sides[(at - 11) % 3]),
        })
    })
}
