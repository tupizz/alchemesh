//! Triangles: which pixels one covers, how far away it is there, and what its corners say there.

use crate::framebuffer::Framebuffer;
use alchemesh_geometry::simd::F32x4;

/// Which pixel centres a screen triangle covers, decided exactly.
///
/// Vertices snap to 1/16 pixel and the edge functions are evaluated in integers, so a pixel
/// centre on an edge two triangles share is drawn by exactly one of them (a top-left rule).
/// Testing it in `f32` with a small tolerance let rounding leave such a pixel to neither.
struct TriCoverage {
    /// Per edge, for the pixel centres of the current row: a centre x is covered when
    /// `slope * x >= need`. `step` moves `need` down one row.
    edges: [(i128, i128, i128); 3],
}

impl TriCoverage {
    /// Coverage of the triangle, starting at pixel row `y`.
    fn new(p0: [f32; 3], p1: [f32; 3], p2: [f32; 3], y: i32) -> Option<Self> {
        let snap = |p: [f32; 3]| {
            let fixed = |v: f32| {
                let v = (f64::from(v) * 16.0).round();
                (v.abs() < 2f64.powi(50)).then_some(v as i128)
            };
            Some([fixed(p[0])?, fixed(p[1])?])
        };
        let (a, mut b, mut c) = (snap(p0)?, snap(p1)?, snap(p2)?);
        let area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if area == 0 {
            return None;
        }
        if area < 0 {
            std::mem::swap(&mut b, &mut c);
        }
        let py = i128::from(y) * 16 + 8;
        let edge = |from: [i128; 2], to: [i128; 2]| {
            let d = [to[0] - from[0], to[1] - from[1]];
            // Of two triangles sharing an edge, each sees it in the opposite direction:
            // exactly one of them owns the pixel centres lying on it.
            let owns = d[1] > 0 || (d[1] == 0 && d[0] < 0);
            // Edge function at the centre of pixel x in row y: k + slope * x.
            let k = d[0] * (py - from[1]) - d[1] * (8 - from[0]);
            (-16 * d[1], i128::from(!owns) - k, 16 * d[0])
        };
        Some(Self { edges: [edge(b, c), edge(c, a), edge(a, b)] })
    }

    /// First and last covered pixel column of the current row within `x0..=x1`, then
    /// moves to the next row.
    fn next_span(&mut self, x0: i32, x1: i32) -> Option<(usize, usize)> {
        let (mut lo, mut hi) = (i128::from(x0), i128::from(x1));
        for (slope, need, step) in &mut self.edges {
            let (slope, need) = (*slope, std::mem::replace(need, *need - *step));
            if slope > 0 {
                lo = lo.max(-Self::floor_div(-need, slope));
            } else if slope < 0 {
                hi = hi.min(Self::floor_div(-need, -slope));
            } else if need > 0 {
                lo = hi + 1;
            }
        }
        (lo <= hi).then_some((lo as usize, hi as usize))
    }

    /// `floor(n / d)` for `d > 0`, in 64-bit arithmetic whenever both fit, as on screen.
    fn floor_div(n: i128, d: i128) -> i128 {
        match (i64::try_from(n), i64::try_from(d)) {
            (Ok(n), Ok(d)) => i128::from(n.div_euclid(d)),
            _ => n.div_euclid(d),
        }
    }
}

/// How a perspective depth in the buffer maps back to the distance from the eye:
/// `depth * span + origin` is the negative reciprocal distance.
#[derive(Clone, Copy, Debug)]
pub struct EyeDepth {
    pub origin: f64,
    pub span: f64,
}

impl EyeDepth {
    // Invert the perspective mapping at a projected corner. With the far plane
    // at zero, both terms have the same sign, even across a large depth range.
    fn reciprocal_distance(self, depth: f32) -> f64 {
        -(f64::from(depth) * self.span + self.origin)
    }
}

/// How much each corner of a triangle counts at a pixel.
///
/// Screen barycentrics are proportional to opposite edge functions. In perspective each one is
/// weighted by the reciprocal distance of its corner from the eye.
pub(crate) struct Corners([[f64; 3]; 3]);

impl Corners {
    pub fn new(p: [[f32; 3]; 3], eye_depth: Option<EyeDepth>) -> Self {
        let [a, b, c] = p.map(|p| p.map(f64::from));
        let area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
        Self(std::array::from_fn(|i| {
            let [ax, ay, _] = p[(i + 1) % 3].map(f64::from);
            let [bx, by, _] = p[(i + 2) % 3].map(f64::from);
            let k = eye_depth.map_or(1.0, |e| e.reciprocal_distance(p[i][2])) * area.signum();
            [(ay - by) * k, (bx - ax) * k, (ax * by - ay * bx) * k]
        }))
    }

    /// The three weights at `(x, y)`, which add up to 1.
    pub fn at(&self, x: f64, y: f64) -> [f32; 3] {
        // Evaluate in f64 to avoid accumulating scanline error.
        // Snapped coverage may admit a centre just outside an unsnapped edge.
        let [a, b, c] = self.0.map(|[dx, dy, k]| (dx * x + dy * y + k).max(0.0));
        let sum = a + b + c;
        if sum > 0.0 { [a, b, c].map(|v| (v / sum) as f32) } else { [1.0, 0.0, 0.0] }
    }
}

// Anchor the screen-space gradients at the farthest perspective vertex.
// A near-plane vertex can project hundreds of thousands of pixels away.
// Subtracting it from both far vertices loses their separation in f32.
// Rotate the attributes together to preserve winding and corner colours.
fn raster_order(z0: f32, z1: f32, z2: f32) -> [usize; 3] {
    if z0 >= 0.0 || z0 >= z1.max(z2) {
        [0, 1, 2]
    } else if z1 >= z2 {
        [1, 2, 0]
    } else {
        [2, 0, 1]
    }
}

