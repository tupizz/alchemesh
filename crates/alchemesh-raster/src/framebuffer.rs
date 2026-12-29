//! The image, and the lines and labels drawn over it.

/// An image being drawn, `w` by `h` pixels, first row at the top.
///
/// `alpha` is empty while the image is opaque. A pixel nothing was drawn on has depth 2.
/// `owners` says which triangle a drawn pixel belongs to.
#[derive(Clone, Debug)]
pub struct Framebuffer {
    pub w: usize,
    pub h: usize,
    pub rgb: Vec<u8>,
    pub alpha: Vec<u8>,
    pub zbuf: Vec<f32>,
    pub owners: Vec<u32>,
}

/// Whether a triangle is over a place on the screen, and nearer than it. One that the place lies on is not.
fn is_in_front(corners: [[f32; 3]; 3], place: [f32; 3], scale: f32) -> bool {
    /// Pixels. Two triangles that share a side leave nothing between them.
    const SIDE: f64 = 1e-3;
    /// Of the range of depths, for what rounding does to an edge on its own surface.
    const DEPTH: f64 = 1e-5;
    let [a, b, c] = corners.map(|p| p.map(f64::from));
    let [x, y, z] = place.map(f64::from);
    let area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if area == 0.0 {
        return false;
    }
    let mut weights = [0.0; 3];
    for (weight, [from, to]) in weights.iter_mut().zip([[b, c], [c, a], [a, b]]) {
        let [dx, dy] = [to[0] - from[0], to[1] - from[1]];
        *weight = (dx * (y - from[1]) - dy * (x - from[0])) * area.signum();
        if *weight < -SIDE * dx.hypot(dy) {
            return false;
        }
    }
    // Differences to one corner, because the depths can be much alike.
    let (db, dc) = (b[2] - a[2], c[2] - a[2]);
    let depth = a[2] + (weights[1] * db + weights[2] * dc) / area.abs();
    // The corners are rounded to `f32` on the screen too, which counts most on a steep triangle.
    let slope = ((db * (c[1] - a[1]) - dc * (b[1] - a[1])).abs() + (dc * (b[0] - a[0]) - db * (c[0] - a[0])).abs()) / area.abs();
    let widest = [a, b, c].iter().fold(1.0, |most: f64, p| most.max(p[0].abs()).max(p[1].abs()));
    z - depth > DEPTH * f64::from(scale) + slope * widest * f64::from(f32::EPSILON) * 2.0
}

impl Framebuffer {
    /// An image with no pixels, to [`reset`](Self::reset) before drawing.
    pub const fn new() -> Self {
        Self {
            w: 0,
            h: 0,
            rgb: Vec::new(),
            alpha: Vec::new(),
            zbuf: Vec::new(),
            owners: Vec::new(),
        }
    }

    pub fn reset(&mut self, w: usize, h: usize) {
        self.w = w;
        self.h = h;
        let rgb_len = w * h * 3;
        if self.rgb.len() != rgb_len {
            self.rgb.resize(rgb_len, 0);
        }
        let inv_h = 1.0f32 / (h.max(1) as f32);
        // Subtle studio vertical gradient — fill 8 pixels (24 bytes) at a time for SIMD stores
        for (y, row) in self.rgb.chunks_exact_mut(w * 3).enumerate() {
            let t = y as f32 * inv_h;
            let r = (246.0 - 12.0 * t) as u8;
            let g = (248.0 - 11.0 * t) as u8;
            let b = (252.0 - 8.0 * t) as u8;
            let pat = [
                r, g, b, r, g, b, r, g, b, r, g, b,
                r, g, b, r, g, b, r, g, b, r, g, b,
            ];
            let mut chunks = row.chunks_exact_mut(24);
            for dst in &mut chunks {
                dst.copy_from_slice(&pat);
            }
            for dst in chunks.into_remainder().chunks_exact_mut(3) {
                dst[0] = r;
                dst[1] = g;
                dst[2] = b;
            }
        }
        let z_len = w * h;
        if self.zbuf.len() != z_len {
            self.zbuf.resize(z_len, 2.0);
            self.owners.resize(z_len, 0);
        }
        // Depth spans [-1, 0] in perspective and [0, 1] otherwise. Keep 2 as the SSAO sentinel.
        self.zbuf.fill(2.0);
    }

