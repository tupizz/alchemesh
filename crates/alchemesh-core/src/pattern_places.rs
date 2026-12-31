//! Where the pattern of a material goes on the faces of a part: along its grain, around its curved walls, and in its real size.
//!
//! The height of the image follows an axis, which is up for bricks and the grain for wood. The sides around this axis are
//! unrolled, so that the image goes on from one face to the next. The faces that look along it are flat ends.

use crate::image_places::has_place;
use crate::look;
use crate::math::Vec3;
use crate::mesh::{edge_key, EdgeAdjacency, Face, Material, Pattern, PolyMesh};

/// Faces that look along the axis more than this are ends: 45 degrees.
const END: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// Two faces that look the same way to this degree have no edge between them.
const FLAT: f64 = 0.9999;

/// The faces to lay a pattern on, and what they share.
struct Faces<'a> {
    mesh: &'a PolyMesh,
    normals: Vec<Vec3>,
    beside: EdgeAdjacency,
    /// Whether a face is one of them and still has no place
    waits: Vec<bool>,
}

/// The corners of a face, each one with the next.
fn edges(face: &Face) -> impl Iterator<Item = [usize; 2]> + '_ {
    face.verts.iter().enumerate().map(|(at, &corner)| [corner, face.verts[(at + 1) % face.verts.len()]])
}

