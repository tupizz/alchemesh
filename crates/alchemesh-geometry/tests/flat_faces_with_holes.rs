//! The bridge from a hole to its outline must be the one that looking at every vertex gives, and the
//! next corner to cut the one that looking at every corner gives: another choice would give another
//! mesh for the same script.

use alchemesh_geometry::polygon2d::{
    choose_hole_bridge, cross2d, ear_clip_2d, poly_area_2d, pt_in_poly_2d, segs_properly_intersect,
    triangulate_polygon_with_holes_2d, HoleLoop2d,
};

type Point = (f64, f64);

/// Look at every vertex, and keep the first one with the smallest score among those that are free.
fn bridge_by_looking_at_all(
    stitched: &[Point],
    hole: &[Point],
    start: usize,
    pending: &[&[Point]],
    outer: &[Point],
    holes: &[&[Point]],
) -> usize {
    let from = hole[start];
    for strict in [true, false] {
        let mut best: Option<(usize, f64)> = None;
        for (at, &to) in stitched.iter().enumerate() {
            if crosses(from, to, stitched, at) || crosses(from, to, hole, start) {
                continue;
            }
            if strict && !stays_inside(stitched, at, hole, start, pending, outer, holes) {
                continue;
            }
            let (dx, dy) = (to.0 - from.0, to.1 - from.1);
            let penalty = if dx < -1e-9 { 10.0 } else { 1.0 };
            let score = (dx * dx + dy * dy) * penalty;
            if best.is_none_or(|(_, least)| score < least) {
                best = Some((at, score));
            }
        }
        if let Some((at, _)) = best {
            return at;
        }
    }
    0
}

/// Whether `from`-`to` crosses an edge of `line` that does not end at its vertex `end`.
fn crosses(from: Point, to: Point, line: &[Point], end: usize) -> bool {
    (0..line.len()).any(|i| {
        let j = (i + 1) % line.len();
        i != end && j != end && segs_properly_intersect(from, to, line[i], line[j])
    })
}

fn stays_inside(
    stitched: &[Point],
    at: usize,
    hole: &[Point],
    start: usize,
    pending: &[&[Point]],
    outer: &[Point],
    holes: &[&[Point]],
) -> bool {
    let (from, to) = (hole[start], stitched[at]);
    let enters = |line: &[Point], i: usize, other: Point| {
        let (prev, here, next) = (line[(i + line.len() - 1) % line.len()], line[i], line[(i + 1) % line.len()]);
        let (left, right) = (cross2d(here, next, other) > 0.0, cross2d(prev, here, other) > 0.0);
        if cross2d(prev, here, next) > 0.0 { left && right } else { left || right }
    };
    if !enters(stitched, at, from) || !enters(hole, start, to) {
        return false;
    }
    let same = |a: Point, b: Point| (a.0 - b.0).abs() < 1e-10 && (a.1 - b.1).abs() < 1e-10;
    let touches = |line: &[Point]| {
        (0..line.len()).any(|i| {
            let p = line[i];
            segs_properly_intersect(from, to, p, line[(i + 1) % line.len()])
                || (!same(p, from) && !same(p, to) && on_open_segment(p, from, to))
        })
    };
    if touches(stitched) || touches(hole) || pending.iter().any(|line| touches(line)) {
        return false;
    }
    let middle = ((from.0 + to.0) * 0.5, (from.1 + to.1) * 0.5);
    pt_in_poly_2d(middle, outer) && !holes.iter().any(|line| pt_in_poly_2d(middle, line))
}

fn on_open_segment(p: Point, a: Point, b: Point) -> bool {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let squared = dx * dx + dy * dy;
    if squared <= 1e-24 {
        return false;
    }
    let length = squared.sqrt();
    let tol = 1e-9 * length.max(1.0);
    let t = ((p.0 - a.0) * dx + (p.1 - a.1) * dy) / squared;
    cross2d(a, b, p).abs() / length <= tol && t > tol / length && t < 1.0 - tol / length
}

