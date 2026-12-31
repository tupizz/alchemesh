//! Flat faces that are ready to be smoothed.
//!
//! A boolean leaves a flat face with holes as long thin triangles that run between the holes and the
//! outline. Subdivision moves each point toward the middle of the faces around it, so it would pull a
//! hole toward wherever those triangles happen to go. [`even_out`] puts a strip of quads along both
//! sides of each edge that turns, so that only the shape counts. What is left of a flat face inside
//! its strips gets new triangles, and subdivision never moves those.
//!
//! A hollow box has no hole to hold in place, and becomes round as a whole. It is written again with one
//! face for each side, so that it does not matter in which pieces a boolean left them. A square tube is one
//! with two openings, and with a small hole it is a plate, which is written as a grid.
//!
//! `revolve` closes a round end with triangles around its middle. [`with_whole_lids`] makes one face of them, as `cyl`
//! has it.
//!
//! The web module has little room left, so this is written with plain loops and few types.

use alchemesh_geometry::analytic::MIN_ANALYTIC_CURVED_SEGS as ROUND;
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::PolyMesh;
use alchemesh_geometry::polygon2d::{poly_area_2d, pt_in_poly_2d, triangulate_polygon_with_holes_2d};

use crate::subdivide::{edge_runs, face_normals, sort_edges, FlatFaces, HalfEdge};

mod round_walls;
use round_walls::Wall;

/// Two faces look the same way when the cosine between them is above this (0.08 degrees).
pub(crate) const SAME_WAY: f64 = 1.0 - 1e-6;
/// An edge that turns more than this (35 degrees) gets strips. The wall of a round hole has none.
pub(crate) const TURNS: f64 = 0.819;
/// How far, squared, the inner side of a strip goes at a point where its edge turns by 50 degrees, in
/// widths of the strip.
const SHARP: f64 = 1.217;
/// An edge shorter than this part of the one beside it has no direction of its own where round walls cross.
const SHORT: f64 = 0.45;
/// A point of a strip closer to a fold of a round wall than this, in widths of the strip, is on it. With more, points
/// that lie one after the other across the fold would all be on it, and their order would be lost.
const CLOSE: f64 = 1e-5;
/// How much of the way to the nearest thing in front of it a strip takes.
const ROOM: f64 = 0.2;

/// The most pairs of edges on one flat side, over all sides, that are looked at: the time for the strips
/// and the triangles grows with them. A plate with a hundred round holes has 21 million.
const MOST_PAIRS: f64 = 25e6;
/// The most points that strips join. The triangles beside a longer outline, as of text or from a
/// drawing, reach over each other so much that looking for crossings takes seconds.
const LONGEST: usize = 2048;
/// The most faces of a mesh in which at most four meet at each point that may still be a box. `shell`
/// makes such a one when the bottom is round. A larger one was divided before, and looking at it takes memory.
const FEW: usize = 4096;

/// A wall of a hollow box takes at most this part of the box, unless all its walls are equally thick.
/// A thicker one is a block with a pocket.
const WALL: f64 = 0.25;
/// A box with a hole through it is a tube when the hole takes at least this part of it in both directions.
const TUBE: f64 = 1.0 / 2.0;
/// It is a plate when the hole takes at most this part in one of them, and between the two the shape goes over from
/// one to the other. The sides of a plate are divided across from the corners of the hole, which keeps them straight.
/// On a tube that would pull the walls in.
const PLATE: f64 = 1.0 / 3.0;

const NONE: usize = usize::MAX;

/// A corner of a face, and the edge that starts there.
struct Corner {
    face: usize,
    vert: usize,
    /// Where it is on its side: in a round wall that is unrolled, how far around, and how high.
    flat: Vec3,
    /// The next corner of the face.
    next: usize,
    /// The corner where the other side of the edge starts.
    mate: usize,
    has_strip: bool,
    /// Whether the edge is a fold of a round wall.
    is_fold: bool,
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
    /// All of them, in lengths of the edge, when the strips meet folds of a round wall.
    stops: Vec<f64>,
    is_done: bool,
    /// The next corner of the border of its side, or [`NONE`].
    peer: usize,
}

const BLANK: Corner = Corner {
    face: 0,
    vert: 0,
    flat: Vec3::ZERO,
    next: 0,
    mate: NONE,
    has_strip: false,
    is_fold: false,
    placed: 0,
    moves: Vec3::ZERO,
    faces: 0,
    is_end: false,
    cuts: [0; 2],
    count: [0; 2],
    share: 0.0,
    stops: Vec::new(),
    is_done: false,
    peer: NONE,
};

/// Where an outline turns: the corner where the edge to that point starts, and the one where the next
/// edge starts.
type Turn = [usize; 2];

