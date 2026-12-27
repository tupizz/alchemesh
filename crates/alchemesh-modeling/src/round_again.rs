//! Another radius for an edge that is round already.
//!
//! The sharp edge between two flat faces is gone once a bevel took it, so the name of the two faces finds
//! only the strips of that bevel. This finds the corner as it was, rolls a ball in it, puts back what the ball
//! reaches and takes away what it does not. The ball also rolls along the rounds of the edges next to this one.

use crate::ops::convex_hull_points;
use crate::primitives::make_extrude_2d;
use alchemesh_geometry::boolean::{boolean_op, BoolOp};
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::{edge_key, EdgeAdjacency, Face, PolyMesh};
use alchemesh_geometry::plane_cut::bisect_plane_direct;
use alchemesh_geometry::selector::FaceSelector;

/// The points `p` with `normal.dot(p) <= at` are behind it.
#[derive(Clone, Copy)]
struct Plane {
    normal: Vec3,
    at: f64,
}

impl Plane {
    fn of(mesh: &PolyMesh, face: usize) -> Self {
        let normal = mesh.face_normal(face);
        Self { normal, at: normal.dot(mesh.face_centroid(face)) }
    }
    fn above(&self, p: Vec3) -> f64 {
        self.normal.dot(p) - self.at
    }
    fn is(&self, other: &Self, near: f64) -> bool {
        (self.normal - other.normal).len() < 1e-6 && (self.at - other.at).abs() < near
    }
}

fn is_strip(face: &Face) -> bool {
    face.has_tag("bevel")
}
fn is_corner(face: &Face) -> bool {
    face.has_tag("bevel_corner")
}

fn is_round(face: &Face) -> bool {
    is_strip(face) || is_corner(face)
}

/// Whether one of the points is this far above one of the planes.
fn any_above(points: &[Vec3], planes: &[Plane], far: f64) -> bool {
    points.iter().any(|&p| planes.iter().any(|plane| plane.above(p) > far))
}

/// What the faces of a new round are made of and called.
fn paint(mesh: &mut PolyMesh, mat_id: u16, along: Vec3) {
    for f in 0..mesh.faces.len() {
        let is_strip = mesh.face_normal(f).dot(along).abs() < 1e-6;
        let face = &mut mesh.faces[f];
        retag(face, if is_strip { "bevel" } else { "bevel_corner" });
        face.mat_id = mat_id;
        face.surface = None;
    }
}

/// Gives a face this tag alone.
fn retag(face: &mut Face, tag: &str) {
    face.tags.clear();
    face.add_tag(tag);
}

/// The bevel between two flat faces.
struct Round {
    a: Plane,
    b: Plane,
    /// A face of `a`, for its material.
    on_a: usize,
    along: Vec3,
    strips: Vec<usize>,
}

fn faces_at(adj: &EdgeAdjacency, u: usize, v: usize) -> &[usize] {
    adj.edge_faces.get(&edge_key(u, v)).map_or(&[], |faces| faces)
}

/// The faces that share an edge with this one, and the way that the edge goes.
fn neighbours(mesh: &PolyMesh, adj: &EdgeAdjacency, face: usize) -> Vec<(usize, Vec3)> {
    let verts = &mesh.faces[face].verts;
    let mut found = Vec::new();
    for i in 0..verts.len() {
        let (u, v) = (verts[i], verts[(i + 1) % verts.len()]);
        for &other in faces_at(adj, u, v) {
            if other != face {
                found.push((other, (mesh.verts[v] - mesh.verts[u]).normalized()));
            }
        }
    }
    found
}

fn points_of(mesh: &PolyMesh, faces: &[usize]) -> Vec<Vec3> {
    let mut points = Vec::new();
    for &f in faces {
        for &v in &mesh.faces[f].verts {
            points.push(mesh.verts[v]);
        }
    }
    points
}

/// How far the points on a plane go from a place.
fn reach(points: &[Vec3], plane: &Plane, from: Vec3, way: Vec3, near: f64) -> f64 {
    let mut most = f64::MIN;
    for &p in points {
        if plane.above(p).abs() < near {
            most = most.max((p - from).dot(way));
        }
    }
    most
}

