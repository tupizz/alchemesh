//! A person who walks on ground that goes up and down. The ground is a formula here, so each height is known
//! without the code that reads the strips.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Ground, Move, Shape};
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack of the repository"));

type Land = fn(f64, f64) -> f64;

/// The strips that somebody who walks from point to point needs, as the engine writes them.
fn strips(land: Land, points: &[[f64; 2]]) -> String {
    let mut from = Vec3::ZERO;
    let strips = points.iter().map(|to| {
        let to = Vec3::new(to[0], to[1], 0.0);
        let along = (to - from).normalized();
        let (step, row) = (Vec3::new(along.y, -along.x, 0.0) * 0.05, along * 0.025);
        let origin = from - step * 7.0 - row * 16.0;
        let rows = ((to - from).len() / 0.025).ceil() as usize + 33;
        from = to;
        let mut text = format!("{} {} {} {} {} {} 15", origin.x, origin.y, step.x, step.y, row.x, row.y);
        let mut last = 0;
        for (j, i) in (0..rows).flat_map(|j| (0..15).map(move |i| (j, i))) {
            let p = origin + step * i as f64 + row * j as f64;
            let height = land(p.x, p.y);
            if height.is_finite() {
                let height = (height * 1000.0).round() as i64;
                text += &format!(" {}", height - last);
                last = height;
            } else {
                text += " -";
            }
        }
        text
    });
    strips.collect::<Vec<_>>().join("/")
}

struct Film {
    joints: Vec<Vec<Vec3>>,
    /// The skin of both shoes, the left one first
    shoes: [Vec<Vec<Vec3>>; 2],
}

fn walk(height: f64, land: Land, points: &[[f64; 2]]) -> Result<Film, String> {
    let shaped = BODY.shape(&Shape { height, ..Shape::default() })?;
    let ground = Ground::read(&strips(land, points)).ok_or("strips")?;
    let moves: Vec<_> = points.iter().map(|to| Move::Walk(*to)).collect();
    let play = BODY.act_on(&shaped, &moves, Some(&ground))?.play;
    let mut film = Film { joints: Vec::new(), shoes: [Vec::new(), Vec::new()] };
    let mut worn = vec![false; shaped.verts.len()];
    for (_, quad) in BODY.quads().iter().enumerate().filter(|(at, _)| BODY.region(*at) == "shoes") {
        quad.iter().for_each(|vert| worn[*vert as usize] = true);
    }
    for pose in play {
        let motions = BODY.motions(&shaped, &pose);
        film.joints.push(shaped.joints.iter().zip(&motions).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift)).collect());
        let verts = BODY.bend(&shaped, &motions);
        for (side, shoe) in film.shoes.iter_mut().enumerate() {
            shoe.push((0..verts.len()).filter(|at| worn[*at] && (shaped.verts[*at].x > 0.0) == (side == 0)).map(|at| verts[at]).collect());
        }
    }
    Ok(film)
}

/// The worst of a walk. The lengths are in metres.
struct Worst {
    /// How far the sole of a planted foot is over the ground, and how far any foot is in it
    over: f64,
    inside: f64,
    /// How far a point of a sole goes along the ground while it is on it
    slides: f64,
    /// How far a knee is bent, in degrees, and how far one is behind its leg
    knee: f64,
    behind: f64,
    /// How long a leg is from the hip to the ankle, beside a straight one
    leg: f64,
    /// The hardest pull on the hips and on a foot, in m/s2
    hips: f64,
    feet: f64,
}

impl Film {
    fn path(&self, joint: &str) -> Vec<Vec3> {
        let place = BODY.joints().iter().position(|there| there.name == joint).expect("a joint");
        self.joints.iter().map(|joints| joints[place]).collect()
    }

    fn worst(&self, land: Land) -> Worst {
        let mut worst = Worst { over: 0.0, inside: 0.0, slides: 0.0, knee: 0.0, behind: 0.0, leg: 0.0, hips: pull(&self.path("hips")), feet: 0.0 };
        for shoe in &self.shoes {
            let gaps: Vec<Vec<f64>> = shoe.iter().map(|verts| verts.iter().map(|p| p.z - land(p.x, p.y)).collect()).collect();
            let still = |now: usize, at: usize| (shoe[now][at] - shoe[now - 1][at]).len() < 0.001;
            let mut from = shoe[0].clone();
            for now in 1..shoe.len() {
                let low = gaps[now].iter().copied().fold(f64::MAX, f64::min);
                worst.inside = worst.inside.max(-low);
                // A foot that carries somebody has a patch of its sole that stays where it is.
                let near = now.max(2) - 1..(now + 3).min(shoe.len());
                if near.len() == 4 && (0..from.len()).filter(|at| near.clone().all(|now| still(now, *at))).count() > 20 {
                    worst.over = worst.over.max(low);
                }
                for at in 0..from.len() {
                    if gaps[now][at] < 0.004 && gaps[now - 1][at] < 0.004 {
                        let way = shoe[now][at] - from[at];
                        worst.slides = worst.slides.max(way.x.hypot(way.y));
                    } else {
                        from[at] = shoe[now][at];
                    }
                }
            }
        }
        let hips = ["left_leg", "right_leg"].map(|joint| self.path(joint));
        for side in ["left", "right"] {
            let [leg, knee, foot] = ["leg", "knee", "foot"].map(|part| self.path(&format!("{side}_{part}")));
            for now in 0..leg.len() {
                let (thigh, shin, left) = (knee[now] - leg[now], foot[now] - knee[now], hips[0][now] - hips[1][now]);
                let ahead = Vec3::new(left.y, -left.x, 0.0);
                worst.knee = worst.knee.max(thigh.normalized().dot(shin.normalized()).clamp(-1.0, 1.0).acos().to_degrees());
                worst.behind = worst.behind.max((shin.normalized() - thigh.normalized()).dot(ahead.normalized()));
                worst.leg = worst.leg.max((foot[now] - leg[now]).len() / (thigh.len() + shin.len()));
            }
            worst.feet = worst.feet.max(pull(&foot));
        }
        worst
    }
}

