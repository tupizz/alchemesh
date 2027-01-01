//! The body of a person, as `alchemesh-person` wrote it, and how its skin follows its bones.
//!
//! The engine has no body and knows no pose. The answer of the host has the mesh and, for a person who
//! moves, the bones: `alchemesh-person` says how it is written. A part keeps the question in its intents, so
//! what the person does is found again after the part went somewhere else, and is lost when its shape changed.

use crate::instancing::{select_canonical_frame, solve_trs_between, Trs};
use crate::math::Vec3;
use crate::mesh::{Material, PolyMesh, PERSON};
use crate::rig::Motion;
use crate::sorting::SharedSort as _;
use crate::scene::{after, back, motion_of, on, slerp, Instant, Timeline, Track, MOMENTS_PER_SECOND};
use std::f64::consts::{PI, TAU};
use std::sync::Arc;

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, bytes: usize) -> Option<&'a [u8]> {
        let (taken, rest) = self.0.split_at_checked(bytes)?;
        self.0 = rest;
        Some(taken)
    }

    fn count(&mut self) -> Option<usize> {
        self.take(4).map(|bytes| word(bytes) as usize)
    }

    fn name(&mut self) -> Option<&'a str> {
        let length = usize::from(self.take(1)?[0]);
        std::str::from_utf8(self.take(length)?).ok()
    }

    fn points(&mut self, count: usize) -> Option<Vec<Vec3>> {
        let number = |bytes: &[u8]| f64::from(f32::from_bits(word(bytes)));
        Some(self.take(count.checked_mul(12)?)?.chunks_exact(12).map(|p| Vec3::new(number(p), number(&p[4..]), number(&p[8..]))).collect())
    }
}

