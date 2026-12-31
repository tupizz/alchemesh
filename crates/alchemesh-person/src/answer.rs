//! What a script asks for and what it gets, as text and bytes.
//!
//! The engine does not know how a person looks. It asks its host for `height=1.7;pose=sit;smile=0.6`, and
//! the host answers with [`Body::answer`]: the same in a page, in the npm package and in the programs.
//!
//! The answer is `PERSON`, a zero, the version, three counts (vertices, faces, regions) and then the
//! names of the regions, each with its length in one byte, the parts that have a point (how many in one byte, and for
//! each its name, where it is as three `f32` and how far it is from where it should be), the vertices as three
//! `f32`, the faces as four `u32` and the region of each face in one byte. Of someone who moves the parts are
//! the hands of the moves that need one, in that order. A question that has no answer gets the reason as text.
//!
//! `ground=` has the heights of the ground around each walk, as [`Ground::read`] takes them.
//!
//! With `moves=walk 2 -1,sit 0.5,turn 90,wave 2` the mesh is the first moment, and the bones come after it:
//! how many there are and how many moments, both `u32`. For each bone its name as above, the bone that carries
//! it in one byte (255 for none) and its place before any pose as three `f32`. For each vertex the four bones
//! that it follows, and how much, in bytes that add up to 255. For each moment the place of the first bone as
//! three `f32`, and how each bone turns from the one that carries it, as a quaternion of `f32`. For each take and put
//! the hand in one byte (0 for the left one) and the moment when it closes or opens as `u32`, all ones for never.

use alchemesh_geometry::math::Vec3;

use crate::bend::Bone;
use crate::ground::Ground;
use crate::shape::known;
use crate::{number, Act, Body, Haircut, Move, Part, Pose, Shape, Shaped};

/// The face of someone at rest: a little of a smile, a smooth forehead and a closed mouth. The body as drawn
/// frowns. An expression takes its place as it grows.
const CALM: [(&str, f64); 3] = [("smile", 0.3), ("frown", -0.8), ("shout", -0.1)];

/// How much of a squint comes with a smile. The mouth alone looks like a grimace.
const CHEEKS: f64 = 0.4;

/// Two minutes, as for everything else that moves in a scene.
const MOST_SECONDS: f64 = 120.0;
/// Nobody walks faster, in metres each second.
const FASTEST: f64 = 2.0;

/// After the point of a hand that somebody drags. It stops at the skin, and the answer says where.
const FREE: &str = " free";

const START: &[u8] = b"PERSON\0\x03";

impl Body {
    /// The mesh of a person, or the text that says why there is none.
    #[must_use]
    pub fn answer(&self, asked: &str) -> Vec<u8> {
        self.person(asked).unwrap_or_else(String::into_bytes)
    }

