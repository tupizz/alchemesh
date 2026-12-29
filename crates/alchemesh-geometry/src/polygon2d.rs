//! Flat polygons: area, containment, and triangles of an outline with holes.

use crate::sorting::SharedSort as _;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

pub fn poly_area_2d(pts: &[(f64, f64)]) -> f64 {
    let n = pts.len();
    let mut a = 0.0;
    for i in 0..n {
        let (x0, y0) = pts[i];
        let (x1, y1) = pts[(i + 1) % n];
        a += x0 * y1 - x1 * y0;
    }
    0.5 * a
}

pub fn cross2d(a: (f64, f64), b: (f64, f64), c: (f64, f64)) -> f64 {
    (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0)
}

fn pt_in_tri_2d(p: (f64, f64), a: (f64, f64), b: (f64, f64), c: (f64, f64)) -> bool {
    let c1 = cross2d(a, b, p);
    let c2 = cross2d(b, c, p);
    let c3 = cross2d(c, a, p);
    c1 >= -1e-11 && c2 >= -1e-11 && c3 >= -1e-11
}

pub fn segs_properly_intersect(a: (f64, f64), b: (f64, f64), c: (f64, f64), d: (f64, f64)) -> bool {
    let d1 = cross2d(a, b, c);
    let d2 = cross2d(a, b, d);
    let d3 = cross2d(c, d, a);
    let d4 = cross2d(c, d, b);
    ((d1 > 1e-11 && d2 < -1e-11) || (d1 < -1e-11 && d2 > 1e-11))
        && ((d3 > 1e-11 && d4 < -1e-11) || (d3 < -1e-11 && d4 > 1e-11))
}

/// The vertices of an outline that are not cut yet, in square cells, to look only at those near a corner.
struct CornerGrid<'a> {
    poly: &'a [(f64, f64)],
    min: (f64, f64),
    cell: (f64, f64),
    side: usize,
    cells: Vec<Vec<usize>>,
    /// How far below zero [`cross2d`] can be for a point that [`pt_in_tri_2d`] takes, with its rounding.
    slack: f64,
}