impl Faces<'_> {
    fn side(&self, [a, b]: [usize; 2]) -> Vec3 {
        self.mesh.verts[b] - self.mesh.verts[a]
    }

    /// The face on the other side of an edge.
    fn beside(&self, face: usize, [a, b]: [usize; 2]) -> Option<usize> {
        self.beside.edge_faces.get(&edge_key(a, b))?.iter().copied().find(|other| *other != face)
    }

    /// The faces that hang together with this one and still wait.
    fn piece(&mut self, first: usize) -> Vec<usize> {
        let mut piece = vec![first];
        self.waits[first] = false;
        let mut at = 0;
        while let Some(&face) = piece.get(at) {
            for edge in edges(&self.mesh.faces[face]) {
                if let Some(beside) = self.beside(face, edge).filter(|beside| self.waits[*beside]) {
                    self.waits[beside] = false;
                    piece.push(beside);
                }
            }
            at += 1;
        }
        piece
    }

    /// The direction of the longest edge that a person sees and that lies across `axis`, and its length.
    fn longest_edge(&self, faces: &[usize], axis: Vec3) -> (Vec3, f64) {
        let mut longest = (Vec3::X, 0.0);
        for &face in faces {
            for edge in edges(&self.mesh.faces[face]) {
                let along = self.side(edge);
                let long = along.len();
                // Of two that are as long, the first stays.
                if long > 1.001 * longest.1
                    && along.dot(axis).abs() < 0.01 * long
                    && self.beside(face, edge).is_none_or(|beside| self.normals[beside].dot(self.normals[face]) < FLAT)
                {
                    longest = (along * long.recip(), long);
                }
            }
        }
        longest
    }

    /// From where to where these faces go in a direction.
    fn reach(&self, faces: &[usize], way: Vec3) -> [f64; 2] {
        let mut reach = [f64::INFINITY, f64::NEG_INFINITY];
        for &face in faces {
            for &corner in &self.mesh.faces[face].verts {
                let at = self.mesh.verts[corner].dot(way);
                reach = [reach[0].min(at), reach[1].max(at)];
            }
        }
        reach
    }

    fn long(&self, faces: &[usize], way: Vec3) -> f64 {
        let [low, high] = self.reach(faces, way);
        high - low
    }

    /// The way that the grain of a piece of wood goes: along its longest edge, or for a round one along the axis where it is longest.
    fn grain(&self, faces: &[usize]) -> Vec3 {
        let (way, long) = self.longest_edge(faces, Vec3::ZERO);
        if long > 0.5 * self.long(faces, way) {
            return way;
        }
        let mut best = (Vec3::X, 0.0);
        for way in [Vec3::X, Vec3::Z, Vec3::Y] {
            let long = self.long(faces, way);
            if long > 1.01 * best.1 {
                best = (way, long);
            }
        }
        best.0
    }

    /// Whether this is a round piece such as a ball, on which the sides around `axis` turn into the ends little by little.
    fn is_ball(&self, faces: &[usize], axis: Vec3) -> bool {
        // The areas that look 26 to 45 degrees from the axis, 45 to 66, and any other way
        let mut areas = [0.0; 3];
        for &face in faces {
            let looks = self.normals[face].dot(axis).abs();
            areas[if !(0.4..0.9).contains(&looks) { 2 } else { usize::from(looks < END) }] += self.mesh.face_area(face);
        }
        areas[0].min(areas[1]) > 0.1 * areas.iter().sum::<f64>()
    }

    /// The places of these faces on a flat image that is `size` large, from `start`.
    fn flat(&self, face: usize, ways: [Vec3; 2], start: [f64; 2], size: [f64; 2]) -> Vec<[f32; 2]> {
        let place = |&corner: &usize| [0, 1].map(|k| ((self.mesh.verts[corner].dot(ways[k]) - start[k]) / size[k]) as f32);
        self.mesh.faces[face].verts.iter().map(place).collect()
    }

    /// How far around `axis` each corner of these faces is, in units. Where the walls close, the distance fits whole steps.
    fn unrolled(&mut self, sides: &[usize], axis: Vec3, step: f64) -> Vec<(usize, Vec<f64>)> {
        let mesh = self.mesh;
        let across = {
            let one = self.normals[sides[0]];
            let one = (one - axis * one.dot(axis)).normalized();
            0.5 * self.long(sides, one).max(self.long(sides, axis.cross(one)))
        };
        let mut around = Vec::with_capacity(sides.len());
        // Where a corner is, and also where it is from the other side
        let mut known = vec![[f64::NAN; 2]; mesh.verts.len()];
        for &side in sides {
            self.waits[side] = true;
        }
        for &first in sides {
            let start = around.len();
            // How long the way around is, at each height where it closes
            let mut closing: Vec<[f64; 2]> = Vec::new();
            // One row goes all around before the next one starts, because on a cone and on a ball they are not as long: the
            // faces behind an upright edge come before the ones behind a level edge.
            let mut next = [Vec::new(), Vec::new()];
            let mut done = [0; 2];
            let edge = [mesh.faces[first].verts[0], mesh.faces[first].verts[1]];
            let half = 0.5 * self.side(edge).dot(axis.cross(self.normals[first]).normalized());
            next[0].push((first, edge, [-half, half]));
            while let Some(which) = (0..2).find(|&which| done[which] < next[which].len()) {
                let (face, edge, at): (usize, [usize; 2], [f64; 2]) = next[which][done[which]];
                done[which] += 1;
                if !self.waits[face] {
                    continue;
                }
                self.waits[face] = false;
                let way = axis.cross(self.normals[face]).normalized();
                let side = self.side(edge);
                let rise = side.dot(axis);
                let mut places = Vec::with_capacity(mesh.faces[face].verts.len());
                for &corner in &mesh.faces[face].verts {
                    // From the point of the edge at this height, or from its middle
                    let from = self.side([edge[0], corner]);
                    let part = if rise.abs() > 1e-6 * side.len() { (from.dot(axis) / rise).clamp(0.0, 1.0) } else { 0.5 };
                    let mut place = at[0] + part * (at[1] - at[0]) + (from - side * part).dot(way);
                    if let Some(k) = edge.iter().position(|end| *end == corner) {
                        place = at[k];
                    }
                    let known = &mut known[corner];
                    if let Some(there) = known.iter().find(|there| (*there - place).abs() < across) {
                        place = *there;
                    } else if known[0].is_nan() {
                        known[0] = place;
                    } else if known[1].is_nan() {
                        // The walls came around and meet here.
                        known[1] = place;
                        let high = mesh.verts[corner].dot(axis);
                        closing.insert(closing.partition_point(|one| one[0] < high), [high, (known[0] - place).abs()]);
                    }
                    places.push(place);
                }
                for (index, edge) in edges(&mesh.faces[face]).enumerate() {
                    if let Some(beside) = self.beside(face, edge).filter(|beside| self.waits[*beside]) {
                        let side = self.side(edge);
                        let is_level = side.dot(axis).abs() < 0.3 * side.len();
                        next[usize::from(is_level)].push((beside, edge, [places[index], places[(index + 1) % places.len()]]));
                    }
                }
                around.push((face, places));
            }
            let [mut least, mut most] = [f64::INFINITY, 0.0f64];
            for [_, long] in &closing {
                (least, most) = (least.min(*long), most.max(*long));
            }
            let whole = (0.5 * (least + most) / step).round() * step;
            if whole.is_finite() && whole > 0.0 {
                for (face, places) in &mut around[start..] {
                    for (place, &corner) in places.iter_mut().zip(&mesh.faces[*face].verts) {
                        // A cone has as many bricks above as below.
                        *place *= (whole / between(&closing, mesh.verts[corner].dot(axis))).clamp(0.6, 1.7);
                    }
                }
            }
        }
        around
    }
}

