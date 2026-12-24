//! Where a node sits: its transform, and the inverse of what is above it.

pub(crate) type V3 = [f64; 3];

/// Column vectors of the linear part, then the translation. Metres, glTF axes.
#[derive(Clone, Copy)]
pub(crate) struct Affine {
    pub cols: [V3; 3],
    pub origin: V3,
}

impl Affine {
    pub const IDENTITY: Self = Self {
        cols: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
        origin: [0.0; 3],
    };

    pub fn from_matrix(m: [f64; 16]) -> Result<Self, String> {
        if [m[3], m[7], m[11], m[15]] != [0.0, 0.0, 0.0, 1.0] {
            return Err("has a matrix with a projective part".into());
        }
        Ok(Self {
            cols: [0, 4, 8].map(|c| [m[c], m[c + 1], m[c + 2]]),
            origin: [m[12], m[13], m[14]],
        })
    }

    pub fn from_parts(origin: V3, turn: [f64; 4], scale: V3) -> Result<Self, String> {
        let norm = turn.iter().map(|v| v * v).sum::<f64>().sqrt();
        if (norm - 1.0).abs() > 1e-3 {
            return Err("has a rotation that is not a unit quaternion".into());
        }
        let [x, y, z, w] = turn.map(|v| v / norm);
        // Rotates each axis: v + 2 q x (q x v + w v).
        let q = [x, y, z];
        let mut cols = Self::IDENTITY.cols;
        for (axis, size) in cols.iter_mut().zip(scale) {
            let inner = add(cross(q, *axis), axis.map(|c| w * c));
            let turned = add(*axis, cross(q, inner).map(|c| 2.0 * c));
            *axis = turned.map(|c| c * size);
        }
        Ok(Self { cols, origin })
    }

    fn vector(&self, v: V3) -> V3 {
        [0, 1, 2].map(|i| (0..3).map(|c| self.cols[c][i] * v[c]).sum())
    }

    pub fn then(&self, child: &Self) -> Self {
        Self {
            cols: child.cols.map(|c| self.vector(c)),
            origin: add(self.vector(child.origin), self.origin),
        }
    }

    /// The local step that moves a child by `v` in the outer space. Covers rotation, uneven
    /// scale, shear and mirroring. `None` when this transform flattens space.
    pub fn undo(&self, v: V3) -> Option<V3> {
        let [x, y, z] = self.cols;
        let volume = dot(x, cross(y, z));
        let step = [cross(y, z), cross(z, x), cross(x, y)].map(|side| dot(v, side) / volume);
        (volume != 0.0 && step.iter().all(|c| c.is_finite())).then_some(step)
    }

    /// The same transform in the `f32` numbers most readers keep.
    pub fn single(self) -> Self {
        Self {
            cols: self.cols.map(|c| c.map(single)),
            origin: self.origin.map(single),
        }
    }
}

pub(crate) fn single(v: f64) -> f64 {
    f64::from(v as f32)
}

pub(crate) fn add(a: V3, b: V3) -> V3 {
    [0, 1, 2].map(|i| a[i] + b[i])
}

pub(crate) fn distance(a: V3, b: V3) -> f64 {
    let d = [0, 1, 2].map(|i| a[i] - b[i]);
    dot(d, d).sqrt()
}

fn dot(a: V3, b: V3) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}

fn cross(a: V3, b: V3) -> V3 {
    [0, 1, 2].map(|i| a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3])
}
