//! A cut takes material away, and a joined part weighs what its solids weigh together.
//!
//! The volumes are calculated here, from the corners of the outlines, and not with the engine.

use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::f64::consts::TAU;
use std::fmt::Write;
use std::thread;

type Point = (f64, f64);

/// The corners of a square plate of 120 whose corners are cut. All eight lie on one circle, of radius 81.39.
const CUT_CORNERS: [Point; 8] = [(-55.0, -60.0), (55.0, -60.0), (60.0, -55.0), (60.0, 55.0), (55.0, 60.0), (-55.0, 60.0), (-60.0, 55.0), (-60.0, -55.0)];

fn regular(sides: usize, radius: f64, turn_degrees: f64) -> Vec<Point> {
    (0..sides).map(|i| (TAU * i as f64 / sides as f64 + turn_degrees.to_radians()).sin_cos()).map(|(s, c)| (radius * c, radius * s)).collect()
}

fn area(outline: &[Point]) -> f64 {
    let next = outline.iter().cycle().skip(1);
    0.5 * outline.iter().zip(next).map(|(a, b)| a.0 * b.1 - a.1 * b.0).sum::<f64>()
}

/// The part of a convex outline that is inside another one, side by side.
fn shared(outline: &[Point], other: &[Point]) -> Vec<Point> {
    let mut left = outline.to_vec();
    for (a, b) in other.iter().zip(other.iter().cycle().skip(1)) {
        let inside = |p: Point| (b.0 - a.0) * (p.1 - a.1) - (b.1 - a.1) * (p.0 - a.0);
        let mut kept = Vec::new();
        for (p, q) in left.iter().zip(left.iter().cycle().skip(1)) {
            let (p_side, q_side) = (inside(*p), inside(*q));
            if p_side >= 0.0 {
                kept.push(*p);
            }
            if p_side * q_side < 0.0 {
                let t = p_side / (p_side - q_side);
                kept.push((p.0 + t * (q.0 - p.0), p.1 + t * (q.1 - p.1)));
            }
        }
        left = kept;
    }
    left
}

/// `extrude2d(...)` of corners that are written as numbers
fn typed(outline: &[Point], low: f64, high: f64) -> String {
    let corners: Vec<String> = outline.iter().map(|(x, y)| format!("({x:?}, {y:?})")).collect();
    format!("extrude2d([{}], {low:?}, {high:?})", corners.join(", "))
}

fn run(script: &str) -> Result<(Scene, Vec<String>), String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let answer = eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}"))?;
    Ok((scene, answer.warnings))
}

fn seen(scene: &Scene, part: &str) -> MeshInvariants {
    MeshInvariants::compute(scene.get_part(part).unwrap_or_else(|_| panic!("a part {part}")))
}

fn assert_volumes(script: &str, expected: &[(&str, f64)]) {
    let (scene, _) = run(script).unwrap_or_else(|error| panic!("{error}\n{script}"));
    for (part, volume) in expected {
        let given = seen(&scene, part).volume;
        assert!((given - volume).abs() < 1e-6 * volume, "{part} has {given}, and {volume} is right\n{script}");
    }
}

#[test]
fn a_mark_in_a_turned_cylinder_takes_away_what_it_cuts() {
    let mark = [(49.6992, -2.0), (49.8192, -2.0), (49.8192, 2.0), (49.6992, 2.0)];
    let round = regular(32, 50.0, 5.625);
    let right = 10.0 * (area(&round) - area(&shared(&round, &mark)));
    assert!((right - 78_033.73).abs() < 0.01, "the number that was measured by hand: {right}");

    let script = "p = cyl(50, 10, z0=0) | rot(0, 0, 5.625) | cut(box(0.12, 4, 30, at=(49.7592, 0, 5)))";

    assert_volumes(script, &[("p", right)]);
    let (scene, _) = run(script).expect("a good script");
    let part = seen(&scene, "p");
    assert_eq!(part.genus, 0, "the mark is open at the edge, so it is no hole");
    assert!(part.bbox_max[0] < 49.76, "no point outside the flat sides: {:?}", part.bbox_max);
}

