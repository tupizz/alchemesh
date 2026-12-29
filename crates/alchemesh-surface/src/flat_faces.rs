//! Flat faces that are ready to be smoothed.
//!
//! A boolean leaves a flat face with holes as long thin triangles that run between the holes and the
//! outline. Subdivision moves each point toward the middle of the faces around it, so it would pull a
//! hole toward wherever those triangles happen to go. [`even_out`] makes the faces again from their
//! outlines, so that only the shape counts:
//!
//! - along each outline goes one ring of quads, as wide everywhere;
//! - what is inside the rings has triangles that never move, because all around them is flat;
//! - edges that end at a ring get a point near each end, so that the rounding stays near the corner.

use alchemesh_geometry::fasthash::{map_with_capacity, FastMap};
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::{Face, PolyMesh};
use alchemesh_geometry::polygon2d::{poly_area_2d, triangulate_polygon_with_holes_2d};
use smallvec::SmallVec;

use crate::subdivide::{edge_runs, Creases, HalfEdge};

/// How far a point may be from a plane, or from a line, to lie on it, in sizes of the part.
const ON_PLANE: f64 = 1e-6;
/// Two faces look the same way when the cosine between them is above this (0.08 degrees).
const SAME_WAY: f64 = 1.0 - 1e-6;
/// How much of the room up to the next outline a ring may take. Two rings can share that room.
const ROOM: f64 = 0.4;
/// The widest ring, in lengths of the shortest edge that leaves its outline: how deep the rounding
/// goes on one side of a corner, and how wide it is on the other.
const DEPTH: f64 = 0.2;
/// An outline goes on through a corner that turns less than this (50 degrees), as around a hole.
const GOES_ON: f64 = 0.643;

/// A mesh whose flat faces were made again, with the plane that each face lies in.
pub(crate) struct Even {
    pub mesh: PolyMesh,
    pub planes: Vec<u32>,
}

/// The faces of one plane that touch each other and look alike.
struct Region {
    faces: Vec<usize>,
    normal: Vec3,
    /// Each outline, with the region on its left.
    loops: Vec<Vec<usize>>,
    kind: Kind,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// Stays as it is, apart from new points on its edges.
    Kept,
    Quad,
    /// Gets a ring along each outline.
    Ringed,
}

/// Where an edge gets new points, as parts of its length, the same from both ends.
type Cuts = SmallVec<[f64; 4]>;

/// The mesh with its cut flat faces made again, or `None` when it has none that smoothing would pull
/// out of shape. This is the only place that decides it.
pub(crate) fn even_out(mesh: &PolyMesh, half_edges: &[HalfEdge], creases: &Creases) -> Option<Even> {
    let normals: Vec<Vec3> = (0..mesh.faces.len()).map(|fi| mesh.face_normal(fi)).collect();
    if !has_split_flat_face(&normals, half_edges) {
        return None;
    }
    let size = mesh.aabb().size().len();
    let edge_faces = faces_across(mesh, half_edges)?;
    let (mut regions, region_of) = regions_of(mesh, &normals, &edge_faces, ON_PLANE * size);
    trace_outlines(mesh, &mut regions, &region_of, &edge_faces, ON_PLANE * size)?;

    let uneven: Vec<bool> = regions
        .iter()
        .map(|region| region.kind == Kind::Ringed && region.faces.len() > 1 && !pulls_evenly(mesh, region))
        .collect();
    let pulled = |fi: usize| {
        uneven[region_of[fi]]
            && edge_faces[fi].iter().any(|&other| {
                region_of[other] != region_of[fi]
                    && normals[fi].dot(normals[other]) < SAME_WAY
                    && !creases.keep(mesh, &normals, fi, other)
            })
    };
    if !(0..mesh.faces.len()).any(pulled) {
        return None;
    }
    Builder::new(mesh, &regions, planes_of(mesh, &regions, &region_of, &edge_faces, ON_PLANE * size)).build()
}

/// Whether two faces share an edge and a plane.
fn has_split_flat_face(normals: &[Vec3], half_edges: &[HalfEdge]) -> bool {
    edge_runs(half_edges).any(|run| matches!(run, [a, b] if normals[a.1 as usize].dot(normals[b.1 as usize]) > SAME_WAY))
}

