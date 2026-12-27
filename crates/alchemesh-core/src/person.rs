//! The body of a person, as `alchemesh-person` wrote it, and how its skin follows its bones.
//!
//! The engine has no body and knows no pose. The answer of the host has the mesh and, for a person who
//! moves, the bones: `alchemesh-person` says how it is written. A part keeps the question in its intents, so
//! what the person does is found again after the part went somewhere else, and is lost when its shape changed.

use crate::instancing::{select_canonical_frame, solve_trs_between, Trs};
use crate::math::Vec3;
use crate::mesh::{Material, PolyMesh, PERSON};
use crate::rig::Motion;
use crate::scene::{after, back, slerp, Timeline, MOMENTS_PER_SECOND};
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
}

impl Skin {
    /// `None` for someone who stands still.
    fn read(answer: &[u8]) -> Option<Self> {
        let Head { mut left, verts, faces, .. } = Head::read(answer)?;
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
        Some(Self { verts, bones, follows, moments: numbers.chunks_exact(4).map(|bytes| f32::from_bits(word(bytes))).collect() })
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
    /// From the axes of the person, in metres, to the scene
    place: Trs,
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
        Ok(Self { place, parts: parts.into_iter().map(|(part, at, far)| (part.to_string(), at, far)).collect() })
    }

    /// Where each part is in the scene.
    pub fn points(&self) -> Vec<(String, [f64; 3])> {
        self.parts.iter().map(|(part, at, _)| (part.clone(), self.place.apply_point(*at).to_array())).collect()
    }

    /// Where a part is for the person, and whether it is as near to its point as it can be and not there.
    pub fn own(&self, part: &str) -> Option<(Vec3, bool)> {
        self.parts.iter().find(|(name, ..)| name == part).map(|(_, at, far)| (*at, *far > 0.0))
    }

    /// A point of the scene, for the person.
    pub fn from_scene(&self, at: [f64; 3]) -> Option<Vec3> {
        let home = back(&Motion { turn: self.place.linear_mat3(), shift: self.place.translation })?;
        Some(Vec3::from_array(at).mul_mat3(&home.turn) + Vec3::from_array(home.shift))
    }
}

/// The people of a scene who move, by what was asked for each of them.
pub(crate) type People = Vec<(String, Arc<Skin>)>;

/// What was asked for the person that a mesh is, when they move.
fn moves_of(mesh: &PolyMesh) -> Option<&String> {
    mesh.intents.iter().find(|intent| intent.starts_with(PERSON) && intent.contains(";moves="))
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
    /// Finds the people who move and makes the motion of the scene as long as theirs.
    ///
    /// # Errors
    /// Asks the host for a person, as [`Self::made`] does.
    pub fn gather_people(&mut self) -> Result<(), String> {
        let known = self.timeline().map(|timeline| timeline.people.clone()).unwrap_or_default();
        let (mut people, mut still) = (People::new(), Vec::new());
        for node in self.placed_nodes() {
            let Some(asked) = moves_of(node.mesh) else { continue };
            if people.iter().all(|(there, _)| there != asked) {
                let skin = match known.iter().find(|(there, _)| there == asked) {
                    Some((_, skin)) => Arc::clone(skin),
                    None => Arc::new(Skin::read(&self.made(asked)?).ok_or("the moves of a person are cut short")?),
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
        Ok(())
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

