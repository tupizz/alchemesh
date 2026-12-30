//! Round walls that a cut or another part crosses.
//!
//! A round wall is a row of flat facets, and a strip beside a hole in it is wider than a facet. So the wall is
//! unrolled: how far around a point is and how far along the wall make two coordinates, and in these the
//! wall is one flat side like any other. Its strips are cut where they meet a fold between two facets, and what is
//! left of each facet inside them is written on its own, so the wall keeps its shape.

use super::{sort_edges, HalfEdge, Net, Outline, Point, Side, Vec3, NONE, TURNS};

/// Two places of the part closer than this, in parts of its size, are one.
const NEAR: f64 = 1e-7;

/// A round wall, unrolled.
pub(super) struct Wall {
    /// The direction of its folds.
    run: Vec3,
    /// How far it is once around. For a wall that does not close that is far more than it has.
    pub(super) around: f64,
    /// Its folds, from left to right. A wall that does not close has one more before the first, where nothing is.
    folds: Vec<Fold>,
    /// How long its outline is, less twice what is sharp of it.
    blunt: f64,
    /// The first of its flat sides, which a wall with one alone knows from the beginning, and the corner farthest to
    /// the left.
    first: usize,
    left: usize,
}

/// Where a facet begins.
#[derive(Clone, Copy)]
struct Fold {
    at: f64,
    /// The point of the fold at the height zero, and the direction from there across the facet.
    foot: Vec3,
    across: Vec3,
    /// A corner of the facet.
    corner: usize,
}

/// A point of a line inside a facet: how far it is from the fold where the facet begins, and how high, which point of the
/// new mesh it is, and its place in a list.
#[derive(Clone, Copy)]
struct Place {
    at: Vec3,
    vert: usize,
    point: usize,
}

/// A line inside one facet. Once it is written its facet is [`NONE`].
struct Piece {
    facet: usize,
    ends: [Place; 2],
}

/// How far the way to the left turns at `here`.
#[inline(never)]
fn turn(before: Place, here: Place, to: Place) -> f64 {
    let (way, next) = (here.at - before.at, to.at - here.at);
    way.cross(next).z.atan2(way.dot(next))
}

impl Wall {
    /// The facet where a place is, and how far that is from its fold.
    #[inline(never)]
    fn facet(&self, x: f64) -> (usize, f64) {
        let first = self.folds[0].at;
        let x = x - self.around * ((x - first) / self.around).floor();
        let mut k = self.folds.len() - 1;
        while k > 0 && self.folds[k].at > x {
            k -= 1;
        }
        (k, x - self.folds[k].at)
    }

    #[inline(never)]
    pub(super) fn lift(&self, p: Vec3) -> Vec3 {
        let (k, x) = self.facet(p.x);
        self.folds[k].foot + self.folds[k].across * x + self.run * p.y
    }
}

/// The places of the numbers in a list, from the smallest number on.
#[inline(never)]
fn in_order(numbers: &[f64]) -> Vec<usize> {
    let mut order: Vec<HalfEdge> = Vec::new();
    for (i, number) in numbers.iter().enumerate() {
        // As whole numbers in the same order.
        let bits = number.to_bits();
        order.push((if bits >> 63 == 0 { bits | 1 << 63 } else { !bits }, i as u32, 0));
    }
    sort_edges(&mut order);
    order.iter().map(|o| o.1 as usize).collect()
}