/// Whether the faces lie in rings around one middle, as `revolve` makes them: one edge goes into the
/// region at each point of an outline, and four faces meet at each point inside, but for the middle.
/// Such faces pull each point straight toward the middle.
fn pulls_evenly(mesh: &PolyMesh, region: &Region) -> bool {
    let mut faces_at: FastMap<usize, u32> = map_with_capacity(region.faces.len() * 2);
    for &v in region.faces.iter().flat_map(|&fi| &mesh.faces[fi].verts) {
        *faces_at.entry(v).or_insert(0) += 1;
    }
    let ends = region.loops.iter().flatten().all(|v| faces_at.remove(v) == Some(2));
    ends && faces_at.values().filter(|&&faces| faces != 4).count() <= 1
}

/// The face on the other side of each edge of each face. `None` when the mesh is not closed.
fn faces_across(mesh: &PolyMesh, half_edges: &[HalfEdge]) -> Option<Vec<SmallVec<[usize; 4]>>> {
    let mut across: Vec<SmallVec<[usize; 4]>> =
        mesh.faces.iter().map(|f| SmallVec::from_elem(usize::MAX, f.verts.len())).collect();
    let mut first_corner = Vec::with_capacity(mesh.faces.len());
    let mut corners = 0;
    for face in &mesh.faces {
        first_corner.push(corners);
        corners += face.verts.len();
    }
    for run in edge_runs(half_edges) {
        let [a, b] = run else { return None };
        for (me, other) in [(a, b), (b, a)] {
            let fi = me.1 as usize;
            across[fi][me.2 as usize - first_corner[fi]] = other.1 as usize;
        }
    }
    across.iter().flatten().all(|&fi| fi != usize::MAX).then_some(across)
}

/// Gather the faces of each plane, from the largest one so that a thin sliver never sets the plane.
fn regions_of(
    mesh: &PolyMesh,
    normals: &[Vec3],
    edge_faces: &[SmallVec<[usize; 4]>],
    near: f64,
) -> (Vec<Region>, Vec<usize>) {
    let areas: Vec<f64> = (0..mesh.faces.len()).map(|fi| mesh.face_area(fi)).collect();
    let mut order: Vec<usize> = (0..mesh.faces.len()).collect();
    order.sort_by(|&a, &b| areas[b].total_cmp(&areas[a]).then(a.cmp(&b)));
    let mut region_of = vec![usize::MAX; mesh.faces.len()];
    let mut regions: Vec<Region> = Vec::new();
    for seed in order {
        if region_of[seed] != usize::MAX {
            continue;
        }
        let normal = normals[seed];
        let mut faces = vec![seed];
        region_of[seed] = regions.len();
        let mut kind = Kind::Kept;
        if lies_in(mesh, seed, mesh.verts[mesh.faces[seed].verts[0]], normal, near) {
            kind = Kind::Ringed;
            let mut next = 0;
            while let Some(&fi) = faces.get(next) {
                next += 1;
                for (corner, &other) in edge_faces[fi].iter().enumerate() {
                    if region_of[other] == usize::MAX
                        && same_plane(mesh, normals, other, seed, normal, near, areas[other])
                        && look_alike(mesh, fi, corner, other)
                    {
                        region_of[other] = regions.len();
                        faces.push(other);
                    }
                }
            }
        }
        regions.push(Region { faces, normal, loops: Vec::new(), kind });
    }
    (regions, region_of)
}

fn lies_in(mesh: &PolyMesh, fi: usize, origin: Vec3, normal: Vec3, near: f64) -> bool {
    mesh.faces[fi].verts.iter().all(|&v| (mesh.verts[v] - origin).dot(normal).abs() <= near)
}

fn same_plane(mesh: &PolyMesh, normals: &[Vec3], fi: usize, seed: usize, normal: Vec3, near: f64, area: f64) -> bool {
    // The normal of a sliver says little, because its corners are almost on one line.
    let sliver = area <= near * near.sqrt();
    (sliver || normals[fi].dot(normal) > SAME_WAY)
        && lies_in(mesh, fi, mesh.verts[mesh.faces[seed].verts[0]], normal, near)
}

