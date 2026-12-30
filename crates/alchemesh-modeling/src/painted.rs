//! Flat shapes of many colors, one over the other, as one solid.
//!
//! The plane is cut along every outline, each piece takes the color that a person sees there, and
//! what no shape covers stays empty. The pieces share their corners, so the solid has no wall
//! between two colors and stays closed however the shapes cross or touch.

use crate::sketch2d::{project_pt_on_seg_param, seg_intersection_params, Pt2};
use alchemesh_geometry::cdt::CdtScratch;
use alchemesh_geometry::fasthash::FastMap;
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::{Material, PolyMesh};
use alchemesh_geometry::polygon2d::poly_area_2d;
use alchemesh_geometry::sorting::SharedSort as _;
use std::cell::Cell;
use std::slice::from_ref;

/// A shape with its color. The outlines can cross themselves and each other.
#[derive(Debug, Clone)]
pub struct Painted {
    pub outlines: Vec<Vec<Pt2>>,
    /// An outline inside another one is a hole, whichever way it goes.
    pub even_odd: bool,
    /// Display sRGB, and how much of what is under it the shape covers.
    pub color: [f32; 4],
}

/// More sides than this take longer than a person waits.
const MAX_SIDES: usize = 200_000;
/// The same for the sides that the crossings leave. Of 2,655 real drawings, the one with the most has 218,323.
const MAX_CUT_SIDES: usize = 250_000;
/// Pairs of sides that reach the same X, which are looked at together. Of 2,655 real drawings, the one with the most
/// has 79 million, and five times that takes ten seconds. In the WebAssembly module a usize is too small for the sum.
const MAX_PAIRS: u64 = 200_000_000;
/// The same for the cuts of one pass, which can name a corner more than once. They fill the memory before the sides are counted.
const MAX_CUTS: usize = 16 * MAX_CUT_SIDES;
const TOO_MANY_CROSSINGS: &str = "the outlines of the drawing cross in too many places to tell apart. Simplify its curves";
const TOO_MANY_PAIRS: &str = "the drawing has too many long lines side by side. Draw fewer of them, or load it in pieces";

/// What the shapes, from the lowest to the highest, look like on white paper, from `z0` to `z1`.
///
/// # Errors
/// When nothing is covered, or when there are too many sides.
pub fn extrude_painted(shapes: &[Painted], z0: f64, z1: f64) -> Result<PolyMesh, String> {
    let covers: Vec<Cover> = shapes.iter().map(|shape| (&shape.outlines[..], shape.even_odd)).collect();
    let pieces = arrange(&covers, &|over, spots| {
        Ok(spots.iter().map(|spot| if spot.area > 0.0 { color_at(over, shapes, spot.middle) } else { None }).collect())
    })?;
    pieces.and_then(|pieces| pieces.extrude(z0.min(z1), z0.max(z1))).ok_or_else(|| "no closed shape covers anything".into())
}

/// A part of the plane that no outline parts.
struct Spot {
    area: f64,
    /// The point in it that is farthest from the outlines.
    middle: Pt2,
}

/// The outlines of a shape, and whether one inside another one is a hole whichever way it goes.
pub type Cover<'a> = (&'a [Vec<Pt2>], bool);

type Colors = Result<Vec<Option<[u8; 3]>>, &'static str>;