/// Join the holes to `outer` from right to left, and check each bridge. Gives the joined outline,
/// where a vertex has its place in `outer` followed by the holes.
fn join(name: &str, outer: &[Point], holes: &[Vec<Point>]) -> (Vec<Point>, Vec<usize>) {
    let all: Vec<&[Point]> = holes.iter().map(Vec::as_slice).collect();
    let mut order: Vec<(usize, usize)> = holes
        .iter()
        .enumerate()
        .map(|(h, line)| (h, (0..line.len()).max_by(|&a, &b| line[a].0.total_cmp(&line[b].0)).expect("a hole")))
        .collect();
    order.sort_by(|a, b| holes[b.0][b.1].0.total_cmp(&holes[a.0][a.1].0));
    let (mut points, mut ids) = (outer.to_vec(), (0..outer.len()).collect::<Vec<_>>());
    for (i, &(h, start)) in order.iter().enumerate() {
        let pending: Vec<&[Point]> = order[i + 1..].iter().map(|&(h, _)| all[h]).collect();
        let hole = all[h];
        let at = choose_hole_bridge(&points, hole, start, &pending, outer, &all);
        let expected = bridge_by_looking_at_all(&points, hole, start, &pending, outer, &all);
        assert_eq!(at, expected, "{name}: hole {h}");
        let first = outer.len() + holes[..h].iter().map(Vec::len).sum::<usize>();
        let around = (0..=hole.len()).map(|k| (start + k) % hole.len());
        let mut joined = points[..=at].to_vec();
        joined.extend(around.clone().map(|k| hole[k]));
        joined.extend(&points[at..]);
        let mut joined_ids = ids[..=at].to_vec();
        joined_ids.extend(around.map(|k| first + k));
        joined_ids.extend(&ids[at..]);
        (points, ids) = (joined, joined_ids);
    }
    (points, ids)
}

/// Cut the first corner without another vertex in it, until three are left. When there is none, cut
/// the corner with the largest area.
fn triangles_by_looking_at_all(outline: &[Point], ids: &[usize]) -> Vec<[usize; 3]> {
    let mut left: Vec<usize> = (0..outline.len()).collect();
    let mut triangles = Vec::new();
    while left.len() >= 3 {
        let corner = |i: usize| [left[(i + left.len() - 1) % left.len()], left[i], left[(i + 1) % left.len()]];
        let area = |i: usize| {
            let [a, b, c] = corner(i).map(|v| outline[v]);
            cross2d(a, b, c)
        };
        let is_free = |&i: &usize| {
            let [a, b, c] = corner(i).map(|v| outline[v]);
            let same = |p: Point, q: Point| (p.0 - q.0).abs() < 1e-10 && (p.1 - q.1).abs() < 1e-10;
            let holds = |&v: &usize| {
                let p = outline[v];
                !corner(i).contains(&v)
                    && ![a, b, c].iter().any(|&q| same(p, q))
                    && [(a, b), (b, c), (c, a)].iter().all(|&(from, to)| cross2d(from, to, p) >= -1e-11)
            };
            let turns_right = area(i) <= 1e-11;
            !turns_right && !left.iter().any(holds)
        };
        let next = if left.len() == 3 {
            // The last three keep their order in the outline.
            1
        } else {
            (0..left.len()).find(is_free).unwrap_or_else(|| {
                let mut largest = (0, -1e30);
                for i in 0..left.len() {
                    if area(i) > largest.1 {
                        largest = (i, area(i));
                    }
                }
                largest.0
            })
        };
        let [a, b, c] = corner(next).map(|v| ids[v]);
        if a != b && b != c && c != a {
            triangles.push([a, b, c]);
        }
        left.remove(next);
    }
    triangles
}

struct Random(u64);

impl Random {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() * n as f64) as usize
    }
}

/// A round hole, which turns right.
fn round(center: Point, radius: f64, sides: usize, turn: f64) -> Vec<Point> {
    (0..sides)
        .map(|i| turn - std::f64::consts::TAU * i as f64 / sides as f64)
        .map(|a| (center.0 + radius * a.cos(), center.1 + radius * a.sin()))
        .collect()
}