    #[inline]
    pub fn set_px(&mut self, x: i32, y: i32, r: u8, g: u8, b: u8) {
        if x < 0 || y < 0 || x >= self.w as i32 || y >= self.h as i32 {
            return;
        }
        let idx = (y as usize * self.w + x as usize) * 3;
        self.rgb[idx] = r;
        self.rgb[idx + 1] = g;
        self.rgb[idx + 2] = b;
        if !self.alpha.is_empty() {
            self.alpha[idx / 3] = 255;
        }
    }

    /// Draws an edge where nothing is in front of it. `triangle` gives the corners of an owner.
    pub fn draw_line_z(
        &mut self,
        p0: [f32; 3],
        p1: [f32; 3],
        color: [u8; 3],
        infinity_depth: Option<f32>,
        vp: (i32, i32, i32, i32),
        triangle: &dyn Fn(u32) -> [[f32; 3]; 3],
    ) {
        let dx = p1[0] - p0[0];
        let dy = p1[1] - p0[1];
        let steps = dx.abs().max(dy.abs()).ceil() as i32;
        let max_steps = (self.w.max(self.h) * 2).max(2048) as i32;
        if steps <= 0 || steps > max_steps {
            return;
        }
        let inv = 1.0 / (steps as f32);
        for s in 0..=steps {
            let t = s as f32 * inv;
            let at = [p0[0] + dx * t, p0[1] + dy * t];
            let [x, y] = at.map(|v| v.round() as i32);
            if x < vp.0 || x >= vp.2 || y < vp.1 || y >= vp.3 {
                continue;
            }
            let z = p0[2] + (p1[2] - p0[2]) * t;
            let pi = y as usize * self.w + x as usize;
            // In perspective, z(infinity) - z is proportional to 1 / eye distance.
            // Cap the combined bias at 0.35% of that range so that a near object
            // cannot expose distant edges. Keep the original rounding at full bias.
            let scale = infinity_depth.map_or(1.0, |limit| (limit - z).clamp(0.0, 1.0));
            if z - 0.0025 * scale <= self.zbuf[pi] + 0.001 * scale
                && !self.is_covered([at[0], at[1], z], [x as usize, y as usize], scale, triangle)
            {
                let ci = pi * 3;
                if !self.alpha.is_empty() && self.alpha[pi] < 255 {
                    blend_pixel(
                        &mut self.rgb[ci..ci + 3],
                        Some(&mut self.alpha[pi]),
                        color.map(f32::from),
                        5.0 / 8.0,
                    );
                    continue;
                }
                // Crisp dark blend
                self.rgb[ci] = ((self.rgb[ci] as u16 * 3 + color[0] as u16 * 5) / 8) as u8;
                self.rgb[ci + 1] = ((self.rgb[ci + 1] as u16 * 3 + color[1] as u16 * 5) / 8) as u8;
                self.rgb[ci + 2] = ((self.rgb[ci + 2] as u16 * 3 + color[2] as u16 * 5) / 8) as u8;
            }
        }
    }

    /// Whether a triangle around the pixel is in front of this place of an edge.
    ///
    /// The depth of a pixel is the one at its centre, so an edge needs a bias to show on its own
    /// surface, and with it shows through a thin sheet too. The plane of a triangle has a depth at
    /// the place itself, and needs none. The triangle must be over that place: next to a fold or a
    /// slit, the one at the centre of the pixel is another.
    fn is_covered(&self, place: [f32; 3], [x, y]: [usize; 2], scale: f32, triangle: &dyn Fn(u32) -> [[f32; 3]; 3]) -> bool {
        let owner = |x: usize, y: usize| {
            let i = y * self.w + x;
            (self.zbuf[i] < 2.0).then(|| self.owners[i])
        };
        let is_in_front = |id: u32| is_in_front(triangle(id), place, scale);
        let middle = owner(x, y);
        if middle.is_some_and(is_in_front) {
            return true;
        }
        let mut last = middle;
        for y in y.saturating_sub(1)..(y + 2).min(self.h) {
            for x in x.saturating_sub(1)..(x + 2).min(self.w) {
                let id = owner(x, y);
                if id == middle || id == last {
                    continue;
                }
                last = id;
                if id.is_some_and(is_in_front) {
                    return true;
                }
            }
        }
        false
    }