/// Cut the plane along the outlines of these shapes, and give each spot the color that `paint` says.
/// `None` is when no shape covers anything.
fn arrange(shapes: &[Cover], paint: &dyn Fn(&[Shape], &[Spot]) -> Colors) -> Result<Option<Pieces>, String> {
    let shapes: Vec<Shape> = shapes.iter().enumerate().map(|(number, &(outlines, even_odd))| Shape::new(outlines, even_odd, number)).collect();
    let sides: usize = shapes.iter().flat_map(|shape| shape.outlines).map(Vec::len).sum();
    if sides > MAX_SIDES {
        return Err(format!("the drawing has {sides} sides, and {MAX_SIDES} is the most. Simplify its curves"));
    }
    let shapes: Vec<Shape> = shapes.into_iter().filter(|shape| shape.low.0 < shape.high.0).collect();
    let low = shapes.iter().fold((f64::INFINITY, f64::INFINITY), |low, s| (low.0.min(s.low.0), low.1.min(s.low.1)));
    let high = shapes.iter().fold((f64::NEG_INFINITY, f64::NEG_INFINITY), |high, s| (high.0.max(s.high.0), high.1.max(s.high.1)));
    let long = (high.0 - low.0).max(high.1 - low.1);
    if !(long > 0.0 && long.is_finite()) {
        return Ok(None);
    }
    let outlines: Vec<(Pt2, Pt2)> = shapes
        .iter()
        .flat_map(|shape| shape.outlines)
        .flat_map(|line| sides_of(line))
        .collect();
    // Points this close are one. Where a crossing is too flat to tell its sides apart, a coarser weld closes it.
    // At times a side that crosses nothing is not found, and then it is when the sides come in another order.
    for (attempt, weld) in [1e-8, 1e-7, 1e-6, 1e-5, 1e-8, 1e-7].into_iter().enumerate() {
        let mut plan = cut(&outlines, long * weld)?;
        if attempt > 3 {
            plan.1.reverse();
        }
        if let Some(pieces) = Pieces::new(plan, low, long, &shapes, paint)? {
            return Ok(Some(pieces));
        }
    }
    Err(TOO_MANY_CROSSINGS.into())
}

/// A flat area, which can have holes and many parts.
pub struct Flat(Option<Pieces>);

impl Flat {
    /// Its outlines: the outer ones go counter-clockwise and the holes clockwise, and none crosses another one.
    #[must_use]
    pub fn outlines(&self) -> Vec<Vec<Pt2>> {
        self.0.as_ref().map(Pieces::outlines).unwrap_or_default()
    }

    /// The solid of this area from `z0` to `z1`, without a material.
    #[must_use]
    pub fn extrude(self, z0: f64, z1: f64) -> Option<PolyMesh> {
        let mut mesh = self.0?.extrude(z0.min(z1), z0.max(z1))?;
        mesh.materials.clear();
        Some(mesh)
    }
}

/// Everywhere that `shows`, which gets the size of a spot and which of the shapes cover it, in their order.
///
/// # Errors
/// When there are too many sides.
pub fn flat_where(shapes: &[Cover], shows: &dyn Fn(f64, &[usize]) -> bool) -> Result<Flat, String> {
    let pieces = arrange(shapes, &|shapes, spots| Ok(spots.iter().zip(there(shapes, spots)).map(|(spot, over)| shows(spot.area, &over).then_some([0; 3])).collect()))?;
    Ok(Flat(pieces))
}

/// Which shapes cover each spot, by their numbers and in this order.
fn there(shapes: &[Shape], spots: &[Spot]) -> Vec<Vec<usize>> {
    let over = |spot: &Spot| shapes.iter().filter(|shape| spot.area > 0.0 && shape.covers(spot.middle)).map(|shape| shape.number).collect();
    spots.iter().map(over).collect()
}

/// More pairs of outlines that lie over each other than this take longer than a person waits.
const MAX_OVER: u64 = 100_000_000;

