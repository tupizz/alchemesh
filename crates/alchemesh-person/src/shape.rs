//! The body before it bends: how tall it is, and what its face does.

use alchemesh_geometry::math::Vec3;

use crate::number::write;
use crate::{Body, Moves};

/// What makes one person different from another.
#[derive(Debug, Clone, PartialEq)]
pub struct Shape {
    /// From the sole to the top of the head, in metres
    pub height: f64,
    /// Expressions with a share from 0 to 1. They add up.
    pub face: Vec<(String, f64)>,
}

impl Shape {
    /// The model was made from adults, and this is where it still looks like one.
    pub const SHORTEST: f64 = 1.45;
    pub const TALLEST: f64 = 2.05;
}

impl Default for Shape {
    fn default() -> Self {
        Self { height: 1.7, face: Vec::new() }
    }
}

/// A person as drawn, with the arms a little away from the body, before a pose.
#[derive(Debug, Clone, PartialEq)]
pub struct Shaped {
    pub verts: Vec<Vec3>,
    /// Where the joints are, in the order of [`Body::joints`]
    pub joints: Vec<Vec3>,
}

impl Body {
    /// Gives the body a height and a face.
    ///
    /// # Errors
    /// Says the range of a number that is outside it, and every expression when a name is wrong.
    pub fn shape(&self, shape: &Shape) -> Result<Shaped, String> {
        self.check(shape)?;
        Ok(self.shaped(shape.height, shape.face.iter().map(|(name, share)| (&**name, *share))))
    }

    pub(crate) fn check(&self, Shape { height, face }: &Shape) -> Result<(), String> {
        if !(Shape::SHORTEST..=Shape::TALLEST).contains(height) {
            return Err(format!("the height of a person goes from {} to {} m, and this one is {}", write(Shape::SHORTEST), write(Shape::TALLEST), write(*height)));
        }
        for (name, share) in face {
            if self.expressions().all(|known| known != name) {
                let known: Vec<_> = self.expressions().collect();
                return Err(format!("a person has no expression '{name}'. There are {}", known.join(", ")));
            }
            if !(0.0..=1.0).contains(share) {
                return Err(format!("'{name}' goes from 0 to 1, and this one is {}", write(*share)));
            }
        }
        Ok(())
    }

    /// Gives a body that was checked its height and its face. A share can be below zero here.
    pub(crate) fn shaped<'a>(&self, height: f64, face: impl Iterator<Item = (&'a str, f64)>) -> Shaped {
        let mut verts = self.verts.clone();

        // A person who is 10% taller weighs about 21% more, as their height squared. So half of the growth is
        // longer bones alone, and the other half is size.
        let drawn = self.verts.iter().map(|p| p.z).fold(0.0, f64::max);
        let size = (height / drawn).sqrt();
        let longer = drawn * (size - 1.0);
        self.taller.add(&mut verts, longer);
        let mut joints: Vec<Vec3> = self.joints.iter().zip(&self.taller_joints).map(|(joint, moves)| joint.at + *moves * longer).collect();

        for (name, share) in face {
            for (_, moves) in self.expressions.iter().filter(|(known, _)| known == name) {
                moves.add(&mut verts, share);
            }
        }
        for p in verts.iter_mut().chain(&mut joints) {
            *p = *p * size;
        }
        Shaped { verts, joints }
    }
}

impl Moves {
    fn add(&self, verts: &mut [Vec3], share: f64) {
        for (p, moves) in verts.iter_mut().zip(&self.0) {
            *p += *moves * share;
        }
    }
}