/// A round of the ball at `center`, from one way that it looks to another.
fn arc(center: Vec3, radius: f64, from: Vec3, to: Vec3, segments: usize, points: &mut Vec<Vec3>) {
    let turn = from.dot(to);
    let (middle, weight) = ((from + to) / (1.0 + turn), ((1.0 + turn) / 2.0).sqrt());
    for i in 0..=segments {
        let t = i as f64 / segments as f64;
        let (p, q, r) = ((1.0 - t) * (1.0 - t), 2.0 * weight * t * (1.0 - t), t * t);
        points.push(center + (from * p + middle * q + to * r) / (p + q + r) * radius);
    }
}

/// The bevels that are between two flat faces of these names.
fn find(mesh: &PolyMesh, adj: &EdgeAdjacency, a: &FaceSelector, b: &FaceSelector) -> Vec<Round> {
    let mut found: Vec<Round> = Vec::new();
    let on_b = b.select(mesh);
    for start in a.select(mesh) {
        if is_round(&mesh.faces[start]) {
            continue;
        }
        for (first, along) in neighbours(mesh, adj, start) {
            let is_own = |f: usize| is_strip(&mesh.faces[f]) && mesh.face_normal(f).dot(along).abs() < 1e-5;
            if !is_own(first) || found.iter().any(|round| round.strips.contains(&first)) {
                continue;
            }
            let mut strips = vec![first];
            let mut end = None;
            let mut next = 0;
            while next < strips.len() {
                for (other, edge) in neighbours(mesh, adj, strips[next]) {
                    if is_own(other) {
                        if !strips.contains(&other) {
                            strips.push(other);
                        }
                    } else if !is_round(&mesh.faces[other]) && edge.dot(along).abs() > 1.0 - 1e-9 && on_b.contains(&other) {
                        end = Some(Plane::of(mesh, other));
                    }
                }
                next += 1;
            }
            if let Some(b) = end {
                found.push(Round { a: Plane::of(mesh, start), b, on_a: start, along, strips });
            }
        }
    }
    found
}

