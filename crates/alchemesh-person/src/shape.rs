//! The body before it bends: how tall it is, its proportions, its face, and what the face does.

use alchemesh_geometry::math::Vec3;

use crate::number::write;
use crate::{Body, Direction, Haircut, Moves};

/// How many times the hair over an ear is made even.
const EVEN: usize = 80;

/// What makes one person different from another.
#[derive(Debug, Clone, PartialEq)]
pub struct Shape {
    /// From the sole to the top of the head, in metres
    pub height: f64,
    /// Proportions from -1 to 1, such as `waist`. The height stays.
    pub proportions: Vec<(String, f64)>,
    /// One of the faces. 0 is the one in the middle of all.
    pub face: f64,
    /// Expressions with a share from 0 to 1. They add up.
    pub expression: Vec<(String, f64)>,
    /// Hair on top of the height, and brows. Without one there are none.
    pub haircut: Option<String>,
}

impl Shape {
    /// The model was made from adults, and this is where it still looks like one.
    pub const SHORTEST: f64 = 1.45;
    pub const TALLEST: f64 = 2.05;
}

impl Default for Shape {
    fn default() -> Self {
        Self { height: 1.7, proportions: Vec::new(), face: 0.0, expression: Vec::new(), haircut: None }
    }
}

/// A person as drawn, with the arms a little away from the body, before a pose.
#[derive(Debug, Clone, PartialEq)]
pub struct Shaped {
    pub verts: Vec<Vec3>,
    /// Where the joints are, in the order of [`Body::joints`]
    pub joints: Vec<Vec3>,
    /// What each vertex follows for someone with a jaw, in the place of [`Body::weights`]
    pub(crate) jaw: Option<Vec<crate::Follows>>,
    /// The same person without proportions, when they have some
    pub(crate) middle: Option<Box<Shaped>>,
}

impl Body {
    /// Gives the body its height, its proportions and its face.
    ///
    /// # Errors
    /// Says the range of a number that is outside it, and every expression when a name is wrong.
    pub fn shape(&self, shape: &Shape) -> Result<Shaped, String> {
        self.check(shape)?;
        Ok(self.shaped(shape, shape.expression.iter().map(|(name, share)| (&**name, *share))))
    }

    pub(crate) fn check(&self, Shape { height, proportions, face, expression, haircut }: &Shape) -> Result<(), String> {
        if !(Shape::SHORTEST..=Shape::TALLEST).contains(height) {
            return Err(["the height of a person goes from ", &write(Shape::SHORTEST), " to ", &write(Shape::TALLEST), " m, and this one is ", &write(*height)].concat());
        }
        for (name, share) in proportions {
            known("proportion", name, self.proportions())?;
            within(name, *share, -1.0)?;
        }
        if !(0.0..=self.faces() as f64).contains(face) || face.fract() != 0.0 {
            return Err(["the faces of a person are the whole numbers from 0 to ", &write(self.faces() as f64), ", and this one is ", &write(*face)].concat());
        }
        if let Some(name) = haircut {
            known("haircut", name, self.haircuts())?;
        }
        for (name, share) in expression {
            known("expression", name, self.expressions())?;
            within(name, *share, 0.0)?;
        }
        Ok(())
    }

    pub(crate) fn haircut(&self, shape: &Shape) -> Option<&Haircut> {
        self.haircuts.iter().find(|cut| Some(&cut.name) == shape.haircut.as_ref())
    }