#[test]
fn a_slot_in_a_polygon_takes_away_what_it_cuts() {
    let sixteen = regular(16, 50.0, 11.25);
    let slot = "cut(box(0.4, 10, 30, at=(49.039264, 0, 5)))";
    let right = 10.0 * area(&sixteen) - 20.0;
    assert_volumes(
        &format!(
            "eight = regpoly2d(8, 50, rot=22.5) | extrude2d(0, 10) | cut(box(2, 10, 30, at=(46.194, 0, 5)))\n\
             sixteen = regpoly2d(16, 50, rot=11.25) | extrude2d(0, 10) | {slot}\n\
             round = circle2d(50, segs=16) | extrude2d(20, 30)\n\
             beside_a_circle = regpoly2d(16, 50, rot=11.25) | extrude2d(0, 10) | {slot}\n\
             written = {} | {slot}",
            typed(&sixteen, 0.0, 10.0)
        ),
        &[("eight", 70_610.68), ("sixteen", right), ("beside_a_circle", right), ("written", right)],
    );
    assert!((right - 76_516.7).abs() < 0.1, "{right}");
}

/// The corners of a square box with a bevel lie on one circle, as the ones of an octagon do.
#[test]
fn a_slot_in_a_bevelled_box_takes_away_what_it_cuts() {
    let whole = 10.0 * (40.0 * 40.0 - 4.0 * 0.5 * 4.0 * 4.0);
    assert_volumes("p = box(40, 40, 10, z0=0) | bevel(vertical, 4) | cut(box(1, 10, 30, at=(20, 0, 5)))", &[("p", whole - 0.5 * 10.0 * 10.0)]);
}

#[test]
fn two_parts_that_touch_weigh_what_both_weigh() {
    let (plate, ring) = (typed(&CUT_CORNERS, 9.2, 12.0), typed(&CUT_CORNERS, -9.2, 9.2));
    let right = 21.2 * area(&CUT_CORNERS) - 18.4 * area(&regular(96, 57.0, 0.0));
    assert!((right - 116_544.6).abs() < 0.1, "{right}");

    let script = format!("a = {plate}\nr = {ring} | cut(cyl(57, 30, segs=96, z0=-15))\np = a | add(r)\nq = r | add(a)\nu = union([a, r])");

    assert_volumes(&script, &[("p", right), ("q", right), ("u", right)]);
    let (scene, _) = run(&script).expect("a good script");
    assert_eq!(seen(&scene, "p").size, [120.0, 120.0, 21.2]);
}

/// A flat of 0.03 on a turned shaft is all inside the curve and outside the flat sides of 32 segments.
#[test]
fn a_flat_that_reaches_no_side_says_so_and_more_segments_show_it() {
    let shaft = |turn: f64, segments: usize| format!("p = cyl(10, 8, segs={segments}) | rot(0, 0, {turn}) | cut(box(2, 8, 12, at=(10.97, 0, 0)))");
    let flat = [(9.97, -4.0), (11.97, -4.0), (11.97, 4.0), (9.97, 4.0)];
    let mut missed = 0;
    for segments in [32, 128] {
        for turn in [0.0, 2.8125, 5.625, 8.4375] {
            let script = shaft(turn, segments);
            let (scene, warnings) = run(&script).expect("a good script");
            let round = regular(segments, 10.0, turn);
            let taken = 8.0 * area(&shared(&round, &flat));

            let part = seen(&scene, "p");

            assert!((part.volume - (8.0 * area(&round) - taken)).abs() < 1e-6 * part.volume, "{}\n{script}", part.volume);
            if taken > 0.0 {
                assert!((part.bbox_max[0] - 9.97).abs() < 1e-9, "the flat is there\n{script}");
                assert_eq!(warnings, [""; 0], "{script}");
            } else {
                missed += 1;
                assert!(warnings.len() == 1 && warnings[0].contains("cut nothing") && warnings[0].contains("segs"), "{warnings:?}\n{script}");
            }
        }
    }
    assert_eq!(missed, 1, "only 32 segments, turned by half a side");
}