/// A point of the mesh.
#[derive(Clone)]
struct Spot {
    /// The edges with strips here added up, how many they are, and whether they turn sharply.
    bend: Vec3,
    strips: usize,
    is_sharp: bool,
    /// Whether a long edge that ends here would make a strip wider than the others.
    is_pulled: bool,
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
    /// Whether its pieces stay as they are, because no strip touches it.
    stays: bool,
    /// The round wall that it is in, or [`NONE`], the direction around that, and how far around the side is.
    wall: usize,
    across: Vec3,
    shift: f64,
}

/// A closed line inside the strips, in a drawing of its side, with its points in a list, and a corner of the face that
/// is written there.
struct Outline {
    corner: usize,
    places: Vec<(f64, f64)>,
    points: Vec<usize>,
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
    walls: Vec<Wall>,
    /// How far it is across the part, and how close to a fold is on it.
    size: f64,
    close: f64,
    /// The side of each face.
    side_of: Vec<usize>,
    /// The corners at each point that nothing comes between.
    fans: Vec<usize>,
    /// The points that strips join.
    web: Vec<usize>,
    /// The most points that strips join.
    longest: usize,
    /// Whether at most four faces meet at each point. Where a cut leaves a flat face in uneven pieces,
    /// there are five or more somewhere.
    is_even: bool,
    /// Whether a box with a hole through it is a plate whatever the hole, and how much of one it is.
    is_plate: bool,
    plate: f64,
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
        self.corners[c].flat
    }

    #[inline(never)]
    fn along(&self, c: usize) -> Vec3 {
        self.at(self.corners[c].next) - self.at(c)
    }

    /// The edge as it is in space.
    #[inline(never)]
    fn edge(&self, c: usize) -> Vec3 {
        self.mesh.verts[self.corners[self.next(c)].vert] - self.mesh.verts[self.corners[c].vert]
    }

    /// A place on the side of a corner as it is in space.
    #[inline(never)]
    fn lift(&self, c: usize, p: Vec3) -> Vec3 {
        self.walls.get(self.wall_of(c)).map_or(p, |wall| wall.lift(p))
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

    /// The turns of the outline from `c` on, whose corners are marked as seen.
    #[inline(never)]
    fn turns(&self, c: usize, seen: &mut [bool]) -> Vec<Turn> {
        let mut turns = Vec::new();
        let mut before = c;
        while !seen[before] {
            seen[before] = true;
            let after = self.after(before);
            if self.inward(before).dot(self.inward(after)) < SAME_WAY {
                turns.push([before, after]);
            }
            before = after;
        }
        turns
    }

    /// Whether the side of an outline is on the inner side of each of its turns, or on the outer side of
    /// each, as around a hole.
    #[inline(never)]
    fn bends(&self, turns: &[Turn], inside: bool) -> bool {
        let is_inside = |t: &Turn| self.inward(t[0]).cross(self.inward(t[1])).dot(self.normals[self.corners[t[0]].face]) > 0.0;
        turns.iter().all(|t| is_inside(t) == inside)
    }

    /// The rim of a hollow box: how wide it is where it is narrowest, whether it is too wide for a hollow box, and
    /// the part of the box that the opening takes in the direction where that is smallest. It is a side between two
    /// outlines with the same directions, from which everything goes down. Each piece of it goes from an edge of
    /// the outer one to the edge across from that. `None` when it is no such rim.
    #[inline(never)]
    fn rim(&self, outer: &[Turn], inner: &[Turn], pieces: &mut Vec<[usize; 4]>) -> Option<(f64, bool, f64)> {
        let n = outer.len();
        if n != inner.len() || !self.bends(outer, true) || !self.bends(inner, false) {
            return None;
        }
        let (mut narrow, mut wide, mut is_thin, mut open) = (f64::INFINITY, 0.0_f64, true, f64::INFINITY);
        for i in 0..n {
            let c = outer[i][1];
            let (start, inward) = (self.at(c), self.inward(c));
            let j = inner.iter().position(|t| self.inward(t[1]).dot(inward) < -SAME_WAY)?;
            let across = inner[j][1];
            for c in [c, across] {
                if self.normals[self.corners[self.mate(c)].face].dot(self.inward(c)) >= 0.0 {
                    return None;
                }
            }
            let width = (self.at(across) - start).dot(inward);
            let reach = |turns: &[Turn]| turns.iter().map(|turn| (self.at(turn[1]) - start).dot(inward)).fold(0.0, f64::max);
            let size = reach(outer);
            is_thin &= width <= WALL * size;
            open = open.min((reach(inner) - width) / size);
            narrow = narrow.min(width);
            wide = wide.max(width);
            pieces.push([c, outer[(i + 1) % n][1], across, inner[(j + 1) % n][1]]);
        }
        (narrow > 0.0).then_some((narrow, !is_thin && wide >= 1.001 * narrow, open))
    }

    /// Whether the edge from a turn to the next one ends at a rim, which is a side with two outlines.
    #[inline(never)]
    fn is_rim(&self, turn: &Turn) -> bool {
        let side = &self.sides[self.side(self.mate(turn[1]))];
        self.outline(side.border)[0] < side.edges
    }

    /// Write a box, hollow or not, as what it is, in whatever pieces its sides were: one face for each
    /// side, and four around an opening. Beside an opening the walls are divided once more, as far from
    /// it as they are thick: that keeps them thick up to the rim. `None` when the part is no such box, and
    /// `false` when somebody gave it more points, which say how round it becomes. When walls of different
    /// thickness make that cross itself, its rim gets strips in the next try.
    #[inline(never)]
    fn write_box(&mut self, is_retry: bool) -> Option<bool> {
        let mut seen = vec![false; self.corners.len()];
        let mut plain = Vec::new();
        let mut openings = Vec::new();
        let mut rims = Vec::new();
        let mut pieces = Vec::new();
        // What the outlines do at each point: 1 when one turns, 2 when one goes straight on, and 4 on a rim.
        let mut marks = vec![0u8; self.spots.len()];
        let mut is_split = false;
        // Whether a wall is too thick for a hollow box, and the smallest part of the box that an opening takes.
        let (mut is_thick, mut open) = (false, f64::INFINITY);
        for side in 0..self.sides.len() {
            let mut outlines = Vec::new();
            let mut c = self.sides[side].border;
            while c != NONE {
                if !seen[c] {
                    outlines.push(self.turns(c, &mut seen));
                    if outlines.len() > 2 || outlines[outlines.len() - 1].len() > 4 {
                        return None;
                    }
                }
                let after = self.after(c);
                marks[self.corners[after].vert] |= if self.inward(c).dot(self.inward(after)) < SAME_WAY { 1 } else { 2 };
                c = self.corners[c].peer;
            }
            is_split |= self.sides[side].is_split;
            match &outlines[..] {
                [] => {}
                [turns] if self.bends(turns, true) => plain.push(turns.clone()),
                [a, b] => {
                    let (outer, inner) = if self.bends(a, true) { (a, b) } else { (b, a) };
                    let (width, is_wide, part) = self.rim(outer, inner, &mut pieces)?;
                    is_thick |= is_wide;
                    open = open.min(part);
                    openings.push(([&outer[..], &inner[..]].concat(), width));
                    rims.push(side);
                    if is_retry && !is_thick {
                        self.sides[side].odd = 2;
                    }
                }
                _ => return None,
            }
        }
        if (0..seen.len()).any(|c| !self.corners[self.fans[c]].is_end) {
            return if openings.is_empty() || is_thick { None } else { Some(false) };
        }
        for (turns, _) in &openings {
            for turn in turns {
                let mut c = turn[1];
                while c != turn[1] || marks[self.corners[c].vert] & 4 == 0 {
                    marks[self.corners[c].vert] |= 4;
                    c = self.after(c);
                }
            }
        }
        // The pieces of a rim leave points in the middle of its edges, and those go. Others are there for a
        // reason. Without an opening only sharp edges make a box: the pieces of something round may lie
        // in one plane by chance.
        let is_sharp = |c: usize| self.is_inside(c) || self.turn(c) < TURNS;
        if marks.iter().any(|&m| m & 3 == 3 || m & 6 == 2) || (openings.is_empty() && !(is_split && (0..seen.len()).all(is_sharp))) {
            return None;
        }
        // The edge that goes down from each corner of a rim, between the same two walls, and how far down
        // the point on it is.
        let mut downs = Vec::new();
        let mut is_tube = false;
        for (turns, width) in &openings {
            let mut depth = *width;
            for turn in turns {
                let down = self.after(self.mate(turn[1]));
                if self.side(self.mate(down)) != self.side(self.mate(turn[0])) {
                    return None;
                }
                // A wall that ends at another opening is one of a tube, and is divided at both ends.
                let ends_open = marks[self.corners[self.next(down)].vert] & 4 != 0;
                is_tube |= ends_open;
                depth = depth.min(self.along(down).len() * if ends_open { 1.0 / 3.0 } else { 0.5 });
            }
            for turn in turns {
                downs.push((self.after(self.mate(turn[1])), depth));
            }
        }
        if is_tube && (self.is_plate || open < PLATE + 1e-6) {
            return if is_retry { None } else { self.write_plate(&pieces, &plain) };
        }
        if is_tube {
            self.plate = ((TUBE - open) / (TUBE - PLATE)).max(0.0);
        } else if is_thick {
            return None;
        }
        if is_retry {
            for side in rims {
                self.sides[side].odd = 2;
            }
            return None;
        }
        let mut below = vec![NONE; self.spots.len()];
        for (down, depth) in downs {
            below[self.corners[down].vert] = self.out.add_vert(self.at(down) + self.along(down).normalized() * depth);
        }
        for piece in &pieces {
            let quad = piece.map(|c| Point { vert: self.corners[c].vert, corner: c, along: 0.0 });
            self.write(piece[0], &quad);
        }
        for mut turns in plain {
            let n = turns.len();
            let top = turns.iter().position(|turn| self.is_rim(turn));
            turns.rotate_left(top.unwrap_or(0));
            let mut points: Vec<Point> = turns.iter().map(|t| Point { vert: self.corners[t[1]].vert, corner: t[1], along: 0.0 }).collect();
            for i in 0..n {
                let j = (i + 1) % n;
                if !self.is_rim(&turns[i]) {
                    continue;
                }
                // The edge before the opening goes up to it, and the one after it goes down.
                let [up, down] = [turns[i][0], turns[j][1]];
                let low = [i, j].map(|k| below[self.corners[turns[k][1]].vert]);
                let share = |c: usize, from: usize, low: usize| (self.out.verts[low] - self.at(from)).len() / self.along(c).len();
                let left = Point { vert: low[0], corner: up, along: 1.0 - share(up, turns[i][1], low[0]) };
                let right = Point { vert: low[1], corner: down, along: share(down, down, low[1]) };
                self.write(turns[i][1], &[points[i], points[j], right, left]);
                points[i] = left;
                points[j] = right;
            }
            self.write(turns[0][1], &points);
        }
        Some(true)
    }

    /// Write a plate with a hole through it as a grid: eight faces around each opening, and three side by side on each
    /// outer wall. `None` when it has a corner that is not square.
    #[inline(never)]
    fn write_plate(&mut self, pieces: &[[usize; 4]], plain: &[Vec<Turn>]) -> Option<bool> {
        // Each outer edge of a rim, with the points across from the two corners of the hole.
        let mut lines: Vec<[Point; 4]> = Vec::new();
        for &[c, next, across, beside] in pieces {
            if self.inward(c).dot(self.inward(next)).abs() > 1e-6 {
                return None;
            }
            lines.push([c, beside, across, next].map(|to| {
                let way = self.along(c).normalized();
                let far = (self.at(to) - self.at(c)).dot(way);
                // The cut may have left the edge in pieces.
                let (mut corner, mut along) = (c, far / self.along(c).len());
                while along > 1.0 + 1e-9 {
                    let rest = (along - 1.0) * self.along(corner).len();
                    corner = self.after(corner);
                    along = rest / self.along(corner).len();
                }
                let is_end = to == c || to == next;
                let vert = if is_end { self.corners[to].vert } else { self.out.add_vert(self.at(c) + way * far) };
                Point { vert, corner, along }
            }));
        }
        let start = |c: usize| Point { vert: self.corners[c].vert, corner: c, along: 0.0 };
        let mut faces: Vec<Vec<Point>> = Vec::new();
        for (piece, line) in pieces.chunks(4).zip(lines.chunks(4)) {
            for i in 0..4 {
                let hole = start(piece[i][2]);
                faces.push(vec![line[i][1], line[i][2], hole, start(piece[i][3])]);
                faces.push(vec![line[i][2], line[i][3], line[(i + 1) % 4][1], hole]);
            }
        }
        for turns in plain {
            // The same edges from the other side: an outer wall has one at each end, and a wall of the hole has none.
            let wall = self.side(turns[0][1]);
            let across = |p: Point| Point { corner: self.mate(p.corner), along: 1.0 - p.along, ..p };
            let mut ends = Vec::new();
            for line in &lines {
                if self.side(self.mate(line[0].corner)) == wall {
                    ends.push(line.map(across));
                }
            }
            match &ends[..] {
                [] => faces.push(turns.iter().map(|turn| start(turn[1])).collect()),
                [one, other] => {
                    for i in 0..3 {
                        faces.push(vec![one[i + 1], one[i], other[3 - i], other[2 - i]]);
                    }
                }
                _ => return None,
            }
        }
        for face in &faces {
            self.write(face[0].corner, face);
        }
        Some(true)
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
        } else if !corner.stops.is_empty() {
            corner.stops.get(i - 1).copied().unwrap_or(1.0)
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
        // Of the exact surfaces only those of the round walls that are unrolled become a light.
        if self.wall_of(c) == NONE {
            face.surface = self.mesh.light_of(&face);
        }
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

    #[inline(never)]
    fn add_to_border(&mut self, c: usize) {
        let side = self.side(c);
        self.corners[c].peer = self.sides[side].border;
        self.sides[side].border = c;
        self.sides[side].edges += 1;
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
                self.add_to_border(c);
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
            // A round lid: each corner of it would go toward its middle, and the points between them less.
            if self.is_lid(side) {
                self.sides[side].odd = 2;
            } else if self.is_even || !self.sides[side].is_split || self.sides[side].border == NONE || self.is_plain(side) {
                self.sides[side].odd = 0;
            }
        }
    }

    /// Whether a side is one face with as many corners as something round.
    fn is_lid(&self, side: usize) -> bool {
        !self.sides[side].is_split && self.sides[side].edges >= ROUND
    }

    /// Choose the edges that get strips, and say whether a flat side needs them. In an even part that is only a round
    /// lid, and the sharp edges that do not lead to one become round as ever: those where a pipe bends.
    #[inline(never)]
    fn find_strips(&mut self) -> bool {
        let mut groups = singles(self.spots.len());
        for c in 0..self.corners.len() {
            if self.turn(c) < TURNS {
                join(&mut groups, self.corners[c].vert, self.corners[self.next(c)].vert);
            }
        }
        settle(&mut groups);
        let mut gets_strips = vec![!self.is_even; groups.len()];
        for c in 0..self.corners.len() {
            gets_strips[groups[self.corners[c].vert]] |= self.is_lid(self.side(c));
        }
        let mut is_pulled = false;
        for c in 0..self.corners.len() {
            let turn = self.turn(c);
            self.corners[c].has_strip = turn < TURNS && gets_strips[groups[self.corners[c].vert]];
            is_pulled |= turn < SAME_WAY && self.sides[self.side(c)].odd > 1;
        }
        is_pulled
    }

    /// Which edges with a strip are much shorter than one beside them, and which corners go the same way for that. Folds
    /// of two round walls that meet nearly at one point leave such edges, and a turn there is no real one.
    #[inline(never)]
    fn find_short(&self) -> (Vec<usize>, Vec<bool>) {
        let mut as_one = singles(self.corners.len());
        let mut is_short = vec![false; self.corners.len()];
        if self.walls.is_empty() {
            return (as_one, is_short);
        }
        let mut longest = vec![0.0_f64; self.corners.len()];
        for pass in 0..2 {
            for c in 0..self.corners.len() {
                if self.corners[c].has_strip {
                    let length = self.along(c).len();
                    let ends = [self.fans[c], self.fans[self.next(c)]];
                    if pass == 0 {
                        for end in ends {
                            longest[end] = longest[end].max(length);
                        }
                    } else if length < SHORT * longest[ends[0]].max(longest[ends[1]]) {
                        is_short[c] = true;
                        join(&mut as_one, ends[0], ends[1]);
                    }
                }
            }
        }
        settle(&mut as_one);
        (as_one, is_short)
    }

    /// Find where each corner goes when the strips get wider by one, together with those of its fan.
    #[inline(never)]
    fn find_moves(&mut self) {
        self.part(true);
        self.web = singles(self.spots.len());
        let (as_one, is_short) = self.find_short();
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                let (next, vert, edge, inward) = (self.next(c), self.corners[c].vert, self.edge(c), self.inward(c));
                if !is_short[c] {
                    self.corners[as_one[self.fans[c]]].moves += inward;
                    self.corners[as_one[self.fans[next]]].moves += inward;
                }
                self.spots[vert].bend += edge;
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
        for c in 0..self.corners.len() {
            self.corners[c].moves = self.corners[as_one[c]].moves;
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
        let least = 1e-9 * self.size;
        for side in 0..self.sides.len() {
            let around = self.walls.get(self.sides[side].wall).map_or(f64::INFINITY, |wall| wall.around);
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
                    let mut from = *point - start;
                    if around < f64::INFINITY {
                        from.x -= around * (from.x / around).round();
                    }
                    // Most points are too far away to be the nearest, for the edge and for themselves.
                    let reach = length + gap.max(*its);
                    if from.len_sq() < reach * reach {
                        let far = (from - edge * from.dot(part).clamp(0.0, 1.0)).len();
                        // Around a wall that closes, an end of the edge itself is there again, but for rounding.
                        if far > least && from.dot(inward) > 0.1 * far && self.moves(p).dot(inward) <= 0.0 {
                            gap = gap.min(far);
                            *its = its.min(far);
                        }
                    }
                }
                points[at].1 = points[at].1.min(gap);
            }
            for (&c, (_, gap)) in border.iter().zip(&points) {
                self.limit(c, ROOM * gap);
            }
        }
    }

    #[inline(never)]
    fn moves(&self, c: usize) -> Vec3 {
        self.corners[self.fans[c]].moves
    }

    /// How wide the strip at a smooth point has to be. Rounding a line of points moves each by a sixth of its
    /// bend, and the middle of the strip with it, so a strip on that side takes at least half of the bend.
    #[inline(never)]
    fn bulge(&self, c: usize) -> f64 {
        let Corner { vert, moves, flat, .. } = self.corners[self.fans[c]];
        if moves != Vec3::ZERO && self.is_smooth(vert) {
            let way = if self.walls.is_empty() { moves } else { self.lift(c, flat + moves) - self.lift(c, flat) };
            0.5 * self.spots[vert].bend.dot(way) / moves.len_sq()
        } else {
            0.0
        }
    }

    /// How wide the strip at a corner is.
    fn reach(&self, c: usize) -> f64 {
        self.spots[self.web[self.corners[c].vert]].width.max(self.bulge(c))
    }

    /// Find the points where a long edge would make a strip wider than the others, and say whether there are
    /// any.
    #[inline(never)]
    fn find_pulled(&mut self) -> bool {
        let mut any = false;
        for c in 0..self.corners.len() {
            let vert = self.corners[c].vert;
            if self.bulge(c) > self.spots[self.web[vert]].width {
                self.spots[vert].is_pulled = true;
                any = true;
            }
        }
        any
    }

    #[inline(never)]
    fn place(&mut self) {
        // An edge has new points near a corner, and where it would pull at the beginning of a round one with
        // much shorter edges. A long one would pull the first far along it, so a second one holds that.
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                let (vert, along) = (self.corners[c].vert, self.edge(c));
                let is_smooth = self.is_smooth(vert);
                let near = if is_smooth { (self.spots[vert].bend - along).len() } else { self.spots[self.web[vert]].width };
                let share = near / along.len();
                self.corners[c].share = share.min(0.25);
                if !is_smooth || (self.spots[vert].is_pulled && share < 0.25) {
                    self.corners[c].count[0] = 1 + usize::from(share < 0.125);
                    // From here the edge goes to the first of them now. A round corner turns only half as much
                    // where it begins, and the strip has to be as wide there as further on.
                    let spot = &mut self.spots[vert];
                    spot.bend = (spot.bend + along * (share - 1.0)) * 2.0;
                }
            }
        }
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip {
                self.corners[c].count[1] = self.corners[self.mate(c)].count[0];
            }
        }
        if !self.walls.is_empty() {
            self.cut_at_folds();
        }
        for c in 0..self.corners.len() {
            let moves = self.corners[c].moves;
            if self.fans[c] == c && moves != Vec3::ZERO {
                self.corners[c].placed = self.out.add_vert(self.lift(c, self.at(c) + moves * self.reach(c)));
            }
            self.corners[c].placed = self.corners[self.fans[c]].placed;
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
        let [from, way] = if inner == 0 { [self.mesh.verts[self.corners[c].vert], self.edge(c)] } else { self.inner(c) };
        self.corners[c].cuts[inner] = self.out.verts.len();
        for i in 1..=self.new_points(c) {
            let at = from + way * self.place_of(c, i);
            self.out.add_vert(if inner == 0 { at } else { self.lift(c, at) });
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
        let Corner { count: [near, far], stops, .. } = &self.corners[c];
        if stops.is_empty() { near + far } else { stops.len() }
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
        if self.sides[side].wall != NONE {
            return self.write_facets(side, scale);
        }
        // A drawing seen from above.
        let first = self.sides[side].border;
        let (u, v) = (self.along(first).normalized() * scale, self.inward(first) * scale);
        let origin = self.at(first);
        let mut points = Vec::new();
        let mut outlines = Vec::new();
        let mut start = first;
        while start != NONE {
            let mut outline = Outline { corner: first, places: Vec::new(), points: Vec::new() };
            let mut c = start;
            while !self.corners[c].is_done {
                self.corners[c].is_done = true;
                for i in 0..=self.new_points(c) {
                    let point = self.point(c, i, 1);
                    let from = self.out.verts[point.vert] - origin;
                    outline.places.push((from.dot(u), from.dot(v)));
                    outline.points.push(points.len());
                    points.push(point);
                }
                c = self.after(c);
            }
            start = self.corners[start].peer;
            if !outline.points.is_empty() {
                outlines.push(outline);
            }
        }
        if self.is_plain(side) {
            self.write(first, &points);
            return Some(());
        }
        if self.sides[side].odd < 2 && points.iter().all(|point| !self.corners[point.corner].has_strip) {
            self.sides[side].stays = true;
            return Some(());
        }
        self.fill(&outlines, &points)
    }

    /// Write the pieces of the sides that stay.
    #[inline(never)]
    fn write_pieces(&mut self) {
        let mut piece = Vec::new();
        for c in 0..self.corners.len() {
            piece.push(Point { vert: self.corners[c].placed, corner: c, along: 0.0 });
            // The last corner of a face goes on to its first one.
            if self.next(c) <= c {
                if self.sides[self.side(c)].stays {
                    self.write(c, &piece);
                }
                piece.clear();
            }
        }
    }

    /// Write the triangles between outlines. Around what is written they go to the left, and around a hole to the
    /// right. `None` when the triangles do not fill them.
    #[inline(never)]
    fn fill(&mut self, outlines: &[Outline], points: &[Point]) -> Option<()> {
        let is_outer = |outline: &Outline| poly_area_2d(&outline.places) > 0.0;
        for outer in outlines {
            if !is_outer(outer) {
                continue;
            }
            let mut holes = Vec::new();
            let mut count = outer.points.len();
            for hole in outlines {
                // A flat side is in one piece, and a facet of a round wall may be in several.
                if hole.corner == outer.corner && !is_outer(hole) && (self.walls.is_empty() || pt_in_poly_2d(hole.places[0], &outer.places)) {
                    count += hole.points.len() + 2;
                    holes.push((hole.places.clone(), hole.points.clone()));
                }
            }
            let triangles = triangulate_polygon_with_holes_2d(&outer.places, &outer.points, &holes);
            for t in &triangles {
                self.write(outer.corner, &t.map(|i| points[i]));
            }
            if triangles.len() + 2 != count {
                return None;
            }
        }
        Some(())
    }

    /// Write a box as what it is, or put strips along the edges when a flat side needs them. Gives the
    /// first face that must stay.
    #[inline(never)]
    fn even_out(&mut self, half_edges: &[HalfEdge], is_retry: bool) -> Option<usize> {
        for (face, f) in self.mesh.faces.iter().enumerate() {
            self.sides.push(Side { border: NONE, edges: 0, is_split: false, odd: 0, stays: false, wall: NONE, across: Vec3::ZERO, shift: 0.0 });
            let first = self.corners.len();
            for &vert in &f.verts {
                let next = self.corners.len() + 1;
                self.corners.push(Corner { face, vert, next, placed: vert, flat: self.mesh.verts[vert], ..BLANK });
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
        if let Some(is_written) = self.write_box(is_retry) {
            self.out.compact_unused_verts();
            return is_written.then_some(self.out.faces.len());
        }
        if !self.find_strips() {
            return None;
        }
        if !self.is_even {
            self.unroll();
        }
        let mut pairs = 0.0;
        for side in &self.sides {
            pairs += side.edges as f64 * side.edges as f64;
        }
        if pairs > MOST_PAIRS {
            return None;
        }
        self.find_moves();
        if self.longest > LONGEST {
            return None;
        }
        self.find_widths();
        if !self.walls.is_empty() {
            // Where walls cross, edges of every kind meet, and all are rounded alike. Only a place with less than a
            // quarter of the room that another has makes its own edges finer, and not those of the whole part.
            let (mut least, mut most) = (f64::INFINITY, 0.0_f64);
            for spot in self.spots.iter().filter(|spot| spot.width.is_finite()) {
                least = least.min(spot.width);
                most = most.max(spot.width);
            }
            for spot in &mut self.spots {
                spot.width = spot.width.min(least.max(0.25 * most)) * if is_retry { 0.5 } else { 1.0 };
            }
            self.close = CLOSE * least;
        }
        if is_retry && self.walls.is_empty() && !self.find_pulled() && self.sides.iter().all(|side| side.odd != 2) {
            return None;
        }
        self.place();
        self.write_strips();
        // About size one is what the limits of the triangles are made for.
        let scale = 1.0 / self.size;
        let mut first_fixed = 0;
        for is_fixed in [false, true] {
            first_fixed = self.out.faces.len();
            for side in 0..self.sides.len() {
                if self.sides[side].border != NONE && self.is_fixed(side) == is_fixed {
                    self.write_inside(side, scale)?;
                }
            }
            if !is_fixed {
                self.write_pieces();
            }
        }
        self.out.compact_unused_verts();
        Some(first_fixed)
    }
}

/// The mesh with one face in the place of each flat fan of triangles that closes something round, or `None` without one.
#[inline(never)]
pub(crate) fn with_whole_lids(mesh: &PolyMesh) -> Option<PolyMesh> {
    // How many triangles meet at each point, or [`NONE`] where another face does.
    let mut triangles = vec![0; mesh.verts.len()];
    for face in &mesh.faces {
        for &v in &face.verts {
            triangles[v] = if face.verts.len() == 3 && triangles[v] != NONE { triangles[v] + 1 } else { NONE };
        }
    }
    // The corners of triangles in the middle of a fan: that point in the high bits and the point after it, the face, and
    // the point before it.
    let mut corners: Vec<HalfEdge> = Vec::new();
    for (f, face) in mesh.faces.iter().enumerate() {
        for (i, &v) in face.verts.iter().enumerate() {
            if (ROUND..NONE).contains(&triangles[v]) {
                corners.push(((v as u64) << 32 | face.verts[(i + 1) % 3] as u64, f as u32, face.verts[(i + 2) % 3] as u32));
            }
        }
    }
    sort_edges(&mut corners);
    let mut out: Option<PolyMesh> = None;
    for fan in corners.chunk_by(|a, b| a.0 >> 32 == b.0 >> 32) {
        let head = fan[0].1 as usize;
        let first = &mesh.faces[head];
        let normal = mesh.face_normal(head);
        let is_like = |&(_, f, _): &HalfEdge| {
            let face = &mesh.faces[f as usize];
            // Written over, it is a part of another lid.
            out.as_ref().is_none_or(|out| out.faces[f as usize].verts.len() == 3)
                && mesh.face_normal(f as usize).dot(normal) > SAME_WAY
                && face.tags == first.tags
                && face.mat_id == first.mat_id
                && face.colors.len() == first.colors.len()
                && face.colors.iter().all(|color| *color == first.colors[0])
        };
        if !fan.iter().all(is_like) {
            continue;
        }
        // From each point of the rim to the next one, once around.
        let mut rim = Vec::new();
        let mut key = fan[0].0;
        while let Ok(i) = fan.binary_search_by_key(&key, |corner| corner.0) {
            rim.push(key as u32 as usize);
            key = key >> 32 << 32 | u64::from(fan[i].2);
            if key == fan[0].0 || rim.len() > fan.len() {
                break;
            }
        }
        if key == fan[0].0 && rim.len() == fan.len() {
            let faces = &mut out.get_or_insert_with(|| mesh.clone()).faces;
            for corner in fan {
                faces[corner.1 as usize].verts.clear();
            }
            let lid = &mut faces[head];
            lid.uvs.clear();
            if let Some(&color) = first.colors.first() {
                lid.colors.resize(rim.len(), color);
            }
            lid.verts = rim.into();
        }
    }
    if let Some(out) = &mut out {
        out.faces.retain(|face| !face.verts.is_empty());
    }
    out
}

/// A mesh with strips along its edges, and the first of its faces that must stay as they are. `None`
/// when it has no flat face that smoothing would pull out of shape: this is the only place that
/// decides it. What came of it may cross itself. The next try gives long edges a point beside each round
/// corner, a hollow box strips, and round walls that something crosses finer ones, and `None` when that changes
/// nothing.
///
/// The last number is how much of a plate a square tube is: 0 for a tube, and close to 1 when its hole takes little
/// more than a third of it. With a smaller hole, and with `is_plate`, it is no tube.
///
/// `became` says when round walls needed strips and what is left inside them could not be written.
#[inline(never)]
pub(crate) fn even_out(mesh: &PolyMesh, half_edges: &[HalfEdge], is_retry: bool, is_plate: bool, became: &mut FlatFaces) -> Option<(PolyMesh, usize, f64)> {
    // Quick, because every smoothed part pays for it: most are even, or have no two faces side by side in
    // one plane.
    let mut faces_at = vec![0u32; mesh.verts.len()];
    let mut most = 0;
    for f in &mesh.faces {
        for &v in &f.verts {
            faces_at[v] += 1;
            most = most.max(faces_at[v]);
        }
    }
    let has_lid = mesh.faces.iter().any(|f| f.verts.len() >= ROUND);
    let is_even = most < 5;
    if is_even && !has_lid && mesh.faces.len() > FEW {
        return None;
    }
    let normals = face_normals(mesh);
    let is_split = |run: &[HalfEdge]| run.len() == 2 && normals[run[0].1 as usize].dot(normals[run[1].1 as usize]) > SAME_WAY;
    if !(has_lid || edge_runs(half_edges).any(is_split)) || mesh.faces.iter().any(|f| f.verts.len() < 3) {
        return None;
    }
    let mut out = mesh.clone();
    out.faces.clear();
    let mut net = Net {
        mesh,
        normals,
        corners: Vec::new(),
        spots: vec![Spot { bend: Vec3::ZERO, strips: 0, is_sharp: false, is_pulled: false, width: f64::INFINITY, joined: 0 }; mesh.verts.len()],
        sides: Vec::new(),
        walls: Vec::new(),
        size: mesh.aabb().size().len(),
        close: 0.0,
        side_of: Vec::new(),
        fans: Vec::new(),
        web: Vec::new(),
        longest: 0,
        is_even,
        is_plate,
        plate: 0.0,
        out: &mut out,
    };
    let first_fixed = net.even_out(half_edges, is_retry);
    if first_fixed.is_none() && !net.walls.is_empty() {
        *became = FlatFaces::GivenUp;
    }
    let plate = net.plate;
    drop(net);
    first_fixed.map(|first| (out, first, plate))
}