/// What these outlines cover when each one inside another one is its hole, and those that cross count once.
/// With it comes whether some cross, or are the same: then an area is in two of them, and neither is inside the other.
/// One that crosses itself says so too: it covers another area than its corners give.
///
/// # Errors
/// When there are too many sides.
pub fn nest(outlines: &[Vec<Pt2>]) -> Result<(Flat, bool), String> {
    let do_cross = Cell::new(false);
    let count = outlines.len();
    let covers: Vec<Cover> = outlines.iter().map(|outline| (from_ref(outline), false)).collect();
    let pieces = arrange(&covers, &|shapes, spots| {
        let mut over = there(shapes, spots);
        let (mut pairs, mut whole, mut areas) = (0, 0.0, vec![0.0; count]);
        for (spot, over) in spots.iter().zip(&over) {
            pairs += over.len() as u64 * over.len() as u64;
            whole += if over.is_empty() { 0.0 } else { spot.area };
            for &one in over {
                areas[one] += spot.area;
            }
        }
        if pairs > MAX_OVER {
            return Err(TOO_MANY_CROSSINGS);
        }
        // From here on, an outline has its place from the largest to the smallest.
        let mut order: Vec<usize> = (0..count).collect();
        order.sort_shared_by(|&a, &b| areas[b].total_cmp(&areas[a]));
        let mut place = vec![0; count];
        for (at, &one) in order.iter().enumerate() {
            place[one] = at;
        }
        // The outlines that are wherever this one is. A sliver is where two curves should meet, and says nothing.
        let mut around: Vec<Option<Vec<usize>>> = vec![None; count];
        for (spot, over) in spots.iter().zip(&mut over) {
            for one in &mut *over {
                *one = place[*one];
            }
            over.sort_shared();
            for &one in over.iter().filter(|_| spot.area > 1e-9 * whole) {
                match &mut around[one] {
                    Some(around) => around.retain(|other| over.binary_search(other).is_ok()),
                    none => *none = Some(over.clone()),
                }
            }
        }
        let has = |one: usize, other: usize| around[one].as_ref().is_some_and(|around| around.binary_search(&other).is_ok());
        // Two that are the same are not inside each other.
        let is_inside = |one: usize, other: usize| has(one, other) && !has(other, one);
        let mut is_hole = vec![false; count];
        for one in 0..count {
            // The smallest one around it.
            let outer = around[one].iter().flatten().rev().find(|&&other| is_inside(one, other));
            is_hole[one] = outer.is_some_and(|&outer| !is_hole[outer]);
        }
        let mut twice: f64 = outlines.iter().zip(&areas).map(|(outline, area)| (poly_area_2d(outline).abs() - area).abs()).sum();
        let mut colors = Vec::with_capacity(spots.len());
        for (spot, over) in spots.iter().zip(&over) {
            if over.windows(2).any(|pair| !is_inside(pair[1], pair[0])) {
                twice += spot.area;
            }
            let shows = over.iter().any(|&one| !is_hole[one] && !over.iter().any(|&hole| is_hole[hole] && is_inside(hole, one)));
            colors.push(shows.then_some([0; 3]));
        }
        do_cross.set(twice > 1e-6 * whole);
        Ok(colors)
    })?;
    Ok((Flat(pieces), do_cross.get()))
}

/// What a shape covers by its own rule, when its outlines cross themselves or each other, as outlines that do not.
/// `None` when they do not cross.
///
/// # Errors
/// When there are too many sides.
pub fn uncross(outlines: &[Vec<Pt2>], even_odd: bool) -> Result<Option<Vec<Vec<Pt2>>>, String> {
    if !do_sides_meet(outlines, true) || !nest(outlines)?.1 {
        return Ok(None);
    }
    Ok(Some(flat_where(&[(outlines, even_odd)], &|_, over| !over.is_empty())?.outlines()))
}

/// Whether a side of one outline meets a side of another one.
#[must_use]
pub fn do_meet(outlines: &[Vec<Pt2>]) -> bool {
    do_sides_meet(outlines, false)
}

/// With `itself`, two sides of one outline that are not neighbors count too.
fn do_sides_meet(outlines: &[Vec<Pt2>], itself: bool) -> bool {
    let mut sides: Vec<(Pt2, Pt2, usize, usize)> = Vec::new();
    let mut far = 0.0_f64;
    let mut counts = Vec::with_capacity(outlines.len());
    for (number, line) in outlines.iter().enumerate() {
        let first = sides.len();
        for (a, b) in sides_of(line).filter(|(a, b)| !itself || a != b) {
            far = far.max(a.0.abs()).max(a.1.abs());
            sides.push((a, b, number, sides.len() - first));
        }
        counts.push(sides.len() - first);
    }
    let near = far * 1e-9;
    sides.sort_shared_by(|a, b| a.0 .0.min(a.1 .0).total_cmp(&b.0 .0.min(b.1 .0)));
    let is_on = |p: Pt2, from: Pt2, to: Pt2| (p.0 - from.0).hypot(p.1 - from.1) <= near || project_pt_on_seg_param(p, from, to, near).is_some();
    for (n, &(a, b, number, at)) in sides.iter().enumerate() {
        let (right, low, high) = (a.0.max(b.0) + near, a.1.min(b.1) - near, a.1.max(b.1) + near);
        for &(c, d, other, place) in &sides[n + 1..] {
            if c.0.min(d.0) > right {
                break;
            }
            if c.1.max(d.1) < low || c.1.min(d.1) > high || (other == number && (!itself || [1, counts[number] - 1].contains(&at.abs_diff(place)))) {
                continue;
            }
            if seg_intersection_params(a, b, c, d).is_some() || is_on(c, a, b) || is_on(d, a, b) || is_on(a, c, d) || is_on(b, c, d) {
                return true;
            }
        }
    }
    false
}