/// The value at a place on the line through these places and their values, which are in order. Before the first and after the last it stays.
fn between(points: &[[f64; 2]], at: f64) -> f64 {
    let after = points.partition_point(|point| point[0] < at);
    let [low, high] = [points[after.saturating_sub(1)], points[after.min(points.len() - 1)]];
    let part = ((at - low[0]) / (high[0] - low[0])).clamp(0.0, 1.0);
    if part.is_nan() { low[1] } else { low[1] + part * (high[1] - low[1]) }
}

/// How the height of an image changes in space: towards where, how much in a unit, and its value at the origin.
#[derive(Clone, Copy)]
struct Frame {
    way: Vec3,
    start: f64,
}

/// The frame of the faces of a material that have places in its image: the one that most of them have.
fn frame_of(mesh: &PolyMesh, faces: &[usize]) -> Option<Frame> {
    // What each face shows of it: a slanted one has only a part of the slope.
    let mut slopes: Vec<(Vec3, Vec3, f64, usize)> = Vec::with_capacity(faces.len());
    let mut largest = 0;
    for &at in faces {
        let (face, normal, area) = (&mesh.faces[at], mesh.face_normal(at), mesh.face_area(at));
        let mut slope = Vec3::ZERO;
        for (index, [a, b]) in edges(face).enumerate() {
            let heights = f64::from(face.uvs[index][1]) + f64::from(face.uvs[(index + 1) % face.uvs.len()][1]);
            slope += (mesh.verts[b] - mesh.verts[a]).cross(normal) * (0.5 * heights / area);
        }
        if slope.len().is_finite() {
            if slopes.get(largest).is_some_and(|one| area > one.2) {
                largest = slopes.len();
            }
            slopes.push((slope, normal, area, at));
        }
    }
    let &(level, looks, ..) = slopes.get(largest)?;
    let mut ways: Vec<Vec3> = Vec::new();
    for &(slope, normal, ..) in &slopes {
        // With the largest face, one that looks another way gives all of the slope.
        let turned = normal - looks * normal.dot(looks);
        for way in [slope, slope + normal * ((level - slope).dot(turned) / turned.len_sq())] {
            if ways.len() < 32 && way.len() > 1e-12 && way.len().is_finite() && ways.iter().all(|known| (*known - way).len() > 0.01 * way.len()) {
                ways.push(way);
            }
        }
    }
    let mut best = (None, 0.0);
    for way in ways {
        let steps = way.len();
        let (mut seen, mut start) = (0.0, (0.0, 0.0));
        for &(slope, normal, area, at) in &slopes {
            let looks = way.dot(normal);
            if (way - normal * looks - slope).len() < 0.02 * steps {
                seen += area;
                if area > start.0 {
                    let face = &mesh.faces[at];
                    start = (area, f64::from(face.uvs[0][1]) - mesh.verts[face.verts[0]].dot(way));
                }
            } else if looks.abs() > END * steps && (slope.len() / steps - 1.0).abs() < 0.02 {
                // A flat end has the image in its size too, in a direction of its own.
                seen += area;
            }
        }
        if seen > 1.001 * best.1 {
            best = (Some(Frame { way, start: start.1 }), seen);
        }
    }
    best.0
}

