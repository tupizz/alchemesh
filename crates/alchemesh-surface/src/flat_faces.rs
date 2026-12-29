//! Flat faces that are ready to be smoothed.
//!
//! A boolean leaves a flat face with holes as long thin triangles that run between the holes and the
//! outline. Subdivision moves each point toward the middle of the faces around it, so it would pull a
//! hole toward wherever those triangles happen to go. [`even_out`] puts a strip of quads along both
//! sides of each edge that turns, so that only the shape counts. What is left of a flat face inside
//! its strips gets new triangles, and subdivision never moves those.
//!
//! The web module has little room left, so this is written with plain loops and few types.

use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::PolyMesh;
use alchemesh_geometry::polygon2d::{poly_area_2d, triangulate_polygon_with_holes_2d};

use crate::subdivide::{edge_runs, face_normals, HalfEdge};

/// Two faces look the same way when the cosine between them is above this (0.08 degrees).
const SAME_WAY: f64 = 1.0 - 1e-6;
/// An edge that turns more than this (35 degrees) gets strips. The wall of a round hole has none.
const TURNS: f64 = 0.819;
/// How far, squared, the inner side of a strip goes at a point where its edge turns by 50 degrees, in
/// widths of the strip.
const SHARP: f64 = 1.217;
/// How much of the way to the nearest thing in front of it a strip takes.
const ROOM: f64 = 0.2;

/// The most pairs of edges on one flat side, over all sides, that are looked at: the time for the strips
/// and the triangles grows with them. A plate with a hundred round holes has 21 million.
const MOST_PAIRS: f64 = 25e6;
/// The most points that strips join. The triangles beside a longer outline, as of text or from a
/// drawing, reach over each other so much that looking for crossings takes seconds.
const LONGEST: usize = 2048;

const NONE: usize = usize::MAX;

/// A corner of a face, and the edge that starts there.
struct Corner {
    face: usize,
    vert: usize,
    /// The next corner of the face.
    next: usize,
    /// The corner where the other side of the edge starts.
    mate: usize,
    has_strip: bool,
    /// Where the corner is once the strips are there, and how far it goes for each width of a strip.
    placed: usize,
    moves: Vec3,
    /// How many faces its fan has, and whether an outline goes through it. The first one knows.
    faces: usize,
    is_end: bool,
    /// The first of the new points on the edge, and on the inner side of its strip.
    cuts: [usize; 2],
    /// How many new points are near this end of the edge, and near the other one.
    count: [usize; 2],
    /// How far the first new point is from its end, in lengths of the edge.
    share: f64,
    is_done: bool,
    /// The next corner of the border of its side, or [`NONE`].
    peer: usize,
    /// How far the nearest thing in front of it is, on the side of its face.
    gap: f64,
}

const BLANK: Corner = Corner {
    face: 0,
    vert: 0,
    next: 0,
    mate: NONE,
    has_strip: false,
    placed: 0,
    moves: Vec3::ZERO,
    faces: 0,
    is_end: false,
    cuts: [0; 2],
    count: [0; 2],
    share: 0.0,
    is_done: false,
    peer: NONE,
    gap: f64::INFINITY,
};

/// A point of the mesh.
#[derive(Clone)]
struct Spot {
    /// The edges with strips here added up, how many they are, and whether they turn sharply.
    bend: Vec3,
    strips: usize,
    is_sharp: bool,
    /// How wide the strips are that touch here, and how many points they join. Only the first point of
    /// a group knows.
    width: f64,
    joined: usize,
}

/// Faces of one plane that touch each other and look alike. The first face knows them.
struct Side {
    /// One of the corners where the edges to other sides start, or [`NONE`], and how many they are.
    border: usize,
    edges: usize,
    is_split: bool,
    /// More than one when its pieces would pull unevenly.
    odd: usize,
}

/// A point of the new mesh, and where it is on which edge.
#[derive(Clone, Copy)]
struct Point {
    vert: usize,
    corner: usize,
    along: f64,
}