/// The pixels that a triangle covers inside of a view, and its depth there.
struct Cover {
    rows: std::ops::RangeInclusive<i32>,
    columns: [i32; 2],
    coverage: TriCoverage,
    z_row: f32,
    dz_dx: f32,
    dz_dy: f32,
}

impl Cover {
    fn new(p: [[f32; 3]; 3], vp: (i32, i32, i32, i32)) -> Option<Self> {
        let [p0, p1, p2] = raster_order(p[0][2], p[1][2], p[2][2]).map(|i| p[i]);
        let area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
        let abs_area = area.abs();
        if abs_area < 1e-4 {
            return None;
        }
        let x0 = (p0[0].min(p1[0]).min(p2[0]).floor() as i32).max(vp.0);
        let x1 = (p0[0].max(p1[0]).max(p2[0]).ceil() as i32).min(vp.2 - 1);
        let y0 = (p0[1].min(p1[1]).min(p2[1]).floor() as i32).max(vp.1);
        let y1 = (p0[1].max(p1[1]).max(p2[1]).ceil() as i32).min(vp.3 - 1);
        if x0 > x1 || y0 > y1 {
            return None;
        }
        let sign = area.signum();
        let inv_area_s = 1.0 / abs_area;

        // Exact partial derivatives of the edge functions (Pineda half-space rasterizer).
        let e1_dx = (p2[1] - p0[1]) * sign;
        let e1_dy = (p0[0] - p2[0]) * sign;
        let e2_dx = (p0[1] - p1[1]) * sign;
        let e2_dy = (p1[0] - p0[0]) * sign;
        let dz_dw1 = (p1[2] - p0[2]) * inv_area_s;
        let dz_dw2 = (p2[2] - p0[2]) * inv_area_s;

        let px0 = x0 as f32 + 0.5;
        let py0 = y0 as f32 + 0.5;
        let w1_row = ((p2[0] - px0) * (p0[1] - py0) - (p0[0] - px0) * (p2[1] - py0)) * sign;
        let w2_row = ((p0[0] - px0) * (p1[1] - py0) - (p1[0] - px0) * (p0[1] - py0)) * sign;
        Some(Self {
            rows: y0..=y1,
            columns: [x0, x1],
            coverage: TriCoverage::new(p0, p1, p2, y0)?,
            z_row: p0[2] + w1_row * dz_dw1 + w2_row * dz_dw2,
            dz_dx: e1_dx * dz_dw1 + e2_dx * dz_dw2,
            dz_dy: e1_dy * dz_dw1 + e2_dy * dz_dw2,
        })
    }

    /// Calls `draw` with each row: its number, its first and last column, and the depth of the first.
    fn each_row(mut self, mut draw: impl FnMut(usize, usize, usize, f32)) {
        let [x0, x1] = self.columns;
        for y in self.rows {
            if let Some((first, last)) = self.coverage.next_span(x0, x1) {
                draw(y as usize, first, last, self.z_row + (first - x0 as usize) as f32 * self.dz_dx);
            }
            self.z_row += self.dz_dy;
        }
    }
}

impl Framebuffer {
    /// Makes the triangle `p` the owner of the pixels where it is the nearest one so far.
    /// [`shade`](Self::shade) gives them their colours.
    pub fn place(&mut self, owner: u32, p: [[f32; 3]; 3], vp: (i32, i32, i32, i32)) {
        let Some(cover) = Cover::new(p, vp) else { return };
        let dz_dx = cover.dz_dx;
        let w = self.w;
        cover.each_row(|y, first, last, mut z| {
            let row = y * w + first..=y * w + last;
            let depths = &mut self.zbuf[row.clone()];
            let owners = &mut self.owners[row];
            let mut depths = depths.chunks_exact_mut(4);
            let mut owners = owners.chunks_exact_mut(4);
            let mut near = F32x4::step_from(z, dz_dx);
            let step = F32x4::splat(dz_dx * 4.0);
            for (depths, owners) in depths.by_ref().zip(owners.by_ref()) {
                let before = F32x4::load_slice(depths);
                let nearer = near.lt(before);
                let mask = nearer.bitmask();
                if mask == 0xF {
                    near.store_slice(depths);
                    owners.fill(owner);
                } else if mask != 0 {
                    F32x4::select(nearer, near, before).store_slice(depths);
                    for (lane, o) in owners.iter_mut().enumerate() {
                        if mask & (1 << lane) != 0 {
                            *o = owner;
                        }
                    }
                }
                near = near + step;
                z += dz_dx * 4.0;
            }
            for (depth, o) in depths.into_remainder().iter_mut().zip(owners.into_remainder()) {
                if z < *depth {
                    *depth = z;
                    *o = owner;
                }
                z += dz_dx;
            }
        });
    }

    /// Calls `draw` with the buffer, the column, the row, the index and the depth of each pixel where the
    /// triangle `p` is in front of everything that hides what is behind it.
    pub(crate) fn each_visible(
        &mut self,
        p: [[f32; 3]; 3],
        vp: (i32, i32, i32, i32),
        mut draw: impl FnMut(&mut Self, usize, usize, usize, f32),
    ) {
        let Some(cover) = Cover::new(p, vp) else { return };
        let dz_dx = cover.dz_dx;
        cover.each_row(|y, first, last, mut z| {
            for x in first..=last {
                let i = y * self.w + x;
                if z < self.zbuf[i] {
                    draw(self, x, y, i, z);
                }
                z += dz_dx;
            }
        });
    }
}