    /// The person that `asked` describes, in metres and with the lowest point at z = 0.
    fn person(&self, asked: &str) -> Result<Vec<u8>, String> {
        let mut shape = Shape::default();
        let mut pose = "stand";
        let mut moves = Vec::new();
        let mut ground = None;
        let (mut points, mut dragged) = (Vec::new(), None);
        for (name, value) in asked.split(';').filter_map(|pair| pair.split_once('=')) {
            match name {
                "pose" => pose = value,
                "haircut" => shape.haircut = Some(value.to_string()),
                "moves" => moves = value.split(',').map(read_move).collect::<Result<_, _>>()?,
                "ground" => ground = Some(Ground::read(value).ok_or("the ground is not in strips of heights")?),
                _ if value.contains(' ') => {
                    let point = value.strip_suffix(FREE);
                    if point.is_some() {
                        dragged = Some(points.len());
                    }
                    points.push(read_point(name, point.unwrap_or(value))?);
                }
                _ => {
                    let number = number::read(value).ok_or_else(|| ["'", name, "' is a number, and this one is '", value, "'"].concat())?;
                    match name {
                        "height" => shape.height = number,
                        "face" => shape.face = number,
                        _ if self.proportions().any(|known| known == name) => shape.proportions.push((name.to_string(), number)),
                        _ => shape.expression.push((name.to_string(), number)),
                    }
                }
            }
        }
        let asked_pose = pose;
        let mut pose = Pose::named(self, pose)?;
        self.check(&shape)?;
        let calm = 1.0 - shape.expression.iter().map(|(_, share)| *share).fold(0.0, f64::max);
        let smile = shape.expression.iter().filter(|(name, _)| name == "smile").map(|(_, share)| share).sum::<f64>();
        let asked = shape.expression.iter().map(|(name, share)| (&**name, *share));
        let mut shaped = self.shaped(&shape, asked.chain(CALM.map(|(name, share)| (name, share * calm))).chain([("squint", CHEEKS * smile)]));
        if !moves.is_empty() {
            if moves.iter().any(|one| matches!(one, Move::Talk(_))) {
                shaped = self.with_jaw(shaped);
            }
            // Someone who walks for hours is refused before all their steps are made.
            let mut at = Vec3::ZERO;
            let least = |one: &Move| match one {
                Move::Stop(seconds) | Move::Wave(seconds) | Move::Talk(seconds) | Move::Listen(seconds) | Move::Pose(_, seconds) => *seconds,
                Move::Turn(by) => 0.2 * by.abs(),
                Move::Look(_) | Move::Reach(_) => 0.6,
                Move::Take(..) | Move::Put(..) => 1.6,
                Move::Walk([x, y]) => {
                    let to = Vec3::new(*x, *y, 0.0);
                    (to - std::mem::replace(&mut at, to)).len() / FASTEST
                }
            };
            let act = if moves.iter().map(least).sum::<f64>() > MOST_SECONDS { None } else { Some(self.act_on(&shaped, &moves, ground.as_ref())?) };
            let Some(Act { play, hands, grips }) = act.filter(|act| act.play.len() as f64 <= MOST_SECONDS * Self::MOMENTS) else {
                return Err(["the moves of a person take at most ", &number::write(MOST_SECONDS), " seconds together"].concat());
            };
            let parts: Vec<_> = hands.iter().map(|&(part, far)| (part, self.point(&shaped, &play[0], part), far)).collect();
            let mut out = self.written(self.haircut(&shape), &parts, &self.skin(&shaped, &play[0]));
            self.write_play(&shaped, &play, &mut out);
            for (hand, moment) in grips {
                out.push(u8::from(hand == Part::RightHand));
                write_whole(moment.map_or(u32::MAX, |moment| moment as u32), &mut out);
            }
            return Ok(out);
        }
        if let Some(ground) = &ground {
            let stays = Pose::names().find(|name| *name == asked_pose).map(|name| Move::Pose(name, 0.0));
            pose = self.act_on(&shaped, stays.as_slice(), Some(ground))?.play.pop().unwrap_or(pose);
        } else {
            self.make_room(&shaped, &mut pose);
            self.put_down(&shaped, &mut pose);
        }
        let missed = self.bring_free(&shaped, &mut pose, points, dragged);
        let parts = Part::ALL.map(|part| {
            let far = missed.iter().find(|(there, _)| *there == part).map_or(0.0, |(_, far)| *far);
            (part, self.point(&shaped, &pose, part), far)
        });
        Ok(self.written(self.haircut(&shape), &parts, &self.skin(&shaped, &pose)))
    }

    fn written(&self, cut: Option<&Haircut>, parts: &[(Part, Vec3, f64)], verts: &[Vec3]) -> Vec<u8> {
        let mut out = START.to_vec();
        // The last region is the brows, which come with a haircut.
        let regions = self.regions.len() - usize::from(cut.is_none());
        for count in [verts.len(), self.quads.len(), regions] {
            write_whole(count as u32, &mut out);
        }
        for region in self.regions.iter().take(regions) {
            write_name(region, &mut out);
        }
        out.push(parts.len() as u8);
        for (part, at, far) in parts {
            write_name(part.name(), &mut out);
            write_numbers(&[at.x, at.y, at.z, *far], &mut out);
        }
        for p in verts {
            write_numbers(&p.to_array(), &mut out);
        }
        for v in self.quads.iter().flatten() {
            write_whole(*v, &mut out);
        }
        let start = out.len();
        out.extend(&self.region_of);
        for (region, own) in out.iter_mut().skip(start).zip(cut.iter().flat_map(|cut| &cut.regions)) {
            if *own > 0 {
                *region = *own;
            }
        }
        out
    }