/// A press fit is a few thousandths of a millimetre, on a part of any size. What the plate leaves of the
/// peg is the hole, and the two together are the plate without a hole.
#[test]
fn a_peg_that_is_hardly_larger_than_its_hole_loses_the_difference() {
    let mut faults = Vec::new();
    for (side, height) in [(30.0, 2.0), (300.0, 10.0)] {
        for segments in [16, 32, 64, 128] {
            for turn in [0.0, 33.9] {
                for more in [0.007, 0.004, 0.002, 0.001, 0.0005] {
                    let (hole, peg) = (area(&regular(segments, 10.0, turn)), area(&regular(segments, 10.0 + more, turn)));
                    let script = format!(
                        "plate = box({side}, {side}, {height}, z0=0) | cut(cyl(10, 40, segs={segments}) | rot(0, 0, {turn}))\n\
                         peg = cyl({:?}, {height}, segs={segments}, z0=0) | rot(0, 0, {turn})\n",
                        10.0 + more
                    );
                    for (line, right) in [("p = peg | cut(plate)", hole), ("p = plate | cut(peg)", side * side - peg), ("p = peg | add(plate)", side * side), ("p = plate | add(peg)", side * side)] {
                        let fault = match run(&format!("{script}{line}")) {
                            Ok((scene, _)) => (seen(&scene, "p").volume - right * height) / ((peg - hole) * height),
                            Err(_) => f64::NAN,
                        };
                        // NaN is a refusal, and no smaller than anything.
                        if !matches!(fault.abs().partial_cmp(&0.001), Some(std::cmp::Ordering::Less)) {
                            faults.push(format!("{line}, {more} larger, {segments} sides turned by {turn}, plate of {side}: wrong by {fault:.3} of the difference"));
                        }
                    }
                }
            }
        }
    }
    assert!(faults.is_empty(), "{} of 320 are wrong:\n{}", faults.len(), faults.join("\n"));
}

/// Eight corners on one circle are no round pillar: its file would be larger than the part.
#[test]
fn an_outline_with_flat_sides_is_flat_in_its_step_file() {
    let round_faces = |script: &str| {
        let (scene, _) = run(script).expect("a good script");
        let bytes = alchemesh_core::export::write_step_bytes(scene.get_part("p").expect("a part")).expect("a STEP file");
        String::from_utf8(bytes).expect("a text").matches("=CYLINDRICAL_SURFACE(").count()
    };
    assert_eq!(round_faces(&format!("p = {}", typed(&CUT_CORNERS, 0.0, 10.0))), 0, "a square with cut corners");
    assert_eq!(round_faces("p = regpoly2d(8, 50) | extrude2d(0, 10)"), 0, "an octagon");
    assert_eq!(round_faces("p = cyl(50, 10, segs=8)"), 0, "a cylinder of eight sides, as before");
    assert_eq!(round_faces("p = circle2d(50) | extrude2d(0, 10)"), 1, "a circle");
    assert_eq!(round_faces("p = cyl(50, 10)"), 1, "a cylinder");
    assert_eq!(round_faces("p = cyl(50, 10) | cut(box(20, 200, 20, at=(50, 0, 0)))"), 1, "a cylinder with a flat");
}

// -------------------------------------------------------------------------------------------
// Random solids
// -------------------------------------------------------------------------------------------

/// The generator of Lehmer. A case is made again from its seed.
struct Dice(u64);

impl Dice {
    fn below(&mut self, limit: usize) -> usize {
        self.0 = self.0 * 48_271 % 0x7fff_ffff;
        self.0 as usize % limit
    }