    /// Gives a body that was checked its shape. A share of an expression can be below zero here.
    pub(crate) fn shaped<'a>(&self, shape: &Shape, expression: impl Iterator<Item = (&'a str, f64)>) -> Shaped {
        let mut shaped = Shaped { verts: self.verts.clone(), joints: self.joints.iter().map(|joint| joint.at).collect(), jaw: None, middle: None };

        // A person who is 10% taller weighs about 21% more, as their height squared. So half of the growth is
        // longer bones alone, and the other half is size.
        let drawn = self.verts.iter().map(|p| p.z).fold(0.0, f64::max);
        let size = (shape.height / drawn).sqrt();
        self.taller.add(&mut shaped, drawn * (size - 1.0));

        if let Some(before) = (shape.face as usize).checked_sub(1) {
            for (part, share) in self.face_parts.iter().zip(self.mixes.iter().skip(before * self.face_parts.len())) {
                part.add(&mut shaped, *share);
            }
        }
        if let Some(cut) = self.haircut(shape) {
            cut.moves.add(&mut shaped.verts, 1.0);
        }
        for (name, share) in expression {
            for (_, moves) in self.expressions.iter().filter(|(known, _)| known == name) {
                moves.add(&mut shaped.verts, share);
            }
        }
        if let Some(cut) = self.haircut(shape) {
            even(&mut shaped.verts, &cut.over_ears);
        }
        let sized = |mut shaped: Shaped| {
            for p in shaped.verts.iter_mut().chain(&mut shaped.joints) {
                *p = *p * size;
            }
            shaped
        };
        if shape.proportions.iter().any(|(_, share)| *share != 0.0) {
            let middle = Some(Box::new(sized(shaped.clone())));
            let tall = |verts: &[Vec3]| {
                let (sole, top) = verts.iter().fold((f64::MAX, f64::MIN), |(sole, top), p| (sole.min(p.z), top.max(p.z)));
                top - sole
            };
            let before = tall(&shaped.verts);
            for (name, share) in &shape.proportions {
                for (_, direction) in self.proportions.iter().filter(|(known, _)| known == name) {
                    direction.add(&mut shaped, *share);
                }
            }
            // Another point of the head can be the highest one now, or one of the foot the lowest.
            let lost = before - tall(&shaped.verts);
            self.taller.add(&mut shaped, lost);
            shaped.middle = middle;
        }
        sized(shaped)
    }
}

/// Which place a name has among all of its kind. A wrong name gets every right one.
pub(crate) fn known<'a>(kind: &str, name: &str, all: impl Iterator<Item = &'a str>) -> Result<usize, String> {
    known_in(kind, name, &all.collect::<Vec<_>>())
}

fn known_in(kind: &str, name: &str, all: &[&str]) -> Result<usize, String> {
    all.iter().position(|known| *known == name).ok_or_else(|| ["a person has no ", kind, " '", name, "'. There are ", &all.join(", ")].concat())
}

fn within(name: &str, share: f64, least: f64) -> Result<(), String> {
    if (least..=1.0).contains(&share) { Ok(()) } else { Err(["'", name, "' goes from ", &write(least), " to 1, and this one is ", &write(share)].concat()) }
}

/// Hair lies over an ear and does not have its form, and every face has other ears. The border, where a vertex has
/// two of these faces, stays.
fn even(verts: &mut [Vec3], quads: &[[u32; 4]]) {
    let mut beside = vec![(Vec3::ZERO, 0); if quads.is_empty() { 0 } else { verts.len() }];
    for _ in 0..EVEN {
        for quad in quads {
            for at in 0..4 {
                let (sum, count) = &mut beside[quad[at] as usize];
                *sum += verts[quad[(at + 1) % 4] as usize] + verts[quad[(at + 3) % 4] as usize];
                *count += 2;
            }
        }
        for (p, (sum, count)) in verts.iter_mut().zip(&mut beside) {
            if *count >= 6 {
                *p = *sum * (1.0 / f64::from(*count));
            }
            (*sum, *count) = (Vec3::ZERO, 0);
        }
    }
}

impl Direction {
    fn add(&self, Shaped { verts, joints, .. }: &mut Shaped, share: f64) {
        self.moves.add(verts, share);
        for (p, moves) in joints.iter_mut().zip(&self.joints) {
            *p += *moves * share;
        }
    }
}

impl Moves {
    pub(crate) fn add(&self, verts: &mut [Vec3], share: f64) {
        for (p, way) in verts.iter_mut().zip(&self.ways) {
            *p += Vec3::from_array(way.map(|whole| f64::from(whole) * self.step)) * share;
        }
    }
}