/// Whether face `other`, across the edge at `corner` of face `fi`, has the same names, material and
/// paint there.
fn look_alike(mesh: &PolyMesh, fi: usize, corner: usize, other: usize) -> bool {
    let (a, b) = (&mesh.faces[fi], &mesh.faces[other]);
    let ends = [a.verts[corner], a.verts[(corner + 1) % a.verts.len()]];
    let color = |face: &Face, v: usize| face.verts.iter().position(|&w| w == v).and_then(|i| face.colors.get(i).copied());
    a.mat_id == b.mat_id && a.tags == b.tags && ends.iter().all(|&v| color(a, v) == color(b, v))
}

/// Follow the outlines of each region, leave out points in the middle of a straight edge, and see
/// which regions are plain quads. `None` when an outline touches itself.
fn trace_outlines(
    mesh: &PolyMesh,
    regions: &mut [Region],
    region_of: &[usize],
    edge_faces: &[SmallVec<[usize; 4]>],
    near: f64,
) -> Option<()> {
    // For each point, up to two neighbours on outlines, and how many there are.
    let mut beside = vec![([usize::MAX; 2], 0u32); mesh.verts.len()];
    for (index, region) in regions.iter_mut().enumerate() {
        let mut next: FastMap<usize, usize> = map_with_capacity(region.faces.len());
        let mut starts = Vec::new();
        for &fi in &region.faces {
            let verts = &mesh.faces[fi].verts;
            for (corner, &other) in edge_faces[fi].iter().enumerate() {
                if region_of[other] == index {
                    continue;
                }
                let (from, to) = (verts[corner], verts[(corner + 1) % verts.len()]);
                if next.insert(from, to).is_some() {
                    return None;
                }
                starts.push(from);
                let (known, count) = &mut beside[from];
                if let Some(place) = known.get_mut(*count as usize) {
                    *place = to;
                }
                *count += 1;
            }
        }
        for start in starts {
            let mut outline = Vec::new();
            let mut at = start;
            while let Some(to) = next.remove(&at) {
                outline.push(at);
                at = to;
            }
            if !outline.is_empty() {
                region.loops.push(outline);
            }
        }
    }
    // Every edge was seen from both sides, so a point in the middle of one has two neighbours.
    let in_the_middle = |v: usize| {
        let ([a, b], count) = beside[v];
        count == 2 && {
            let (a, b, p) = (mesh.verts[a], mesh.verts[b], mesh.verts[v]);
            let along = (b - a).normalized();
            (p - a).cross(along).len() <= near && (p - a).dot(along) > 0.0 && (b - p).dot(along) > 0.0
        }
    };
    let passed: Vec<bool> = (0..mesh.verts.len()).map(in_the_middle).collect();
    for region in regions {
        for outline in &mut region.loops {
            outline.retain(|&v| !passed[v]);
            if outline.len() < 3 {
                return None;
            }
        }
        let corners = region.loops.first().map_or(0, Vec::len);
        if region.loops.len() == 1 && corners <= 4 {
            region.kind = if corners == 4 && is_convex(mesh, &region.loops[0], region.normal) {
                Kind::Quad
            } else if region.faces.len() == 1 || corners == 3 {
                Kind::Kept
            } else {
                region.kind
            };
        } else if is_disc_around_a_point(mesh, region) {
            region.kind = Kind::Kept;
        }
        // What stays has one outline to write again.
        if region.kind == Kind::Kept && region.loops.len() != 1 {
            return None;
        }
    }
    Some(())
}

fn is_convex(mesh: &PolyMesh, outline: &[usize], normal: Vec3) -> bool {
    let n = outline.len();
    (0..n).all(|i| {
        let [a, b, c] = [outline[i], outline[(i + 1) % n], outline[(i + 2) % n]].map(|v| mesh.verts[v]);
        (b - a).cross(c - b).dot(normal) > 0.0
    })
}

/// A disc whose triangles all meet in its middle, as `revolve` makes it, pulls evenly already.
fn is_disc_around_a_point(mesh: &PolyMesh, region: &Region) -> bool {
    region.faces.len() > 2
        && region.loops.len() == 1
        && region.loops[0].len() == region.faces.len()
        && mesh.faces[region.faces[0]].verts.iter().any(|v| {
            !region.loops[0].contains(v) && region.faces.iter().all(|&fi| mesh.faces[fi].verts.contains(v))
        })
}

