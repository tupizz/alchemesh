//! `person(pose="sit", smile=0.6)`: an adult, with a pose and an expression. The engine only has the words.
//! It asks its host for the body, and `alchemesh-person` says how the answer is written.

use crate::arguments::Given;
use crate::operations::{args, call, Operation};
use crate::pipeline::Val;
use alchemesh_core::math::Vec3;
use alchemesh_core::person::{mesh_of, missed};

/// The numbers that say how a body is and what its face does. The host knows them by the same names.
const SHARES: [&str; 2] = [": -1..1 = 0", ": 0..1 = 0"];
/// What goes to a point: in metres, from the place on the floor under the person and before they turn.
const POINTS: [&str; 6] = ["left_hand", "right_hand", "left_foot", "right_foot", "hips", "head"];
/// What has a colour, and the material of the body that gets it.
const COLOURS: [(&str, &str); 6] = [("skin", "skin"), ("top", "top"), ("trousers", "trousers"), ("shoes", "shoes"), ("hair", "hair"), ("eyes", "irises")];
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
    "turn: angle = 0",
    "rot rotate: point = (0, 0, 0)",
    "at center: points = (0, 0, 0)",
    "z0",
];

pub(super) const ROW: Operation = call(&["person"], args(2, ARGUMENTS))
    .topic("person")
    .usage(r#"person(pose="stand", height=1.7, build=0, face=0, hair=(r,g,b), haircut="short", smile=0, left_hand=(0.3, -0.4, 1.1), moves=[("walk", (x, y, 0)), ("turn", 90), ("sit", 1), ("wave", 2)], turn=0, at=)"#)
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
        asked += &moves(given, work.metre())?;
        let answer = work.made(&asked)?;
        let Some(mut person) = mesh_of(&answer, work.origin()) else {
            // The reason comes instead of the body.
            return Err(String::from_utf8(answer.to_vec()).unwrap_or_else(|_| "the body is cut short".to_string()));
        };
        for (part, far) in missed(&answer) {
            if asked.contains(";moves=") {
                // This is the hand of every "reach", with 0 for the ones that get there.
                if far > 0.0 {
                    work.warn(format!("person(): a point of \"reach\" is too far for the {}, which stops {far:.2} m from it", part.replace('_', " ")));
                }
                continue;
            }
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
        Ok(person)
    });

/// What the script writes as `moves=[("walk", (3, 0, 0)), ("wave", 2)]`, for the host. A point of the scene is
/// for the host in metres and from the person, who looks along -y there.
fn moves(given: &Given, metre: f64) -> Result<String, String> {
    const HOW: &str = r#"moves is a list such as [("walk", (3, 0, 0)), ("turn", 90), ("sit", 2), ("stop", 0.5)]: a point of the scene for "walk", "look" and "reach", degrees to their left, or seconds for a pose, "stop", "wave", "talk" and "listen""#;
    let moves: Vec<Val> = given.get("moves");
    if moves.is_empty() {
        return Ok(String::new());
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
    let (sin, cos) = given.get::<f64>("turn").to_radians().sin_cos();
    let mut words = Vec::with_capacity(moves.len());
    // One move does not need a list around it.
    let one = [Val::List(moves.clone())];
    for step in if matches!(moves[0], Val::Str(_)) { &one[..] } else { &moves[..] } {
        let Val::List(step) = step else { return Err(HOW.to_string()) };
        let [Val::Str(name), value] = &step[..] else { return Err(HOW.to_string()) };
        words.push(match &**name {
            "walk" | "look" | "reach" => {
                let way = value.as_vec3(name)? - start;
                let [x, y, z] = [way.x * cos + way.y * sin, way.y * cos - way.x * sin, way.z].map(|part| rounded(part / metre));
                match &**name {
                    name @ ("look" | "reach") => format!("{name} {x} {y} {z}"),
                    _ if way.z.abs() > 1e-6 * metre => {
                        return Err(format!("a person walks on the floor where they stand, and this point is at z = {} and not {}", way.z + start.z, start.z));
                    }
                    _ => format!("walk {x} {y}"),
                }
            }
            "turn" => match value.as_num("turn")? {
                degrees if degrees.abs() <= 360.0 => format!("turn {}", rounded(degrees)),
                degrees => return Err(format!("a turn goes from -360 to 360 degrees, and this one is {degrees}")),
            },
            // The host knows the poses, and says which ones there are when this is none.
            _ => match value.as_num(name).map_err(|_| format!("\"{name}\" takes seconds, and only \"walk\", \"look\" and \"reach\" have a point"))? {
                seconds if seconds > 0.0 => format!("{name} {}", rounded(seconds)),
                seconds => return Err(format!("\"{name}\" takes more than 0 seconds, and this one is {seconds}")),
            },
        });
    }
    Ok(format!(";moves={}", words.join(",")))
}

/// To a tenth of a millimetre, so that a point that was calculated twice is the same question.
fn rounded(number: f64) -> f64 {
    (number * 1e4).round() / 1e4
}
