//! The ground under a person who walks, and where a foot can stand on it.
//!
//! It comes as strips of heights, one along each walk. A walk looks for its footprints there: each one flat on
//! the ground, no step too high, and all of them as long as the steps of this person where the ground lets them.

use alchemesh_geometry::math::Vec3;

use crate::bend::{between, turn, Turn};
use crate::number;

/// Heights in rows: `origin + step*i + row*j`, in metres and from the person.
struct Strip {
    origin: Vec3,
    step: Vec3,
    row: Vec3,
    columns: usize,
    heights: Vec<f64>,
}

pub struct Ground(Vec<Strip>);

/// Where nothing is
pub(crate) const NOTHING: f64 = f64::NEG_INFINITY;

/// How a foot stands.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Stand {
    /// The height of the sole under the ankle, and [`NOTHING`] beside the ground
    pub height: f64,
    /// From level to the way that the ground leans
    pub lie: Turn,
    /// 0 for a foot that lies on the ground all along, and infinite where nobody can stand
    pub bad: f64,
}

/// The steepest ground for a foot, as metres up for each metre ahead: 35 degrees
const STEEPEST: f64 = 0.7;
/// How far the ground can be from flat under a foot, in metres
const UNEVEN: f64 = 0.03;
/// A sole gives way by this much, in metres
const SOFT: f64 = 0.003;
/// The room that a heel and the toes should have before higher ground, in metres, and how bad it is without it
const ROOM: f64 = 0.025;
const CLOSE: f64 = 0.4;
/// The points of a sole: so many across and along
const POINTS: [usize; 2] = [3, 8];

impl Strip {
    fn height(&self, p: Vec3) -> Option<f64> {
        let way = p - self.origin;
        let [i, j] = [self.step, self.row].map(|side| (way.x * side.x + way.y * side.y) / (side.x * side.x + side.y * side.y));
        let rows = self.heights.len() / self.columns;
        if !(0.0..=(self.columns - 1) as f64).contains(&i) || !(0.0..=(rows - 1) as f64).contains(&j) {
            return None;
        }
        let mut height = 0.0;
        for (column, a) in [(i as usize, 1.0 - i.fract()), (i as usize + 1, i.fract())] {
            for (row, b) in [(j as usize, 1.0 - j.fract()), (j as usize + 1, j.fract())] {
                if a * b > 1e-9 {
                    height += a * b * self.heights[row * self.columns + column];
                }
            }
        }
        Some(height)
    }
}

impl Ground {
    /// Strips with `/` between them. Each has the first point, the way to the next one in its row and to the
    /// next row, in metres, how many a row has, and then the heights in millimetres, each from the one before
    /// it. `-` is a point where nothing is.
    pub fn read(text: &str) -> Option<Self> {
        let mut strips = Vec::new();
        for text in text.split('/') {
            let (mut numbers, mut last) = (Vec::new(), 0.0);
            for word in text.split(' ') {
                numbers.push(if word == "-" {
                    NOTHING
                } else if numbers.len() < 7 {
                    number::read(word)?
                } else {
                    last += number::read(word)?;
                    last / 1000.0
                });
            }
            let (&[a, b, c, d, e, f, columns], heights) = numbers.split_first_chunk()?;
            let columns = columns as usize;
            if columns < 2 || heights.len() < 2 * columns || heights.len() % columns > 0 {
                return None;
            }
            strips.push(Strip { origin: Vec3::new(a, b, 0.0), step: Vec3::new(c, d, 0.0), row: Vec3::new(e, f, 0.0), columns, heights: heights.to_vec() });
        }
        Some(Self(strips))
    }

    pub(crate) fn height(&self, p: Vec3) -> f64 {
        self.0.iter().find_map(|strip| strip.height(p)).unwrap_or(NOTHING)
    }