/// Whether these lines take many seconds to compare with each other, as thousands of long ones side by side do.
pub fn has_too_many_pairs(outlines: &[Vec<Pt2>]) -> bool {
    let mut spans: Vec<(f64, f64)> = outlines.iter().flat_map(|line| sides_of(line)).map(|(a, b)| (a.0.min(b.0), a.0.max(b.0))).collect();
    spans.sort_shared_by(|a, b| a.0.total_cmp(&b.0));
    pairs_in(spans.into_iter()) > MAX_PAIRS
}

/// How many pairs of these spans touch. They come in the order of their left ends.
fn pairs_in(spans: impl Iterator<Item = (f64, f64)>) -> u64 {
    let spans: Vec<(f64, f64)> = spans.collect();
    spans.iter().enumerate().map(|(n, (_, right))| spans.partition_point(|(left, _)| left <= right).saturating_sub(n + 1) as u64).sum()
}

struct Shape<'a> {
    outlines: &'a [Vec<Pt2>],
    even_odd: bool,
    /// Its place among the shapes, from the lowest to the highest.
    number: usize,
    low: Pt2,
    high: Pt2,
    /// The sides that reach each of these bands, from the lowest band to the highest.
    bands: Vec<Vec<(Pt2, Pt2)>>,
}

impl<'a> Shape<'a> {
    fn new(outlines: &'a [Vec<Pt2>], even_odd: bool, number: usize) -> Self {
        let points = outlines.iter().flatten();
        let low = points.clone().fold((f64::INFINITY, f64::INFINITY), |low, p| (low.0.min(p.0), low.1.min(p.1)));
        let high = points.clone().fold((f64::NEG_INFINITY, f64::NEG_INFINITY), |high, p| (high.0.max(p.0), high.1.max(p.1)));
        let mut shape = Self { outlines, even_odd, number, low, high, bands: Vec::new() };
        // Sides as high as the drawing are in every band, so many of them leave room for fewer bands.
        let (sides, climb) = (points.count() as f64, shape.outlines.iter().flat_map(|line| sides_of(line)).map(|(a, b)| (a.1 - b.1).abs()).sum::<f64>());
        shape.bands.resize_with((sides / 16.0).min(4.0 * sides * (high.1 - low.1) / climb) as usize + 1, Vec::new);
        for (a, b) in shape.outlines.iter().flat_map(|line| sides_of(line)) {
            for band in shape.band(a.1.min(b.1))..=shape.band(a.1.max(b.1)) {
                shape.bands[band].push((a, b));
            }
        }
        shape
    }

    fn band(&self, y: f64) -> usize {
        ((y - self.low.1) / (self.high.1 - self.low.1) * self.bands.len() as f64).clamp(0.0, self.bands.len() as f64 - 1.0) as usize
    }

    fn covers(&self, p: Pt2) -> bool {
        if p.0 < self.low.0 || p.0 > self.high.0 || p.1 < self.low.1 || p.1 > self.high.1 {
            return false;
        }
        // How often the outline goes up at the right of the point, less how often it goes down.
        let mut turns = 0;
        for &(a, b) in &self.bands[self.band(p.1)] {
            if (a.1 <= p.1) != (b.1 <= p.1) && a.0 + (p.1 - a.1) / (b.1 - a.1) * (b.0 - a.0) > p.0 {
                turns += if b.1 > a.1 { 1 } else { -1 };
            }
        }
        if self.even_odd { turns % 2 != 0 } else { turns != 0 }
    }
}

