//! The pass over the finished depth buffer that darkens creases and draws outlines.

use crate::Framebuffer;
use alchemesh_geometry::simd::F32x4;

impl Framebuffer {
    /// Fast 4-wide SIMD screen-space ambient occlusion (cavity darkening) + outer/step depth silhouette pass.
    pub fn darken_creases_and_outlines(&mut self, vp: (i32, i32, i32, i32)) {
        let x0 = (vp.0 + 1).max(1) as usize;
        let x1 = (vp.2 - 1).min(self.w as i32 - 1) as usize;
        let y0 = (vp.1 + 1).max(1) as usize;
        let y1 = (vp.3 - 1).min(self.h as i32 - 1) as usize;
        if x0 >= x1 || y0 >= y1 {
            return;
        }
        let w = self.w;
        let zbuf = &self.zbuf;
        let v_1_5 = F32x4::splat(1.5);
        let v_045 = F32x4::splat(0.045);
        let v_0025 = F32x4::splat(0.0025);
        let v_zero = F32x4::splat(0.0);
        let v_one = F32x4::splat(1.0);
        let v_2_8 = F32x4::splat(2.8);
        let v_032 = F32x4::splat(0.32);

        for y in y0..y1 {
            let prev = &zbuf[(y - 1) * w..y * w];
            let cur = &zbuf[y * w..(y + 1) * w];
            let next = &zbuf[(y + 1) * w..(y + 2) * w];
            let rgb_row = &mut self.rgb[y * w * 3..(y + 1) * w * 3];
            let mut x = x0;
            while x + 4 <= x1 {
                let z = F32x4::load_slice(&cur[x..x + 4]);
                let fg = v_1_5.ge(z);
                if !fg.any() {
                    x += 4;
                    continue;
                }
                let n0 = F32x4::load_slice(&cur[x - 1..x + 3]);
                let n1 = F32x4::load_slice(&cur[x + 1..x + 5]);
                let n2 = F32x4::load_slice(&prev[x..x + 4]);
                let n3 = F32x4::load_slice(&next[x..x + 4]);
                let n4 = F32x4::load_slice(&prev[x - 1..x + 3]);
                let n5 = F32x4::load_slice(&prev[x + 1..x + 5]);
                let n6 = F32x4::load_slice(&next[x - 1..x + 3]);
                let n7 = F32x4::load_slice(&next[x + 1..x + 5]);

                let max_n = n0.max(n1).max(n2.max(n3)).max(n4.max(n5).max(n6.max(n7)));
                let min_n = n0.min(n1).min(n2.min(n3)).min(n4.min(n5).min(n6.min(n7)));
                let max_dz = z - min_n;
                let sil_mask = fg.and(max_n.gt(v_1_5).or(max_dz.gt(v_045)));
                let ao_mask = fg.and(max_dz.gt(v_0025));
                let any_mask = sil_mask.or(ao_mask).bitmask();
                if any_mask == 0 {
                    x += 4;
                    continue;
                }
                let sil_bits = sil_mask.bitmask();
                let ao_only_bits = ao_mask.bitmask() & !sil_bits;
                let factors = if ao_only_bits != 0 {
                    let mut occl = v_zero;
                    for nz in [n0, n1, n2, n3, n4, n5, n6, n7] {
                        let dz = z - nz;
                        occl = occl + F32x4::select(dz.gt(v_0025), dz, v_zero);
                    }
                    (v_one - (occl * v_2_8).min(v_032)).to_array()
                } else {
                    [1.0; 4]
                };
                for (lane, &factor) in factors.iter().enumerate() {
                    let bit = 1u8 << lane;
                    if (sil_bits & bit) != 0 {
                        let ci = (x + lane) * 3;
                        rgb_row[ci] = ((rgb_row[ci] as u16 * 3 + 150) >> 3) as u8;
                        rgb_row[ci + 1] = ((rgb_row[ci + 1] as u16 * 3 + 190) >> 3) as u8;
                        rgb_row[ci + 2] = ((rgb_row[ci + 2] as u16 * 3 + 260) >> 3) as u8;
                    } else if (ao_only_bits & bit) != 0 {
                        let ci = (x + lane) * 3;
                        rgb_row[ci] = (rgb_row[ci] as f32 * factor) as u8;
                        rgb_row[ci + 1] = (rgb_row[ci + 1] as f32 * factor) as u8;
                        rgb_row[ci + 2] = (rgb_row[ci + 2] as f32 * factor) as u8;
                    }
                }
                x += 4;
            }
            while x < x1 {
                let z = cur[x];
                if z > 1.5 {
                    x += 1;
                    continue;
                }
                let n0 = cur[x - 1];
                let n1 = cur[x + 1];
                let n2 = prev[x];
                let n3 = next[x];
                let n4 = prev[x - 1];
                let n5 = prev[x + 1];
                let n6 = next[x - 1];
                let n7 = next[x + 1];
                let max_n = n0.max(n1).max(n2.max(n3)).max(n4.max(n5).max(n6.max(n7)));
                let min_n = n0.min(n1).min(n2.min(n3)).min(n4.min(n5).min(n6.min(n7)));
                let max_dz = z - min_n;
                if max_n > 1.5 || max_dz > 0.045 {
                    let ci = x * 3;
                    rgb_row[ci] = ((rgb_row[ci] as u16 * 3 + 150) >> 3) as u8;
                    rgb_row[ci + 1] = ((rgb_row[ci + 1] as u16 * 3 + 190) >> 3) as u8;
                    rgb_row[ci + 2] = ((rgb_row[ci + 2] as u16 * 3 + 260) >> 3) as u8;
                } else if max_dz > 0.0025 {
                    let mut occl = 0.0f32;
                    for nz in [n0, n1, n2, n3, n4, n5, n6, n7] {
                        let dz = z - nz;
                        if dz > 0.0025 {
                            occl += dz;
                        }
                    }
                    let factor = 1.0 - (occl * 2.8).min(0.32);
                    let ci = x * 3;
                    rgb_row[ci] = (rgb_row[ci] as f32 * factor) as u8;
                    rgb_row[ci + 1] = (rgb_row[ci + 1] as f32 * factor) as u8;
                    rgb_row[ci + 2] = (rgb_row[ci + 2] as f32 * factor) as u8;
                }
                x += 1;
            }
        }
    }
}