    fn between(&mut self, low: f64, high: f64) -> f64 {
        low + (high - low) * self.below(1_000_000) as f64 / 1e6
    }
}

/// An upright solid with a convex outline, and the script that makes it
struct Solid {
    outline: Vec<Point>,
    low: f64,
    high: f64,
    script: String,
}

impl Solid {
    fn volume(&self) -> f64 {
        area(&self.outline) * (self.high - self.low)
    }
}

/// A round part or a polygon, in each way that a script can write it
fn solid(dice: &mut Dice, low: f64, high: f64) -> Solid {
    let (sides, radius) = (8 + dice.below(41), dice.between(5.0, 60.0));
    let turn = if dice.below(3) == 0 { 0.0 } else { dice.between(0.0, 45.0) };
    let turned = regular(sides, radius, turn);
    let (outline, script) = match dice.below(5) {
        0 => (turned, format!("cyl({radius:?}, {:?}, segs={sides}, z0={low:?}) | rot(0, 0, {turn:?})", high - low)),
        1 => (turned, format!("circle2d({radius:?}, segs={sides}) | extrude2d({low:?}, {high:?}) | rot(0, 0, {turn:?})")),
        2 => (turned, format!("regpoly2d({sides}, {radius:?}, rot={turn:?}) | extrude2d({low:?}, {high:?})")),
        3 => (turned.clone(), typed(&turned, low, high)),
        _ => {
            let (x, y) = (radius, dice.between(0.6, 1.0) * radius);
            let cut = dice.between(0.05, 0.3) * y;
            let corners = vec![(x - cut, -y), (x, cut - y), (x, y - cut), (x - cut, y), (cut - x, y), (-x, y - cut), (-x, cut - y), (cut - x, -y)];
            (corners.clone(), typed(&corners, low, high))
        }
    };
    Solid { outline, low, high, script }
}

/// A block on one of the walls of a solid. It touches the wall, or it goes in by a small part of the radius.
fn block(dice: &mut Dice, on: &Solid) -> Solid {
    let at = dice.below(on.outline.len());
    let (a, b) = (on.outline[at], on.outline[(at + 1) % on.outline.len()]);
    let side = (b.0 - a.0).hypot(b.1 - a.1);
    let along = ((b.0 - a.0) / side, (b.1 - a.1) / side);
    let depth = if dice.below(4) == 0 { 0.0 } else { side * 10f64.powf(dice.between(-3.0, -0.5)) };
    let (middle, half, out) = (dice.between(0.3, 0.7) * side, dice.between(0.05, 0.6) * side, dice.between(0.1, 0.5) * side);
    let place = |x: f64, y: f64| (a.0 + along.0 * x + along.1 * y, a.1 + along.1 * x - along.0 * y);
    let outline = vec![place(middle - half, out), place(middle + half, out), place(middle + half, -depth), place(middle - half, -depth)];
    let outline: Vec<Point> = if area(&outline) < 0.0 { outline.into_iter().rev().collect() } else { outline };
    let height = on.high - on.low;
    let (low, high) = match dice.below(3) {
        0 => (on.low - 1.0, on.high + 1.0),
        1 => (on.low + 0.25 * height, on.high + 1.0),
        _ => (on.low, on.high),
    };
    let script = typed(&outline, low, high);
    Solid { outline, low, high, script }
}

struct Expected {
    part: &'static str,
    volume: f64,
    holes: i64,
}