fn rectangle(x: f64, y: f64) -> Vec<Point> {
    vec![(-x, -y), (x, -y), (x, y), (-x, y)]
}

/// Faces of parts, and faces that no part should have.
fn faces() -> Vec<(String, Vec<Point>, Vec<Vec<Point>>)> {
    let row = |n: usize, step: f64| (0..n).map(move |i| (i as f64 - (n - 1) as f64 / 2.0) * step);
    let grid = |nx, ny, sides, turn| -> Vec<Vec<Point>> {
        row(ny, 8.0).flat_map(|y| row(nx, 12.0).map(move |x| round((x, y), 3.4, sides, turn))).collect()
    };
    let mut faces = vec![
        ("holes in lines".to_string(), rectangle(30.0, 20.0), grid(4, 4, 12, 0.0)),
        ("one line of holes".to_string(), rectangle(60.0, 8.0), grid(9, 1, 16, 0.0)),
        // Corners up and down from the middle are at the same distance from the hole.
        ("a square hole in the middle".to_string(), rectangle(10.0, 10.0), vec![round((0.0, 0.0), 3.0, 4, 0.0)]),
        (
            "holes at the same distance from the middle one".to_string(),
            rectangle(20.0, 20.0),
            [(0.0, 0.0), (10.0, 0.0), (0.0, 10.0), (-10.0, 0.0), (0.0, -10.0)].map(|c| round(c, 2.0, 8, 0.0)).to_vec(),
        ),
        ("a hole that touches the side".to_string(), rectangle(10.0, 10.0), vec![round((7.0, 0.0), 3.0, 12, 0.0)]),
        ("a hole outside".to_string(), rectangle(10.0, 10.0), vec![round((30.0, 0.0), 3.0, 12, 0.0)]),
        ("a hole around the outline".to_string(), rectangle(1.0, 1.0), vec![round((0.0, 0.0), 9.0, 12, 0.1)]),
        ("the same hole twice".to_string(), rectangle(10.0, 10.0), vec![round((0.0, 0.0), 3.0, 9, 0.0); 2]),
        ("holes that cross".to_string(), rectangle(10.0, 10.0), vec![round((0.0, 0.0), 3.0, 9, 0.0), round((2.0, 1.0), 3.0, 9, 0.0)]),
    ];
    let mut repeated = rectangle(10.0, 10.0);
    repeated.extend(rectangle(10.0, 10.0));
    faces.push(("an outline that goes around twice".to_string(), repeated, vec![round((0.0, 0.0), 3.0, 9, 0.0)]));
    for lost in 0..4 {
        let mut outer = rectangle(10.0, 10.0);
        outer[lost].1 = f64::NAN;
        faces.push((format!("corner {lost} is not a number"), outer, vec![round((0.0, 0.0), 3.0, 9, 0.0)]));
    }
    let mut hole = round((0.0, 0.0), 3.0, 9, 0.0);
    hole[4].0 = f64::NAN;
    faces.push(("a hole with a corner that is not a number".to_string(), rectangle(10.0, 10.0), vec![hole]));

    let mut random = Random(0x9E37_79B9_7F4A_7C15);
    for i in 0..400 {
        let scale = [1e-5, 1e-3, 1.0, 40.0, 1e4, 1e6][i % 6];
        let away = if i % 4 == 0 { 1e3 * random.next() } else { 0.0 };
        let mut outer = rectangle(1.0, 1.0);
        let mut holes = Vec::new();
        if i % 5 == 0 {
            // A few places only: many points repeat, line up, or cross.
            let mut place = || (random.below(6) as f64 / 5.0, random.below(6) as f64 / 5.0);
            outer = (0..12).map(|_| place()).collect();
            holes = (0..3).map(|_| (0..5).map(|_| place()).collect()).collect();
        } else {
            for k in 0..1 + random.below(12) {
                let center = (-0.7 + 0.45 * (k % 4) as f64 + 0.03 * random.next(), -0.6 + 0.6 * (k / 4) as f64);
                holes.push(round(center, 0.04 + 0.17 * random.next(), 3 + random.below(20), 6.0 * random.next()));
            }
        }
        for p in outer.iter_mut().chain(holes.iter_mut().flatten()) {
            *p = ((p.0 + away) * scale, (p.1 + away) * scale);
        }
        faces.push((format!("random face {i}"), outer, holes));
    }
    faces
}

