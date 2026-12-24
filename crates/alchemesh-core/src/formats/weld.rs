//! Joining the corners a file repeats.

use crate::fasthash::{map_with_capacity, FastMap};
use crate::math::Vec3;
use crate::mesh::PolyMesh;

/// Gives corners at exactly the same position one vertex.
#[derive(Default)]
pub(crate) struct VertexWeld {
    ids: FastMap<(u64, u64, u64), usize>,
}

impl VertexWeld {
    pub(crate) fn with_capacity(vertices: usize) -> Self {
        Self {
            ids: map_with_capacity(vertices),
        }
    }

    /// The vertex of `mesh` at `p`, added the first time the position is seen.
    pub(crate) fn vertex(&mut self, mesh: &mut PolyMesh, p: Vec3) -> usize {
        *self
            .ids
            .entry(position_key(p))
            .or_insert_with(|| mesh.add_vert(p))
    }
}

/// One key per position, with `-0.0` equal to `0.0`. Short decimals leave the low half of an
/// `f64` empty, so the high half is folded into it for the hash, which starts from the low bits.
fn position_key(p: Vec3) -> (u64, u64, u64) {
    let key = |v: f64| {
        let bits = if v == 0.0 { 0 } else { v.to_bits() };
        bits ^ (bits >> 32)
    };
    (key(p.x), key(p.y), key(p.z))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_equal_positions_share_a_vertex() {
        let mut mesh = PolyMesh::new();
        let mut weld = VertexWeld::default();
        let next = f64::from_bits(1.0f64.to_bits() + 1);
        let ids = [
            Vec3::new(0.0, 1.0, 2.0),
            Vec3::new(-0.0, 1.0, 2.0),
            Vec3::new(0.0, next, 2.0),
            Vec3::new(1.0, 0.0, 2.0),
            Vec3::new(0.0, 1.0, 2.0),
        ]
        .map(|p| weld.vertex(&mut mesh, p));
        assert_eq!(ids, [0, 0, 1, 2, 0]);
        assert_eq!(mesh.verts.len(), 3);
    }
}