    /// How a foot stands with its ankle over a point. `sole` has two corners of it, from the ankle.
    #[inline(never)]
    pub(crate) fn stand(&self, at: Vec3, level: Turn, sole: [Vec3; 2]) -> Stand {
        let [low, high] = sole;
        let (middle, half) = ((low + high) * 0.5, (high - low) * 0.5);
        let ahead = turn(level, Vec3::Y);
        let aside = turn(level, Vec3::X);
        let mut points = [(0.0, 0.0, 0.0); POINTS[0] * POINTS[1]];
        for (nth, point) in points.iter_mut().enumerate() {
            let part = |at: usize, count: usize| (2 * at) as f64 / (count - 1) as f64 - 1.0;
            let (u, v) = (part(nth % POINTS[0], POINTS[0]), part(nth / POINTS[0], POINTS[1]));
            // The heel and the toes are round.
            let wide = if v.abs() == 1.0 { 0.4 } else { 1.0 };
            *point = (u * wide, v, self.height(at + aside * (middle.x + u * wide * half.x) + ahead * (middle.y + v * half.y)));
        }
        // No room for the heel or the toes beside a wall or the edge of a step.
        let close = [-1.0, 1.0].iter().filter(|end| {
            let there = |v: f64| self.height(at + aside * middle.x + ahead * (middle.y + *end * (half.y + v)));
            there(ROOM) > there(0.0) + UNEVEN
        });
        let close = CLOSE * close.count() as f64;
        let count = points.len() as f64;
        let mean = |of: &dyn Fn(f64, f64, f64) -> f64| points.iter().map(|&(u, v, height)| of(u, v, height)).sum::<f64>() / count;
        // The plane that is nearest to all of them.
        let (at_middle, across, along) = (mean(&|_, _, height| height), mean(&|u, _, height| u * height) / mean(&|u, _, _| u * u), mean(&|_, v, height| v * height) / mean(&|_, v, _| v * v));
        let over = points.iter().map(|&(u, v, height)| height - at_middle - u * across - v * along);
        let (least, most) = over.fold((0.0_f64, 0.0_f64), |(least, most), over| (least.min(over), most.max(over)));
        let slope = [across / half.x, along / half.y];
        let steep = (slope[0] * slope[0] + slope[1] * slope[1]).sqrt();
        let uneven = most - least;
        let leans = if steep < STEEPEST && uneven < UNEVEN { (uneven / UNEVEN).powi(2) + close } else { f64::INFINITY };
        // Level on the highest of them, with a part of the sole over an edge.
        let top = points.iter().map(|point| point.2).fold(NOTHING, f64::max);
        let hangs = points.iter().filter(|point| point.2 < top - SOFT).count() as f64 / count;
        let level_bad = if hangs <= 0.4 { 4.0 * hangs * hangs + close } else { f64::INFINITY };
        if level_bad < leans {
            return Stand { height: top, lie: [0.0, 0.0, 0.0, 1.0], bad: level_bad };
        }
        if leans.is_infinite() {
            return Stand { height: top, lie: [0.0, 0.0, 0.0, 1.0], bad: f64::INFINITY };
        }
        let height = at_middle - middle.x * slope[0] - middle.y * slope[1] + (most - SOFT).max(0.0);
        let normal = (Vec3::Z - aside * slope[0] - ahead * slope[1]).normalized();
        Stand { height, lie: between(Vec3::Z, normal), bad: leans }
    }
}

/// How far apart the places are that a walk tries for a foot, in metres
const TRIED: f64 = 0.025;

/// What a walk has to know about the person, in metres.
pub(crate) struct Stride {
    /// A step on a floor
    pub long: f64,
    /// The highest step up or down
    pub high: f64,
}

/// Where the feet stand along a walk of so many metres, as a part of it for each step. `stand` says how a foot
/// is at a part of the walk, and `top` how high the ground is under the person there. The first foot is `foot`.
///
/// # Errors
/// How many metres they get, and how much the ground goes up or down after that.
pub(crate) fn stops(far: f64, foot: usize, stride: &Stride, stand: &dyn Fn(usize, f64) -> Stand, top: &dyn Fn(f64) -> f64) -> Result<Vec<f64>, (f64, f64)> {
    let count = (far / TRIED).ceil() as usize;
    let part = |at: usize| at as f64 / count as f64;
    let stands: Vec<[Stand; 2]> = (0..=count).map(|at| [stand(0, part(at)), stand(1, part(at))]).collect();
    let tops: Vec<f64> = (0..=count).map(|at| top(part(at))).collect();
    // The cost of the best way to a foot on each place, and the place of the other foot before it.
    let mut best = vec![[(f64::INFINITY, 0); 2]; count + 1];
    best[0][1 - foot].0 = 0.0;
    let most = (1.2 * stride.long / far * count as f64) as usize;
    for at in 1..=count {
        for foot in [0, 1] {
            let Stand { height, bad, .. } = stands[at][foot];
            let mut between = NOTHING;
            for from in (at.saturating_sub(most)..at).rev() {
                between = between.max(tops[from]);
                let before = stands[from][1 - foot].height;
                let up = (height - before) / stride.high;
                if up.abs() > 1.0 || between > height.max(before) + stride.high {
                    continue;
                }
                let long = (at - from) as f64 / count as f64 * far / stride.long - 1.0;
                let cost = best[from][1 - foot].0 + long * long + 0.3 * up * up + bad;
                if cost < best[at][foot].0 {
                    best[at][foot] = (cost, from);
                }
            }
        }
    }
    let last = if best[count][0].0 < best[count][1].0 { 0 } else { 1 };
    if best[count][last].0.is_infinite() {
        let reached = best.iter().rposition(|costs| costs.iter().any(|(cost, _)| cost.is_finite())).unwrap_or(0);
        let ahead = tops[reached + 1..].iter().take(most).copied().fold([f64::INFINITY, NOTHING], |[low, high], top| [low.min(top), high.max(top)]);
        let [down, up] = ahead.map(|height| height - tops[reached]);
        return Err((part(reached) * far, if up > -down { up } else { down }));
    }
    let (mut at, mut foot, mut stops) = (count, last, Vec::new());
    while at > 0 {
        stops.push(part(at));
        (at, foot) = (best[at][foot].1, 1 - foot);
    }
    stops.reverse();
    Ok(stops)
}