impl Net<'_> {
    #[inline(never)]
    pub(super) fn wall_of(&self, c: usize) -> usize {
        self.sides[self.side(c)].wall
    }

    /// The wall that an edge ends, or [`NONE`].
    #[inline(never)]
    fn ended_by(&self, c: usize) -> usize {
        if self.is_inside(c) || self.corners[c].is_fold { NONE } else { self.wall_of(c) }
    }

    /// Whether an edge between two flat sides turns so little that it may be a fold of a round wall.
    #[inline(never)]
    fn is_gentle(&self, c: usize) -> bool {
        !self.is_inside(c) && self.turn(c) >= TURNS
    }

    /// Put the flat sides that have folds with the same direction in common in one wall, from the longest gentle edge on:
    /// that is a fold.
    #[inline(never)]
    fn find_walls(&mut self) {
        let mut lengths = Vec::new();
        for c in 0..self.corners.len() {
            lengths.push(if self.is_gentle(c) { -self.along(c).len_sq() } else { 0.0 });
        }
        for seed in in_order(&lengths) {
            if lengths[seed] == 0.0 {
                break;
            }
            if self.wall_of(seed) != NONE {
                continue;
            }
            let run = self.along(seed).normalized();
            let wall = self.walls.len();
            let mut around = 1e3 * self.size;
            let mut first = self.side(seed);
            let mut next = vec![self.side(seed)];
            self.sides[next[0]].wall = wall;
            self.sides[next[0]].across = run.cross(self.normals[next[0]]);
            while let Some(side) = next.pop() {
                let mut c = self.sides[side].border;
                while c != NONE {
                    let (mate, p) = (self.mate(c), self.at(c));
                    let there = self.side(mate);
                    let is_new = self.sides[there].wall == NONE;
                    if (is_new || self.sides[there].wall == wall) && self.is_gentle(c) && self.along(c).cross(run).len() < NEAR * self.size && self.looks_alike(c) {
                        let across = run.cross(self.normals[there]);
                        let shift = p.dot(self.sides[side].across) + self.sides[side].shift - p.dot(across);
                        if is_new {
                            let facet = &mut self.sides[there];
                            (facet.wall, facet.across, facet.shift) = (wall, across, shift);
                            next.push(there);
                        }
                        let gap = (shift - self.sides[there].shift).abs();
                        if gap > NEAR * self.size {
                            around = gap;
                        }
                        first = NONE;
                        self.corners[c].is_fold = true;
                        self.corners[mate].is_fold = true;
                    }
                    c = self.corners[c].peer;
                }
            }
            self.walls.push(Wall { run, around, folds: Vec::new(), blunt: 0.0, first, left: NONE });
        }
    }

    /// Whether something crosses a round wall: an outline that runs neither around the wall nor along it. Walls that
    /// are none are left out.
    #[inline(never)]
    fn is_crossed(&mut self) -> bool {
        for c in 0..self.corners.len() {
            let wall = self.ended_by(c);
            // A facet without a fold is the tip of a wall, and says nothing about it.
            if wall != NONE && self.walls[wall].first != self.side(c) {
                let length = self.along(c).len();
                self.walls[wall].blunt += if self.turn(c) < TURNS { -length } else { length };
            }
        }
        // A wall that mostly goes on into other gentle ones is a piece of a ball or a ring, and so is what it touches.
        let mut is_changed = true;
        while is_changed {
            is_changed = false;
            for c in 0..self.corners.len() {
                let (one, other) = (self.ended_by(c), self.wall_of(self.mate(c)));
                if one != NONE && self.is_gentle(c) && self.walls[one].blunt <= 0.0 && self.walls[other].blunt > 0.0 {
                    self.walls[one].blunt = 1.0;
                    is_changed = true;
                }
            }
        }
        for side in &mut self.sides {
            if side.wall != NONE && self.walls[side.wall].blunt > 0.0 {
                side.wall = NONE;
            }
        }
        (0..self.corners.len()).any(|c| {
            let wall = self.ended_by(c);
            wall != NONE && {
                let part = self.along(c).normalized().dot(self.walls[wall].run).abs();
                part > 0.1 && part < 0.99
            }
        })
    }

    /// Find the round walls, and unroll them when something crosses one. They end at edges with strips.
    #[inline(never)]
    pub(super) fn unroll(&mut self) {
        self.find_walls();
        if !self.is_crossed() {
            self.walls.clear();
            for side in &mut self.sides {
                side.wall = NONE;
            }
            return;
        }
        // No smooth face is on an exact surface, but a round wall still gets its light from where its axis is.
        for surface in &mut self.out.surfaces {
            *surface = surface.light();
        }
        // From here on the corners of a wall are where they are in it, and its facets are one side.
        for c in 0..self.corners.len() {
            let (side, wall) = (self.side(c), self.wall_of(c));
            if wall != NONE {
                self.corners[c].has_strip = self.ended_by(c) != NONE;
                let Side { across, shift, .. } = self.sides[side];
                let (p, run) = (self.at(c), self.walls[wall].run);
                self.corners[c].flat = Vec3::new(p.dot(across) + shift, p.dot(run), 0.0);
                let left = self.walls[wall].left;
                if left == NONE || self.at(c).x < self.at(left).x {
                    self.walls[wall].left = c;
                }
                self.walls[wall].first = self.walls[wall].first.min(side);
            }
        }
        for w in 0..self.walls.len() {
            if self.walls[w].left != NONE {
                self.find_folds(w);
            }
        }
        for face in 0..self.side_of.len() {
            let side = self.side_of[face];
            let wall = self.sides[side].wall;
            if wall != NONE {
                self.side_of[face] = self.walls[wall].first;
                self.normals[face] = Vec3::new(0.0, 0.0, 1.0);
                self.sides[side].border = NONE;
                self.sides[side].edges = 0;
            }
        }
        for c in 0..self.corners.len() {
            if self.corners[c].has_strip && self.wall_of(c) != NONE {
                self.add_to_border(c);
            }
        }
    }

    /// Find the folds of a wall, each once.
    #[inline(never)]
    fn find_folds(&mut self, w: usize) {
        let mut found: Vec<Fold> = Vec::new();
        let Wall { run, around, left, .. } = self.walls[w];
        let is_closed = around < 1e3 * self.size;
        for c in 0..self.corners.len() {
            // An edge that goes down has its facet on the right.
            let is_left = c == left && !is_closed;
            if is_left || (self.corners[c].is_fold && self.wall_of(c) == w && self.along(c).y < 0.0) {
                let (p, across, before) = (self.mesh.verts[self.corners[c].vert], self.sides[self.side(c)].across, if is_left { self.size } else { 0.0 });
                found.push(Fold { at: self.at(c).x - before, foot: p - run * p.dot(run) - across * before, across, corner: c });
            }
        }
        let near = NEAR * self.size;
        let mut places = Vec::new();
        for fold in &mut found {
            // The first one of a wall that does not close is far to the left of the others.
            let first = if is_closed { places.first().map_or(fold.at, |first| first - near) } else { fold.at };
            fold.at -= around * ((fold.at - first) / around).floor();
            places.push(fold.at);
        }
        let mut last = f64::NEG_INFINITY;
        for i in in_order(&places) {
            if places[i] - last > 3.0 * near {
                last = places[i];
                self.walls[w].folds.push(found[i]);
            }
        }
    }

    /// The inner side of the strip of an edge: where it begins, and the way to its end.
    #[inline(never)]
    pub(super) fn inner(&self, c: usize) -> [Vec3; 2] {
        let next = self.next(c);
        let end = |c: usize| self.at(c) + self.moves(c) * self.reach(c);
        let start = end(c);
        [start, end(next) - start]
    }

    /// Give each edge the points where the inner side of one of its strips meets a fold, besides those that it has. Both
    /// strips and the edge get them, so that the strips stay in pieces with four corners.
    #[inline(never)]
    pub(super) fn cut_at_folds(&mut self) {
        for c in 0..self.corners.len() {
            let mate = self.mate(c);
            if !self.corners[c].has_strip || mate < c {
                continue;
            }
            let mut stops: Vec<f64> = (0..=self.new_points(c) + 1).map(|i| self.place_of(c, i)).collect();
            for edge in [c, mate] {
                let wall = self.wall_of(edge);
                if wall == NONE {
                    continue;
                }
                let [start, way] = self.inner(edge);
                let Wall { around, folds, .. } = &self.walls[wall];
                for fold in folds {
                    let to = fold.at - start.x - 0.5 * way.x;
                    let share = (to - around * (to / around).round()) / way.x + 0.5;
                    let share = if edge == c { share } else { 1.0 - share };
                    // A point that is nearly on the fold serves for it.
                    if share > 0.0 && share < 1.0 && stops.iter().all(|stop| (stop - share).abs() * way.x.abs() > self.close) {
                        stops.push(share);
                    }
                }
            }
            if stops.len() > self.new_points(c) + 2 {
                // Without the two ends.
                let order = in_order(&stops);
                for &i in &order[1..order.len() - 1] {
                    self.corners[c].stops.push(stops[i]);
                    self.corners[mate].stops.insert(0, 1.0 - stops[i]);
                }
            }
        }
    }

    /// Write what is left of each facet of a wall inside its strips. `None` when the lines do not close.
    #[inline(never)]
    pub(super) fn write_facets(&mut self, side: usize, scale: f64) -> Option<()> {
        let mut points: Vec<Point> = Vec::new();
        let mut pieces: Vec<Piece> = Vec::new();
        // The points on each fold.
        let mut on_folds: Vec<(usize, Place)> = Vec::new();
        let wall = &self.walls[self.sides[side].wall];
        let count = wall.folds.len();
        let mut widths: Vec<f64> = Vec::new();
        for k in 0..count {
            let next = if k + 1 < count { wall.folds[k + 1].at } else { wall.folds[0].at + wall.around };
            widths.push(next - wall.folds[k].at);
        }
        let mut c = self.sides[side].border;
        while c != NONE {
            let [start, way] = self.inner(c);
            for i in 0..=self.new_points(c) {
                let shares = [self.place_of(c, i), self.place_of(c, i + 1)];
                let half = 0.5 * (shares[1] - shares[0]);
                let middle = start.x + way.x * (shares[0] + half);
                let (mut facet, mut x) = wall.facet(middle);
                let mut offset = x - middle;
                for gap in [x, x - widths[facet]] {
                    // A line along a fold belongs to the facet on its left, because what is inside is there.
                    if gap.abs() + (way.x * half).abs() <= self.close {
                        let aside = gap + (2.0 * self.close).copysign(way.y);
                        (facet, x) = wall.facet(middle - aside);
                        offset = x + aside - middle;
                    }
                }
                let ends = [0, 1].map(|k| {
                    let point = self.point(c, i + k, 1);
                    let mut at = start + way * shares[k];
                    at.x += offset;
                    points.push(point);
                    let place = Place { at, vert: point.vert, point: points.len() - 1 };
                    for (fold, gap) in [(facet, at.x), ((facet + 1) % count, at.x - widths[facet])] {
                        if gap.abs() <= self.close {
                            on_folds.push((fold, place));
                        }
                    }
                    place
                });
                if ends[0].vert != ends[1].vert {
                    pieces.push(Piece { facet, ends });
                }
            }
            c = self.corners[c].peer;
        }
        let mut outlines = Vec::new();
        for first in 0..pieces.len() {
            let facet = std::mem::replace(&mut pieces[first].facet, NONE);
            if facet == NONE {
                continue;
            }
            let mut outline = Outline { corner: wall.folds[facet].corner, places: Vec::new(), points: Vec::new() };
            let [start, mut here] = pieces[first].ends;
            let mut before = start;
            loop {
                outline.places.push((before.at.x * scale, before.at.y * scale));
                outline.points.push(before.point);
                if here.vert == start.vert {
                    break;
                }
                if outline.points.len() > 4 * pieces.len() {
                    return None;
                }
                // What is inside is on the left, so the way on is the one that turns most to the left. Along the fold that
                // is to the next point: up on the right side of the facet, and down on the left.
                let is_right = here.at.x > 0.5 * widths[facet];
                let (fold, x, up) = if is_right { ((facet + 1) % count, widths[facet], 1.0) } else { (facet, 0.0, -1.0) };
                let mut next = None;
                let mut best = f64::NEG_INFINITY;
                let mut nearest = if (here.at.x - x).abs() <= self.close { f64::INFINITY } else { 0.0 };
                for &(on, mut place) in &on_folds {
                    let far = (place.at.y - here.at.y) * up;
                    if on == fold && far > 0.0 && far < nearest && place.vert != here.vert {
                        nearest = far;
                        place.at.x = x;
                        best = turn(before, here, place);
                        next = Some((place, NONE));
                    }
                }
                let beside = next.map_or(NONE, |(place, _)| place.vert);
                for (i, piece) in pieces.iter().enumerate() {
                    if piece.facet == facet && piece.ends[0].vert == here.vert {
                        // A line along the fold comes before the fold.
                        let left = if piece.ends[1].vert == beside { f64::INFINITY } else { turn(before, here, piece.ends[1]) };
                        if left > best {
                            best = left;
                            next = Some((piece.ends[1], i));
                        }
                    }
                }
                let (place, piece) = next?;
                if piece != NONE {
                    pieces[piece].facet = NONE;
                }
                before = here;
                here = place;
            }
            outlines.push(outline);
        }
        self.fill(&outlines, &points)
    }
}