/// Gives these faces their places in the image of a pattern, and the number of its material: the one of the sides, or of the ends
/// of a grain. New faces beside others that have the pattern get their `frame`.
fn lay_as(mesh: &mut PolyMesh, faces: &[usize], pattern: Pattern, [side, end]: [u16; 2], frame: Option<Frame>) {
    let mut places: Vec<(usize, Vec<[f32; 2]>, u16)> = Vec::with_capacity(faces.len());
    let mut all = Faces { mesh, normals: (0..mesh.faces.len()).map(|face| mesh.face_normal(face)).collect(), beside: mesh.build_adjacency(), waits: vec![false; mesh.faces.len()] };
    for &face in faces {
        all.waits[face] = true;
    }
    let mut parts = Vec::new();
    for &face in faces {
        if all.waits[face] {
            parts.push(all.piece(face));
        }
    }
    for piece in parts {
        let axis = match frame {
            Some(frame) => frame.way.normalized(),
            None if pattern.end.is_some() => all.grain(&piece),
            None => Vec3::Z,
        };
        // One image is this wide and high. A part that was made larger after it got its material has larger ones.
        let [mut wide, mut high] = pattern.size;
        let mut larger = 1.0;
        let mut bottom = all.reach(&piece, axis)[0];
        if let Some(frame) = frame {
            larger = (frame.way.len() * high).recip();
            (wide, high) = (wide * larger, high * larger);
            bottom = -frame.start * high;
        }
        let is_ball = pattern.end.is_some() && all.is_ball(&piece, axis);
        let (flat, sides): (Vec<usize>, Vec<usize>) = piece.iter().partition(|face| is_ball || all.normals[**face].dot(axis).abs() > END);
        if !sides.is_empty() {
            for (face, around) in all.unrolled(&sides, axis, pattern.step * larger) {
                let mut place = all.flat(face, [axis; 2], [bottom; 2], [high; 2]);
                for (place, around) in place.iter_mut().zip(around) {
                    place[0] = (around / wide) as f32;
                }
                places.push((face, place, side));
            }
        }
        if flat.is_empty() {
            continue;
        }
        let (mut along, long) = all.longest_edge(&flat, axis);
        if is_ball || long <= 0.2 * all.long(&flat, along) {
            let way = if axis.x.abs() < 0.9 { Vec3::X } else { Vec3::Y };
            along = (way - axis * way.dot(axis)).normalized();
        }
        let mut ways = [along, axis.cross(along)];
        let [[left, right], [low, up]] = ways.map(|way| all.reach(&flat, way));
        let [length, depth] = [right - left, up - low];
        // Bricks and tiles start at a corner.
        let (mut start, mut size, mut material) = ([left, low], [wide, high], end);
        if is_ball {
            // A turned piece shows the wood of one block. Nothing on it is far from the grain, and nothing has an edge.
            (ways, start, material) = ([ways[1], axis], [0.0, bottom], side);
        } else if let Some(end) = pattern.end {
            // The heart of a tree is in the middle of a post, and outside of a board. A thick log has it once,
            // and the corners of the image, which have rings of their own, are outside of it.
            (start, size) = ([(left + right) / 2.0, (low + up - length + depth) / 2.0], [(end * larger).max(1.4 * length.min(depth)); 2]);
        }
        for face in flat {
            places.push((face, all.flat(face, ways, start, size), material));
        }
    }
    for (face, place, material) in places {
        mesh.faces[face].uvs = place;
        mesh.faces[face].mat_id = material;
    }
}

/// Gives these faces of a part, whose material number `side` has a pattern, their places in its image. The ends of its grain get `end`.
pub fn lay_pattern(mesh: &mut PolyMesh, faces: &[usize], side: u16, end: Option<Material>) {
    if let Some(pattern) = mesh.materials[usize::from(side)].pattern {
        let end = end.map_or(side, |end| mesh.add_material(end));
        lay_as(mesh, faces, pattern, [side, end], None);
    }
}

/// Gives the faces that have no place in the image of their pattern one that goes on from the others. Says whether there were any.
pub(crate) fn lay_new_faces(mesh: &mut PolyMesh) -> bool {
    let mut is_any = false;
    for side in 0..mesh.materials.len() {
        let material = &mesh.materials[side];
        let Some(pattern) = material.pattern.filter(|pattern| !pattern.is_end) else { continue };
        // The material of the ends comes with the one of the sides.
        let end = if pattern.end.is_none() { Some(side) } else { mesh.materials.iter().position(|end| is_end_of(end, material)) };
        let Some(end) = end else { continue };
        let [mut bare, mut placed] = [Vec::new(), Vec::new()];
        for (at, face) in mesh.faces.iter().enumerate() {
            let which = usize::from(face.mat_id);
            if !has_place(face) && (which == side || which == end) {
                bare.push(at);
            } else if has_place(face) && which == side {
                placed.push(at);
            }
        }
        if !bare.is_empty() {
            let frame = frame_of(mesh, &placed);
            lay_as(mesh, &bare, pattern, [side as u16, end as u16], frame);
            is_any = true;
        }
    }
    is_any
}

fn is_end_of(end: &Material, side: &Material) -> bool {
    end.pattern.is_some_and(|its| its.is_end) && end.color == side.color && end.name.strip_suffix(look::END) == Some(&side.name)
}