/// `None` when the edges are of no round. The usual bevel takes those: on a round it would only cut its border.
pub(crate) fn round_again(
    mesh: &PolyMesh,
    (a, b): (&FaceSelector, &FaceSelector),
    edges: &[(usize, usize)],
    width: f64,
    segments: usize,
    op_id: u32,
) -> Result<Option<PolyMesh>, String> {
    if [a, b].iter().any(|side| matches!(side, FaceSelector::Tag(tag) if tag.starts_with("bevel"))) {
        // The border of a chamfer, by its own name.
        return Ok(None);
    }
    let adj = mesh.build_adjacency();
    let mut is_on_round = false;
    let mut is_on_sharp = false;
    for &(u, v) in edges {
        let &[a, b] = faces_at(&adj, u, v) else { continue };
        // A chamfer turns half as much as the edge that it is on: 45 degrees on a square one.
        let same = mesh.face_normal(a).dot(mesh.face_normal(b));
        let rounds = [a, b].iter().filter(|&&f| is_round(&mesh.faces[f])).count();
        is_on_round |= rounds > 0 && same > 0.6;
        is_on_sharp |= rounds == 0 && same < 0.8;
    }
    let mut rounds = find(mesh, &adj, a, b);
    let why = match rounds.len() {
        0 if !is_on_round => return Ok(None),
        0 => "the flat faces beside it look another way: give this width before the part is turned",
        1 if is_on_sharp => "the name takes sharp edges too: give this width first, before the step that makes those",
        1 => "",
        _ => "the name takes other round edges too: only one at a time can change",
    };
    if !why.is_empty() {
        return Err(format!("this edge is already round, and {why}"));
    }
    let near = mesh.aabb().size().len() * 1e-7;
    let Some(Round { a, b, on_a, along, mut strips }) = rounds.pop() else { return Ok(None) };

    // The corners where this round meets others, and the faces around all of it.
    let straight = strips.len();
    let own = points_of(mesh, &strips);
    // The plane of each side, a face there, and whether the edge ends there without a round. The ball goes up to
    // such a side and not around it.
    let mut sides = vec![a];
    let mut faces = vec![(on_a, false)];
    let mut next = 0;
    while next < strips.len() {
        for (other, _) in neighbours(mesh, &adj, strips[next]) {
            if strips.contains(&other) {
                continue;
            }
            if is_corner(&mesh.faces[other]) {
                strips.push(other);
                continue;
            }
            let plane = Plane::of(mesh, other);
            let is_end = next < straight && !is_round(&mesh.faces[other]) && !plane.is(&a, near) && !plane.is(&b, near);
            if let Some(i) = sides.iter().position(|side| side.is(&plane, near)) {
                faces[i].1 |= is_end;
            } else {
                sides.push(plane);
                faces.push((other, is_end));
            }
        }
        next += 1;
    }

    // A face can also touch the corners at one point only, such as the top over an edge that goes up.
    for f in 0..mesh.faces.len() {
        if strips.contains(&f) || !mesh.faces[f].verts.iter().any(|v| strips.iter().any(|&s| mesh.faces[s].verts.contains(v))) {
            continue;
        }
        let plane = Plane::of(mesh, f);
        if !sides.iter().any(|side| side.is(&plane, near)) {
            sides.push(plane);
            faces.push((f, false));
        }
    }

    // In the plane across the edge: where the two faces would meet, and the way into each of them.
    let cos = a.normal.dot(b.normal);
    if cos.abs() > 1.0 - 1e-6 {
        return Ok(None);
    }
    let corner = (a.normal * (a.at - b.at * cos) + b.normal * (b.at - a.at * cos)) / (1.0 - cos * cos);
    // That way, and how far the old bevel and the whole face go.
    let half = |face: &Plane, other: &Plane| {
        let into = (face.normal * cos - other.normal).normalized();
        (into, reach(&own, face, corner, into, near), reach(&mesh.verts, face, corner, into, near))
    };
    let halves = [half(&a, &b), half(&b, &a)];

    let whole = points_of(mesh, &strips);
    let mut is_free = !any_above(&whole, &sides, 0.1 * halves[0].1);
    // What the new round could fill besides the old one.
    for &p in &mesh.verts {
        let is_under = halves.iter().all(|&(into, old, _)| (p - corner).dot(into) < old - near);
        is_free &= !is_under || any_above(&[p], &sides, near) || whole.contains(&p);
    }
    if !is_free {
        return Err("this edge is already round, and a cut or another part goes through the round: give this width first".into());
    }
    let room = halves[0].2.min(halves[1].2);
    if width >= room {
        return Err(format!("width={width} does not fit: the faces next to this edge have {room:.4}"));
    }

    let to = reach(&whole, &a, corner, along, f64::MAX);
    let from = -reach(&whole, &a, corner, -along, f64::MAX);

    // The new round across the edge, from side `a` to side `b`.
    let radius = width * ((1.0 + cos) / (1.0 - cos)).sqrt();
    let axis = corner - (a.normal + b.normal) * (radius / (1.0 + cos));
    let mut line = Vec::new();
    arc(axis, radius, a.normal, b.normal, segments, &mut line);

    let mut was = Vec::new();
    for &f in &strips[..straight] {
        was.push(Plane::of(mesh, f));
    }
    let stands_out = any_above(&line, &was, near);
    // The old bevel can also be outside of the new round.
    let mut now = Vec::new();
    for ends in line.windows(2) {
        let normal = b.normal.cross(a.normal).cross(ends[1] - ends[0]).normalized();
        now.push(Plane { normal, at: normal.dot(ends[0]) });
    }
    let is_outside = any_above(&own, &now, near);
    let mat_id = mesh.faces[on_a].mat_id;
    let mut part = mesh.clone();
    if stands_out {
        if !is_outside {
            // The ball leaves very small pieces of the old round at its ends. They are of the corner now.
            for &f in &strips {
                retag(&mut part.faces[f], "bevel_corner");
            }
        }
        // The ball goes as deep as it has to, and only what is over the old bevel and its corners counts.
        let mut planes = Vec::new();
        for (plane, (_, is_end)) in sides.iter().zip(&faces) {
            planes.push(Plane { at: if *is_end { plane.at } else { plane.at - radius }, ..*plane });
        }
        // A larger round only takes away, so the corners stay as they are and new flat pieces go between them.
        let (mut first, mut last) = (from, to);
        if straight > 1 && width > halves[0].1 + near {
            for &f in &strips[..straight] {
                let ends = points_of(mesh, &[f]);
                last = last.min(reach(&ends, &a, corner, along, f64::MAX));
                first = first.max(-reach(&ends, &a, corner, -along, f64::MAX));
            }
        }
        let down = -(a.normal + b.normal).normalized();
        planes.push(Plane { normal: down, at: down.dot(corner) + (halves[0].1 + halves[1].1 + radius) * 2.0 });
        planes.push(Plane { normal: along, at: last });
        planes.push(Plane { normal: -along, at: -first });
        let mut reached = Vec::new();
        for center in corners_of(&planes, near) {
            let mut touched = Vec::new();
            for (plane, (_, is_end)) in planes.iter().zip(&faces) {
                if !is_end && plane.above(center).abs() < near {
                    touched.push(plane.normal);
                }
            }
            reached.push(center);
            for &n in &touched {
                reached.push(center + n * radius);
                for &m in &touched {
                    let is_across = n.dot(a.normal) > n.dot(b.normal) - 1e-9 && m.dot(b.normal) > m.dot(a.normal) - 1e-9;
                    if is_across && m.dot(n) < 1.0 - 1e-9 && m.dot(n) > -0.99 {
                        arc(center, radius, n, m, segments, &mut reached);
                    }
                }
            }
        }
        // Seen most when the new width is almost the old one. A fifth more closes nearly all of them.
        let open = || format!("the round does not close with width={width}: use a larger or a smaller width, such as {:.4}", width * 1.2);
        let mut fill = convex_hull_points(&reached, op_id).map_err(|_| open())?;
        // A little more, so that the two share more than a face.
        for (way, old, _) in halves {
            fill = bisect_plane_direct(&fill, way, way.dot(corner) + 1.001 * old, op_id).ok_or_else(open)?;
        }
        // The ball looks over an end that is not square to the edge.
        sides.push(Plane { normal: along, at: last });
        sides.push(Plane { normal: -along, at: -first });
        for side in &sides {
            if any_above(&fill.verts, &[*side], near) {
                fill = bisect_plane_direct(&fill, side.normal, side.at, op_id).ok_or_else(open)?;
            }
        }
        sides.truncate(faces.len());
        paint(&mut fill, mat_id, along);
        for f in 0..fill.faces.len() {
            let plane = Plane::of(&fill, f);
            if let Some(i) = sides.iter().position(|side| side.is(&plane, near * 10.0)) {
                let (face, source) = (&mut fill.faces[f], &mesh.faces[faces[i].0]);
                (face.tags, face.mat_id, face.op_id) = (source.tags.clone(), source.mat_id, source.op_id);
            }
        }
        part = boolean_op(&part, &fill, BoolOp::Union, None, op_id)?;
    }

    if !is_outside {
        return Ok(Some(part));
    }
    // The tool stands out a little, so that no face of it lies on the part.
    let out = 1e-2 * width;
    let up = along.cross(a.normal);
    let mut around = vec![line[segments] + b.normal * out, corner + (a.normal + b.normal) * (out / (1.0 + cos)), line[0] + a.normal * out];
    around.extend_from_slice(&line);
    let mut profile = Vec::new();
    for p in around {
        profile.push(((p - corner).dot(a.normal), (p - corner).dot(up)));
    }
    let mut tool = make_extrude_2d(&profile, from - out, to + out, op_id)?;
    for v in &mut tool.verts {
        *v = corner + a.normal * v.x + up * v.y + along * v.z;
    }
    paint(&mut tool, mat_id, along);
    boolean_op(&part, &tool, BoolOp::Difference, None, op_id).map(Some)
}

/// The corners of the solid that is behind all the planes.
fn corners_of(planes: &[Plane], near: f64) -> Vec<Vec3> {
    let mut found: Vec<Vec3> = Vec::new();
    for (i, a) in planes.iter().enumerate() {
        for (j, b) in planes[..i].iter().enumerate() {
            let line = a.normal.cross(b.normal);
            for c in &planes[..j] {
                let volume = line.dot(c.normal);
                if volume.abs() < 1e-9 {
                    continue;
                }
                let p = (b.normal.cross(c.normal) * a.at + c.normal.cross(a.normal) * b.at + line * c.at) / volume;
                if !any_above(&[p], planes, near) && !found.iter().any(|&q| (p - q).len() < near) {
                    found.push(p);
                }
            }
        }
    }
    found
}