fn sides_of(line: &[Pt2]) -> impl Iterator<Item = (Pt2, Pt2)> + '_ {
    line.iter().enumerate().map(|(i, &a)| (a, line[(i + 1) % line.len()]))
}

/// The color that a person sees at `p`, or nothing.
fn color_at(shapes: &[Shape], painted: &[Painted], p: Pt2) -> Option<[u8; 3]> {
    let (mut seen, mut left) = ([0.0; 3], 1.0);
    let mut covered = false;
    for shape in shapes.iter().rev().filter(|shape| shape.covers(p)) {
        covered = true;
        let [r, g, b, a] = painted[shape.number].color;
        for (seen, part) in seen.iter_mut().zip([r, g, b]) {
            *seen += left * a * part;
        }
        left *= 1.0 - a;
        if left < 1e-3 {
            break;
        }
    }
    covered.then(|| seen.map(|part| ((part + left) * 255.0).round() as u8))
}

type Side = (usize, usize);
type Plan = (Vec<Pt2>, Vec<Side>);

/// The corners and the sides of a drawing in which two sides meet only at a corner, or why they are too many.
fn cut(outlines: &[(Pt2, Pt2)], weld: f64) -> Result<Plan, &'static str> {
    let mut corners = Corners { points: Vec::new(), cells: FastMap::default(), weld };
    let mut sides: Vec<(usize, usize)> = outlines.iter().map(|&(a, b)| (corners.at(a), corners.at(b))).collect();
    // A side that moves to a corner beside it can cross another one, so look again until none does.
    for _ in 0..12 {
        for side in &mut sides {
            *side = (side.0.min(side.1), side.0.max(side.1));
        }
        sides.retain(|(a, b)| a != b);
        sides.sort_shared();
        sides.dedup();
        let cuts = corners.cuts(&sides)?;
        if cuts.is_empty() {
            break;
        }
        let mut next = Vec::with_capacity(sides.len() + cuts.len());
        let mut cuts = cuts.into_iter().peekable();
        for (i, &(a, b)) in sides.iter().enumerate() {
            let mut from = a;
            while let Some((_, _, corner)) = cuts.next_if(|cut| cut.0 == i) {
                next.push((from, corner));
                from = corner;
            }
            next.push((from, b));
        }
        if next.len() > MAX_CUT_SIDES {
            return Err(TOO_MANY_CROSSINGS);
        }
        sides = next;
    }
    Ok((corners.points, sides))
}

struct Corners {
    points: Vec<Pt2>,
    cells: FastMap<(i64, i64), usize>,
    weld: f64,
}

impl Corners {
    /// The corner at `p`, which is an old one when there is one this close.
    fn at(&mut self, p: Pt2) -> usize {
        let cell = ((p.0 / self.weld).round() as i64, (p.1 / self.weld).round() as i64);
        for x in -1..=1 {
            for y in -1..=1 {
                if let Some(&corner) = self.cells.get(&(cell.0 + x, cell.1 + y)) {
                    return corner;
                }
            }
        }
        self.points.push(p);
        self.cells.insert(cell, self.points.len() - 1);
        self.points.len() - 1
    }