/// A number for the plane of each region. Regions that touch in one plane, such as two colors on one
/// face, share it.
fn planes_of(
    mesh: &PolyMesh,
    regions: &[Region],
    region_of: &[usize],
    edge_faces: &[SmallVec<[usize; 4]>],
    near: f64,
) -> Vec<u32> {
    let mut sets = Sets::new(regions.len());
    for (fi, others) in edge_faces.iter().enumerate() {
        for &other in others {
            let (a, b) = (&regions[region_of[fi]], &regions[region_of[other]]);
            if region_of[fi] < region_of[other]
                && a.normal.dot(b.normal) > SAME_WAY
                && lies_in(mesh, b.faces[0], mesh.verts[mesh.faces[a.faces[0]].verts[0]], a.normal, near)
            {
                sets.join(region_of[fi], region_of[other]);
            }
        }
    }
    (0..regions.len()).map(|i| sets.find(i) as u32).collect()
}

/// Groups that can be joined.
struct Sets(Vec<usize>);

impl Sets {
    fn new(n: usize) -> Self {
        Self((0..n).collect())
    }

    fn find(&mut self, mut i: usize) -> usize {
        while self.0[i] != i {
            self.0[i] = self.0[self.0[i]];
            i = self.0[i];
        }
        i
    }

    fn join(&mut self, a: usize, b: usize) {
        let (a, b) = (self.find(a), self.find(b));
        self.0[a.max(b)] = a.min(b);
    }
}

/// An outline of a ringed region, seen from above its plane.
struct Ring {
    flat: Vec<(f64, f64)>,
    /// How each point moves when the ring gets wider by one.
    inward: Vec<(f64, f64)>,
    /// The direction into the region from the edge that starts at each point.
    normals: Vec<(f64, f64)>,
    width: f64,
}

/// The place of the flat drawing of a region in space.
struct Frame {
    origin: Vec3,
    u: Vec3,
    v: Vec3,
}

impl Frame {
    fn of(mesh: &PolyMesh, region: &Region) -> Self {
        let normal = region.normal;
        let away = if normal.x.abs() < 0.6 { Vec3::new(1.0, 0.0, 0.0) } else { Vec3::new(0.0, 1.0, 0.0) };
        let u = away.cross(normal).normalized();
        Self { origin: mesh.verts[region.loops[0][0]], u, v: normal.cross(u) }
    }

    fn flat(&self, p: Vec3) -> (f64, f64) {
        ((p - self.origin).dot(self.u), (p - self.origin).dot(self.v))
    }

    fn lift(&self, (x, y): (f64, f64)) -> Vec3 {
        self.origin + self.u * x + self.v * y
    }
}

struct Builder<'a> {
    mesh: &'a PolyMesh,
    regions: &'a [Region],
    planes: Vec<u32>,
    /// The number of each edge that is left, by its lower and higher point.
    edges: FastMap<(usize, usize), usize>,
    lengths: Vec<f64>,
    out: PolyMesh,
    /// The region of each new face.
    out_regions: Vec<usize>,
    /// Where each old point went.
    moved: Vec<usize>,
    /// The new points of each edge, from its lower point to its higher one.
    on_edge: Vec<SmallVec<[usize; 4]>>,
}

fn key(a: usize, b: usize) -> (usize, usize) {
    (a.min(b), a.max(b))
}

fn sides(outline: &[usize]) -> impl Iterator<Item = (usize, usize)> + '_ {
    outline.iter().copied().zip(outline.iter().copied().cycle().skip(1))
}

impl<'a> Builder<'a> {
    fn new(mesh: &'a PolyMesh, regions: &'a [Region], planes: Vec<u32>) -> Self {
        let mut out = PolyMesh::new();
        out.materials = mesh.materials.clone();
        out.surfaces = mesh.surfaces.clone();
        out.smooth_angle_deg = mesh.smooth_angle_deg;
        out.weighted_normals = mesh.weighted_normals;
        out.pivot = mesh.pivot;
        out.render_meta = mesh.render_meta.clone();
        Self {
            mesh,
            regions,
            planes,
            edges: map_with_capacity(mesh.faces.len() * 2),
            lengths: Vec::new(),
            out,
            out_regions: Vec::new(),
            moved: vec![usize::MAX; mesh.verts.len()],
            on_edge: Vec::new(),
        }
    }

