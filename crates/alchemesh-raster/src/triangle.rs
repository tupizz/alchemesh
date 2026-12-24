//! Triangles: which pixels one covers, and its flat, blended or see-through colour there.

use crate::framebuffer::{blend_pixel, Framebuffer};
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

// Screen barycentrics are proportional to opposite edge functions. Weight each
// by reciprocal eye distance before normalizing, in raster order.
struct PerspectivePaint {
    edges: [[f64; 3]; 3],
    rgb: [[f32; 3]; 3],
}

impl PerspectivePaint {
    fn new(eye_depth: EyeDepth, p: [[f32; 3]; 3], rgb: [[f32; 3]; 3], sign: f32) -> Option<Self> {
        if p[0][2] == p[1][2] && p[1][2] == p[2][2] {
            return None;
        }
        let edges = std::array::from_fn(|i| {
            let [ax, ay, _] = p[(i + 1) % 3].map(f64::from);
            let [bx, by, _] = p[(i + 2) % 3].map(f64::from);
            let k = eye_depth.reciprocal_distance(p[i][2]) * f64::from(sign);
            [(ay - by) * k, (bx - ax) * k, (ax * by - ay * bx) * k]
        });
        Some(Self { edges, rgb })
    }

    fn sample(&self, x: usize, y: i32) -> [f32; 3] {
        // Evaluate at the pixel centre in f64 to avoid accumulating scanline error.
        // Snapped coverage may admit a centre just outside an unsnapped edge.
        let [a, b, c] = self.edges.map(|[dx, dy, k]| {
            (dx * (x as f64 + 0.5) + dy * (f64::from(y) + 0.5) + k).max(0.)
        });
        let scale = (a + b + c).recip();
        let [u, v] = [(b * scale) as f32, (c * scale) as f32];
        let [r0, r1, r2] = self.rgb;
        std::array::from_fn(|i| {
            (r0[i] + u * (r1[i] - r0[i]) + v * (r2[i] - r0[i])).clamp(0., 255.)
        })
    }

