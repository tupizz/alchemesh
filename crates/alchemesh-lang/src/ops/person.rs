//! `person(pose="sit", smile=0.6)`: an adult, with a pose and an expression. The engine only has the words.
//! It asks its host for the body, and `alchemesh-person` says how the answer is written.

use crate::operations::{args, call, Operation};
use alchemesh_core::math::Vec3;
use alchemesh_core::{Material, PolyMesh};

/// The first argument of the face. The ones after it are expressions, until the colours.
const FACE: usize = 2;
const COLOURS: [&str; 4] = ["skin", "top", "trousers", "shoes"];

const ARGUMENTS: &[&str] = &[
    "pose: text = stand",
    "height: number = 1.7",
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
    "turn: angle = 0",
    "rot rotate",
    "at center",
    "z0",
];

pub(super) const ROW: Operation = call(&["person"], args(2, ARGUMENTS))
    .topic("person")
    .usage(r#"person(pose="stand", height=1.7, smile=0, turn=0, at=)"#)
    .make(|work, given| {
        let mut asked = format!("person:height={};pose={}", given.get::<f64>("height"), given.get::<String>("pose"));
        for argument in ARGUMENTS[FACE..].iter().map_while(|argument| argument.strip_suffix(": 0..1 = 0")) {
            let share: f64 = given.get(argument);
            if share > 0.0 {
                asked += &format!(";{argument}={share}");
            }
        }
        let answer = work.made(&asked)?;
        let Some(mut person) = read(&answer, work.origin()) else {
            // The reason comes instead of the body.
            return Err(String::from_utf8(answer.to_vec()).unwrap_or_else(|_| "the body is cut short".to_string()));
        };
        for material in &mut person.materials {
            if let Some(name) = COLOURS.iter().find(|name| **name == material.name) {
                material.color = given.get(name);
            }
        }
        let size = work.metre();
        person.scale(Vec3::new(size, size, size));
        person.rotate_deg(0.0, 0.0, given.get("turn"));
        Ok(person)
    });

/// The body that `Body::answer` of `alchemesh-person` wrote.
fn read(answer: &[u8], origin: u32) -> Option<PolyMesh> {
    let mut left = answer.strip_prefix(b"PERSON\0\x01")?;
    let mut take = |bytes: usize| {
        let (taken, rest) = left.split_at_checked(bytes)?;
        left = rest;
        Some(taken)
    };
    let word = |bytes: &[u8]| u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let mut count = || take(4).map(|bytes| word(bytes) as usize);
    let (verts, faces, regions) = (count()?, count()?, count()?);

    let mut person = PolyMesh::new();
    for _ in 0..regions {
        let length = usize::from(take(1)?[0]);
        let name = std::str::from_utf8(take(length)?).ok()?;
        let color = match name {
            "irises" => [0.35, 0.4, 0.42, 1.0],
            "pupils" => [0.1, 0.1, 0.1, 1.0],
            "mouth" => [0.55, 0.42, 0.4, 1.0],
            _ => [0.95, 0.95, 0.94, 1.0],
        };
        person.materials.push(Material { name: name.to_string(), color, roughness: 0.85, ..Material::default() });
    }
    let number = |bytes: &[u8]| f64::from(f32::from_bits(word(bytes)));
    person.verts.extend(take(verts.checked_mul(12)?)?.chunks_exact(12).map(|p| Vec3::new(number(p), number(&p[4..]), number(&p[8..]))));
    let corners = take(faces.checked_mul(16)?)?;
    for (corners, region) in corners.chunks_exact(16).zip(take(faces)?) {
        let quad = [0, 4, 8, 12].map(|at| word(&corners[at..]) as usize);
        if quad.iter().any(|vert| *vert >= verts) || usize::from(*region) >= regions {
            return None;
        }
        let face = person.add_face(quad, origin, None);
        person.faces[face].mat_id = u16::from(*region);
    }
    // Skin that touches skin, such as an arm against the body, is how a person is.
    person.intents.insert(alchemesh_core::mesh::BODY.to_string());
    Some(person)
}
