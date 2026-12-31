//! `move`, `rot` and `scale`: where something is, how it is turned and how large it is. A part and a set
//! of copies read them here, so they mean the same for both.

use crate::arguments::refused;
use crate::pipeline::Val;
use alchemesh_core::instancing::Trs;
use alchemesh_core::math::Vec3;
use alchemesh_core::PolyMesh;

#[derive(Debug, Clone, Copy)]
pub(crate) enum Placement {
    Move(Vec3),
    /// Degrees around X, then Y, then Z
    Turn(Vec3),
    Size(Vec3),
}

impl Placement {
    pub(crate) fn is_one(name: &str) -> bool {
        matches!(name, "move" | "translate" | "rot" | "rotate" | "scale")
    }

    /// `name` is one of [`Placement::is_one`]. A value that is left out is 0, or for a size the one before it.
    pub(crate) fn read(name: &str, values: &[Val], ctx: &str) -> Result<Self, String> {
        let number = |axis: usize| values.get(axis).map(|value| value.as_num(ctx)).transpose();
        let point = || Ok::<_, String>(Vec3::new(number(0)?.unwrap_or(0.0), number(1)?.unwrap_or(0.0), number(2)?.unwrap_or(0.0)));
        Ok(match (name, values) {
            ("move" | "translate", [point]) => Self::Move(point.as_vec3(ctx)?),
            ("move" | "translate", _) => Self::Move(point()?),
            ("rot" | "rotate", _) => Self::Turn(point()?),
            _ => {
                let x = number(0)?.ok_or_else(|| refused(ctx, "missing scale"))?;
                let y = number(1)?.unwrap_or(x);
                let z = number(2)?.unwrap_or(y);
                if [x, y, z].iter().any(|size| !size.is_finite() || size.abs() <= 1e-9) {
                    return Err(format!("{ctx}: scale requires non-zero finite axes (sx={x}, sy={y}, sz={z})"));
                }
                Self::Size(Vec3::new(x, y, z))
            }
        })
    }

    /// `change(17)` and `without(17)` are for one copy of a set.
    pub(crate) fn is_of_one_copy(name: &str) -> bool {
        matches!(name, "change" | "without")
    }

    pub(crate) fn apply(self, mesh: &mut PolyMesh) {
        match self {
            Self::Move(by) => mesh.translate(by),
            Self::Turn(degrees) => mesh.rotate_deg(degrees.x, degrees.y, degrees.z),
            Self::Size(size) => mesh.scale(size),
        }
    }

    /// The new place of a copy. The place of a copy cannot say that it leans or is inside out, so a size
    /// that would do that is refused. The error goes on after the name of the copy.
    pub(crate) fn of_copy(self, copy: &Trs) -> Result<Trs, &'static str> {
        let placed = match self {
            Self::Move(by) => copy.then_moved(by),
            Self::Turn(degrees) => copy.then_turned(degrees),
            Self::Size(size) => copy.then_scaled(size).ok_or(match size.x * size.y * size.z < 0.0 {
                true => "would be a mirror of its part. Give positive sizes",
                false => "is turned, and this size would lean it. Give the same size in every axis",
            })?,
        };
        Some(placed).filter(Trs::is_finite).ok_or("would be at a place that is not a finite number. Give smaller numbers")
    }

    /// Whether the shape is the same after this, near enough to keep its digits: a place that is far away for
    /// the size of the part loses the ones that keep a gap open (#830).
    pub(crate) fn keeps_shape(self, mesh: &PolyMesh) -> bool {
        let bounds = mesh.aabb();
        let size = bounds.size();
        let extent = size.x.max(size.y).max(size.z);
        let largest = |p: Vec3| p.x.abs().max(p.y.abs()).max(p.z.abs());
        let farthest = largest(bounds.min).max(largest(bounds.max));
        let fits = |farthest: f64| extent > 0.0 && extent.is_finite() && farthest <= 1024.0 * extent;
        match self {
            Self::Move(by) => fits(farthest + largest(by)),
            Self::Turn(_) => fits(farthest),
            Self::Size(Vec3 { x, y, z }) => x > 0.0 && x == y && y == z && fits(farthest),
        }
    }
}