    fn build(mut self) -> Option<Even> {
        for region in self.regions {
            for (a, b) in region.loops.iter().flat_map(|outline| sides(outline)) {
                let next = self.lengths.len();
                if *self.edges.entry(key(a, b)).or_insert(next) == next {
                    self.lengths.push((self.mesh.verts[a] - self.mesh.verts[b]).len());
                }
            }
        }
        let mut rings: Vec<Vec<Ring>> = Vec::with_capacity(self.regions.len());
        let leaving = self.leaving();
        for region in self.regions {
            rings.push(if region.kind == Kind::Ringed { self.rings(region, &leaving) } else { Vec::new() });
        }
        let cuts = self.cuts(&rings);
        self.place_points(&cuts);
        for (index, region) in self.regions.iter().enumerate() {
            let is_cut = |(a, b)| !cuts[self.edges[&key(a, b)]].is_empty();
            match region.kind {
                Kind::Quad => self.write_quad(index, &cuts),
                // The middle of a triangle with many points on its edges would pull unevenly.
                Kind::Kept if region.loops[0].len() == 3 && sides(&region.loops[0]).any(is_cut) => {
                    let rings = self.rings(region, &leaving);
                    self.write_rings(index, &rings, &cuts)?;
                }
                Kind::Kept => {
                    let verts = sides(&region.loops[0]).flat_map(|(a, b)| self.side(a, b)).collect();
                    self.write(index, verts);
                }
                Kind::Ringed => self.write_rings(index, &rings[index], &cuts)?,
            }
        }
        if !self.mesh.faces.iter().all(|face| face.colors.is_empty()) {
            self.paint();
        }
        let planes = self.out_regions.iter().map(|&region| self.planes[region]).collect();
        Some(Even { mesh: self.out, planes })
    }

    /// The edges at each point: how long they are and where they go.
    fn leaving(&self) -> Vec<SmallVec<[(f64, usize); 6]>> {
        let mut leaving = vec![SmallVec::new(); self.mesh.verts.len()];
        for (&(a, b), &edge) in &self.edges {
            leaving[a].push((self.lengths[edge], b));
            leaving[b].push((self.lengths[edge], a));
        }
        leaving
    }

    /// The outlines of a region with the width of the ring along each of them.
    fn rings(&self, region: &Region, leaving: &[SmallVec<[(f64, usize); 6]>]) -> Vec<Ring> {
        let frame = Frame::of(self.mesh, region);
        let mut rings: Vec<Ring> = region
            .loops
            .iter()
            .map(|outline| {
                let mut ring = Ring::new(outline.iter().map(|&v| frame.flat(self.mesh.verts[v])).collect());
                let n = outline.len();
                for (i, &v) in outline.iter().enumerate() {
                    let beside = [outline[(i + n - 1) % n], outline[(i + 1) % n]];
                    for (length, _) in leaving[v].iter().filter(|(_, end)| !beside.contains(end)) {
                        ring.width = ring.width.min(length * DEPTH);
                    }
                }
                ring
            })
            .collect();
        for a in 0..rings.len() {
            for b in 0..rings.len() {
                let room = ROOM * rings[a].room_to(&rings[b], rings[a].width.max(rings[b].width) / ROOM);
                rings[a].width = rings[a].width.min(room);
                rings[b].width = rings[b].width.min(room);
            }
        }
        rings
    }

    /// Where each edge gets new points. Edges on opposite sides of a quad get the same ones, all the
    /// way around a hole, so that its wall stays a grid.
    fn cuts(&self, rings: &[Vec<Ring>]) -> Vec<Cuts> {
        let mut sets = Sets::new(self.lengths.len());
        let edge = |a: usize, b: usize| self.edges[&key(a, b)];
        for region in self.regions.iter().filter(|region| region.kind == Kind::Quad) {
            let [a, b, c, d] = [0, 1, 2, 3].map(|i| region.loops[0][i]);
            sets.join(edge(a, b), edge(c, d));
            sets.join(edge(b, c), edge(d, a));
        }
        // The width of the narrowest ring that a point lies on.
        let mut width_at = vec![f64::INFINITY; self.mesh.verts.len()];
        let mut goes_along = vec![false; self.lengths.len()];
        let mut is_tight = vec![false; self.lengths.len()];
        for (region, rings) in self.regions.iter().zip(rings) {
            for (outline, ring) in region.loops.iter().zip(rings) {
                for (i, (a, b)) in sides(outline).enumerate() {
                    width_at[a] = width_at[a].min(ring.width);
                    goes_along[edge(a, b)] |= ring.goes_on_along(i);
                    is_tight[edge(a, b)] |= ring.is_tight_along(i);
                }
            }
        }
        let mut shares = vec![f64::INFINITY; self.lengths.len()];
        for (&(a, b), &edge) in &self.edges {
            if !goes_along[edge] || is_tight[edge] {
                let set = sets.find(edge);
                shares[set] = shares[set].min(width_at[a].min(width_at[b]) / self.lengths[edge]);
            }
        }
        (0..self.lengths.len())
            .map(|edge| match shares[sets.find(edge)] {
                f64::INFINITY => Cuts::new(),
                // A long edge would pull its first point far along it, so a second one holds that.
                share if share < 0.125 => Cuts::from_slice(&[share, 3.0 * share, 1.0 - 3.0 * share, 1.0 - share]),
                share => {
                    let share = share.min(0.25);
                    Cuts::from_slice(&[share, 1.0 - share])
                }
            })
            .collect()
    }