    /// Where each side has to be cut: the side, how far along it, and the corner. In this order.
    fn cuts(&mut self, sides: &[(usize, usize)]) -> Result<Vec<(usize, f64, usize)>, &'static str> {
        let mut order: Vec<(f64, f64, usize)> = sides
            .iter()
            .enumerate()
            .map(|(i, &(a, b))| (self.points[a].0.min(self.points[b].0) - self.weld, self.points[a].0.max(self.points[b].0) + self.weld, i))
            .collect();
        order.sort_shared_by(|a, b| a.0.total_cmp(&b.0).then(a.2.cmp(&b.2)));
        if pairs_in(order.iter().map(|&(left, right, _)| (left, right))) > MAX_PAIRS {
            return Err(TOO_MANY_PAIRS);
        }
        let mut cuts = Vec::new();
        for (n, &(_, right, i)) in order.iter().enumerate() {
            // A closed outline has a side for each corner.
            if self.points.len() > MAX_CUT_SIDES || cuts.len() > MAX_CUTS {
                return Err(TOO_MANY_CROSSINGS);
            }
            let (a, b) = sides[i];
            let (pa, pb) = (self.points[a], self.points[b]);
            let (bottom, top) = (pa.1.min(pb.1) - self.weld, pa.1.max(pb.1) + self.weld);
            for &(_, _, j) in order[n + 1..].iter().take_while(|other| other.0 <= right) {
                let (c, d) = sides[j];
                let (pc, pd) = (self.points[c], self.points[d]);
                if pc.1.max(pd.1) < bottom || pc.1.min(pd.1) > top {
                    continue;
                }
                let before = cuts.len();
                for (corner, side, from, to) in [(c, i, a, b), (d, i, a, b), (a, j, c, d), (b, j, c, d)] {
                    if corner == from || corner == to {
                        continue;
                    }
                    if let Some(along) = project_pt_on_seg_param(self.points[corner], self.points[from], self.points[to], self.weld) {
                        cuts.push((side, along, corner));
                    }
                }
                if cuts.len() > before || a == c || a == d || b == c || b == d {
                    continue;
                }
                if let Some((t, u)) = seg_intersection_params(pa, pb, pc, pd) {
                    let corner = self.at((pa.0 + (pb.0 - pa.0) * t, pa.1 + (pb.1 - pa.1) * t));
                    cuts.extend([(i, t, corner), (j, u, corner)].into_iter().filter(|&(side, _, corner)| corner != sides[side].0 && corner != sides[side].1));
                }
            }
        }
        cuts.sort_shared_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)).then(a.2.cmp(&b.2)));
        cuts.dedup_by_key(|cut| (cut.0, cut.2));
        Ok(cuts)
    }
}

/// The triangles of the drawing, each with its color.
struct Pieces {
    points: Vec<Pt2>,
    triangles: Vec<([usize; 3], [u8; 3])>,
}

