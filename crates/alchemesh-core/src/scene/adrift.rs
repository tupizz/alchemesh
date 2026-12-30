//! Which parts nothing holds.
//!
//! A part is held when it reaches down to the ground, or when it touches a part that is held. The ground is z = 0,
//! or the lowest point of a scene that is higher than that: a thing alone in the air is no mistake.

use super::{ContactMesh, Scene};
use crate::math::Aabb;
use crate::spatial::Surface;

/// How much air still counts as contact, beside the size of the smaller part from corner to corner. A wheel has some
/// between it and the car, and so has a shaft in its hole.
const BESIDE: f64 = 0.08;
/// Above and below, this many times less does: there one sees that nothing carries it. What is left is 1.6 pixels in
/// a picture where the smaller part has 100.
const RISE: f64 = 5.0;
/// Comparisons of two boxes. Past this many, nobody knows what is held.
const MOST_WORK: usize = 1 << 24;
/// A look at the triangles of two parts costs as much as this many of them.
const LOOK: usize = 1 << 12;

/// A part that nothing holds, or all copies of one set that nothing holds.
#[derive(Debug, Clone, PartialEq)]
pub struct Adrift {
    pub name: String,
    /// How many copies. A part has none.
    pub copies: usize,
    /// Where it is, or the first of the copies
    pub bounds: Aabb,
    /// Those that touch each other have the same number, and stand together in the list.
    pub group: usize,
}

impl ContactMesh<'_> {
    /// The air that still counts as contact for it.
    #[inline(never)]
    fn reach(&self) -> f64 {
        BESIDE * self.bounds.size().len()
    }

    fn touches(&self, other: &Self) -> bool {
        self.surface().is_within(self.reach().min(other.reach()), other.surface())
    }

    #[inline(never)]
    fn surface(&self) -> &Surface {
        self.surface.get_or_init(|| {
            let mut mesh = self.mesh().clone();
            // A gap above or below counts for more.
            for vertex in &mut mesh.verts {
                vertex.z *= RISE;
            }
            Surface::of(&mesh)
        })
    }
}

impl Scene {
    /// What nothing holds, from left to right. Nothing when the scene is too large to tell.
    pub fn adrift(&self) -> Vec<Adrift> {
        // Joints can put together what the script writes apart.
        let shown = self.posed();
        // The shape that cut another part is still there. It can hold something, and is no news by itself.
        let parts = shown.contact_meshes(true);
        let ground = parts.iter().fold(f64::INFINITY, |low, part| low.min(part.bounds.min.z)).max(0.0);
        // The parts to look around, and the ones that nothing holds until now.
        let (mut next, mut air) = (Vec::new(), Vec::new());
        for part in &parts {
            let is_held = part.bounds.min.z <= ground + part.reach() / RISE;
            if is_held { &mut next } else { &mut air }.push(part);
        }
        let mut found: Vec<Adrift> = Vec::new();
        // The ground is the group 0.
        let mut group = 0;
        let mut left = MOST_WORK;
        loop {
            while let Some(one) = next.pop() {
                let Some(rest) = left.checked_sub(air.len()) else { return Vec::new() };
                left = rest;
                let mut k = 0;
                while let Some(&other) = air.get(k) {
                    // Copies in the air are one matter, wherever they are.
                    let mut joins = group > 0 && one.set.is_some() && one.set == other.set;
                    if !joins && one.bounds.overlaps(&other.bounds, one.reach()) {
                        left = left.saturating_sub(LOOK);
                        joins = one.touches(other);
                    }
                    if joins {
                        next.push(air.remove(k));
                    } else {
                        k += 1;
                    }
                }
                if group == 0 || shown.meta.consumed_operands.contains(one.name) {
                    continue;
                }
                let name = one.set.unwrap_or(one.name);
                match found.iter_mut().find(|known| known.name == name) {
                    Some(known) => known.copies += 1,
                    None => found.push(Adrift { name: name.into(), copies: one.set.is_some().into(), bounds: one.bounds, group }),
                }
            }
            if air.is_empty() {
                return found;
            }
            // All that the ground holds is known. The rest goes one by one, each with what it touches.
            next.push(air.remove(0));
            group += 1;
        }
    }
}