    fn four(&self, x: usize, y: i32) -> [[f32; 4]; 3] {
        let pixels: [_; 4] = std::array::from_fn(|i| self.sample(x + i, y));
        std::array::from_fn(|i| pixels.map(|p| p[i]))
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

impl Framebuffer {
    pub fn raster_tri_hatched(
        &mut self,
        p0: [f32; 3],
        p1: [f32; 3],
        p2: [f32; 3],
        base_color: [u8; 3],
        hatch_color: [u8; 3],
        vp: (i32, i32, i32, i32),
    ) {
        let order = raster_order(p0[2], p1[2], p2[2]);
        let [p0, p1, p2] = order.map(|i| [p0, p1, p2][i]);
        let area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
        let abs_area = area.abs();
        if abs_area < 1e-4 {
            return;
        }
        let x0 = (p0[0].min(p1[0]).min(p2[0]).floor() as i32).max(vp.0);
        let x1 = (p0[0].max(p1[0]).max(p2[0]).ceil() as i32).min(vp.2 - 1);
        let y0 = (p0[1].min(p1[1]).min(p2[1]).floor() as i32).max(vp.1);
        let y1 = (p0[1].max(p1[1]).max(p2[1]).ceil() as i32).min(vp.3 - 1);
        if x0 > x1 || y0 > y1 {
            return;
        }
        let sign = area.signum();
        let inv_area_s = 1.0 / abs_area;
        let e1_dx = (p2[1] - p0[1]) * sign;
        let e1_dy = (p0[0] - p2[0]) * sign;
        let e2_dx = (p0[1] - p1[1]) * sign;
        let e2_dy = (p1[0] - p0[0]) * sign;
        let dz_dw1 = (p1[2] - p0[2]) * inv_area_s;
        let dz_dw2 = (p2[2] - p0[2]) * inv_area_s;
        let dz_dx = e1_dx * dz_dw1 + e2_dx * dz_dw2;
        let dz_dy = e1_dy * dz_dw1 + e2_dy * dz_dw2;
        let px0 = x0 as f32 + 0.5;
        let py0 = y0 as f32 + 0.5;
        let w1_row = ((p2[0] - px0) * (p0[1] - py0) - (p0[0] - px0) * (p2[1] - py0)) * sign;
        let w2_row = ((p0[0] - px0) * (p1[1] - py0) - (p1[0] - px0) * (p0[1] - py0)) * sign;
        let mut z_row = p0[2] + w1_row * dz_dw1 + w2_row * dz_dw2;
        let x0u = x0 as usize;
        let Some(mut coverage) = TriCoverage::new(p0, p1, p2, y0) else {
            return;
        };
        for y in y0..=y1 {
            if let Some((sx0, sx1)) = coverage.next_span(x0, x1) {
                let row = y as usize * self.w;
                let mut z = z_row + (sx0 - x0u) as f32 * dz_dx;
                for x in sx0..=sx1 {
                    let pi = row + x;
                    if z < self.zbuf[pi] {
                        self.zbuf[pi] = z;
                        let col = if (x as i32 + y).rem_euclid(7) < 2 {
                            hatch_color
                        } else {
                            base_color
                        };
                        let ci = pi * 3;
                        self.rgb[ci..ci + 3].copy_from_slice(&col);
                    }
                    z += dz_dx;
                }
            }
            z_row += dz_dy;
        }
    }

    pub fn raster_tri(
        &mut self,
        p0: [f32; 3],
        p1: [f32; 3],
        p2: [f32; 3],
        color: [u8; 3],
        vp: (i32, i32, i32, i32), // (x0, y0, x1, y1)
    ) {
        let order = raster_order(p0[2], p1[2], p2[2]);
        let [p0, p1, p2] = order.map(|i| [p0, p1, p2][i]);
        let area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
        let abs_area = area.abs();
        if abs_area < 1e-4 {
            return;
        }

        let min_x = p0[0].min(p1[0]).min(p2[0]).floor() as i32;
        let max_x = p0[0].max(p1[0]).max(p2[0]).ceil() as i32;
        let min_y = p0[1].min(p1[1]).min(p2[1]).floor() as i32;
        let max_y = p0[1].max(p1[1]).max(p2[1]).ceil() as i32;

        let x0 = min_x.max(vp.0);
        let x1 = max_x.min(vp.2 - 1);
        let y0 = min_y.max(vp.1);
        let y1 = max_y.min(vp.3 - 1);
        if x0 > x1 || y0 > y1 {
            return;
        }

        let sign = area.signum();
        let inv_area_s = 1.0 / abs_area;

        // Precompute exact partial derivatives of w0, w1, w2 wrt px and py (Pineda half-space rasterizer)
        let e1_dx = (p2[1] - p0[1]) * sign;
        let e1_dy = (p0[0] - p2[0]) * sign;
        let e2_dx = (p0[1] - p1[1]) * sign;
        let e2_dy = (p1[0] - p0[0]) * sign;

        let z0_s = p0[2];
        let dz_dw1 = (p1[2] - p0[2]) * inv_area_s;
        let dz_dw2 = (p2[2] - p0[2]) * inv_area_s;
        let dz_dx = e1_dx * dz_dw1 + e2_dx * dz_dw2;
        let dz_dy = e1_dy * dz_dw1 + e2_dy * dz_dw2;

        let px0 = x0 as f32 + 0.5;
        let py0 = y0 as f32 + 0.5;
        let w1_row = ((p2[0] - px0) * (p0[1] - py0) - (p0[0] - px0) * (p2[1] - py0)) * sign;
        let w2_row = ((p0[0] - px0) * (p1[1] - py0) - (p1[0] - px0) * (p0[1] - py0)) * sign;
        let mut z_row = z0_s + w1_row * dz_dw1 + w2_row * dz_dw2;

        let c0 = color[0];
        let c1 = color[1];
        let c2 = color[2];
        let color4 = [c0, c1, c2, c0, c1, c2, c0, c1, c2, c0, c1, c2];
        let dz_dx4 = F32x4::splat(dz_dx * 4.0);

        let x0u = x0 as usize;
        let x1u = x1 as usize;
        let Some(mut coverage) = TriCoverage::new(p0, p1, p2, y0) else {
            return;
        };
        for y in y0..=y1 {
            if let Some((sx0, sx1)) = coverage.next_span(x0, x1) {
                let (s0, s1) = (sx0 - x0u, sx1 - x0u);
                let row = y as usize * self.w;
                let z_slice = &mut self.zbuf[row + x0u..=row + x1u];
                let rgb_slice = &mut self.rgb[(row + x0u) * 3..(row + x1u + 1) * 3];
                let dxf = s0 as f32;
                let mut dx = s0;
                let end = s1 + 1;
                if dx + 4 <= end {
                    let mut z_v = F32x4::step_from(z_row + dxf * dz_dx, dz_dx);
                    while dx + 4 <= end {
                        let zcur = F32x4::load_slice(&z_slice[dx..dx + 4]);
                        let pass = z_v.lt(zcur);
                        let mask = pass.bitmask();
                        if mask == 0xF {
                            z_v.store_slice(&mut z_slice[dx..dx + 4]);
                            let ci = dx * 3;
                            rgb_slice[ci..ci + 12].copy_from_slice(&color4);
                        } else if mask != 0 {
                            F32x4::select(pass, z_v, zcur).store_slice(&mut z_slice[dx..dx + 4]);
                            for lane in 0..4 {
                                if (mask & (1 << lane)) != 0 {
                                    let ci = (dx + lane) * 3;
                                    rgb_slice[ci] = c0;
                                    rgb_slice[ci + 1] = c1;
                                    rgb_slice[ci + 2] = c2;
                                }
                            }
                        }
                        z_v = z_v + dz_dx4;
                        dx += 4;
                    }
                }
                if dx < end {
                    let tf = dx as f32;
                    let mut z = z_row + tf * dz_dx;
                    while dx < end {
                        if z < z_slice[dx] {
                            z_slice[dx] = z;
                            let ci = dx * 3;
                            rgb_slice[ci] = c0;
                            rgb_slice[ci + 1] = c1;
                            rgb_slice[ci + 2] = c2;
                        }
                        z += dz_dx;
                        dx += 1;
                    }
                }
            }
            z_row += dz_dy;
        }
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "hot software triangle rasterizer taking per-vertex positions, colors, and viewport"
    )]
    pub fn raster_tri_gouraud(
        &mut self,
        eye_depth: Option<EyeDepth>,
        p0: [f32; 3],
        p1: [f32; 3],
        p2: [f32; 3],
        c0: [f32; 3],
        c1: [f32; 3],
        c2: [f32; 3],
        vp: (i32, i32, i32, i32),
    ) {
        let order = raster_order(p0[2], p1[2], p2[2]);
        let [p0, p1, p2] = order.map(|i| [p0, p1, p2][i]);
        let [c0, c1, c2] = order.map(|i| [c0, c1, c2][i]);
        let area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
        let abs_area = area.abs();
        if abs_area < 1e-4 {
            return;
        }

        let min_x = p0[0].min(p1[0]).min(p2[0]).floor() as i32;
        let max_x = p0[0].max(p1[0]).max(p2[0]).ceil() as i32;
        let min_y = p0[1].min(p1[1]).min(p2[1]).floor() as i32;
        let max_y = p0[1].max(p1[1]).max(p2[1]).ceil() as i32;

        let x0 = min_x.max(vp.0);
        let x1 = max_x.min(vp.2 - 1);
        let y0 = min_y.max(vp.1);
        let y1 = max_y.min(vp.3 - 1);
        if x0 > x1 || y0 > y1 {
            return;
        }

        let sign = area.signum();
        let inv_area_s = 1.0 / abs_area;

        let e1_dx = (p2[1] - p0[1]) * sign;
        let e1_dy = (p0[0] - p2[0]) * sign;
        let e2_dx = (p0[1] - p1[1]) * sign;
        let e2_dy = (p1[0] - p0[0]) * sign;

        let dz_dw1 = (p1[2] - p0[2]) * inv_area_s;
        let dz_dw2 = (p2[2] - p0[2]) * inv_area_s;
        let dz_dx = e1_dx * dz_dw1 + e2_dx * dz_dw2;
        let dz_dy = e1_dy * dz_dw1 + e2_dy * dz_dw2;

        let paint = eye_depth.and_then(|f| PerspectivePaint::new(f, [p0, p1, p2], [c0, c1, c2], sign));
        let dr_dw1 = (c1[0] - c0[0]) * inv_area_s;
        let dr_dw2 = (c2[0] - c0[0]) * inv_area_s;
        let dr_dx = e1_dx * dr_dw1 + e2_dx * dr_dw2;
        let dr_dy = e1_dy * dr_dw1 + e2_dy * dr_dw2;

        let dg_dw1 = (c1[1] - c0[1]) * inv_area_s;
        let dg_dw2 = (c2[1] - c0[1]) * inv_area_s;
        let dg_dx = e1_dx * dg_dw1 + e2_dx * dg_dw2;
        let dg_dy = e1_dy * dg_dw1 + e2_dy * dg_dw2;

        let db_dw1 = (c1[2] - c0[2]) * inv_area_s;
        let db_dw2 = (c2[2] - c0[2]) * inv_area_s;
        let db_dx = e1_dx * db_dw1 + e2_dx * db_dw2;
        let db_dy = e1_dy * db_dw1 + e2_dy * db_dw2;

        let px0 = x0 as f32 + 0.5;
        let py0 = y0 as f32 + 0.5;
        let w1_row = ((p2[0] - px0) * (p0[1] - py0) - (p0[0] - px0) * (p2[1] - py0)) * sign;
        let w2_row = ((p0[0] - px0) * (p1[1] - py0) - (p1[0] - px0) * (p0[1] - py0)) * sign;
        let mut z_row = p0[2] + w1_row * dz_dw1 + w2_row * dz_dw2;
        let mut r_row = c0[0] + w1_row * dr_dw1 + w2_row * dr_dw2;
        let mut g_row = c0[1] + w1_row * dg_dw1 + w2_row * dg_dw2;
        let mut b_row = c0[2] + w1_row * db_dw1 + w2_row * db_dw2;

        let zero4 = F32x4::splat(0.0);
        let c255_4 = F32x4::splat(255.0);
        let dz_dx4 = F32x4::splat(dz_dx * 4.0);
        let dr_dx4 = F32x4::splat(dr_dx * 4.0);
        let dg_dx4 = F32x4::splat(dg_dx * 4.0);
        let db_dx4 = F32x4::splat(db_dx * 4.0);

        let x0u = x0 as usize;
        let x1u = x1 as usize;
        let Some(mut coverage) = TriCoverage::new(p0, p1, p2, y0) else {
            return;
        };
        for y in y0..=y1 {
            if let Some((sx0, sx1)) = coverage.next_span(x0, x1) {
                let (s0, s1) = (sx0 - x0u, sx1 - x0u);
                let row = y as usize * self.w;
                let z_slice = &mut self.zbuf[row + x0u..=row + x1u];
                let rgb_slice = &mut self.rgb[(row + x0u) * 3..(row + x1u + 1) * 3];
                let dxf = s0 as f32;
                let mut dx = s0;
                let end = s1 + 1;
                if dx + 4 <= end {
                    let mut z_v = F32x4::step_from(z_row + dxf * dz_dx, dz_dx);
                    let mut r_v = F32x4::step_from(r_row + dxf * dr_dx, dr_dx);
                    let mut g_v = F32x4::step_from(g_row + dxf * dg_dx, dg_dx);
                    let mut b_v = F32x4::step_from(b_row + dxf * db_dx, db_dx);
                    while dx + 4 <= end {
                        let zcur = F32x4::load_slice(&z_slice[dx..dx + 4]);
                        let pass = z_v.lt(zcur);
                        let mask = pass.bitmask();
                        if mask != 0 {
                            if mask == 0xF {
                                z_v.store_slice(&mut z_slice[dx..dx + 4]);
                            } else {
                                F32x4::select(pass, z_v, zcur)
                                    .store_slice(&mut z_slice[dx..dx + 4]);
                            }
                            let [ra, ga, ba] = match &paint {
                                Some(p) => p.four(x0u + dx, y),
                                None => [r_v, g_v, b_v].map(|v| v.clamp(zero4, c255_4).to_array()),
                            };
                            if mask == 0xF {
                                let ci = dx * 3;
                                rgb_slice[ci] = ra[0] as u8;
                                rgb_slice[ci + 1] = ga[0] as u8;
                                rgb_slice[ci + 2] = ba[0] as u8;
                                rgb_slice[ci + 3] = ra[1] as u8;
                                rgb_slice[ci + 4] = ga[1] as u8;
                                rgb_slice[ci + 5] = ba[1] as u8;
                                rgb_slice[ci + 6] = ra[2] as u8;
                                rgb_slice[ci + 7] = ga[2] as u8;
                                rgb_slice[ci + 8] = ba[2] as u8;
                                rgb_slice[ci + 9] = ra[3] as u8;
                                rgb_slice[ci + 10] = ga[3] as u8;
                                rgb_slice[ci + 11] = ba[3] as u8;
                            } else {
                                for lane in 0..4 {
                                    if (mask & (1 << lane)) != 0 {
                                        let ci = (dx + lane) * 3;
                                        rgb_slice[ci] = ra[lane] as u8;
                                        rgb_slice[ci + 1] = ga[lane] as u8;
                                        rgb_slice[ci + 2] = ba[lane] as u8;
                                    }
                                }
                            }
                        }
                        z_v = z_v + dz_dx4;
                        r_v = r_v + dr_dx4;
                        g_v = g_v + dg_dx4;
                        b_v = b_v + db_dx4;
                        dx += 4;
                    }
                }
                if dx < end {
                    let tf = dx as f32;
                    let mut z = z_row + tf * dz_dx;
                    let mut r = r_row + tf * dr_dx;
                    let mut g = g_row + tf * dg_dx;
                    let mut b = b_row + tf * db_dx;
                    while dx < end {
                        if z < z_slice[dx] {
                            z_slice[dx] = z;
                            let ci = dx * 3;
                            let rgb = match &paint {
                                Some(p) => p.sample(x0u + dx, y),
                                None => [r, g, b].map(|v| v.clamp(0.0, 255.0)),
                            };
                            rgb_slice[ci..ci + 3].copy_from_slice(&rgb.map(|v| v as u8));
                        }
                        z += dz_dx;
                        r += dr_dx;
                        g += dg_dx;
                        b += db_dx;
                        dx += 1;
                    }
                }
            }
            z_row += dz_dy;
            r_row += dr_dy;
            g_row += dg_dy;
            b_row += db_dy;
        }
    }

    /// Alpha-blended Gouraud triangle rasterizer tested against opaque `zbuf` without writing depth.
    #[expect(
        clippy::too_many_arguments,
        reason = "hot alpha-blended software triangle rasterizer taking per-vertex positions, colors, alpha, and viewport"
    )]
    pub fn raster_tri_blend(
        &mut self,
        eye_depth: Option<EyeDepth>,
        p0: [f32; 3],
        p1: [f32; 3],
        p2: [f32; 3],
        c0: [f32; 3],
        c1: [f32; 3],
        c2: [f32; 3],
        alpha: f32,
        vp: (i32, i32, i32, i32),
    ) {
        let a = alpha.clamp(0.0, 1.0);
        if a <= 1e-4 {
            return;
        }
        let order = raster_order(p0[2], p1[2], p2[2]);
        let [p0, p1, p2] = order.map(|i| [p0, p1, p2][i]);
        let [c0, c1, c2] = order.map(|i| [c0, c1, c2][i]);
        let area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
        let abs_area = area.abs();
        if abs_area < 1e-4 {
            return;
        }

        let min_x = p0[0].min(p1[0]).min(p2[0]).floor() as i32;
        let max_x = p0[0].max(p1[0]).max(p2[0]).ceil() as i32;
        let min_y = p0[1].min(p1[1]).min(p2[1]).floor() as i32;
        let max_y = p0[1].max(p1[1]).max(p2[1]).ceil() as i32;

        let x0 = min_x.max(vp.0);
        let x1 = max_x.min(vp.2 - 1);
        let y0 = min_y.max(vp.1);
        let y1 = max_y.min(vp.3 - 1);
        if x0 > x1 || y0 > y1 {
            return;
        }

        let sign = area.signum();
        let inv_area_s = 1.0 / abs_area;

        let e1_dx = (p2[1] - p0[1]) * sign;
        let e1_dy = (p0[0] - p2[0]) * sign;
        let e2_dx = (p0[1] - p1[1]) * sign;
        let e2_dy = (p1[0] - p0[0]) * sign;

        let dz_dw1 = (p1[2] - p0[2]) * inv_area_s;
        let dz_dw2 = (p2[2] - p0[2]) * inv_area_s;
        let dz_dx = e1_dx * dz_dw1 + e2_dx * dz_dw2;
        let dz_dy = e1_dy * dz_dw1 + e2_dy * dz_dw2;

        let paint = eye_depth.and_then(|f| PerspectivePaint::new(f, [p0, p1, p2], [c0, c1, c2], sign));
        let dr_dw1 = (c1[0] - c0[0]) * inv_area_s;
        let dr_dw2 = (c2[0] - c0[0]) * inv_area_s;
        let dr_dx = e1_dx * dr_dw1 + e2_dx * dr_dw2;
        let dr_dy = e1_dy * dr_dw1 + e2_dy * dr_dw2;

        let dg_dw1 = (c1[1] - c0[1]) * inv_area_s;
        let dg_dw2 = (c2[1] - c0[1]) * inv_area_s;
        let dg_dx = e1_dx * dg_dw1 + e2_dx * dg_dw2;
        let dg_dy = e1_dy * dg_dw1 + e2_dy * dg_dw2;

        let db_dw1 = (c1[2] - c0[2]) * inv_area_s;
        let db_dw2 = (c2[2] - c0[2]) * inv_area_s;
        let db_dx = e1_dx * db_dw1 + e2_dx * db_dw2;
        let db_dy = e1_dy * db_dw1 + e2_dy * db_dw2;

        let px0 = x0 as f32 + 0.5;
        let py0 = y0 as f32 + 0.5;
        let w1_row = ((p2[0] - px0) * (p0[1] - py0) - (p0[0] - px0) * (p2[1] - py0)) * sign;
        let w2_row = ((p0[0] - px0) * (p1[1] - py0) - (p1[0] - px0) * (p0[1] - py0)) * sign;
        let mut z_row = p0[2] + w1_row * dz_dw1 + w2_row * dz_dw2;
        let mut r_row = c0[0] + w1_row * dr_dw1 + w2_row * dr_dw2;
        let mut g_row = c0[1] + w1_row * dg_dw1 + w2_row * dg_dw2;
        let mut b_row = c0[2] + w1_row * db_dw1 + w2_row * db_dw2;

        let zero4 = F32x4::splat(0.0);
        let c255_4 = F32x4::splat(255.0);
        let dz_dx4 = F32x4::splat(dz_dx * 4.0);
        let dr_dx4 = F32x4::splat(dr_dx * 4.0);
        let dg_dx4 = F32x4::splat(dg_dx * 4.0);
        let db_dx4 = F32x4::splat(db_dx * 4.0);

        let x0u = x0 as usize;
        let x1u = x1 as usize;
        let Some(mut coverage) = TriCoverage::new(p0, p1, p2, y0) else {
            return;
        };
        for y in y0..=y1 {
            if let Some((sx0, sx1)) = coverage.next_span(x0, x1) {
                let (s0, s1) = (sx0 - x0u, sx1 - x0u);
                let row = y as usize * self.w;
                let z_slice = &self.zbuf[row + x0u..=row + x1u];
                let rgb_slice = &mut self.rgb[(row + x0u) * 3..(row + x1u + 1) * 3];
                let dxf = s0 as f32;
                let mut dx = s0;
                let end = s1 + 1;
                if dx + 4 <= end {
                    let mut z_v = F32x4::step_from(z_row + dxf * dz_dx, dz_dx);
                    let mut r_v = F32x4::step_from(r_row + dxf * dr_dx, dr_dx);
                    let mut g_v = F32x4::step_from(g_row + dxf * dg_dx, dg_dx);
                    let mut b_v = F32x4::step_from(b_row + dxf * db_dx, db_dx);
                    while dx + 4 <= end {
                        let zcur = F32x4::load_slice(&z_slice[dx..dx + 4]);
                        let mask = z_v.lt(zcur).bitmask();
                        if mask != 0 {
                            let [ra, ga, ba] = match &paint {
                                Some(p) => p.four(x0u + dx, y),
                                None => [r_v, g_v, b_v].map(|v| v.clamp(zero4, c255_4).to_array()),
                            };
                            for lane in 0..4 {
                                if (mask & (1 << lane)) != 0 {
                                    let ci = (dx + lane) * 3;
                                    blend_pixel(
                                        &mut rgb_slice[ci..ci + 3],
                                        self.alpha.get_mut(row + x0u + dx + lane),
                                        [ra[lane], ga[lane], ba[lane]],
                                        a,
                                    );
                                }
                            }
                        }
                        z_v = z_v + dz_dx4;
                        r_v = r_v + dr_dx4;
                        g_v = g_v + dg_dx4;
                        b_v = b_v + db_dx4;
                        dx += 4;
                    }
                }
                if dx < end {
                    let tf = dx as f32;
                    let mut z = z_row + tf * dz_dx;
                    let mut r = r_row + tf * dr_dx;
                    let mut g = g_row + tf * dg_dx;
                    let mut b = b_row + tf * db_dx;
                    while dx < end {
                        if z < z_slice[dx] {
                            let ci = dx * 3;
                            blend_pixel(
                                &mut rgb_slice[ci..ci + 3],
                                self.alpha.get_mut(row + x0u + dx),
                                match &paint {
                                    Some(p) => p.sample(x0u + dx, y),
                                    None => [r, g, b].map(|v| v.clamp(0.0, 255.0)),
                                },
                                a,
                            );
                        }
                        z += dz_dx;
                        r += dr_dx;
                        g += dg_dx;
                        b += db_dx;
                        dx += 1;
                    }
                }
            }
            z_row += dz_dy;
            r_row += dr_dy;
            g_row += dg_dy;
            b_row += db_dy;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translucent_diagonal_is_blended_exactly_once_in_either_winding() {
        let a = [0., 0., 0.5];
        let b = [9., 0., 0.5];
        let c = [9., 9., 0.5];
        let d = [0., 9., 0.5];
        let black = [0.; 3];
        let mut fb = Framebuffer::new();
        for triangles in [[[a, b, c], [a, c, d]], [[c, b, a], [d, c, a]]] {
            fb.reset(9, 9);
            fb.rgb.fill(200);
            for [p, q, r] in triangles {
                fb.raster_tri_blend(None, p, q, r, black, black, black, 0.5, (0, 0, 9, 9));
            }
            // Uncovered channels stay at 200 and double-blended channels fall to 50.
            assert!(fb.rgb.iter().all(|&v| v == 100));
        }
    }
}