    fn place_points(&mut self, cuts: &[Cuts]) {
        let mut ends = vec![(0, 0); self.lengths.len()];
        for (&(a, b), &edge) in &self.edges {
            ends[edge] = (a, b);
        }
        for (cuts, (a, b)) in cuts.iter().zip(ends) {
            for v in [a, b] {
                if self.moved[v] == usize::MAX {
                    self.moved[v] = self.out.add_vert(self.mesh.verts[v]);
                }
            }
            let (from, to) = (self.mesh.verts[a], self.mesh.verts[b]);
            self.on_edge.push(cuts.iter().map(|&t| self.out.add_vert(from + (to - from) * t)).collect());
        }
    }

    /// The points from `a` up to `b`, without `b`.
    fn side(&self, a: usize, b: usize) -> SmallVec<[usize; 6]> {
        let points = &self.on_edge[self.edges[&key(a, b)]];
        let mut side = SmallVec::from_slice(&[self.moved[a]]);
        if a < b {
            side.extend(points.iter().copied());
        } else {
            side.extend(points.iter().rev().copied());
        }
        side
    }

    fn write(&mut self, region: usize, verts: SmallVec<[usize; 4]>) {
        let mut face = self.mesh.faces[self.regions[region].faces[0]].clone();
        face.verts = verts;
        face.uvs = Vec::new();
        face.colors = Vec::new();
        self.out.faces.push(face);
        self.out_regions.push(region);
    }

    fn write_quad(&mut self, region: usize, cuts: &[Cuts]) {
        let [a, b, c, d] = [0, 1, 2, 3].map(|i| self.regions[region].loops[0][i]);
        let whole = |from: usize, to: usize| {
            let mut side = self.side(from, to);
            side.push(self.moved[to]);
            side
        };
        let (near, far, left, right) = (whole(a, b), whole(d, c), whole(a, d), whole(b, c));
        let part = |from: usize, to: usize, i: usize| cuts[self.edges[&key(from, to)]][i - 1];
        let mut rows = vec![near];
        for j in 1..left.len() - 1 {
            let mut row: SmallVec<[usize; 6]> = SmallVec::from_slice(&[left[j]]);
            for i in 1..far.len() - 1 {
                let (s, t) = (part(a, b, i), part(b, c, j));
                let [a, b, c, d] = [a, b, c, d].map(|v| self.mesh.verts[v]);
                let (low, high) = (a + (b - a) * s, d + (c - d) * s);
                row.push(self.out.verts.len());
                self.out.verts.push(low + (high - low) * t);
            }
            row.push(right[j]);
            rows.push(row);
        }
        rows.push(far);
        for pair in rows.windows(2) {
            for i in 1..pair[0].len() {
                self.write(region, SmallVec::from([pair[0][i - 1], pair[0][i], pair[1][i], pair[1][i - 1]]));
            }
        }
    }