struct Net<'a> {
    mesh: &'a PolyMesh,
    normals: Vec<Vec3>,
    corners: Vec<Corner>,
    spots: Vec<Spot>,
    sides: Vec<Side>,
    /// The side of each face.
    side_of: Vec<usize>,
    /// The corners at each point that nothing comes between.
    fans: Vec<usize>,
    /// The points that strips join.
    web: Vec<usize>,
    /// The most points that strips join.
    longest: usize,
    out: &'a mut PolyMesh,
}

/// The first member of the group of `i`. It also makes the way there shorter for the next time.
fn find(groups: &mut [usize], mut i: usize) -> usize {
    while groups[i] != i {
        groups[i] = groups[groups[i]];
        i = groups[i];
    }
    i
}

#[inline(never)]
fn join(groups: &mut [usize], a: usize, b: usize) {
    let (a, b) = (find(groups, a), find(groups, b));
    groups[a.max(b)] = a.min(b);
}

/// Let each member name the first one of its group.
#[inline(never)]
fn settle(groups: &mut [usize]) {
    for i in 0..groups.len() {
        groups[i] = groups[groups[i]];
    }
}

#[inline(never)]
fn singles(n: usize) -> Vec<usize> {
    (0..n).collect()
}

impl Net<'_> {
    #[inline(never)]
    fn at(&self, c: usize) -> Vec3 {
        self.mesh.verts[self.corners[c].vert]
    }

    #[inline(never)]
    fn along(&self, c: usize) -> Vec3 {
        self.at(self.corners[c].next) - self.at(c)
    }

    /// The direction from the edge into its face.
    #[inline(never)]
    fn inward(&self, c: usize) -> Vec3 {
        self.normals[self.corners[c].face].cross(self.along(c)).normalized()
    }

    #[inline(never)]
    fn side(&self, c: usize) -> usize {
        self.side_of[self.corners[c].face]
    }

    #[inline(never)]
    fn mate(&self, c: usize) -> usize {
        self.corners[c].mate
    }

    #[inline(never)]
    fn next(&self, c: usize) -> usize {
        self.corners[c].next
    }

    fn is_inside(&self, c: usize) -> bool {
        self.side(c) == self.side(self.mate(c))
    }

    /// The cosine of the turn over the edge.
    fn turn(&self, c: usize) -> f64 {
        self.normals[self.corners[c].face].dot(self.normals[self.corners[self.mate(c)].face])
    }

    #[inline(never)]
    fn color(&self, c: usize) -> Option<[f32; 4]> {
        let face = &self.mesh.faces[self.corners[c].face];
        let place = face.verts.iter().position(|&v| v == self.corners[c].vert)?;
        face.colors.get(place).copied()
    }

    /// Whether the faces on both sides of an edge have the same names, material and paint there.
    fn looks_alike(&self, c: usize) -> bool {
        let m = self.mate(c);
        let (a, b) = (&self.mesh.faces[self.corners[c].face], &self.mesh.faces[self.corners[m].face]);
        a.mat_id == b.mat_id
            && a.tags == b.tags
            && self.color(c) == self.color(self.next(m))
            && self.color(m) == self.color(self.next(c))
    }

    /// Part the corners at each point where a strip is, or where a flat side ends.
    #[inline(never)]
    fn part(&mut self, by_strips: bool) {
        let mut fans = singles(self.corners.len());
        for c in 0..fans.len() {
            if if by_strips { !self.corners[c].has_strip } else { self.is_inside(c) } {
                join(&mut fans, c, self.next(self.mate(c)));
            }
        }
        settle(&mut fans);
        self.fans = fans;
    }

    /// The next edge along the outline of a flat side.
    #[inline(never)]
    fn after(&self, c: usize) -> usize {
        let mut c = self.next(c);
        while self.is_inside(c) {
            c = self.next(self.mate(c));
        }
        c
    }

    /// How many edges the outline from `c` on has, and how many turns.
    #[inline(never)]
    fn outline(&self, start: usize) -> [usize; 2] {
        let (mut c, mut edges, mut turns) = (start, 0, 0);
        while edges == 0 || c != start {
            let after = self.after(c);
            turns += usize::from(self.inward(c).dot(self.inward(after)) < SAME_WAY);
            edges += 1;
            c = after;
        }
        [edges, turns]
    }

    /// Whether a flat side has one outline with at most four turns.
    #[inline(never)]
    fn is_plain(&self, side: usize) -> bool {
        let [edges, turns] = self.outline(self.sides[side].border);
        edges == self.sides[side].edges && turns <= 4
    }

    /// Whether the part is a square bowl, as `shell` makes it of a box: the one flat side with a hole is a
    /// rim as wide everywhere, its two outlines have four turns, and all around it goes down. It
    /// becomes round as a whole without wrinkles.
    #[inline(never)]
    fn is_bowl(&self) -> bool {
        let mut rim = NONE;
        for side in &self.sides {
            if side.border != NONE && self.outline(side.border)[0] != side.edges {
                if rim != NONE {
                    return false;
                }
                rim = side.border;
            }
        }
        let (mut c, mut turns) = (rim, 0);
        while c != NONE {
            let corner = &self.corners[c];
            let inward = self.inward(c);
            let wall = self.normals[self.corners[corner.mate].face];
            if (corner.gap / self.corners[rim].gap - 1.0).abs() > 1e-3 || wall.dot(inward) >= 0.0 {
                return false;
            }
            turns += usize::from(inward.dot(self.inward(self.after(c))) < SAME_WAY);
            c = corner.peer;
        }
        turns > 0 && turns <= 8
    }

    /// Point `i` of an edge or of the inner side of its strip. The edge and how far the point is along
    /// it give the color.
    #[inline(never)]
    fn point(&self, c: usize, i: usize, inner: usize) -> Point {
        let corner = &self.corners[c];
        let count = self.new_points(c);
        let end = if i == 0 { corner } else { &self.corners[corner.next] };
        let vert = if i == 0 || i > count {
            if inner == 0 { end.vert } else { end.placed }
        } else if inner == 0 && corner.mate < c {
            self.corners[corner.mate].cuts[0] + count - i
        } else {
            corner.cuts[inner] + i - 1
        };
        Point { vert, corner: c, along: self.place_of(c, i) }
    }

    /// How far point `i` is along the edge, in lengths of it.
    #[inline(never)]
    fn place_of(&self, c: usize, i: usize) -> f64 {
        let corner = &self.corners[c];
        if i == 0 {
            0.0
        } else if i <= corner.count[0] {
            corner.share * (2 * i - 1) as f64
        } else {
            1.0 - self.place_of(corner.mate, self.new_points(c) + 1 - i)
        }
    }

    /// Add a face like the one of `c`, without the points that come twice.
    #[inline(never)]
    fn write(&mut self, c: usize, points: &[Point]) {
        let mut face = self.mesh.faces[self.corners[c].face].clone();
        face.uvs.clear();
        face.verts.clear();
        face.colors.clear();
        let mut before = points[points.len() - 1].vert;
        for point in points {
            if point.vert != before {
                face.verts.push(point.vert);
                if let (Some(mut color), Some(next)) = (self.color(point.corner), self.color(self.next(point.corner))) {
                    for i in 0..4 {
                        color[i] += (next[i] - color[i]) * point.along as f32;
                    }
                    face.colors.push(color);
                }
            }
            before = point.vert;
        }
        if face.verts.len() > 2 {
            self.out.faces.push(face);
        }
    }

    /// Find the flat sides, and which of them have pieces that pull unevenly.
    #[inline(never)]
    fn find_sides(&mut self) {
        let mut side_of = singles(self.normals.len());
        for c in 0..self.corners.len() {
            if self.turn(c) > SAME_WAY && self.looks_alike(c) {
                join(&mut side_of, self.corners[c].face, self.corners[self.mate(c)].face);
            }
        }
        settle(&mut side_of);
        self.side_of = side_of;
        self.part(false);
        for c in 0..self.corners.len() {
            let (side, fan, after) = (self.side(c), self.fans[c], self.fans[self.next(c)]);
            self.corners[fan].faces += 1;
            if self.is_inside(c) {
                self.sides[side].is_split = true;
            } else {
                self.corners[c].peer = self.sides[side].border;
                self.sides[side].border = c;
                self.sides[side].edges += 1;
                self.corners[fan].is_end = true;
                self.corners[after].is_end = true;
            }
        }
        // Rings and discs around a middle, as `revolve` makes them, pull evenly: one edge goes into the
        // side at each point of an outline, and four faces meet at each point inside. So do pieces with
        // four corners along an outline, which are the grid that a cut leaves between square parts.
        for c in 0..self.corners.len() {
            let Corner { faces, is_end, .. } = self.corners[self.fans[c]];
            let is_quad = self.mesh.faces[self.corners[c].face].verts.len() == 4;
            let side = self.side(c);
            self.sides[side].odd += if is_end { 2 * usize::from(faces != 2 && !is_quad) } else { usize::from(faces != 4 && self.fans[c] == c) };
        }
        for side in 0..self.sides.len() {
            if !self.sides[side].is_split || self.sides[side].border == NONE || self.is_plain(side) {
                self.sides[side].odd = 0;
            }
        }
    }

    /// Choose the edges that get strips, and say whether a flat side needs them.
    #[inline(never)]
    fn find_strips(&mut self) -> bool {
        let mut is_pulled = false;
        for c in 0..self.corners.len() {
            let turn = self.turn(c);
            self.corners[c].has_strip = turn < TURNS;
            is_pulled |= turn < SAME_WAY && self.sides[self.side(c)].odd > 1;
        }
        is_pulled
    }

    /// Find where each corner goes when the strips get wider by one, together with those of its fan.
    #[inline(never)]
    fn find_moves(&mut self) {
        self.part(true);
        self.web = singles(self.spots.len());
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                let (next, vert, along, inward) = (self.next(c), self.corners[c].vert, self.along(c), self.inward(c));
                self.corners[self.fans[c]].moves += inward;
                self.corners[self.fans[next]].moves += inward;
                self.spots[vert].bend += along;
                self.spots[vert].strips += 1;
                join(&mut self.web, vert, self.corners[next].vert);
            }
        }
        settle(&mut self.web);
        for v in 0..self.web.len() {
            let first = &mut self.spots[self.web[v]];
            first.joined += 1;
            self.longest = self.longest.max(first.joined);
        }
        for corner in &mut self.corners {
            let length = corner.moves.len_sq();
            corner.moves = if length > 0.04 { corner.moves * (2.0 / length) } else { Vec3::ZERO };
            self.spots[corner.vert].is_sharp |= corner.moves.len_sq() > SHARP;
        }
    }

    #[inline(never)]
    fn limit(&mut self, c: usize, width: f64) {
        let spot = &mut self.spots[self.web[self.corners[c].vert]];
        spot.width = spot.width.min(width);
    }

    /// Strips that touch are equally wide: a part of the way to the nearest thing in front of them.
    #[inline(never)]
    fn find_widths(&mut self) {
        // The points of a side together, each with its gap: a side with a hundred holes compares ten
        // million pairs.
        let mut points: Vec<(Vec3, f64)> = Vec::new();
        let mut border: Vec<usize> = Vec::new();
        for side in 0..self.sides.len() {
            points.clear();
            border.clear();
            let mut c = self.sides[side].border;
            while c != NONE {
                points.push((self.at(c), f64::INFINITY));
                border.push(c);
                c = self.corners[c].peer;
            }
            for (at, &c) in border.iter().enumerate() {
                if !self.corners[c].has_strip {
                    continue;
                }
                let (edge, inward, start) = (self.along(c), self.inward(c), points[at].0);
                let part = edge * (1.0 / edge.len_sq());
                let shrinks = (self.moves(c) - self.moves(self.next(c))).dot(part);
                self.limit(c, 0.6 / shrinks.max(1e-9));
                let length = edge.len();
                let mut gap = points[at].1;
                for (&p, (point, its)) in border.iter().zip(&mut points) {
                    let from = *point - start;
                    // Most points are too far away to be the nearest, for the edge and for themselves.
                    let reach = length + gap.max(*its);
                    if from.len_sq() < reach * reach {
                        let far = (from - edge * from.dot(part).clamp(0.0, 1.0)).len();
                        if from.dot(inward) > 0.1 * far && self.moves(p).dot(inward) <= 0.0 {
                            gap = gap.min(far);
                            *its = its.min(far);
                        }
                    }
                }
                points[at].1 = points[at].1.min(gap);
            }
            for (&c, (_, gap)) in border.iter().zip(&points) {
                self.corners[c].gap = *gap;
                self.limit(c, ROOM * gap);
            }
        }
    }

    #[inline(never)]
    fn moves(&self, c: usize) -> Vec3 {
        self.corners[self.fans[c]].moves
    }

    #[inline(never)]
    fn place(&mut self) {
        for c in 0..self.corners.len() {
            let Corner { vert, moves, .. } = self.corners[c];
            if self.fans[c] == c && moves != Vec3::ZERO {
                // Rounding a line of points moves each by a sixth of its bend, and the middle of the
                // strip with it, so a strip on that side takes at least half of the bend.
                let bulge = if self.is_smooth(vert) { 0.5 * self.spots[vert].bend.dot(moves) / moves.len_sq() } else { 0.0 };
                let width = self.spots[self.web[vert]].width.max(bulge);
                self.corners[c].placed = self.out.add_vert(self.at(c) + moves * width);
            }
            self.corners[c].placed = self.corners[self.fans[c]].placed;
        }
        // An edge has new points near a corner. A long one would pull the first far along it, so a
        // second one holds that.
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                let (vert, next) = (self.corners[c].vert, self.next(c));
                let share = (self.spots[self.web[vert]].width / self.along(c).len()).min(0.25);
                let steps = 1 + usize::from(share < 0.125);
                self.corners[c].share = share;
                self.corners[c].count[0] = if self.is_smooth(vert) { 0 } else { steps };
                self.corners[c].count[1] = if self.is_smooth(self.corners[next].vert) { 0 } else { steps };
            }
        }
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                if c < self.mate(c) {
                    self.add_points(c, 0);
                }
                self.add_points(c, 1);
            }
        }
    }

    /// Whether strips go on through a point without a corner.
    #[inline(never)]
    fn is_smooth(&self, vert: usize) -> bool {
        self.spots[vert].strips == 2 && !self.spots[vert].is_sharp
    }

    #[inline(never)]
    fn add_points(&mut self, c: usize, inner: usize) {
        let from = self.out.verts[self.point(c, 0, inner).vert];
        let way = self.out.verts[self.point(self.next(c), 0, inner).vert] - from;
        self.corners[c].cuts[inner] = self.out.verts.len();
        for i in 1..=self.new_points(c) {
            self.out.add_vert(from + way * self.place_of(c, i));
        }
    }

    #[inline(never)]
    fn write_strips(&mut self) {
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                for i in 0..=self.new_points(c) {
                    let quad = [self.point(c, i, 0), self.point(c, i + 1, 0), self.point(c, i + 1, 1), self.point(c, i, 1)];
                    self.write(c, &quad);
                }
            }
        }
    }

    #[inline(never)]
    fn new_points(&self, c: usize) -> usize {
        let [near, far] = self.corners[c].count;
        near + far
    }

    /// Whether subdivision keeps what is inside the strips of a side as it is.
    #[inline(never)]
    fn is_fixed(&self, side: usize) -> bool {
        let mut c = self.sides[side].border;
        while c != NONE && self.corners[c].has_strip {
            c = self.corners[c].peer;
        }
        c == NONE || self.sides[side].odd > 1
    }

    /// Write what is left of a side inside its strips: one face, or the triangles between its
    /// outlines. `None` when they do not fill it.
    #[inline(never)]
    fn write_inside(&mut self, side: usize, scale: f64) -> Option<()> {
        // A drawing seen from above.
        let first = self.sides[side].border;
        let (u, v) = (self.along(first).normalized() * scale, self.inward(first) * scale);
        let origin = self.at(first);
        let mut points = Vec::new();
        let mut outer = (Vec::new(), Vec::new());
        let mut holes = Vec::new();
        let mut start = first;
        while start != NONE {
            let mut outline = (Vec::new(), Vec::new());
            let mut c = start;
            while !self.corners[c].is_done {
                self.corners[c].is_done = true;
                for i in 0..=self.new_points(c) {
                    let point = self.point(c, i, 1);
                    let from = self.out.verts[point.vert] - origin;
                    outline.0.push((from.dot(u), from.dot(v)));
                    outline.1.push(points.len());
                    points.push(point);
                }
                c = self.after(c);
            }
            start = self.corners[start].peer;
            if outline.1.is_empty() {
                continue;
            }
            if poly_area_2d(&outline.0) > 0.0 {
                outer = outline;
            } else {
                holes.push(outline);
            }
        }
        if self.is_plain(side) {
            self.write(first, &points);
            return Some(());
        }
        let triangles = triangulate_polygon_with_holes_2d(&outer.0, &outer.1, &holes);
        for t in &triangles {
            self.write(first, &[points[t[0]], points[t[1]], points[t[2]]]);
        }
        (triangles.len() + 2 == points.len() + 2 * holes.len()).then_some(())
    }

    /// Put strips along the edges, when a flat side needs them. Gives the first face that must stay.
    #[inline(never)]
    fn even_out(&mut self, half_edges: &[HalfEdge]) -> Option<usize> {
        for (face, f) in self.mesh.faces.iter().enumerate() {
            self.sides.push(Side { border: NONE, edges: 0, is_split: false, odd: 0 });
            let first = self.corners.len();
            for &vert in &f.verts {
                let next = self.corners.len() + 1;
                self.corners.push(Corner { face, vert, next, placed: vert, ..BLANK });
            }
            self.corners[first + f.verts.len() - 1].next = first;
        }
        for run in edge_runs(half_edges) {
            // Each edge of a closed mesh has two sides.
            let [a, b] = run else { return None };
            self.corners[(a.2 / 2) as usize].mate = (b.2 / 2) as usize;
            self.corners[(b.2 / 2) as usize].mate = (a.2 / 2) as usize;
        }
        self.find_sides();
        let mut pairs = 0.0;
        for side in &self.sides {
            pairs += side.edges as f64 * side.edges as f64;
        }
        if pairs > MOST_PAIRS || !self.find_strips() {
            return None;
        }
        self.find_moves();
        if self.longest > LONGEST {
            return None;
        }
        self.find_widths();
        if self.is_bowl() {
            return None;
        }
        self.place();
        self.write_strips();
        // About size one is what the limits of the triangles are made for.
        let scale = 1.0 / self.mesh.aabb().size().len();
        let mut first_fixed = 0;
        for is_fixed in [false, true] {
            first_fixed = self.out.faces.len();
            for side in 0..self.sides.len() {
                if self.sides[side].border != NONE && self.is_fixed(side) == is_fixed {
                    self.write_inside(side, scale)?;
                }
            }
        }
        self.out.compact_unused_verts();
        Some(first_fixed)
    }
}

