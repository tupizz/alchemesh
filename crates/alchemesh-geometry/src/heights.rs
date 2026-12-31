//! How high a surface is over the points of a grid, such as the ground under a tree or along a walk.

use crate::math::Vec3;
use crate::mesh::PolyMesh;

/// Points seen from above, in rows: `origin + step*i + row*j`.
#[derive(Debug, Clone, Copy)]
pub struct Grid {
    pub origin: [f64; 2],
    pub step: [f64; 2],
    pub row: [f64; 2],
    /// How many points a row has, and how many rows there are
    pub count: [usize; 2],
}

/// How far beside a triangle a point still counts as on it, in steps. Without it, a point on the edge of
/// two triangles could be on none of them.
const EDGE: f64 = 1e-9;

impl Grid {
    #[must_use]
    pub fn point(x: f64, y: f64) -> Self {
        Self { origin: [x, y], step: [1.0, 0.0], row: [0.0, 1.0], count: [1, 1] }
    }

    /// Goes to every place where the upright line through a point meets the mesh: the number of the point,
    /// the height there, and whether that face looks up. A wall that stands straight has none.
    pub fn each_height(&self, mesh: &PolyMesh, mut found: impl FnMut(usize, f64, bool)) {
        let ([ax, ay], [bx, by]) = (self.step, self.row);
        let whole = ax * by - ay * bx;
        // Where something is in the grid, in steps and in rows.
        let place = |vert: usize| {
            let Vec3 { x, y, z } = mesh.verts[vert];
            let (x, y) = (x - self.origin[0], y - self.origin[1]);
            Vec3::new((x * by - y * bx) / whole, (y * ax - x * ay) / whole, z)
        };
        // The numbers of the points between two places, as far as the grid goes.
        let between = |low: f64, high: f64, count: usize| (low - EDGE).ceil().max(0.0) as usize..((high + EDGE).floor() + 1.0).clamp(0.0, count as f64) as usize;
        for (at, face) in mesh.faces.iter().enumerate() {
            let (mut low, mut high) = (Vec3::splat(f64::MAX), Vec3::splat(f64::MIN));
            for p in face.verts.iter().map(|vert| place(*vert)) {
                (low, high) = (low.min(p), high.max(p));
            }
            let (columns, rows) = (between(low.x, high.x, self.count[0]), between(low.y, high.y, self.count[1]));
            if columns.is_empty() || rows.is_empty() {
                continue;
            }
            for corners in mesh.triangulate_face(at) {
                let [a, b, c] = corners.map(place);
                let (ab, ac) = (b - a, c - a);
                let area = ab.x * ac.y - ab.y * ac.x;
                if area == 0.0 {
                    continue;
                }
                let edge = EDGE * (1.0 + ab.len() + ac.len()) / area.abs();
                for row in rows.clone() {
                    for column in columns.clone() {
                        let (x, y) = (column as f64 - a.x, row as f64 - a.y);
                        let (to_b, to_c) = ((x * ac.y - y * ac.x) / area, (y * ab.x - x * ab.y) / area);
                        if to_b >= -edge && to_c >= -edge && to_b + to_c <= 1.0 + edge {
                            found(row * self.count[0] + column, a.z + ab.z * to_b + ac.z * to_c, area * whole > 0.0);
                        }
                    }
                }
            }
        }
    }

    /// The highest place of the mesh over each point. `None` where there is nothing.
    #[must_use]
    pub fn tops(&self, mesh: &PolyMesh) -> Vec<Option<f64>> {
        let mut tops = vec![None; self.count[0] * self.count[1]];
        self.each_height(mesh, |at, height, _| tops[at] = Some(tops[at].map_or(height, |top: f64| top.max(height))));
        tops
    }
}