    /// Write the rings of a region and the triangles inside them. `None` when they do not fill it.
    fn write_rings(&mut self, region: usize, rings: &[Ring], cuts: &[Cuts]) -> Option<()> {
        let regions = self.regions;
        let frame = Frame::of(self.mesh, &regions[region]);
        let mut inside: Vec<(Vec<(f64, f64)>, Vec<usize>)> = Vec::with_capacity(rings.len());
        for (outline, ring) in regions[region].loops.iter().zip(rings) {
            let corners = ring.inner();
            if !ring.is_sound(&corners) {
                return None;
            }
            let mut outer = Vec::new();
            let mut flat = Vec::new();
            for (i, (a, b)) in sides(outline).enumerate() {
                outer.extend(self.side(a, b));
                let (from, to) = (corners[i], corners[(i + 1) % corners.len()]);
                flat.push(from);
                let cuts = &cuts[self.edges[&key(a, b)]];
                flat.extend(cuts.iter().map(|t| (from.0 + (to.0 - from.0) * t, from.1 + (to.1 - from.1) * t)));
            }
            let first = self.out.verts.len();
            self.out.verts.extend(flat.iter().map(|&p| frame.lift(p)));
            let n = flat.len();
            for i in 0..n {
                let j = (i + 1) % n;
                self.write(region, SmallVec::from([outer[i], outer[j], first + j, first + i]));
            }
            inside.push((flat, (first..first + n).collect()));
        }
        // The triangles are cut in a drawing of size one, which is what their limits are made for.
        let reach = inside.iter().flat_map(|(flat, _)| flat).fold(0.0_f64, |reach, p| reach.max(p.0.abs()).max(p.1.abs()));
        for (flat, _) in &mut inside {
            for p in flat {
                *p = (p.0 / reach, p.1 / reach);
            }
        }
        let area: f64 = inside.iter().map(|(flat, _)| poly_area_2d(flat)).sum();
        let base = inside.first()?.1[0];
        let place: Vec<(f64, f64)> = inside.iter().flat_map(|(flat, _)| flat.iter().copied()).collect();
        let outer = inside.iter().position(|(flat, _)| poly_area_2d(flat) > 0.0)?;
        let (flat, points) = inside.swap_remove(outer);
        let mut filled = 0.0;
        for triangle in triangulate_polygon_with_holes_2d(&flat, &points, &inside) {
            let part = poly_area_2d(&triangle.map(|v| place[v - base]));
            if part <= 0.0 {
                return None;
            }
            filled += part;
            self.write(region, SmallVec::from_slice(&triangle));
        }
        ((filled - area).abs() <= 1e-9).then_some(())
    }

    /// Give each new corner the color that its place had before.
    fn paint(&mut self) {
        let sources: Vec<Vec<[(Vec3, [f32; 4]); 3]>> = self
            .regions
            .iter()
            .map(|region| {
                let faces = region.faces.iter().filter(|&&fi| !self.mesh.faces[fi].colors.is_empty());
                faces
                    .flat_map(|&fi| {
                        let face = &self.mesh.faces[fi];
                        let corner = |c: usize| (self.mesh.verts[face.verts[c]], face.colors[c % face.colors.len()]);
                        self.mesh.triangulate_face_corners(fi).into_iter().map(move |t| t.map(corner))
                    })
                    .collect()
            })
            .collect();
        for (face, &region) in self.out.faces.iter_mut().zip(&self.out_regions) {
            let normal = self.regions[region].normal;
            face.colors = face.verts.iter().filter_map(|&v| color_at(self.out.verts[v], normal, &sources[region])).collect();
        }
    }
}

/// The color at `p` in the triangle that holds it best.
fn color_at(p: Vec3, normal: Vec3, triangles: &[[(Vec3, [f32; 4]); 3]]) -> Option<[f32; 4]> {
    let first = triangles.first()?[0].1;
    if triangles.iter().flatten().all(|(_, color)| *color == first) {
        return Some(first);
    }
    let mut best = (f64::NEG_INFINITY, first);
    for [(a, ca), (b, cb), (c, cc)] in triangles {
        let area = (*b - *a).cross(*c - *a).dot(normal);
        if area <= 0.0 {
            continue;
        }
        let u = (*b - p).cross(*c - p).dot(normal) / area;
        let v = (*c - p).cross(*a - p).dot(normal) / area;
        let w = 1.0 - u - v;
        let held = u.min(v).min(w);
        if held > best.0 {
            let mix = |i: usize| (f64::from(ca[i]) * u + f64::from(cb[i]) * v + f64::from(cc[i]) * w) as f32;
            best = (held, std::array::from_fn(mix));
        }
    }
    Some(best.1)
}

fn minus(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    (a.0 - b.0, a.1 - b.1)
}

fn dot(a: (f64, f64), b: (f64, f64)) -> f64 {
    a.0 * b.0 + a.1 * b.1
}