/// A mesh with strips along its edges, and the first of its faces that must stay as they are. `None`
/// when it has no flat face that smoothing would pull out of shape: this is the only place that
/// decides it.
#[inline(never)]
pub(crate) fn even_out(mesh: &PolyMesh, half_edges: &[HalfEdge]) -> Option<(PolyMesh, usize)> {
    // Quick, because every smoothed part pays for it: where a cut leaves a flat face in uneven pieces,
    // five faces or more meet at some point.
    let mut faces_at = vec![0u32; mesh.verts.len()];
    let mut most = 0;
    for f in &mesh.faces {
        for &v in &f.verts {
            faces_at[v] += 1;
            most = most.max(faces_at[v]);
        }
    }
    if most < 5 {
        return None;
    }
    let normals = face_normals(mesh);
    let is_split = |run: &[HalfEdge]| run.len() == 2 && normals[run[0].1 as usize].dot(normals[run[1].1 as usize]) > SAME_WAY;
    if !edge_runs(half_edges).any(is_split) || mesh.faces.iter().any(|f| f.verts.len() < 3) {
        return None;
    }
    let mut out = mesh.clone();
    out.faces.clear();
    let mut net = Net {
        mesh,
        normals,
        corners: Vec::new(),
        spots: vec![Spot { bend: Vec3::ZERO, strips: 0, is_sharp: false, width: f64::INFINITY, joined: 0 }; mesh.verts.len()],
        sides: Vec::new(),
        side_of: Vec::new(),
        fans: Vec::new(),
        web: Vec::new(),
        longest: 0,
        out: &mut out,
    };
    let first_fixed = net.even_out(half_edges);
    drop(net);
    first_fixed.map(|first| (out, first))
}