fn pull(path: &[Vec3]) -> f64 {
    path.windows(3).map(|at| (at[2] - at[1] * 2.0 + at[0]).len() * Body::MOMENTS * Body::MOMENTS).fold(0.0, f64::max)
}

fn stairs(x: f64) -> f64 {
    0.17 * ((x - 0.6) / 0.28).ceil().clamp(0.0, 10.0)
}

const LANDS: [(&str, Land); 9] = [
    ("flat", |_, _| 0.0),
    ("soft hills", |x, y| 0.12 * ((x * 2.1).sin() * (y * 1.7).cos())),
    ("up 0.15", |x, y| 0.15 * x + 0.12 * ((x * 2.1).sin() * (y * 1.7).cos())),
    ("up 0.3", |x, y| 0.3 * x + 0.12 * ((x * 1.5).sin() * (y * 1.7).cos())),
    ("down 0.3", |x, y| -0.3 * x + 0.12 * ((x * 1.5).sin() * (y * 1.7).cos())),
    ("aside 0.3", |_, y| 0.3 * y),
    ("stairs up", |x, _| stairs(x)),
    ("stairs down", |x, _| -stairs(x)),
    ("a log", |x, _| if (x - 2.0).abs() < 0.1 { 0.15 } else { 0.0 }),
];

fn stays_on_the_ground(height: f64) {
    for (name, land) in LANDS {
        let film = walk(height, land, &[[4.5, 0.0]]).unwrap_or_else(|error| panic!("{name}: {error}"));
        let Worst { over, inside, slides, knee, behind, leg, hips, feet } = film.worst(land);
        let cm = [over, inside, slides].map(|metres| metres * 100.0);
        println!("{name:12} {height:4} | over {:4.2} in {:4.2} slides {:4.2} cm | knee {knee:4.0} behind {behind:5.2} leg {leg:5.3} | hips {hips:3.0} feet {feet:3.0}", cm[0], cm[1], cm[2]);
        assert!(over < 0.01, "{name}, {height} m: a planted foot is {over} m over the ground");
        assert!(inside < 0.01, "{name}, {height} m: a foot is {inside} m in the ground");
        assert!(slides < 0.01, "{name}, {height} m: a planted foot slides {slides} m");
        assert!(knee < 125.0 && behind < 0.1, "{name}, {height} m: a knee is bent {knee} degrees, and {behind} the wrong way");
        assert!(leg < 0.9999, "{name}, {height} m: a leg is {leg} of its length");
        assert!(hips < 40.0 && feet < 160.0, "{name}, {height} m: the hips are pulled by {hips} m/s2 and a foot by {feet}");
    }
}

#[test]
fn feet_stay_on_the_ground() {
    stays_on_the_ground(1.7);
}

#[test]
fn feet_of_a_short_person_stay_on_the_ground() {
    stays_on_the_ground(1.45);
}

#[test]
fn feet_of_a_tall_person_stay_on_the_ground() {
    stays_on_the_ground(2.05);
}

#[test]
fn a_walk_turns_and_comes_back_on_a_slope() {
    let land: Land = |x, y| 0.2 * x - 0.15 * y;
    let Worst { over, inside, slides, .. } = walk(1.7, land, &[[2.0, 1.0], [0.5, -1.5], [0.0, 0.0]]).unwrap().worst(land);
    assert!(over < 0.01 && inside < 0.01 && slides < 0.01, "{over} over, {inside} in, slides {slides}");
}

#[test]
fn a_foot_beside_the_edge_stays_as_high_as_the_other_one() {
    // The right foot of someone who looks along -y is at x = -0.1.
    let land: Land = |x, _| if x > -0.04 { 0.3 * x } else { f64::NAN };
    let film = walk(1.7, land, &[[2.0, 0.0]]).expect("a walk away from the edge");
    let feet = ["left_foot", "right_foot"].map(|foot| film.path(foot)[0].z);
    assert!((feet[0] - feet[1]).abs() < 0.05, "{feet:?}");
}

#[test]
fn a_walk_says_where_nobody_can_go_on() {
    for (land, why) in [
        ((|x, _| if x > 2.0 { 1.0 } else { 0.0 }) as Land, "goes up 1 m"),
        (|x, _| if x > 2.0 { -1.0 } else { 0.0 }, "goes down 1 m"),
        (|x, _| if x > 2.0 { f64::NAN } else { 0.0 }, "has nothing more"),
        (|x, _| x.max(0.0) * 1.2, "goes up"),
        (|x, _| if x < 2.0 { 0.0 } else { 0.06 * (x * 60.0).sin() }, "is too narrow or uneven for a foot"),
        (|x, y| if y.abs() < 0.02 { 0.3 * x } else { f64::NAN }, "is too narrow or uneven for a foot"),
    ] {
        let error = walk(1.7, land, &[[4.5, 0.0]]).err().expect("nobody walks there");
        println!("{error}");
        assert!(error.contains(why) && error.contains("End it before"), "{error}");
    }
}