fn cross(a: (f64, f64), b: (f64, f64)) -> f64 {
    a.0 * b.1 - a.1 * b.0
}

impl Ring {
    fn new(flat: Vec<(f64, f64)>) -> Self {
        let n = flat.len();
        let normals: Vec<(f64, f64)> = (0..n)
            .map(|i| {
                let (x, y) = minus(flat[(i + 1) % n], flat[i]);
                let length = x.hypot(y);
                (-y / length, x / length)
            })
            .collect();
        let inward: Vec<(f64, f64)> = (0..n)
            .map(|i| {
                let (before, after) = (normals[(i + n - 1) % n], normals[i]);
                let along = (1.0 + dot(before, after)).max(0.02);
                ((before.0 + after.0) / along, (before.1 + after.1) / along)
            })
            .collect();
        // The inner side of each edge keeps at least 40% of its length.
        let width = (0..n)
            .map(|i| {
                let j = (i + 1) % n;
                let edge = minus(flat[j], flat[i]);
                0.6 * dot(edge, edge) / dot(minus(inward[i], inward[j]), edge).max(1e-12)
            })
            .fold(f64::INFINITY, f64::min);
        Self { flat, inward, normals, width }
    }

    fn inner(&self) -> Vec<(f64, f64)> {
        self.flat.iter().zip(&self.inward).map(|(p, d)| (p.0 + d.0 * self.width, p.1 + d.1 * self.width)).collect()
    }

    /// Whether each quad between the outline and the inner one turns left at its four corners.
    fn is_sound(&self, inner: &[(f64, f64)]) -> bool {
        let n = inner.len();
        self.width > 0.0
            && (0..n).all(|i| {
                let j = (i + 1) % n;
                let quad = [self.flat[i], self.flat[j], inner[j], inner[i]];
                (0..4).all(|k| cross(minus(quad[(k + 1) % 4], quad[k]), minus(quad[(k + 2) % 4], quad[(k + 1) % 4])) > 0.0)
            })
    }

    /// Whether the outline goes on along the edge from point `i`: around a hole and not around the
    /// corner of a plate. An edge much longer than the ones beside it is a straight side.
    fn goes_on_along(&self, i: usize) -> bool {
        let n = self.flat.len();
        let (before, j) = ((i + n - 1) % n, (i + 1) % n);
        let length = |i: usize| {
            let (x, y) = minus(self.flat[(i + 1) % n], self.flat[i]);
            x.hypot(y)
        };
        dot(self.normals[before], self.normals[i]) > GOES_ON
            && dot(self.normals[i], self.normals[j]) > GOES_ON
            && length(i) <= 4.0 * length(before).min(length(j))
    }

    /// Whether rounding the outline at an end of the edge from point `i` could push it over the ring.
    fn is_tight_along(&self, i: usize) -> bool {
        let n = self.flat.len();
        [i, (i + 1) % n].iter().any(|&p| {
            let bend = minus(minus(self.flat[(p + 1) % n], self.flat[p]), minus(self.flat[p], self.flat[(p + n - 1) % n]));
            // Rounding a line of points moves each of them by a sixth of its bend.
            self.width < bend.0.hypot(bend.1) / 3.0
        })
    }

    /// The distance from a point of this outline to an edge of `other` that faces it, if it is less
    /// than `limit`.
    fn room_to(&self, other: &Ring, limit: f64) -> f64 {
        let (n, m) = (self.flat.len(), other.flat.len());
        let mut room = limit;
        for (i, &p) in self.flat.iter().enumerate() {
            let normals = [self.normals[(i + n - 1) % n], self.normals[i]];
            for j in 0..m {
                let (a, b) = (other.flat[j], other.flat[(j + 1) % m]);
                let along = minus(b, a);
                let from = minus(p, a);
                // How far `p` is in front of the edge. The nearest point of the edge is not nearer.
                let front = dot(from, other.normals[j]);
                if front <= 0.0 || front >= room {
                    continue;
                }
                let t = (dot(from, along) / dot(along, along)).clamp(0.0, 1.0);
                let to = (a.0 + along.0 * t - p.0, a.1 + along.1 * t - p.1);
                let length = to.0.hypot(to.1);
                if length < room && length > 0.0 && front > 0.1 * length && normals.iter().any(|&n| dot(n, to) > 0.3 * length) {
                    room = length;
                }
            }
        }
        room
    }
}
