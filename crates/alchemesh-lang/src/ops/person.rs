//! `person(pose="sit", smile=0.6)`: an adult, with a pose and an expression. The engine only has the words.
//! It asks its host for the body, and `alchemesh-person` says how the answer is written.

use crate::arguments::{short, Given};
use crate::operations::{args, call, no_effect, Operation, When};
use crate::ops::Work;
use crate::pipeline::{nothing_at, Val};
use alchemesh_core::heights::Grid;
use alchemesh_core::math::{Aabb, Vec3};
use alchemesh_core::person::{deeds, mesh_of, missed, Verb};
use alchemesh_core::PolyMesh;
use std::sync::Arc;

/// The numbers that say how a body is and what its face does. The host knows them by the same names.
const SHARES: [&str; 2] = [": -1..1 = 0", ": 0..1 = 0"];
/// What goes to a point: in metres, from the place on the floor under the person and before they turn.
const POINTS: [&str; 6] = ["left_hand", "right_hand", "left_foot", "right_foot", "hips", "head"];
/// What has a colour, and the material of the body that gets it.
const COLOURS: [(&str, &str); 6] = [("skin", "skin"), ("top", "top"), ("trousers", "trousers"), ("shoes", "shoes"), ("hair", "hair"), ("eyes", "irises")];
/// How wide a thing is at most that goes in one hand, in metres. A mug with its handle does.
const ONE_HAND: f64 = 0.15;
/// How far a hand opens around a thing
const OPEN_HAND: f64 = 0.12;
/// How long someone can move, in seconds, and the least that one walk takes. Nobody walks faster, in metres each
/// second, and a point that is nearer than the last one, in metres, is where they already are. `alchemesh-person`
/// has the exact times.
const MOST_SECONDS: f64 = 120.0;
const SHORTEST: f64 = 0.5;
const FASTEST: f64 = 2.0;
const NEAR: f64 = 0.02;
/// Brows are darker than the hair by the first, and the second is the share of skin that shows between them.
const BROWS: [f32; 2] = [0.65, 0.2];

const ARGUMENTS: &[&str] = &[
    "pose: text = stand",
    "height: number = 1.7",
    "build: -1..1 = 0",
    "shoulders: -1..1 = 0",
    "chest: -1..1 = 0",
    "waist: -1..1 = 0",
    "hip_width: -1..1 = 0",
    "legs: -1..1 = 0",
    "arms: -1..1 = 0",
    "face: whole 0..32 = 0",
    "smile: 0..1 = 0",
    "surprise: 0..1 = 0",
    "shout: 0..1 = 0",
    "oh: 0..1 = 0",
    "kiss: 0..1 = 0",
    "puff: 0..1 = 0",
    "tongue: 0..1 = 0",
    "frown: 0..1 = 0",
    "grimace: 0..1 = 0",
    "disgust: 0..1 = 0",
    "snarl: 0..1 = 0",
    "squint: 0..1 = 0",
    "scrunch: 0..1 = 0",
    "wink_left: 0..1 = 0",
    "wink_right: 0..1 = 0",
    "mouth_left: 0..1 = 0",
    "mouth_right: 0..1 = 0",
    "skin: color = (0.8, 0.79, 0.77)",
    "top: color = (0.42, 0.52, 0.6)",
    "trousers: color = (0.27, 0.3, 0.36)",
    "shoes: color = (0.92, 0.92, 0.9)",
    "hair: color = (0, 0, 0, 0)",
    "haircut: text = auto",
    "eyes: color = (0.35, 0.4, 0.42)",
    "left_hand: points = ()",
    "right_hand: points = ()",
    "left_foot: points = ()",
    "right_foot: points = ()",
    "hips: points = ()",
    "head: points = ()",
    "moves: list = ()",
    "ground: parts = ()",
    "turn: angle = 0",
    "rot rotate: point = (0, 0, 0)",
    "at center: points = (0, 0, 0)",
    "z0",
];