    fn write_play(&self, shaped: &Shaped, play: &[Pose], out: &mut Vec<u8>) {
        let bones = self.bones(shaped);
        for count in [bones.len(), play.len()] {
            write_whole(count as u32, out);
        }
        for (at, Bone { parent, joint }) in bones.iter().enumerate() {
            let name = &self.joints[*joint].name;
            match self.joints.get(at) {
                Some(_) => write_name(name, out),
                None => write_name(&[name, "_", &number::write(at as f64)].concat(), out),
            }
            out.push(parent.map_or(255, |parent| parent as u8));
            write_numbers(&shaped.joints[*joint].to_array(), out);
        }
        for follows in self.follows(shaped) {
            out.extend(follows.iter().map(|(bone, _)| bone));
            out.extend(follows.iter().map(|(_, part)| part));
        }
        for pose in play {
            write_numbers(&(shaped.joints[0] + pose.shift).to_array(), out);
            for turn in self.turns(shaped, pose) {
                write_numbers(&turn, out);
            }
        }
    }
}

#[inline(never)]
fn write_whole(whole: u32, out: &mut Vec<u8>) {
    out.extend(whole.to_le_bytes());
}

fn write_numbers(numbers: &[f64], out: &mut Vec<u8>) {
    for number in numbers {
        write_whole((*number as f32).to_bits(), out);
    }
}

fn write_name(name: &str, out: &mut Vec<u8>) {
    out.push(name.len() as u8);
    out.extend(name.as_bytes());
}

/// `left_hand=0.3 -0.4 1.1`, in metres and from the place on the floor under the person.
fn read_point(name: &str, value: &str) -> Result<(Part, Vec3), String> {
    let part = Part::ALL.into_iter().find(|part| part.name() == name).ok_or_else(|| ["a person has no point '", name, "'"].concat())?;
    let mut numbers = value.split(' ').map(number::read);
    match std::array::from_fn(|_| numbers.next().flatten()) {
        [Some(x), Some(y), Some(z)] => Ok((part, Vec3::new(x, y, z))),
        _ => Err(["'", name, "' is a point with three numbers, and this one is '", value, "'"].concat()),
    }
}

/// `walk 2 -1` goes to a point in metres, `look 2 -1 1.6` is at one, `take 0.2 -0.3 1 0.04` has half of the width
/// of the thing too, `turn 90` is in degrees, and the others are in seconds, as every pose.
fn read_move(text: &str) -> Result<Move, String> {
    let mut words = text.split(' ');
    let name = words.next().unwrap_or_default();
    // A word that is no number, or none at all, is found where a number is needed.
    let numbers: [f64; 4] = std::array::from_fn(|_| words.next().and_then(number::read).unwrap_or(f64::NAN));
    let [x, y, z, half] = numbers;
    let (one, needs) = match name {
        "walk" => (Move::Walk([x, y]), 2),
        "turn" => (Move::Turn(x.to_radians()), 1),
        "look" => (Move::Look([x, y, z]), 3),
        "reach" => (Move::Reach([x, y, z]), 3),
        "take" => (Move::Take([x, y, z], half), 4),
        "put" => (Move::Put([x, y, z], half), 4),
        "stop" => (Move::Stop(x), 1),
        "wave" => (Move::Wave(x), 1),
        "talk" => (Move::Talk(x), 1),
        "listen" => (Move::Listen(x), 1),
        _ => {
            let nth = known("move", name, Pose::names()).map_err(|why| [&why, ", turn, look, reach, take, put, stop, talk, listen"].concat())?;
            (Move::Pose(Pose::names().nth(nth).unwrap_or_default(), x), 1)
        }
    };
    if numbers.iter().take(needs).any(|number| number.is_nan()) {
        return Err(["'", text, "' is not a move with its number"].concat());
    }
    Ok(one)
}
