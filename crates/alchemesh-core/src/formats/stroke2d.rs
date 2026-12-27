//! The outline of a line with a width, as closed contours.

use std::f64::consts::PI;

type Point = (f64, f64);

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Cap {
    Butt,
    Round,
    Square,
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Join {
    Miter,
    Round,
    Bevel,
}

#[derive(Clone, Copy)]
pub(super) struct Pen {
    pub width: f64,
    pub cap: Cap,
    pub join: Join,
}

/// One step of a round corner, in radians.
const ROUND_STEP: f64 = PI / 12.0;
/// SVG cuts a miter that is longer than this many widths.
const MITER_LIMIT: f64 = 4.0;

/// The contours of the line, for `cover_2d`. They can cross themselves and each other.
pub(super) fn outline(line: &[Point], closed: bool, pen: Pen) -> Vec<Vec<Point>> {
    let mut line = line.to_vec();
    line.dedup_by(|a, b| (a.0 - b.0).hypot(a.1 - b.1) < pen.width * 1e-6);
    let closed = closed && line.len() > 2;
    if closed && line.first().zip(line.last()).is_some_and(|(a, b)| (a.0 - b.0).hypot(a.1 - b.1) < pen.width * 1e-6) {
        line.pop();
    }
    let half = pen.width / 2.0;
    let Some(&start) = line.first() else { return Vec::new() };
    if line.len() == 1 {
        // A line without a length is a dot, when its ends are more than a cut.
        return match pen.cap {
            Cap::Butt => Vec::new(),
            Cap::Round => vec![(0..24).map(|k| turned(start, (half, 0.0), k as f64 * ROUND_STEP)).collect()],
            Cap::Square => vec![[(-half, -half), (half, -half), (half, half), (-half, half)].map(|by| add(start, by)).to_vec()],
        };
    }
    let mut back = line.clone();
    back.reverse();
    if closed {
        return [line, back].iter().map(|line| side(line, true, half, pen)).collect();
    }
    let mut whole = side(&line, false, half, pen);
    whole.extend(side(&back, false, half, pen));
    vec![whole]
}

/// What lies at the right of the line, with the end of an open one.
fn side(line: &[Point], closed: bool, half: f64, pen: Pen) -> Vec<Point> {
    let n = line.len();
    let mut out = Vec::new();
    // The direction and the length of the step that starts at each point.
    let step = |i: usize| {
        let (a, b) = (line[i % n], line[(i + 1) % n]);
        let long = (b.0 - a.0).hypot(b.1 - a.1);
        ((b.0 - a.0) / long, (b.1 - a.1) / long, long)
    };
    let right = |(x, y, _): (f64, f64, f64)| (y * half, -x * half);
    if !closed {
        out.push(add(line[0], right(step(0))));
    }
    for i in if closed { 0..n } else { 1..n - 1 } {
        let (before, after) = (step((i + n - 1) % n), step(i));
        let at = line[i];
        let sin = before.0 * after.1 - before.1 * after.0;
        let cos = before.0 * after.0 + before.1 * after.1;
        let tan = sin.abs() / (1.0 + cos).max(1e-12);
        let (from, to) = (right(before), right(after));
        let corner = (at.0 + (from.0 + to.0) / (1.0 + cos).max(1e-12), at.1 + (from.1 + to.1) / (1.0 + cos).max(1e-12));
        // A line that goes back on itself has its end on both sides.
        let is_outside = sin > 0.0 || (cos < 0.0 && sin > -1e-9);
        if tan * half < 1e-9 * half.max(1.0) && cos > 0.0 {
            out.push(add(at, to));
        } else if !is_outside {
            if tan * half <= before.2.min(after.2) / 2.0 {
                out.push(corner);
            } else {
                // Through the point itself, so that what the pen covers twice still counts as covered.
                out.extend([add(at, from), at, add(at, to)]);
            }
        } else if sin.abs().atan2(cos) < ROUND_STEP * 1.01 || (pen.join == Join::Miter && 2.0 / (1.0 + cos).max(1e-12) <= MITER_LIMIT * MITER_LIMIT) {
            out.push(corner);
        } else {
            let turn = if pen.join == Join::Round { sin.abs().atan2(cos) } else { 0.0 };
            arc(&mut out, at, from, turn);
            out.push(add(at, to));
        }
    }
    if !closed {
        let last = step(n - 2);
        let (end, by) = (line[n - 1], right(last));
        match pen.cap {
            Cap::Butt => out.push(add(end, by)),
            Cap::Round => arc(&mut out, end, by, PI),
            Cap::Square => {
                let on = (last.0 * half, last.1 * half);
                out.extend([add(add(end, by), on), add(add(end, (-by.0, -by.1)), on)]);
            }
        }
    }
    out
}

/// From `at + from`, without the point where it ends.
fn arc(out: &mut Vec<Point>, at: Point, from: Point, turn: f64) {
    let steps = (turn / ROUND_STEP).ceil().max(1.0);
    out.extend((0..steps as usize).map(|k| turned(at, from, turn * k as f64 / steps)));
}

fn turned(at: Point, by: Point, angle: f64) -> Point {
    let (sin, cos) = angle.sin_cos();
    (at.0 + by.0 * cos - by.1 * sin, at.1 + by.0 * sin + by.1 * cos)
}

fn add(a: Point, b: Point) -> Point {
    (a.0 + b.0, a.1 + b.1)
}