impl Pieces {
    /// `None` is when a crossing is too flat to tell its sides apart.
    fn new(plan: Plan, low: Pt2, long: f64, shapes: &[Shape], paint: &dyn Fn(&[Shape], &[Spot]) -> Colors) -> Result<Option<Self>, &'static str> {
        let (points, sides) = plan;
        let Some(mut regions) = triangulate(&points, &sides, low, long) else { return Ok(None) };
        let mut spots: Vec<Spot> = (0..regions.count).map(|_| Spot { area: 0.0, middle: (0.0, 0.0) }).collect();
        let mut largest = vec![0.0; regions.count];
        for (corners, region) in &regions.triangles {
            let [a, b, c] = corners.map(|corner| points[corner]);
            let area = (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0);
            spots[*region].area += area / 2.0;
            // The middle of the largest triangle is the point farthest from the outlines.
            if area > largest[*region] {
                largest[*region] = area;
                spots[*region].middle = ((a.0 + b.0 + c.0) / 3.0, (a.1 + b.1 + c.1) / 3.0);
            }
        }
        let mut colors = paint(shapes, &spots)?;
        // An outline that another shape hides leaves no corner behind.
        let (sides, left_of) = simplify(&points, &regions, &colors, long);
        if let Some(simple) = triangulate(&points, &sides, low, long) {
            // A side knows its colors, and the middle of a region can now be on an outline that is gone.
            colors = vec![None; simple.count];
            for (corners, region) in &simple.triangles {
                for k in 0..3 {
                    if let Some(color) = left_of.get(&(corners[k], corners[(k + 1) % 3])) {
                        colors[*region] = Some(*color);
                    }
                }
            }
            regions = simple;
        }
        let triangles = regions.triangles.into_iter().filter_map(|(corners, region)| Some((corners, colors[region]?))).collect();
        Ok(Some(Self { points, triangles }))
    }

    /// Three times the triangle at the left of each side, and which of its sides it is.
    fn across(&self) -> FastMap<Side, usize> {
        let mut across: FastMap<Side, usize> = FastMap::default();
        for (t, (corners, _)) in self.triangles.iter().enumerate() {
            for k in 0..3 {
                across.insert((corners[k], corners[(k + 1) % 3]), t * 3 + k);
            }
        }
        across
    }

    /// Where the triangles end, whatever their colors, with them at the left.
    fn outlines(&self) -> Vec<Vec<Pt2>> {
        let across = self.across();
        let side = |at: usize| (self.triangles[at / 3].0[at % 3], self.triangles[at / 3].0[(at + 1) % 3]);
        let behind = |at: usize| across.get(&(side(at).1, side(at).0)).copied();
        // The next side around the same triangle.
        let next = |at: usize| at - at % 3 + (at + 1) % 3;
        let mut is_done = vec![false; self.triangles.len() * 3];
        let mut outlines = Vec::new();
        for start in 0..is_done.len() {
            if is_done[start] || behind(start).is_some() {
                continue;
            }
            let mut at = start;
            let mut outline = Vec::new();
            while !is_done[at] {
                is_done[at] = true;
                outline.push(self.points[side(at).0]);
                // Around the corner at the end of this side, up to the next side with nothing behind it.
                at = next(at);
                while let Some(other) = behind(at) {
                    at = next(other);
                }
            }
            outlines.push(outline);
        }
        outlines
    }

    fn extrude(self, z0: f64, z1: f64) -> Option<PolyMesh> {
        let across = self.across();
        // Triangles that go around a point side by side share it. Two groups that only touch there do not.
        let mut same: Vec<usize> = (0..self.triangles.len() * 3).collect();
        fn root(same: &mut [usize], mut i: usize) -> usize {
            while same[i] != i {
                same[i] = same[same[i]];
                i = same[i];
            }
            i
        }
        let mut walls = Vec::new();
        for (t, (corners, _)) in self.triangles.iter().enumerate() {
            for k in 0..3 {
                let (a, b) = (corners[k], corners[(k + 1) % 3]);
                let Some(other) = across.get(&(b, a)).map(|at| at / 3) else {
                    walls.push((t, k));
                    continue;
                };
                for (corner, at) in [(a, k), (b, (k + 1) % 3)] {
                    let there = self.triangles[other].0.iter().position(|&c| c == corner)?;
                    let (one, two) = (root(&mut same, t * 3 + at), root(&mut same, other * 3 + there));
                    same[one.max(two)] = one.min(two);
                }
            }
        }
        let mut mesh = PolyMesh::new();
        let mut placed: Vec<Option<usize>> = vec![None; same.len()];
        let mut materials: FastMap<[u8; 3], u16> = FastMap::default();
        let mut faces = Vec::with_capacity(self.triangles.len());
        for (t, (corners, color)) in self.triangles.iter().enumerate() {
            let mut low = [0; 3];
            for k in 0..3 {
                let at = root(&mut same, t * 3 + k);
                low[k] = *placed[at].get_or_insert_with(|| {
                    let (x, y) = self.points[corners[k]];
                    mesh.add_vert(Vec3::new(x, y, z1));
                    mesh.add_vert(Vec3::new(x, y, z0)) - 1
                });
            }
            let mat = *materials.entry(*color).or_insert_with(|| {
                let [r, g, b] = *color;
                mesh.materials.push(Material {
                    name: format!("color_{r:02x}{g:02x}{b:02x}"),
                    color: [r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0, 1.0],
                    ..Material::default()
                });
                (mesh.materials.len() - 1).min(usize::from(u16::MAX)) as u16
            });
            faces.push((low, mat));
        }
        for &([a, b, c], mat) in &faces {
            let top = mesh.add_face([a, b, c].as_slice(), 0, Some("top"));
            let bottom = mesh.add_face([c + 1, b + 1, a + 1].as_slice(), 0, Some("bottom"));
            mesh.faces[top].mat_id = mat;
            mesh.faces[bottom].mat_id = mat;
        }
        for (t, k) in walls {
            let (corners, mat) = faces[t];
            let (a, b) = (corners[k], corners[(k + 1) % 3]);
            let side = mesh.add_face([a, a + 1, b + 1, b].as_slice(), 0, Some("side"));
            mesh.faces[side].mat_id = mat;
        }
        (!mesh.faces.is_empty()).then_some(mesh)
    }
}