pub(super) const ROW: Operation = call(&["person"], args(2, ARGUMENTS))
    .topic("person")
    .usage(r#"person(pose="stand", height=1.7, build=0, face=0, hair=(r,g,b), haircut="short", smile=0, left_hand=(0.3, -0.4, 1.1), moves=[("walk", (x, y, 0)), ("turn", 90), ("sit", 1), ("wave", 2)], turn=0, at=, ground=land)"#)
    .ignores(&[no_effect(&["z0"], When::With(&["ground"]))])
    .parts(taken)
    .make(|work, given| {
        let mut asked = format!("person:height={};pose={}", given.get::<f64>("height"), given.get::<String>("pose"));
        for argument in ARGUMENTS.iter().filter_map(|argument| SHARES.iter().find_map(|share| argument.strip_suffix(share))) {
            let share: f64 = given.get(argument);
            if share != 0.0 {
                asked += &format!(";{argument}={share}");
            }
        }
        let face: usize = given.get("face");
        if face > 0 {
            asked += &format!(";face={face}");
        }
        // No hair is hair that nobody can see.
        let (hair, skin, cut) = (given.get::<[f32; 4]>("hair"), given.get::<[f32; 4]>("skin"), given.get::<String>("haircut"));
        if hair[3] > 0.0 {
            asked += &format!(";haircut={}", if cut == "auto" { "short" } else { &cut });
        } else if cut != "auto" {
            return Err(format!("haircut= needs the colour of the hair in hair=, such as person(hair=(0.2, 0.13, 0.08), haircut=\"{cut}\")"));
        }
        for part in POINTS {
            match given.get::<Vec<Vec3>>(part)[..] {
                [] => {}
                [p] => asked += &format!(";{part}={} {} {}", rounded(p.x), rounded(p.y), rounded(p.z)),
                _ => return Err(format!("{part}= takes one point, in metres from the place on the floor under the person")),
            }
        }
        let ground = Ground::read(given)?;
        let lifted = ground.as_ref().map_or(0.0, |ground| ground.start.z - given.get::<Vec<Vec3>>("at")[0].z);
        asked += &moves(given, work, ground.as_ref())?;
        let answer = work.made(&asked)?;
        let Some(mut person) = mesh_of(&answer, work.origin()) else {
            // The reason comes instead of the body.
            return Err(String::from_utf8(answer.to_vec()).unwrap_or_else(|_| "the body is cut short".to_string()));
        };
        for deed in deeds(&asked, &answer).into_iter().filter(|deed| deed.far > 0.0) {
            let (hand, far) = (deed.hand, deed.far);
            work.warn(match (deed.verb, deed.thing) {
                (Verb::Take, Some(thing)) => format!("person(): {thing} is {far:.2} m too far for the {hand}, so it stays where it is. \"walk\" nearer before \"take\""),
                (Verb::Put, Some(thing)) => format!("person(): a point of \"put\" is {far:.2} m too far for the {hand}, which keeps {thing}. \"walk\" nearer before \"put\""),
                _ => format!("person(): a point of \"reach\" is too far for the {hand}, which stops {far:.2} m from it"),
            });
        }
        // Someone who moves has these in what they do.
        for (part, far) in missed(&answer).into_iter().filter(|_| !asked.contains(";moves=")) {
            work.warn(format!("person(): {part}= is out of reach, and stops {far:.2} m from its point"));
        }
        for material in &mut person.materials {
            if let Some((argument, _)) = COLOURS.iter().find(|(_, of)| *of == material.name) {
                material.color = given.get(argument);
            } else if material.name == "brows" {
                let [dark, bare] = BROWS;
                material.color = std::array::from_fn(|at| hair[at] * dark * (1.0 - bare) + skin[at] * bare);
                material.color[3] = hair[3];
            }
        }
        // Skin that touches skin, such as an arm against the body, is how a person is.
        person.intents.insert(asked);
        let size = work.metre();
        person.scale(Vec3::new(size, size, size));
        person.rotate_deg(0.0, 0.0, given.get("turn"));
        person.translate(Vec3::new(0.0, 0.0, lifted));
        Ok(person)
    });

/// The parts that `moves=` takes.
fn taken(given: &Given) -> Vec<String> {
    let moves: Vec<Val> = given.get("moves");
    let of = |step: &[Val]| match step {
        [Val::Str(name), Val::Str(part)] if name == "take" => Some(part.clone()),
        _ => None,
    };
    let steps = moves.iter().filter_map(|step| if let Val::List(step) = step { of(step) } else { None });
    steps.chain(of(&moves)).collect()
}

/// The middle of a thing, half of how wide a hand opens for it, and half of how high it is.
fn grip(work: &Work, name: &str) -> Result<(Vec3, f64, f64), String> {
    let measure = |mesh: &PolyMesh| {
        let bounds = mesh.aabb();
        let size = bounds.max - bounds.min;
        let half = 0.5 * size.x.min(size.y).min(OPEN_HAND * work.metre());
        (size.x.max(size.y) / work.metre(), ((bounds.min + bounds.max) * 0.5, half, 0.5 * size.z))
    };
    let why = match work.part(name) {
        _ if work.target() == Some(name) => format!("{name} cannot take themselves"),
        None => format!("there is no part '{name}' above this line"),
        Some(part) if part.is_person() => format!("{name} is a person, and \"take\" is for a thing"),
        Some(part) => match measure(part) {
            (wide, grip) if wide <= ONE_HAND => return Ok(grip),
            (wide, _) => format!("{name} is {} m wide, and what goes in one hand is at most {ONE_HAND} m", (wide * 100.0).round() / 100.0),
        },
    };
    let fits = |name: &String| work.target() != Some(&**name) && work.part(name).is_some_and(|part| !part.is_person() && measure(part).0 <= ONE_HAND);
    let known: Vec<String> = work.part_names().into_iter().filter(fits).collect();
    Err(match known.is_empty() {
        true => format!("{why}. No part above this line goes in one hand"),
        false => format!("{why}. One hand can take {}", known.join(", ")),
    })
}

/// What the script writes as `moves=[("walk", (3, 0, 0)), ("wave", 2)]`, for the host. A point of the scene is
/// for the host in metres and from the person, who looks along -y there.
fn moves(given: &Given, work: &Work, ground: Option<&Ground>) -> Result<String, String> {
    const HOW: &str = r#"moves is a list such as [("walk", (3, 0, 0)), ("turn", 90), ("sit", 2), ("stop", 0.5)]: a point of the scene for "walk", "look", "reach" and "put", the name of a part for "take", degrees to their left, or seconds for a pose, "stop", "wave", "talk" and "listen""#;
    let (metre, moves): (_, Vec<Val>) = (work.metre(), given.get("moves"));
    if moves.is_empty() {
        // The points of a pose are counted from the floor under them, which the ground only lifts.
        let has_points = POINTS.iter().any(|part| !given.get::<Vec<Vec3>>(part).is_empty());
        return Ok(ground.filter(|_| !has_points).map_or_else(String::new, |ground| ground.around(&[], metre)));
    }
    if given.get::<String>("pose") != "stand" {
        return Err("a person starts to move from pose=\"stand\". Leave the pose out, or make it the first of the moves".to_string());
    }
    let points: Vec<_> = POINTS.iter().filter(|part| !given.get::<Vec<Vec3>>(part).is_empty()).map(|part| format!("{part}=")).collect();
    if !points.is_empty() {
        return Err(format!("someone who moves takes no point for a part. Take out {} to keep the moves, or moves= to keep the pose", points.join(" and ")));
    }
    if given.get::<Vec3>("rot") != Vec3::ZERO {
        return Err("someone who moves takes turn= for the way that they look first, and not rot=".to_string());
    }
    let [start] = given.get::<Vec<Vec3>>("at")[..] else {
        return Err("each person who moves has a line of their own, with one place in at=".to_string());
    };
    let start = ground.map_or(start, |ground| ground.start);
    let (sin, cos) = given.get::<f64>("turn").to_radians().sin_cos();
    // The heights along a walk take memory, so a walk that is too long ends here, and not where the host counts.
    let (mut walked, mut last, mut seconds) = (Vec::new(), [0.0, 0.0], 0.0);
    let mut words = Vec::with_capacity(moves.len());
    let near = |point: Vec3| {
        let way = point - start;
        [way.x * cos + way.y * sin, way.y * cos - way.x * sin, way.z].map(|part| rounded(part / metre))
    };
    // What is in a hand, and where each thing was put
    let mut held: Option<(&str, f64, f64)> = None;
    let mut put: Vec<(&str, Vec3)> = Vec::new();
    // One move does not need a list around it.
    let one = [Val::List(moves.clone())];
    for step in if matches!(moves[0], Val::Str(_)) { &one[..] } else { &moves[..] } {
        let Val::List(step) = step else { return Err(HOW.to_string()) };
        let [Val::Str(name), value] = &step[..] else { return Err(HOW.to_string()) };
        words.push(match &**name {
            "look" | "reach" => {
                let [x, y, z] = near(value.as_vec3(name)?);
                format!("{name} {x} {y} {z}")
            }
            "walk" => {
                let point = match value {
                    Val::List(sides) if sides.len() == 2 => Vec3::new(sides[0].as_num(name)?, sides[1].as_num(name)?, start.z),
                    _ => value.as_vec3(name)?,
                };
                // The ground says how high its points are.
                if ground.is_none() && (point.z - start.z).abs() > 1e-6 * metre {
                    return Err(format!("a person walks on the floor where they stand, and this point is at z = {} and not {}. On a hill or stairs, name the part that they walk on, as in ground=land", short(point.z), short(start.z)));
                }
                let [x, y, _] = near(point);
                let far = (x - last[0]).hypot(y - last[1]);
                if ground.is_some() && far >= NEAR {
                    seconds += (far / FASTEST).max(SHORTEST);
                    if seconds > MOST_SECONDS {
                        return Err(format!("the moves of a person take at most {MOST_SECONDS} seconds together"));
                    }
                    last = [x, y];
                    walked.push(last);
                }
                format!("walk {x} {y}")
            }
            "take" => {
                let Val::Str(thing) = value else {
                    return Err("\"take\" takes the name of a part, as in (\"take\", \"cup\")".to_string());
                };
                if let Some((held, ..)) = held {
                    return Err(format!("{held} is still in the hand. Put it down with (\"put\", (x, y, z)) before \"take\" takes {thing}"));
                }
                let (middle, half, high) = grip(work, thing)?;
                let middle = put.iter().rfind(|(known, _)| known == thing).map_or(middle, |(_, there)| *there);
                held = Some((thing, half, high));
                let [x, y, z] = near(middle);
                format!("take {x} {y} {z} {} {thing}", rounded(half / metre))
            }
            "put" => {
                let Some((thing, half, high)) = held.take() else {
                    return Err("\"put\" needs something in the hand. Take it before with (\"take\", \"cup\")".to_string());
                };
                // The point is where the thing stands.
                let middle = value.as_vec3(name)? + Vec3::new(0.0, 0.0, high);
                put.push((thing, middle));
                let [x, y, z] = near(middle);
                format!("put {x} {y} {z} {}", rounded(half / metre))
            }
            "turn" => match value.as_num("turn")? {
                degrees if degrees.abs() <= 360.0 => format!("turn {}", rounded(degrees)),
                degrees => return Err(format!("a turn goes from -360 to 360 degrees, and this one is {degrees}")),
            },
            // The host knows the poses, and says which ones there are when this is none.
            _ => match value.as_num(name).map_err(|_| format!("\"{name}\" takes seconds, and only \"walk\", \"look\", \"reach\" and \"put\" have a point"))? {
                seconds if seconds > 0.0 => format!("{name} {}", rounded(seconds)),
                seconds => return Err(format!("\"{name}\" takes more than 0 seconds, and this one is {seconds}")),
            },
        });
    }
    Ok(format!(";moves={}{}", words.join(","), ground.map_or_else(String::new, |ground| ground.around(&walked, metre))))
}

/// The parts that somebody stands and walks on.
struct Ground {
    parts: Vec<Arc<PolyMesh>>,
    /// The place under them, on the ground
    start: Vec3,
    turn: f64,
}

impl Ground {
    /// How far apart the heights are, in metres: along a walk and across it. An edge of a stair is between two of
    /// them, and a foot stays off it.
    const STEP: [f64; 2] = [0.025, 0.05];
    /// How far they go before a walk, after it and to its sides. A foot of the tallest person stays inside.
    const ROOM: [f64; 2] = [0.4, 0.35];

    /// `None` for a floor.
    fn read(given: &Given) -> Result<Option<Self>, String> {
        let (parts, at) = (given.get::<Vec<Arc<PolyMesh>>>("ground"), given.get::<Vec<Vec3>>("at"));
        if parts.is_empty() {
            return Ok(None);
        }
        let [start] = at[..] else {
            return Err("each person on some ground has a line of their own, with one place in at=".to_string());
        };
        let ground = Self { parts, start, turn: given.get::<f64>("turn").to_radians() };
        let [Some(height)] = ground.tops(&Grid::point(start.x, start.y))[..] else {
            let mut bounds = Aabb::empty();
            for part in &ground.parts {
                let own = part.aabb();
                bounds.include(own.min);
                bounds.include(own.max);
            }
            return Err(nothing_at("ground", bounds, start.x, start.y));
        };
        Ok(Some(Self { start: Vec3::new(start.x, start.y, height), ..ground }))
    }

    fn tops(&self, grid: &Grid) -> Vec<Option<f64>> {
        let mut tops: Vec<Option<f64>> = vec![None; grid.count[0] * grid.count[1]];
        for part in &self.parts {
            for (top, own) in tops.iter_mut().zip(grid.tops(part)) {
                *top = match (*top, own) {
                    (Some(top), Some(own)) => Some(top.max(own)),
                    (top, own) => top.or(own),
                };
            }
        }
        tops
    }

    /// The heights along each walk, or around somebody who does not walk. `alchemesh-person` says how they are
    /// written: from the person, in metres and in millimetres.
    fn around(&self, walked: &[[f64; 2]], metre: f64) -> String {
        let (sin, cos) = self.turn.sin_cos();
        let stays = [[0.0, 0.0]];
        let ([along, across], [before, beside]) = (Self::STEP, Self::ROOM);
        let columns = 2 * (beside / across).round() as usize + 1;
        let mut from = [0.0, 0.0];
        let strips = if walked.is_empty() { &stays[..] } else { walked }.iter().map(|&to| {
            let [x, y] = [to[0] - from[0], to[1] - from[1]];
            let far = x.hypot(y);
            let [x, y] = if far > 0.0 { [x / far, y / far] } else { [0.0, -1.0] };
            let step = [y * across, -x * across].map(rounded_more);
            let row = [x * along, y * along].map(rounded_more);
            let (back, side) = (before / along, 0.5 * (columns - 1) as f64);
            let origin = [0, 1].map(|axis| rounded_more(from[axis] - back * row[axis] - side * step[axis]));
            from = to;
            let in_scene = |[x, y]: [f64; 2]| [(x * cos - y * sin) * metre, (x * sin + y * cos) * metre];
            let first = in_scene(origin);
            let grid = Grid {
                origin: [first[0] + self.start.x, first[1] + self.start.y],
                step: in_scene(step),
                row: in_scene(row),
                count: [columns, ((far + 2.0 * before) / along).ceil() as usize + 1],
            };
            let mut text = format!("{} {} {} {} {} {} {columns}", origin[0], origin[1], step[0], step[1], row[0], row[1]);
            let mut last = 0;
            for top in self.tops(&grid) {
                let Some(top) = top else {
                    text += " -";
                    continue;
                };
                let height = ((top - self.start.z) / metre * 1000.0).round() as i64;
                text += &format!(" {}", height - last);
                last = height;
            }
            text
        });
        format!(";ground={}", strips.collect::<Vec<_>>().join("/"))
    }
}

/// To a thousandth of a millimetre, for what is added up many times.
fn rounded_more(number: f64) -> f64 {
    (number * 1e6).round() / 1e6
}

/// To a tenth of a millimetre, so that a point that was calculated twice is the same question.
fn rounded(number: f64) -> f64 {
    (number * 1e4).round() / 1e4
}