/// Outlines without holes: nothing, stars, points that repeat, and shapes almost without a width.
fn outlines() -> Vec<(String, Vec<Point>)> {
    let mut outlines: Vec<(String, Vec<Point>)> =
        (0..5).map(|n| (format!("{n} points in a line"), (0..n).map(|i| (i as f64, 0.0)).collect())).collect();
    outlines.push(("an endless corner".to_string(), vec![(0.0, 0.0), (f64::INFINITY, 0.0), (1.0, 1.0), (0.5, 2.0), (0.0, 1.0)]));
    outlines.push(("a huge square".to_string(), rectangle(1e200, 1e200)));
    let mut random = Random(0x2545_F491_4F6C_DD1D);
    for i in 0..600 {
        let scale = [1e-5, 1e-3, 1.0, 40.0, 1e4, 1e6][i % 6];
        let n = 3 + random.below(60);
        let points = (0..n).map(|k| {
            let a = std::f64::consts::TAU * k as f64 / n as f64;
            let (x, y) = match i % 4 {
                0 => (a.cos() * (0.2 + random.next()), a.sin() * (0.2 + random.next())),
                1 => (random.next(), random.next()),
                2 => (random.below(6) as f64 / 5.0, random.below(6) as f64 / 5.0),
                _ => (a.cos(), 1e-7 * a.sin() * (1.0 + random.next())),
            };
            (x * scale, y * scale)
        });
        outlines.push((format!("random outline {i}"), points.collect()));
    }
    outlines
}

#[test]
fn each_hole_is_joined_where_looking_at_every_vertex_says() {
    for (name, outer, holes) in faces() {
        join(&name, &outer, &holes);
    }
}

#[test]
fn each_corner_is_cut_when_looking_at_every_corner_says() {
    for (name, outer, holes) in faces() {
        let (points, ids) = join(&name, &outer, &holes);
        assert_eq!(ear_clip_2d(&points, &ids), triangles_by_looking_at_all(&points, &ids), "{name}");
    }
    for (name, points) in outlines() {
        let ids: Vec<usize> = (0..points.len()).collect();
        assert_eq!(ear_clip_2d(&points, &ids), triangles_by_looking_at_all(&points, &ids), "{name}");
    }
}

#[test]
fn a_plate_with_holes_in_lines_is_covered_once() {
    let outer = rectangle(60.0, 40.0);
    let holes: Vec<Vec<Point>> = (0..100)
        .map(|i| round((-54.0 + 12.0 * (i % 10) as f64, -36.0 + 8.0 * (i / 10) as f64), 3.4, 24, 0.0))
        .collect();
    let mut points = outer.clone();
    let mut lines: Vec<HoleLoop2d> = Vec::new();
    for hole in &holes {
        lines.push((hole.clone(), (points.len()..points.len() + hole.len()).collect()));
        points.extend(hole);
    }
    let triangles = triangulate_polygon_with_holes_2d(&outer, &[0, 1, 2, 3], &lines);
    // Every vertex of the outline gives a triangle, and every hole two more.
    assert_eq!(triangles.len(), points.len() + 2 * holes.len() - 2);
    let areas = triangles.iter().map(|&[a, b, c]| 0.5 * cross2d(points[a], points[b], points[c]));
    assert!(areas.clone().all(|area| area > 0.0));
    let expected = poly_area_2d(&outer) + holes.iter().map(|hole| poly_area_2d(hole)).sum::<f64>();
    assert!((areas.sum::<f64>() - expected).abs() < 1e-6);
}