fn word(bytes: &[u8]) -> u32 {
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

/// What every answer begins with.
struct Head<'a> {
    left: Reader<'a>,
    regions: Vec<&'a str>,
    /// Where each part is that has a point, and how far that is from where it should be
    parts: Vec<(&'a str, Vec3, f64)>,
    verts: Vec<Vec3>,
    faces: usize,
}

impl<'a> Head<'a> {
    fn read(answer: &'a [u8]) -> Option<Self> {
        let mut left = Reader(answer.strip_prefix(b"PERSON\0\x03")?);
        let (verts, faces, regions) = (left.count()?, left.count()?, left.count()?);
        let regions = (0..regions).map(|_| left.name()).collect::<Option<_>>()?;
        let parts = left.take(1)?[0];
        let parts = (0..parts).map(|_| Some((left.name()?, left.points(1)?[0], f64::from(f32::from_bits(word(left.take(4)?)))))).collect::<Option<_>>()?;
        let verts = left.points(verts)?;
        Some(Self { left, regions, parts, verts, faces })
    }
}

/// The parts of a person that could not have their point, and how many metres they are from it.
pub fn missed(answer: &[u8]) -> Vec<(&str, f64)> {
    Head::read(answer).map_or_else(Vec::new, |head| head.parts.into_iter().filter(|(.., far)| *far > 0.0).map(|(part, _, far)| (part, far)).collect())
}

/// The mesh of a person in metres, each region with a material of its name. `None` when it is cut short.
pub fn mesh_of(answer: &[u8], origin: u32) -> Option<PolyMesh> {
    let Head { mut left, regions, verts, faces, .. } = Head::read(answer)?;
    let mut person = PolyMesh::new();
    // The body from person.bin has six shells, including the eyes and teeth.
    // An additional loose shell must still be reported.
    person.placement_count = 6;
    // A bent elbow is as round as a straight one, and a small face there counts as much as a large one.
    person.smooth_angle_deg = Some(180.0);
    person.weighted_normals = false;
    for name in &regions {
        let color = match *name {
            "irises" => [0.35, 0.4, 0.42, 1.0],
            "pupils" => [0.1, 0.1, 0.1, 1.0],
            "mouth" => [0.55, 0.42, 0.4, 1.0],
            _ => [0.95, 0.95, 0.94, 1.0],
        };
        person.materials.push(Material { name: (*name).to_string(), color, roughness: 0.85, ..Material::default() });
    }
    person.verts = verts;
    let corners = left.take(faces.checked_mul(16)?)?;
    for (corners, region) in corners.chunks_exact(16).zip(left.take(faces)?) {
        let quad = [0, 4, 8, 12].map(|at| word(&corners[at..]) as usize);
        if quad.iter().any(|vert| *vert >= person.verts.len()) || usize::from(*region) >= regions.len() {
            return None;
        }
        let face = person.add_face(quad, origin, None);
        person.faces[face].mat_id = u16::from(*region);
    }
    Some(person)
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Bone {
    pub name: String,
    /// Always an earlier one
    pub parent: Option<usize>,
    /// Before any pose, in metres
    pub at: Vec3,
}

/// A body that moves: its skin, its bones and where they are at every moment.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Skin {
    /// The first moment, in metres
    verts: Vec<Vec3>,
    pub bones: Vec<Bone>,
    /// The bones that each vertex follows, and how much in parts of 255
    pub follows: Vec<[u8; 8]>,
    /// For each moment the place of the first bone and the turn of each one
    pub moments: Vec<f32>,
    /// What their hands do, in the order of the moves
    pub deeds: Vec<Deed>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verb {
    Reach,
    Take,
    Put,
}

/// What a hand does for one of the moves.
#[derive(Debug, Clone, PartialEq)]
pub struct Deed {
    pub verb: Verb,
    /// As in "left hand"
    pub hand: String,
    /// How many metres the hand is from where it should be, or 0 when it gets there
    pub far: f64,
    /// The name of the part that is taken or put down
    pub thing: Option<String>,
    /// Where the hand should take or put it, in metres and from the person
    at: Vec3,
    /// When the hand closes or opens. `None` when it does not get there.
    moment: Option<usize>,
}

/// What the hands of someone do. `asked` has the moves, and `answer` which hand it was, when and how near.
pub fn deeds(asked: &str, answer: &[u8]) -> Vec<Deed> {
    Skin::read(asked, answer).map_or_else(Vec::new, |skin| skin.deeds)
}

fn read_deeds(asked: &str, hands: &[(&str, Vec3, f64)], mut grips: Reader) -> Option<Vec<Deed>> {
    let mut hands = hands.iter();
    let (mut deeds, mut held) = (Vec::new(), None);
    let moves = asked.split(';').find_map(|pair| pair.strip_prefix("moves=")).unwrap_or_default();
    for one in moves.split(',') {
        let mut words = one.split(' ');
        let verb = match words.next()? {
            "reach" => Verb::Reach,
            "take" => Verb::Take,
            "put" => Verb::Put,
            _ => continue,
        };
        let mut number = || words.next()?.parse().ok();
        let at = Vec3::new(number()?, number()?, number()?);
        let mut moment = None;
        if verb != Verb::Reach {
            // The hand is also in the parts.
            moment = grips.take(5).map(|grip| word(&grip[1..]) as usize).filter(|moment| *moment < u32::MAX as usize);
        }
        match verb {
            Verb::Take => held = words.nth(1).map(str::to_string),
            // The thing was too far to take, so nothing is put down.
            Verb::Put if held.is_none() => continue,
            _ => {}
        }
        let &(hand, _, far) = hands.next()?;
        let thing = if verb == Verb::Reach { None } else { held.clone() };
        deeds.push(Deed { verb, hand: hand.replace('_', " "), far, thing, at, moment });
        // A hand that does not get there takes nothing, and keeps what it has.
        held = held.filter(|_| match verb {
            Verb::Reach => true,
            Verb::Take => moment.is_some(),
            Verb::Put => moment.is_none(),
        });
    }
    Some(deeds)
}

impl Skin {
    /// `None` for someone who stands still.
    fn read(asked: &str, answer: &[u8]) -> Option<Self> {
        let Head { mut left, parts, verts, faces, .. } = Head::read(answer)?;
        left.take(faces.checked_mul(17)?)?;
        let (count, moments) = (left.count()?, left.count()?);
        let mut bones: Vec<Bone> = Vec::with_capacity(count.min(256));
        for at in 0..count {
            let name = left.name()?.to_string();
            let parent = Some(usize::from(left.take(1)?[0])).filter(|parent| *parent < at);
            bones.push(Bone { name, parent, at: left.points(1)?[0] });
        }
        let follows: Vec<[u8; 8]> = left.take(verts.len().checked_mul(8)?)?.chunks_exact(8).map(|all| std::array::from_fn(|at| all[at])).collect();
        if moments == 0 || count == 0 || follows.iter().any(|all| all[..4].iter().any(|bone| usize::from(*bone) >= count)) {
            return None;
        }
        let numbers = left.take(moments.checked_mul(4 * (3 + 4 * count))?)?;
        let moments = numbers.chunks_exact(4).map(|bytes| f32::from_bits(word(bytes))).collect();
        Some(Self { verts, bones, follows, moments, deeds: read_deeds(asked, &parts, left)? })
    }

    /// How many numbers a moment has.
    fn width(&self) -> usize {
        3 + 4 * self.bones.len()
    }

    pub fn moments(&self) -> usize {
        self.moments.len() / self.width()
    }

    /// Where the first bone is at a moment, and how every bone turns from the one that carries it.
    pub fn pose(&self, moment: usize) -> (Vec3, Vec<[f64; 4]>) {
        let moment = moment.min(self.moments() - 1);
        let numbers = &self.moments[moment * self.width()..][..self.width()];
        let number = |at: usize| f64::from(numbers[at]);
        (Vec3::new(number(0), number(1), number(2)), (0..self.bones.len()).map(|bone| std::array::from_fn(|side| number(3 + 4 * bone + side))).collect())
    }

    /// From the bone that carries it, or from the ground for the first one.
    pub fn offset(&self, bone: usize) -> Vec3 {
        let Bone { parent, at, .. } = self.bones[bone];
        parent.map_or(at, |parent| at - self.bones[parent].at)
    }

    /// How far each bone is from where it was before any pose.
    fn motions(&self, seconds: f64) -> Vec<Motion> {
        let now = seconds.max(0.0) * MOMENTS_PER_SECOND + 1e-9;
        let part = now.fract();
        let ((from, before), (to, later)) = (self.pose(now as usize), self.pose(now as usize + 1));
        let mut gone: Vec<Motion> = Vec::with_capacity(self.bones.len());
        for (bone, Bone { parent, .. }) in self.bones.iter().enumerate() {
            let turn = if part < 1e-6 { before[bone] } else { slerp(before[bone], later[bone], part) };
            let turn = Trs { rotation: turn, ..Trs::IDENTITY }.linear_mat3();
            gone.push(match parent {
                Some(parent) => after(&gone[*parent], &Motion { turn, shift: self.offset(bone).to_array() }),
                None => Motion { turn, shift: (from + (to - from) * part).to_array() },
            });
        }
        for (motion, Bone { at, .. }) in gone.iter_mut().zip(&self.bones) {
            motion.shift = (Vec3::from_array(motion.shift) - at.mul_mat3(&motion.turn)).to_array();
        }
        gone
    }

    /// Where this body is in the space of a mesh that was made from it. `None` when the shape is another one.
    pub fn place_in(&self, mesh: &PolyMesh) -> Option<Trs> {
        place_in(&self.verts, mesh)
    }

    /// The mesh before any pose, or at another time. `mesh` is the first moment and has the body at `place`.
    pub fn mesh_at(&self, mesh: &PolyMesh, place: &Trs, seconds: Option<f64>) -> PolyMesh {
        let place = Motion { turn: place.linear_mat3(), shift: place.translation };
        let home = back(&place).unwrap_or(Motion::REST);
        let (first, now) = (self.motions(0.0), seconds.map(|seconds| self.motions(seconds)));
        let mut mesh = mesh.clone();
        for (p, follows) in mesh.verts.iter_mut().zip(&self.follows) {
            let on = |motion: &Motion, p: Vec3| p.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift);
            let Some(rest) = back(&blend(&first, follows)).map(|back| on(&back, on(&home, *p))) else { continue };
            *p = on(&place, now.as_ref().map_or(rest, |now| on(&blend(now, follows), rest)));
        }
        mesh
    }

    /// The numbers for a player: from the body to the mesh row by row, the bones, and then the moments.
    pub fn numbers(&self, place: &Trs, out: &mut Vec<f32>) {
        let turn = place.linear_mat3();
        for (row, shift) in turn.iter().zip(place.translation) {
            out.extend(row.iter().chain([&shift]).map(|number| *number as f32));
        }
        for Bone { parent, at, .. } in &self.bones {
            out.push(parent.map_or(-1.0, |parent| parent as f32));
            out.extend(at.to_f32_array());
        }
        out.extend(&self.moments);
    }
}

/// The mean of what the bones of a vertex do.
fn blend(motions: &[Motion], follows: &[u8; 8]) -> Motion {
    let mut all = Motion { turn: [[0.0; 3]; 3], shift: [0.0; 3] };
    let (bones, parts) = follows.split_at(4);
    for (bone, part) in bones.iter().zip(parts).filter(|(_, part)| **part > 0) {
        let (Motion { turn, shift }, part) = (&motions[usize::from(*bone)], f64::from(*part) / 255.0);
        for row in 0..3 {
            all.shift[row] += part * shift[row];
            for column in 0..3 {
                all.turn[row][column] += part * turn[row][column];
            }
        }
    }
    all
}

fn place_in(body: &[Vec3], mesh: &PolyMesh) -> Option<Trs> {
    if mesh.verts.len() != body.len() {
        return None;
    }
    let mut own = mesh.clone();
    own.verts = body.to_vec();
    Some(solve_trs_between(&own, select_canonical_frame(&own), mesh)?.0)
}

/// Someone who stands still, and the parts of them that a script can bring to a point.
pub struct Standing {
    /// What the host was asked for, as [`crate::Scene::made`] has it
    pub body: String,
    /// From the axes of the person, in metres, to the scene
    pub place: Trs,
    parts: Vec<(String, Vec3, f64)>,
}

impl Standing {
    /// `files` is the scene that has what the host made.
    ///
    /// # Errors
    /// Says why this part has no points. Asks the host for a person, as [`crate::Scene::made`] does.
    pub fn read(mesh: &PolyMesh, name: &str, files: &crate::Scene) -> Result<Self, String> {
        let other = || format!("'{name}' is not a person, or has another shape than person() gave it. Give the other shapes a name of their own");
        let asked = mesh.intents.iter().find(|intent| intent.starts_with(PERSON)).ok_or_else(other)?;
        if asked.contains(";moves=") {
            return Err(format!("'{name}' has moves=, and someone who moves takes no point for a part"));
        }
        let answer = files.made(asked)?;
        let Head { parts, verts, .. } = Head::read(&answer).ok_or("the body is cut short")?;
        let place = place_in(&verts, mesh).ok_or_else(other)?;
        Ok(Self { body: asked.clone(), place, parts: parts.into_iter().map(|(part, at, far)| (part.to_string(), at, far)).collect() })
    }

    /// Where each part is in the scene.
    pub fn points(&self) -> Vec<(String, [f64; 3])> {
        self.parts.iter().map(|(part, at, _)| (part.clone(), self.place.apply_point(*at).to_array())).collect()
    }

    /// Where a part goes that somebody drags to a point, in metres and for the person, and whether it stops before
    /// it: out of reach, or a hand at the skin of the body.
    ///
    /// # Errors
    /// Asks the host for that person, as [`crate::Scene::made`] does.
    pub fn dragged(&self, part: &str, at: Vec3, files: &crate::Scene) -> Result<(Vec3, bool), String> {
        let others = self.body.split(';').filter(|asked| asked.split('=').next() != Some(part));
        let mut asked = others.collect::<Vec<_>>().join(";");
        // As a script has it, which is what `free` asks the hand to stay out of the body for.
        let [x, y, z] = at.to_array().map(|side| (side * 100.0).round() / 100.0);
        asked += &format!(";{part}={x} {y} {z} free");
        let answer = files.made(&asked)?;
        let Head { parts, .. } = Head::read(&answer).ok_or("the body is cut short")?;
        let stops = parts.into_iter().find(|(name, _, far)| *name == part && *far > 0.0);
        Ok(stops.map_or((at, false), |(_, there, _)| (there, true)))
    }

    /// A point of the scene, for the person.
    pub fn from_scene(&self, at: [f64; 3]) -> Option<Vec3> {
        let home = back(&Motion { turn: self.place.linear_mat3(), shift: self.place.translation })?;
        Some(Vec3::from_array(at).mul_mat3(&home.turn) + Vec3::from_array(home.shift))
    }
}

/// The people of a scene who move, by what was asked for each of them.
pub(crate) type People = Vec<(String, Arc<Skin>)>;

/// The parts that people take, with the track that this gives them.
pub(crate) type Things = Vec<(String, Track)>;

/// What was asked for the person that a mesh is, when they move.
fn moves_of(mesh: &PolyMesh) -> Option<&String> {
    mesh.intents.iter().find(|intent| intent.starts_with(PERSON) && intent.contains(";moves="))
}

/// Whether a mesh is a person who moves.
pub(crate) fn moves(mesh: &PolyMesh) -> bool {
    moves_of(mesh).is_some()
}

impl Timeline {
    /// The person that a mesh is and where they are in it, when they move.
    pub(crate) fn person(&self, mesh: &PolyMesh) -> Option<(&Arc<Skin>, Trs)> {
        let asked = moves_of(mesh)?;
        let (_, skin) = self.people.iter().find(|(known, _)| known == asked)?;
        Some((skin, skin.place_in(mesh)?))
    }
}

impl crate::Scene {
    /// Finds the people and the files that move, and makes the motion of the scene as long as theirs.
    ///
    /// # Errors
    /// Asks the host for a person, as [`Self::made`] does.
    pub fn gather_people(&mut self) -> Result<(), String> {
        let taken = self.timeline().map(|timeline| timeline.taken.clone()).unwrap_or_default();
        self.let_go(taken);
        let known = self.timeline().map(|timeline| timeline.people.clone()).unwrap_or_default();
        let (mut people, mut still) = (People::new(), Vec::new());
        for node in self.placed_nodes() {
            let Some(asked) = moves_of(node.mesh) else { continue };
            if people.iter().all(|(there, _)| there != asked) {
                let skin = match known.iter().find(|(there, _)| there == asked) {
                    Some((_, skin)) => Arc::clone(skin),
                    None => Arc::new(Skin::read(asked, &self.made(asked)?).ok_or("the moves of a person are cut short")?),
                };
                people.push((asked.clone(), skin));
            }
            let skin = people.iter().find(|(there, _)| there == asked).map(|(_, skin)| skin);
            if skin.is_some_and(|skin| skin.place_in(node.mesh).is_none()) {
                still.push(format!("'{}' has another shape than person() gave it, so it stands still. Give the other shapes a name of their own", node.name));
            }
        }
        still.into_iter().for_each(|words| self.push_warning(words));
        self.set_people(people);
        let (taken, lost) = self.things_in_hands()?;
        lost.into_iter().for_each(|words| self.push_warning(words));
        self.set_taken(taken);
        self.gather_recordings();
        Ok(())
    }

    /// How every thing goes that someone takes, and what to say of those that are not there any more.
    fn things_in_hands(&self) -> Result<(Things, Vec<String>), String> {
        let (mut taken, mut lost) = (Things::new(), Vec::new());
        let Some(timeline) = self.timeline() else { return Ok((taken, lost)) };
        let instants = timeline.instants();
        let mut owners: Vec<(&str, &str)> = Vec::new();
        for (person, person_track) in self.nodes_in_time() {
            // A copy of someone does the same without the thing.
            let Some((skin, place)) = timeline.person(person.mesh).filter(|_| self.get_part(person.name).is_ok()) else { continue };
            let mut names: Vec<&str> = skin.deeds.iter().filter(|deed| deed.verb == Verb::Take && deed.moment.is_some()).filter_map(|deed| deed.thing.as_deref()).collect();
            names.sort_shared();
            names.dedup();
            let there = |at: usize| {
                let own = after(&motion_of(&person.trs), &motion_of(&place));
                person_track.map_or_else(|| own, |track| after(&motion_of(on(track, at)), &own))
            };
            for name in names {
                if let Some((_, other)) = owners.iter().find(|(known, _)| *known == name) {
                    return Err(format!("{other} and {} both take {name}, and one of them can. Take \"take\" out of the other line", person.name));
                }
                let Some((thing, track)) = self.nodes_in_time().find(|(node, _)| node.name == name && self.get_part(name).is_ok()) else {
                    lost.push(format!("{} takes '{name}', which is not in the scene any more", person.name));
                    continue;
                };
                if track.is_some() || self.is_on_a_joint(name) {
                    let by = if track.is_some() { "animate()" } else { "a joint" };
                    return Err(format!("{name} already moves with {by}, so {} cannot take it. Take {by} out of its line, or \"take\" out of the line of {}", person.name, person.name));
                }
                let bounds = thing.mesh.aabb();
                let middle = thing.trs.apply_point((bounds.min + bounds.max) * 0.5);
                let from_them = back(&there(0)).map(|back| middle.mul_mat3(&back.turn) + Vec3::from_array(back.shift));
                let first = skin.deeds.iter().find(|deed| deed.verb == Verb::Take && deed.thing.as_deref() == Some(name));
                if first.zip(from_them).is_none_or(|(deed, middle)| (deed.at - middle).len() > SAME_PLACE) {
                    lost.push(format!("{name} is not where {} takes it, so it stays where it is. Run the line of {} again, after the last change of {name}", person.name, person.name));
                    continue;
                }
                owners.push((name, person.name));
                taken.push((name.to_string(), skin.track_of(name, middle, &instants, &there)));
            }
        }
        Ok((taken, lost))
    }
}

/// How far a thing can be from where someone takes it, in metres. The numbers of the question are rounded.
const SAME_PLACE: f64 = 2e-3;

impl Skin {
    /// How a thing goes with the hands that take it. It stands upright and turns with the hand, as a full cup.
    /// `middle` is where it is first, and `there` takes the body to the scene at each of the instants.
    fn track_of(&self, name: &str, middle: Vec3, instants: &[Instant], there: &dyn Fn(usize) -> Motion) -> Track {
        let mut grips = self.deeds.iter().filter(|deed| deed.thing.as_deref() == Some(name)).filter_map(|deed| Some((deed.moment?, deed))).peekable();
        // The middle now, how far it turned, and the hand with where the middle is in it
        let (mut now, mut turned) = (middle, 0.0);
        let mut held: Option<(usize, Vec3, f64)> = None;
        instants.iter().enumerate().map(|(at, instant)| {
            let hand = held.map(|(bone, ..)| self.hand(bone, instant.second, &there(at)));
            if let (Some((_, inside, yaw)), Some((motion, heading))) = (&mut held, &hand) {
                now = inside.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift);
                turned += (heading - *yaw + PI).rem_euclid(TAU) - PI;
                *yaw = *heading;
            }
            while let Some((_, deed)) = grips.next_if(|(when, _)| *when as f64 / MOMENTS_PER_SECOND <= instant.second + 1e-9) {
                held = None;
                if deed.verb == Verb::Take {
                    let Some(bone) = self.bones.iter().position(|bone| bone.name == deed.hand.replace(' ', "_")) else { continue };
                    let (motion, heading) = self.hand(bone, instant.second, &there(at));
                    held = back(&motion).map(|back| (bone, now.mul_mat3(&back.turn) + Vec3::from_array(back.shift), heading));
                }
            }
            let (sin, cos) = (0.5 * turned).sin_cos();
            let mut trs = Trs { rotation: [0.0, 0.0, sin, cos], ..Trs::IDENTITY };
            trs.translation = (now - trs.apply_point(middle)).to_array();
            trs
        }).collect()
    }

    /// Where a hand is in the scene, and to which side its fingers point.
    fn hand(&self, bone: usize, seconds: f64, there: &Motion) -> (Motion, f64) {
        let motion = after(there, &self.motions(seconds)[bone]);
        let knuckle = format!("{}_middle_1", self.bones[bone].name);
        let fingers = self.bones.iter().find(|bone| bone.name == knuckle).map_or(Vec3::ZERO, |knuckle| knuckle.at - self.bones[bone].at);
        let way = fingers.mul_mat3(&motion.turn);
        (motion, way.y.atan2(way.x))
    }
}

/// From the body to the glTF space of a node, and the way of a bone from there to its own place before any pose.
pub(crate) fn to_file(place: &Trs, yup: bool, scale: f64) -> Motion {
    let turn = if yup { [[1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0]] } else { Motion::REST.turn };
    let space = Motion { turn: turn.map(|row| row.map(|number| number * scale)), shift: [0.0; 3] };
    after(&space, &Motion { turn: place.linear_mat3(), shift: place.translation })
}

/// The matrix of a file that takes a node back to a bone, column by column.
pub(crate) fn bind(space: &Motion, bone: &Bone) -> Option<[f64; 16]> {
    let Motion { turn, shift } = back(space)?;
    let shift = (Vec3::from_array(shift) - bone.at).to_array();
    Some(std::array::from_fn(|at| match (at / 4, at % 4) {
        (3, 3) => 1.0,
        (_, 3) => 0.0,
        (3, row) => shift[row],
        (column, row) => turn[row][column],
    }))
}

