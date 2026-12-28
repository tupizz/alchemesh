//! Places: where something is and how it is turned.

use alchemesh_geometry::math::Vec3;

/// A turn as glTF writes it: x, y, z, w.
pub(crate) type Turn = [f64; 4];

pub(crate) const STILL: Turn = [0.0, 0.0, 0.0, 1.0];

/// Where a node is in the scene.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    pub at: [f64; 3],
    /// A quaternion: x, y, z, w
    pub turn: [f64; 4],
    pub(crate) scale: [f64; 3],
}

impl Place {
    pub(crate) const ORIGIN: Self = Self { at: [0.0; 3], turn: STILL, scale: [1.0; 3] };

    /// A place inside this one, seen from outside. Under an uneven scale it would need a shear, so
    /// [`crate::Model`] refuses a file where something hangs from a node with one.
    pub(crate) fn of(&self, inner: &Self) -> Self {
        let scale = [0, 1, 2].map(|k| self.scale[k] * inner.scale[k]);
        Self { at: self.point(inner.at), turn: after(self.turn, inner.turn), scale }
    }

    pub(crate) fn point(&self, point: [f64; 3]) -> [f64; 3] {
        let scaled = [0, 1, 2].map(|k| self.scale[k] * point[k]);
        (Vec3::from_array(self.at) + rotate(self.turn, Vec3::from_array(scaled))).to_array()
    }
}

/// `first`, and then `last`.
pub(crate) fn after(last: Turn, first: Turn) -> Turn {
    let ([ax, ay, az, aw], [bx, by, bz, bw]) = (last, first);
    [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]
}

pub(crate) fn back([x, y, z, w]: Turn) -> Turn {
    [-x, -y, -z, w]
}

pub(crate) fn rotate(turn: Turn, vector: Vec3) -> Vec3 {
    let axis = Vec3::new(turn[0], turn[1], turn[2]);
    let across = axis.cross(vector) * 2.0;
    vector + across * turn[3] + axis.cross(across)
}

pub(crate) fn unit(turn: Turn) -> Turn {
    let size = turn.iter().map(|v| v * v).sum::<f64>().sqrt();
    if size > 0.0 { turn.map(|v| v / size) } else { STILL }
}

pub(crate) fn around(axis: [f64; 3], degrees: f64) -> Turn {
    let (sin, cos) = (degrees.to_radians() / 2.0).sin_cos();
    let axis = Vec3::from_array(axis).normalized() * sin;
    [axis.x, axis.y, axis.z, cos]
}

/// The turn at `part` of the short way from one to the other, at an even speed. `part` can be past the ends.
pub(crate) fn between(from: Turn, to: Turn, part: f64) -> Turn {
    let cos: f64 = from.iter().zip(to).map(|(a, b)| a * b).sum();
    let sign = if cos < 0.0 { -1.0 } else { 1.0 };
    let apart: [f64; 4] = std::array::from_fn(|k| sign * to[k] - from[k]);
    // From the chord, which keeps its digits when the two are almost the same.
    let angle = 2.0 * (apart.iter().map(|v| v * v).sum::<f64>().sqrt() / 2.0).min(1.0).asin();
    let (a, b) = if angle < 1e-9 { (1.0 - part, part) } else { (((1.0 - part) * angle).sin() / angle.sin(), (part * angle).sin() / angle.sin()) };
    unit(std::array::from_fn(|k| a * from[k] + b * sign * to[k]))
}

/// The turn that takes the directions `(along, side)` to two others. The sides only have to be across.
pub(crate) fn from_pair((along, side): (Vec3, Vec3), (new_along, new_side): (Vec3, Vec3)) -> Turn {
    after(frame(new_along, new_side), back(frame(along, side)))
}

/// The turn whose X is `along` and whose Y is the part of `side` across it.
fn frame(along: Vec3, side: Vec3) -> Turn {
    let x = along.normalized();
    let z = x.cross(side).normalized();
    let y = z.cross(x);
    let m = [[x.x, y.x, z.x], [x.y, y.y, z.y], [x.z, y.z, z.z]];
    let trace = m[0][0] + m[1][1] + m[2][2];
    if trace > 0.0 {
        let s = 2.0 * (trace + 1.0).sqrt();
        return unit([(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, s / 4.0]);
    }
    let i = if m[0][0] >= m[1][1] && m[0][0] >= m[2][2] { 0 } else if m[1][1] >= m[2][2] { 1 } else { 2 };
    let (j, k) = ((i + 1) % 3, (i + 2) % 3);
    let s = 2.0 * (1.0 + m[i][i] - m[j][j] - m[k][k]).max(0.0).sqrt();
    let mut turn = [0.0; 4];
    turn[i] = s / 4.0;
    turn[j] = (m[j][i] + m[i][j]) / s;
    turn[k] = (m[k][i] + m[i][k]) / s;
    turn[3] = (m[k][j] - m[j][k]) / s;
    unit(turn)
}