    pub fn glyph_3x5(ch: u8) -> [u8; 5] {
        match ch.to_ascii_uppercase() {
            b'-' => [0, 0, 0b111, 0, 0],
            b'+' => [0, 0b010, 0b111, 0b010, 0],
            b'.' => [0, 0, 0, 0, 0b010],
            b':' => [0, 0b010, 0, 0b010, 0],
            b'/' => [0b001, 0b001, 0b010, 0b100, 0b100],
            b'0' => [0b111, 0b101, 0b101, 0b101, 0b111],
            b'1' => [0b010, 0b110, 0b010, 0b010, 0b111],
            b'2' => [0b111, 0b001, 0b111, 0b100, 0b111],
            b'3' => [0b111, 0b001, 0b111, 0b001, 0b111],
            b'4' => [0b101, 0b101, 0b111, 0b001, 0b001],
            b'5' => [0b111, 0b100, 0b111, 0b001, 0b111],
            b'6' => [0b111, 0b100, 0b111, 0b101, 0b111],
            b'7' => [0b111, 0b001, 0b010, 0b010, 0b010],
            b'8' => [0b111, 0b101, 0b111, 0b101, 0b111],
            b'9' => [0b111, 0b101, 0b111, 0b001, 0b111],
            b'A' => [0b010, 0b101, 0b111, 0b101, 0b101],
            b'B' => [0b110, 0b101, 0b110, 0b101, 0b110],
            b'C' => [0b011, 0b100, 0b100, 0b100, 0b011],
            b'D' => [0b110, 0b101, 0b101, 0b101, 0b110],
            b'E' => [0b111, 0b100, 0b110, 0b100, 0b111],
            b'F' => [0b111, 0b100, 0b110, 0b100, 0b100],
            b'G' => [0b011, 0b100, 0b101, 0b101, 0b011],
            b'H' => [0b101, 0b101, 0b111, 0b101, 0b101],
            b'I' => [0b111, 0b010, 0b010, 0b010, 0b111],
            b'K' => [0b101, 0b101, 0b110, 0b101, 0b101],
            b'L' => [0b100, 0b100, 0b100, 0b100, 0b111],
            b'M' => [0b101, 0b111, 0b101, 0b101, 0b101],
            b'N' => [0b101, 0b111, 0b111, 0b101, 0b101],
            b'O' => [0b111, 0b101, 0b101, 0b101, 0b111],
            b'P' => [0b110, 0b101, 0b110, 0b100, 0b100],
            b'R' => [0b110, 0b101, 0b110, 0b101, 0b101],
            b'S' => [0b011, 0b100, 0b010, 0b001, 0b110],
            b'T' => [0b111, 0b010, 0b010, 0b010, 0b010],
            b'U' => [0b101, 0b101, 0b101, 0b101, 0b111],
            b'V' => [0b101, 0b101, 0b101, 0b101, 0b010],
            b'W' => [0b101, 0b101, 0b101, 0b111, 0b101],
            b'X' => [0b101, 0b101, 0b010, 0b101, 0b101],
            b'Y' => [0b101, 0b101, 0b010, 0b010, 0b010],
            b'Z' => [0b111, 0b001, 0b010, 0b100, 0b111],
            _ => [0; 5],
        }
    }

    pub fn draw_label(&mut self, mut x: i32, y: i32, text: &str) {
        for ch in text.bytes() {
            let glyph = Self::glyph_3x5(ch);
            for (row, &bits) in glyph.iter().enumerate() {
                for col in 0..3 {
                    if (bits >> (2 - col)) & 1 != 0 {
                        for dy in 0..2 {
                            for dx in 0..2 {
                                self.set_px(x + col * 2 + dx, y + row as i32 * 2 + dy, 70, 82, 102);
                            }
                        }
                    }
                }
            }
            x += 8;
        }
    }