/// Counter-clockwise triangles, each with the number of its region.
struct Regions {
    triangles: Vec<([usize; 3], usize)>,
    count: usize,
}

/// Every side is a side of the triangles, and parts two regions.
fn triangulate(points: &[Pt2], sides: &[(usize, usize)], low: Pt2, long: f64) -> Option<Regions> {
    let mut scratch = CdtScratch::with_capacity(points.len() + 3, points.len() * 2 + 8);
    // Around the drawing, which goes from 0 to 1 here.
    if !scratch.cdt.reset([[-4.0, -4.0], [9.0, -4.0], [-4.0, 9.0]], 1e-13) {
        return None;
    }
    let mut at = vec![u32::MAX; points.len()];
    // The first three are the corners around the drawing.
    let mut from = vec![usize::MAX; 3];
    for &corner in sides.iter().flat_map(|(a, b)| [a, b]) {
        if at[corner] == u32::MAX {
            at[corner] = scratch.cdt.insert([(points[corner].0 - low.0) / long, (points[corner].1 - low.1) / long])?;
            from.resize(scratch.cdt.p.len(), corner);
        }
    }
    for &(a, b) in sides {
        scratch.constrain_apart(at[a], at[b])?;
    }
    let count = scratch.compute_regions();
    let triangles = scratch.cdt.t.iter().zip(&scratch.label).filter(|(corners, _)| corners.iter().all(|&v| v > 2));
    Some(Regions { triangles: triangles.map(|(corners, &region)| (corners.map(|v| from[v as usize]), region as usize)).collect(), count })
}

/// The sides between two colors, without the corners that a straight one does not need, and the
/// color at the left of each side that has one there.
fn simplify(points: &[Pt2], regions: &Regions, colors: &[Option<[u8; 3]>], long: f64) -> (Vec<Side>, FastMap<Side, [u8; 3]>) {
    let mut left_of: FastMap<Side, [u8; 3]> = FastMap::default();
    let around = |corners: &[usize; 3]| [0, 1, 2].map(|k| (corners[k], corners[(k + 1) % 3]));
    for (corners, region) in &regions.triangles {
        if let Some(color) = colors[*region] {
            left_of.extend(around(corners).map(|side| (side, color)));
        }
    }
    let mut beside: Vec<Vec<usize>> = vec![Vec::new(); points.len()];
    for (a, b) in regions.triangles.iter().flat_map(|(corners, _)| around(corners)) {
        let (color, other) = (left_of.get(&(a, b)), left_of.get(&(b, a)));
        // Each side once, from the triangle with a color when only one has it.
        if color != other && color.is_some() && (other.is_none() || a < b) {
            beside[a].push(b);
            beside[b].push(a);
        }
    }
    for corner in 0..points.len() {
        let [a, b] = beside[corner][..] else { continue };
        let (pa, pb, p) = (points[a], points[b], points[corner]);
        let (dx, dy) = (pb.0 - pa.0, pb.1 - pa.1);
        let off = (dx * (p.1 - pa.1) - dy * (p.0 - pa.0)).abs();
        let is_between = (p.0 - pa.0) * (pb.0 - p.0) + (p.1 - pa.1) * (pb.1 - p.1) > 0.0;
        if a != b && is_between && off <= long * 1e-9 * dx.hypot(dy) && !beside[a].contains(&b) {
            beside[corner].clear();
            for (end, to) in [(a, b), (b, a)] {
                match left_of.get(&(end, corner)).copied() {
                    Some(color) => left_of.insert((end, to), color),
                    None => left_of.remove(&(end, to)),
                };
                for next in beside[end].iter_mut().filter(|next| **next == corner) {
                    *next = to;
                }
            }
        }
    }
    let sides: Vec<Side> = beside.iter().enumerate().flat_map(|(a, next)| next.iter().filter(move |b| a < **b).map(move |&b| (a, b))).collect();
    let both = sides.iter().flat_map(|&(a, b)| [(a, b), (b, a)]);
    let left_of = both.filter_map(|side| Some((side, *left_of.get(&side)?))).collect();
    (sides, left_of)
}