impl<'a> CornerGrid<'a> {
    fn new(poly: &'a [(f64, f64)]) -> Self {
        let mut min = (f64::INFINITY, f64::INFINITY);
        let mut max = (f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in poly {
            min = (min.0.min(p.0), min.1.min(p.1));
            max = (max.0.max(p.0), max.1.max(p.1));
        }
        let size = (max.0 - min.0, max.1 - min.1);
        let slack = 1e-11 + 16.0 * f64::EPSILON * (size.0 + size.1).powi(2);
        // An outline without an end has one cell, and each corner looks at every vertex.
        let side = if slack.is_finite() { (poly.len() as f64).sqrt() as usize } else { 1 };
        let cell = (size.0 / side as f64, size.1 / side as f64);
        let mut grid = Self { poly, min, cell, side, cells: vec![Vec::new(); side * side], slack };
        for (i, &p) in poly.iter().enumerate() {
            let at = grid.cell_of(p);
            grid.cells[at].push(i);
        }
        grid
    }

    fn column(&self, x: f64) -> usize {
        (((x - self.min.0) / self.cell.0) as usize).min(self.side - 1)
    }

    fn row(&self, y: f64) -> usize {
        (((y - self.min.1) / self.cell.1) as usize).min(self.side - 1)
    }

    fn cell_of(&self, p: (f64, f64)) -> usize {
        self.row(p.1) * self.side + self.column(p.0)
    }

    fn remove(&mut self, i: usize) {
        let at = self.cell_of(self.poly[i]);
        self.cells[at].retain(|&k| k != i);
    }

    /// A vertex inside the triangle of a corner, which keeps the corner from being cut.
    fn vertex_inside(&self, corner: [usize; 3]) -> Option<usize> {
        let [a, b, c] = corner.map(|i| self.poly[i]);
        let min = (a.0.min(b.0).min(c.0), a.1.min(b.1).min(c.1));
        let max = (a.0.max(b.0).max(c.0), a.1.max(b.1).max(c.1));
        // The slack makes the triangle larger, by more when its area is small.
        let grow = 4.0 * self.slack / (cross2d(a, b, c) - self.slack).max(0.0);
        let (columns, rows) = if grow.is_finite() {
            let (dx, dy) = ((max.0 - min.0) * grow, (max.1 - min.1) * grow);
            (self.column(min.0 - dx)..=self.column(max.0 + dx), self.row(min.1 - dy)..=self.row(max.1 + dy))
        } else {
            (0..=self.side - 1, 0..=self.side - 1)
        };
        // Ignore bridge duplicate coordinates
        let same = |p: (f64, f64), q: (f64, f64)| (p.0 - q.0).abs() < 1e-10 && (p.1 - q.1).abs() < 1e-10;
        rows.flat_map(|row| columns.clone().map(move |column| row * self.side + column))
            .flat_map(|at| &self.cells[at])
            .copied()
            .find(|k| {
                let p = self.poly[*k];
                !corner.contains(k) && pt_in_tri_2d(p, a, b, c) && !same(p, a) && !same(p, b) && !same(p, c)
            })
    }
}

/// Triangles of an outline: cuts the first corner without another vertex in it, again and again.
///
/// Cutting a corner changes only the two beside it and the ones that its vertex kept from being cut,
/// so only those are looked at again.
pub fn ear_clip_2d(poly: &[(f64, f64)], indices: &[usize]) -> Vec<[usize; 3]> {
    let n = poly.len();
    let mut tris = Vec::with_capacity(n.saturating_sub(2));
    if n < 3 {
        return tris;
    }
    let mut push = |corner: [usize; 3]| {
        let [a, b, c] = corner.map(|i| indices[i]);
        if a != b && b != c && c != a {
            tris.push([a, b, c]);
        }
    };
    let mut grid = CornerGrid::new(poly);
    let mut prev: Vec<usize> = (0..n).map(|i| (i + n - 1) % n).collect();
    let mut next: Vec<usize> = (0..n).map(|i| (i + 1) % n).collect();
    let mut cut = vec![false; n];
    // The corners to look at, first in the outline first, and the ones that wait for a vertex to go.
    let mut open: BinaryHeap<Reverse<usize>> = (0..n).map(Reverse).collect();
    let mut waiting: Vec<Vec<usize>> = vec![Vec::new(); n];
    for _ in 3..n {
        let mut ear = None;
        while let Some(Reverse(i)) = open.pop() {
            let corner = [prev[i], i, next[i]];
            if cut[i] || cross2d(poly[corner[0]], poly[i], poly[corner[2]]) <= 1e-11 {
                continue;
            }
            match grid.vertex_inside(corner) {
                Some(k) => waiting[k].push(i),
                None => {
                    ear = Some(i);
                    break;
                }
            }
        }
        let i = ear.unwrap_or_else(|| {
            // Degenerate/collinear fallback: clip best positive-area corner
            let mut best = (cut.iter().position(|&gone| !gone).unwrap_or(0), -1e30);
            for i in (0..n).filter(|&i| !cut[i]) {
                let area = cross2d(poly[prev[i]], poly[i], poly[next[i]]);
                if area > best.1 {
                    best = (i, area);
                }
            }
            best.0
        });
        let (before, after) = (prev[i], next[i]);
        push([before, i, after]);
        cut[i] = true;
        grid.remove(i);
        next[before] = after;
        prev[after] = before;
        open.extend([before, after].into_iter().chain(std::mem::take(&mut waiting[i])).map(Reverse));
    }
    if let Some(first) = cut.iter().position(|&gone| !gone) {
        push([first, next[first], prev[first]]);
    }
    tris
}

/// Ray-casting point-in-polygon test in 2D (even-odd rule).
pub fn pt_in_poly_2d(p: (f64, f64), poly: &[(f64, f64)]) -> bool {
    let n = poly.len();
    let mut inside = false;
    let mut j = n.saturating_sub(1);
    for i in 0..n {
        let (xi, yi) = poly[i];
        let (xj, yj) = poly[j];
        let cond = (yi > p.1) != (yj > p.1);
        if cond {
            let x_int = (xj - xi) * (p.1 - yi) / (yj - yi) + xi;
            if p.0 < x_int {
                inside = !inside;
            }
        }
        j = i;
    }
    inside
}

pub type HoleLoop2d = (Vec<(f64, f64)>, Vec<usize>);

/// Whether `p` lies on the open segment `a`-`b` (not at its ends), within a scale-relative tolerance.
fn pt_on_open_seg_2d(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> bool {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len2 = dx * dx + dy * dy;
    if len2 <= 1e-24 {
        return false;
    }
    let len = len2.sqrt();
    let tol = 1e-9 * len.max(1.0);
    if cross2d(a, b, p).abs() / len > tol {
        return false;
    }
    let t = ((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len2;
    let end_eps = tol / len;
    t > end_eps && t < 1.0 - end_eps
}

/// Whether the direction from loop vertex `a` (between `prev` and `next`) toward `b` points into
/// the region on the loop's left (the material side of a CCW outer loop or a CW hole loop).
fn locally_inside_2d(prev: (f64, f64), a: (f64, f64), next: (f64, f64), b: (f64, f64)) -> bool {
    if cross2d(prev, a, next) > 0.0 {
        cross2d(a, next, b) > 0.0 && cross2d(prev, a, b) > 0.0
    } else {
        cross2d(a, next, b) > 0.0 || cross2d(prev, a, b) > 0.0
    }
}

/// Index of the vertex of `stitched` to bridge hole vertex `h_pts[h_start]` to.
///
/// Prefers the closest vertex (penalising ones to the left) whose bridge provably stays inside the
/// region: it crosses no edge, passes through no vertex of the stitched loop, this hole or any hole
/// still to be stitched, and its midpoint lies inside `outer` and outside every hole (#184: a bridge
/// that ran through its own hole produced overlapping triangles). If no such bridge exists (degenerate
/// input) it falls back to plain edge-crossing visibility, as before.
pub fn choose_hole_bridge(
    stitched: &[(f64, f64)],
    h_pts: &[(f64, f64)],
    h_start: usize,
    pending: &[&[(f64, f64)]],
    outer: &[(f64, f64)],
    all_holes: &[&[(f64, f64)]],
) -> usize {
    let hp = h_pts[h_start];
    let sn = stitched.len();
    let hn = h_pts.len();
    let same = |a: (f64, f64), b: (f64, f64)| (a.0 - b.0).abs() < 1e-10 && (a.1 - b.1).abs() < 1e-10;
    let mut nearest: Vec<(usize, f64)> = stitched
        .iter()
        .enumerate()
        .map(|(oi, op)| {
            let dx = op.0 - hp.0;
            let dy = op.1 - hp.1;
            let penalty = if dx < -1e-9 { 10.0 } else { 1.0 };
            (oi, (dx * dx + dy * dy) * penalty)
        })
        .collect();
    // Seeing whether a bridge is free takes a walk over every edge, so the first free one ends the
    // search. A score that is not a number has no place in the order, and leaves the vertices as they are.
    if nearest.iter().all(|(_, score)| !score.is_nan()) {
        nearest.sort_shared_by(|a, b| a.1.total_cmp(&b.1));
    }
    for strict in [true, false] {
        let mut best: Option<(usize, f64)> = None;
        for &(oi, score) in &nearest {
            if best.is_some_and(|(_, b)| score >= b || score.is_nan() || b.is_nan()) {
                continue;
            }
            let op = stitched[oi];
            let mut blocked = (0..sn).any(|ei| {
                let en = (ei + 1) % sn;
                ei != oi && en != oi && segs_properly_intersect(hp, op, stitched[ei], stitched[en])
            }) || (0..hn).any(|ei| {
                let en = (ei + 1) % hn;
                ei != h_start && en != h_start && segs_properly_intersect(hp, op, h_pts[ei], h_pts[en])
            });
            if !blocked && strict {
                // Enter each end through its material-side wedge: a vertex already used by an
                // earlier bridge appears twice, and only one copy faces this hole.
                let (sp, sn_) = (stitched[(oi + sn - 1) % sn], stitched[(oi + 1) % sn]);
                let (hp_prev, hp_next) = (h_pts[(h_start + hn - 1) % hn], h_pts[(h_start + 1) % hn]);
                if !locally_inside_2d(sp, op, sn_, hp) || !locally_inside_2d(hp_prev, hp, hp_next, op) {
                    blocked = true;
                }
            }
            if !blocked && strict {
                let loops = [stitched, h_pts].into_iter().chain(pending.iter().copied());
                for lp in loops {
                    let n = lp.len();
                    for i in 0..n {
                        let (e0, e1) = (lp[i], lp[(i + 1) % n]);
                        if segs_properly_intersect(hp, op, e0, e1)
                            || (!same(e0, hp) && !same(e0, op) && pt_on_open_seg_2d(e0, hp, op))
                        {
                            blocked = true;
                            break;
                        }
                    }
                    if blocked {
                        break;
                    }
                }
                let mid = ((hp.0 + op.0) * 0.5, (hp.1 + op.1) * 0.5);
                if !blocked && (!pt_in_poly_2d(mid, outer) || all_holes.iter().any(|h| pt_in_poly_2d(mid, h))) {
                    blocked = true;
                }
            }
            if !blocked {
                best = Some((oi, score));
            }
        }
        if let Some((oi, _)) = best {
            return oi;
        }
    }
    0
}

/// Triangulate a CCW 2D outer polygon with zero or more CW inner holes, returning
/// triangle index triples using the caller's mesh vertex indices.
pub fn triangulate_polygon_with_holes_2d(
    outer_pts: &[(f64, f64)],
    outer_idx: &[usize],
    holes: &[HoleLoop2d],
) -> Vec<[usize; 3]> {
    if outer_pts.len() < 3 || outer_pts.len() != outer_idx.len() {
        return Vec::new();
    }
    let mut stitched_pts: Vec<(f64, f64)> = outer_pts.to_vec();
    let mut stitched_idx: Vec<usize> = outer_idx.to_vec();

    // Sort holes descending by rightmost X so earlier bridges never obstruct later holes.
    let mut hole_order: Vec<(usize, usize, f64)> = holes
        .iter()
        .enumerate()
        .filter(|(_, (pts, idx))| pts.len() >= 3 && pts.len() == idx.len())
        .filter_map(|(hi, (pts, _))| {
            let (best_j, p) = pts
                .iter()
                .enumerate()
                .max_by(|a, b| a.1 .0.total_cmp(&b.1 .0))?;
            Some((hi, best_j, p.0))
        })
        .collect();
    hole_order.sort_shared_by(|a, b| b.2.total_cmp(&a.2));

    let all_holes: Vec<&[(f64, f64)]> = holes.iter().map(|(p, _)| p.as_slice()).collect();
    let mut pending: Vec<usize> = hole_order.iter().map(|h| h.0).collect();
    for (hi, h_start, _) in hole_order {
        pending.retain(|&p| p != hi);
        let (h_pts, h_idx) = &holes[hi];
        let pend: Vec<&[(f64, f64)]> = pending.iter().map(|&p| holes[p].0.as_slice()).collect();
        let best_oi = choose_hole_bridge(&stitched_pts, h_pts, h_start, &pend, outer_pts, &all_holes);
        let sn = stitched_pts.len();
        let hn = h_pts.len();
        let mut new_pts = Vec::with_capacity(sn + hn + 2);
        let mut new_idx = Vec::with_capacity(sn + hn + 2);
        for i in 0..=best_oi {
            new_pts.push(stitched_pts[i]);
            new_idx.push(stitched_idx[i]);
        }
        for k in 0..=hn {
            let idx = (h_start + k) % hn;
            new_pts.push(h_pts[idx]);
            new_idx.push(h_idx[idx]);
        }
        for i in best_oi..sn {
            new_pts.push(stitched_pts[i]);
            new_idx.push(stitched_idx[i]);
        }
        stitched_pts = new_pts;
        stitched_idx = new_idx;
    }

    ear_clip_2d(&stitched_pts, &stitched_idx)
}