/// A script and the solids that it has to make
fn random_case(dice: &mut Dice) -> (String, Vec<Expected>) {
    let is = |part, volume, holes| Expected { part, volume, holes };
    let height = dice.between(1.0, 20.0);
    let a = solid(dice, 0.0, height);
    if dice.below(4) == 0 {
        // A plate on a ring with a thin wall, which touch in one plane.
        let inner = a.outline.iter().zip(a.outline.iter().cycle().skip(1)).map(|(p, q)| (p.0 * q.1 - p.1 * q.0) / (q.0 - p.0).hypot(q.1 - p.1)).fold(f64::MAX, f64::min);
        let (hole, sides) = (inner * dice.between(0.5, 0.995), 8 + dice.below(80));
        let ring = a.volume() - height * area(&regular(sides, hole, 0.0));
        let plate = Solid { low: height, high: 1.5 * height, script: typed(&a.outline, height, 1.5 * height), outline: a.outline.clone() };
        let both = ring + plate.volume();
        let script = format!(
            "a = {}\nring = a | cut(cyl({hole:?}, {:?}, segs={sides}, z0=-1))\nb = {}\nab = ring | add(b)\nba = b | add(ring)",
            a.script,
            height + 2.0,
            plate.script
        );
        return (script, vec![is("ring", ring, 1), is("ab", both, 0), is("ba", both, 0)]);
    }
    let b = block(dice, &a);
    let common = area(&shared(&a.outline, &b.outline)) * (a.high.min(b.high) - a.low.max(b.low));
    let mut script = format!("a = {}\nb = {}\nab = a | add(b)\nba = b | add(a)\ncut = a | cut(b)\n", a.script, b.script);
    let both = a.volume() + b.volume() - common;
    let mut expected = vec![is("a", a.volume(), 0), is("b", b.volume(), 0), is("ab", both, 0), is("ba", both, 0), is("cut", a.volume() - common, 0)];
    if common > 1e-9 * a.volume() {
        write!(script, "shared = a | intersect(b)\nshared_back = b | intersect(a)\nrest = b | cut(a)").expect("a text takes everything");
        expected.extend([is("shared", common, 0), is("shared_back", common, 0), is("rest", b.volume() - common, 0)]);
    }
    (script, expected)
}

/// What is wrong with the solids of a script, or nothing
fn fault(script: &str, expected: &[Expected]) -> Option<String> {
    let scene = match run(script) {
        Ok((scene, _)) => scene,
        Err(error) => return Some(error),
    };
    let whole = seen(&scene, "a").volume;
    let boxes = |parts: &[&str]| {
        let mut all = scene.get_part(parts[0]).ok()?.aabb();
        for part in &parts[1..] {
            let one = scene.get_part(part).ok()?.aabb();
            (all.min, all.max) = (all.min.min(one.min), all.max.max(one.max));
        }
        Some(all)
    };
    let made_of = boxes(&["a", "b"])?;
    for Expected { part, volume, holes } in expected {
        let given = seen(&scene, part);
        if (given.volume - volume).abs() > 1e-6 * whole {
            return Some(format!("{part} has {}, and {volume} is right", given.volume));
        }
        if given.genus != *holes {
            return Some(format!("{part} has {} holes, and {holes} is right", given.genus));
        }
        let around = boxes(&[part])?;
        let out = (made_of.min - around.min).max(around.max - made_of.max);
        if out.x.max(out.y).max(out.z) > 1e-6 {
            return Some(format!("{part} leaves the box of what made it by {out:?}"));
        }
    }
    None
}

fn random_fault(seed: u64) -> Option<String> {
    let (script, expected) = random_case(&mut Dice(seed * 7919));
    fault(&script, &expected).map(|fault| format!("seed {seed}: {fault}\n{script}"))
}

#[test]
fn a_thousand_random_solids_weigh_what_their_corners_say() {
    let faults: Vec<String> = thread::scope(|scope| {
        let quarters = [1, 2, 3, 4].map(|first| scope.spawn(move || (first..=1000).step_by(4).filter_map(random_fault).collect::<Vec<_>>()));
        quarters.into_iter().flat_map(|quarter| quarter.join().expect("a quarter of the cases")).collect()
    });
    assert!(faults.is_empty(), "{} of 1000 cases are wrong. Some of them:\n{}", faults.len(), faults[..faults.len().min(5)].join("\n\n"));
}