    pub fn draw_label_small(&mut self, mut x: i32, y: i32, text: &str, color: [u8; 3]) {
        for ch in text.bytes() {
            let glyph = Self::glyph_3x5(ch);
            for (row, &bits) in glyph.iter().enumerate() {
                for col in 0..3 {
                    if (bits >> (2 - col)) & 1 != 0 {
                        self.set_px(x + col, y + row as i32, color[0], color[1], color[2]);
                    }
                }
            }
            x += 4;
        }
    }

    pub fn draw_hline(&mut self, x0: i32, x1: i32, y: i32, color: [u8; 3], vp: (i32, i32, i32, i32)) {
        if y < vp.1 || y >= vp.3 {
            return;
        }
        let a = x0.min(x1).max(vp.0);
        let b = x0.max(x1).min(vp.2 - 1);
        for x in a..=b {
            self.set_px(x, y, color[0], color[1], color[2]);
        }
    }

    pub fn draw_vline(&mut self, x: i32, y0: i32, y1: i32, color: [u8; 3], vp: (i32, i32, i32, i32)) {
        if x < vp.0 || x >= vp.2 {
            return;
        }
        let a = y0.min(y1).max(vp.1);
        let b = y0.max(y1).min(vp.3 - 1);
        for y in a..=b {
            self.set_px(x, y, color[0], color[1], color[2]);
        }
    }

    /// Makes the pixels of `vp` opaque where something was drawn and see-through elsewhere.
    pub fn mark_drawn(&mut self, vp: (i32, i32, i32, i32)) {
        for y in vp.1 as usize..vp.3 as usize {
            let row = y * self.w + vp.0 as usize..y * self.w + vp.2 as usize;
            for (a, &z) in self.alpha[row.clone()].iter_mut().zip(&self.zbuf[row]) {
                *a = if z < 2.0 { 255 } else { 0 };
            }
        }
    }

    /// Halves the image to `w` by `h`, each pixel the average of the four it replaces.
    pub fn halve(&mut self, w: usize, h: usize) {
        self.rgb = halved::<3>(&self.rgb, self.w, w, h);
        if !self.alpha.is_empty() {
            self.alpha = halved::<1>(&self.alpha, self.w, w, h);
        }
        self.w = w;
        self.h = h;
    }
}

impl Default for Framebuffer {
    fn default() -> Self {
        Self::new()
    }
}

// PNG stores straight colour. Weight the source by its share of output opacity.
pub(crate) fn blend_pixel(dst: &mut [u8], opacity: Option<&mut u8>, src: [f32; 3], a: f32) {
    let (src_weight, dst_weight) = match opacity {
        Some(dst_a) if *dst_a != 255 => {
            let behind = (*dst_a as f32 / 255.0) * (1.0 - a);
            let out = a + behind;
            *dst_a = (out * 255.0).round() as u8;
            (a / out, behind / out)
        }
        _ => (a, 1.0 - a),
    };
    for i in 0..3 {
        dst[i] = (src[i] * src_weight + dst[i] as f32 * dst_weight).clamp(0.0, 255.0) as u8;
    }
}

fn halved<const CHANNELS: usize>(src: &[u8], src_w: usize, w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h * CHANNELS];
    for y in 0..h {
        let r0 = (y * 2) * src_w * CHANNELS;
        let r1 = (y * 2 + 1) * src_w * CHANNELS;
        let dst_row = y * w * CHANNELS;
        for x in 0..w {
            let s0 = r0 + x * 2 * CHANNELS;
            let s1 = r1 + x * 2 * CHANNELS;
            let d = dst_row + x * CHANNELS;
            for c in 0..CHANNELS {
                let sum = src[s0 + c] as u16
                    + src[s0 + CHANNELS + c] as u16
                    + src[s1 + c] as u16
                    + src[s1 + CHANNELS + c] as u16;
                out[d + c] = ((sum + 2) >> 2) as u8;
            }
        }
    }
    out
}
