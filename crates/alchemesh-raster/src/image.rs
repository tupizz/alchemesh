//! Images on surfaces: read from a file, made smaller for surfaces far away, and sampled.

use crate::png_read;
use crate::jpeg;
use std::sync::OnceLock;

/// Width, height and pixels.
pub(crate) type Pixels = (usize, usize, Vec<[u8; 4]>);

/// The two ways between light and the numbers of an image file (sRGB).
pub(crate) struct Tones {
    linear: [f32; 256],
    /// Indexed by the square root of the light, where the curve is almost straight.
    srgb: [u8; 1025],
}

impl Tones {
    pub fn get() -> &'static Self {
        static TONES: OnceLock<Tones> = OnceLock::new();
        TONES.get_or_init(|| Self {
            linear: std::array::from_fn(|i| to_linear(i as f32 / 255.0)),
            srgb: std::array::from_fn(|i| {
                let light = (i as f32 / 1024.0).powi(2);
                let v = if light <= 0.003_130_8 { light * 12.92 } else { 1.055 * light.powf(1.0 / 2.4) - 0.055 };
                (v * 255.0).round() as u8
            }),
        })
    }

    pub fn write(&self, light: [f32; 3]) -> [u8; 3] {
        light.map(|v| self.srgb[(v.clamp(0.0, 1.0).sqrt() * 1024.0 + 0.5) as usize])
    }
}

/// A display colour from 0 to 1 as light.
pub fn to_linear(v: f32) -> f32 {
    if v <= 0.040_45 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}

/// What happens outside of the image, in each direction.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wrap {
    Repeat,
    Mirror,
    Clamp,
}

#[derive(Clone, Debug)]
struct Level {
    w: usize,
    h: usize,
    rgba: Vec<[u8; 4]>,
}

/// An image that surfaces can show, with a copy at each half of its size.
#[derive(Clone, Debug)]
pub struct Image {
    levels: Vec<Level>,
    /// The alpha of its most see-through pixel, from 0 to 1.
    pub least_alpha: f32,
}

impl Image {
    /// Reading a larger one would take more memory than a preview is worth.
    const MOST_PIXELS: usize = 1 << 25;

    /// Reads a PNG or JPEG file. An image with more than
    /// `side` pixels on a side is kept at half of its size, or less.
    ///
    /// # Errors
    /// Says what the file is when it is damaged, too large, or of a kind that is not read.
    pub fn read(file: &[u8], side: usize) -> Result<Self, String> {
        let (w, h, rgba) = if file.starts_with(&[0xFF, 0xD8]) {
            jpeg::read(file, Self::MOST_PIXELS)?
        } else {
            png_read::read(file, Self::MOST_PIXELS)?
        };
        Ok(Self::new(w, h, rgba, side))
    }

    /// Put a linear glTF map in the same storage as a colour image, before filtering.
    ///
    /// # Errors
    /// Returns the PNG reader's error for an invalid or oversized map.
    pub fn read_finish(file: &[u8], side: usize) -> Result<Self, String> {
        let (w, h, mut pixels) = png_read::read(file, Self::MOST_PIXELS)?;
        let tones = Tones::get();
        for pixel in &mut pixels {
            let [r, g, b, _] = *pixel;
            pixel[..3].copy_from_slice(&tones.write([r, g, b].map(|v| f32::from(v) / 255.0)));
        }
        Ok(Self::new(w, h, pixels, side))
    }

    /// `rgba` has `w * h` pixels, first row at the top.
    pub fn new(w: usize, h: usize, rgba: Vec<[u8; 4]>, side: usize) -> Self {
        assert!(w > 0 && h > 0 && rgba.len() == w * h, "{w} x {h} is not {} pixels", rgba.len());
        let least_alpha = f32::from(rgba.iter().fold(255, |least, pixel| pixel[3].min(least))) / 255.0;
        let mut last = Level { w, h, rgba };
        while last.w.max(last.h) > side.max(1) {
            last = last.half();
        }
        let mut levels = vec![last];
        while let Some(last) = levels.last().filter(|l| l.w.max(l.h) > 1) {
            let next = last.half();
            levels.push(next);
        }
        Self { levels, least_alpha }
    }

    /// How many pixels it keeps, with its smaller copies.
    pub fn pixels(&self) -> usize {
        self.levels.iter().map(|l| l.rgba.len()).sum()
    }

    /// Colour (as light) and opacity at `uv`, where `(0, 0)` is the upper left corner.
    /// `area` is how much of the image, from 0 to 1, one pixel of the picture covers.
    pub(crate) fn sample(&self, uv: [f32; 2], area: f32, wrap: [Wrap; 2], sharp: bool) -> [f32; 4] {
        let first = &self.levels[0];
        let texels = area * (first.w * first.h) as f32;
        let level = if texels > 1.0 { (0.5 * texels.log2() + 0.5) as usize } else { 0 };
        let level = &self.levels[level.min(self.levels.len() - 1)];
        let half = if sharp { 0.0 } else { 0.5 };
        let [x, y] = [uv[0] * level.w as f32 - half, uv[1] * level.h as f32 - half];
        let [x0, y0] = [x.floor(), y.floor()];
        let at = |dx: f32, dy: f32| {
            let column = wrap[0].place(x0 + dx, level.w);
            let row = wrap[1].place(y0 + dy, level.h);
            level.rgba[row * level.w + column]
        };
        let tones = &Tones::get().linear;
        let read = |[r, g, b, a]: [u8; 4]| {
            [tones[usize::from(r)], tones[usize::from(g)], tones[usize::from(b)], f32::from(a) / 255.0]
        };
        if sharp {
            return read(at(0.0, 0.0));
        }
        let (fx, fy) = (x - x0, y - y0);
        let [a, b, c, d] = [at(0.0, 0.0), at(1.0, 0.0), at(0.0, 1.0), at(1.0, 1.0)].map(read);
        std::array::from_fn(|k| {
            let above = a[k] + (b[k] - a[k]) * fx;
            let below = c[k] + (d[k] - c[k]) * fx;
            above + (below - above) * fy
        })
    }
}

impl Level {
    /// Each pixel is the light of the four that it replaces.
    fn half(&self) -> Self {
        let tones = Tones::get();
        let (w, h) = ((self.w / 2).max(1), (self.h / 2).max(1));
        let mut rgba = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let (x1, y1) = ((2 * x + 1).min(self.w - 1), (2 * y + 1).min(self.h - 1));
                let four = [(2 * y).min(y1), y1]
                    .map(|v| [(2 * x).min(x1), x1].map(|u| self.rgba[v * self.w + u]));
                let four = [four[0][0], four[0][1], four[1][0], four[1][1]];
                let light = std::array::from_fn(|k| {
                    four.iter().map(|p| tones.linear[usize::from(p[k])]).sum::<f32>() * 0.25
                });
                let [r, g, b] = tones.write(light);
                let a = four.iter().map(|p| u32::from(p[3])).sum::<u32>() / 4;
                rgba.push([r, g, b, a as u8]);
            }
        }
        Self { w, h, rgba }
    }
}

impl Wrap {
    fn place(self, at: f32, size: usize) -> usize {
        // A huge or undefined coordinate saturates, so the remainder is always inside.
        let (at, size) = (at as i64, size as i64);
        if (0..size).contains(&at) {
            return at as usize;
        }
        (match self {
            Self::Repeat => at.rem_euclid(size),
            Self::Clamp => at.clamp(0, size - 1),
            Self::Mirror => {
                let turn = at.rem_euclid(2 * size);
                turn.min(2 * size - 1 - turn)
            }
        }) as usize
    }
}

/// A PNG label on paint or a repeating pattern, before filtering or shrinking can mix in the hidden RGB.
/// Keep the original bytes when every pixel is opaque or the image cannot be read.
pub fn png_over(file: &[u8], paint: [f32; 3], pattern: Option<&[u8]>) -> Option<Vec<u8>> {
    let (w, h, pixels) = clear_pixels(file)?;
    let tones = Tones::get();
    let base = paint.map(to_linear);
    let pattern = pattern.and_then(|file| png_read::read(file, Image::MOST_PIXELS).ok());
    // A tiny logo must not shrink the joints of the wall to a single colour.
    let (width, height) = pattern.as_ref()
        .map(|(pw, ph, _)| (w.max(*pw), h.max(*ph)))
        .filter(|(x, y)| x.saturating_mul(*y) <= Image::MOST_PIXELS)
        .unwrap_or((w, h));
    let mut rgb = Vec::with_capacity(width * height * 3);
    for at in 0..width * height {
        let (ink, base) = if let Some((pw, ph, ref brick)) = pattern {
            let (x, y) = (at % width, at / width);
            let along = |x: usize, w: usize, width: usize| ((x as u64 * w as u64) / width as u64) as usize;
            let sample = |w, h| along(y, h, height) * w + along(x, w, width);
            let ground: [u8; 4] = brick[sample(pw, ph)];
            (pixels[sample(w, h)], std::array::from_fn(|i| base[i] * tones.linear[usize::from(ground[i])]))
        } else {
            (pixels[at], base)
        };
        let [r, g, b, alpha] = ink;
        let a = f32::from(alpha) / 255.0;
        let ink = [r, g, b];
        rgb.extend(if alpha == 255 {
            ink
        } else {
            tones.write(std::array::from_fn(|i| a * tones.linear[usize::from(ink[i])] + (1.0 - a) * base[i]))
        });
    }
    Some(rgb_png(width, height, rgb))
}

fn rgb_png(w: usize, h: usize, rgb: Vec<u8>) -> Vec<u8> {
    crate::Framebuffer { w, h, rgb, ..crate::Framebuffer::new() }.to_png()
}

/// glTF reads transmission from red, roughness from green and metalness from blue.
/// Transmission and metalness multiply the surface factors. Roughness is absolute.
pub fn ink_finish(file: &[u8], roughness: f32) -> (bool, Vec<u8>) {
    // Keep the original factors for a later change of label.
    let Some((w, h, pixels)) = clear_pixels(file) else {
        return (false, rgb_png(1, 1, vec![0, 128, 0]));
    };
    let mut rgb = Vec::with_capacity(w * h * 3);
    for [_, _, _, a] in pixels {
        let gap = 255 - a;
        let rough = f32::from(gap) * roughness + f32::from(a) * 0.5;
        rgb.extend([gap, rough.round() as u8, gap]);
    }
    (true, rgb_png(w, h, rgb))
}

/// Whether something behind a PNG shows through it.
pub fn png_has_clear(file: &[u8]) -> bool {
    clear_pixels(file).is_some()
}

/// The pixels of a PNG, when one of them is not opaque.
fn clear_pixels(file: &[u8]) -> Option<Pixels> {
    if !matches!(file.get(25), Some(4 | 6)) {
        // Other PNGs can mark a colour or palette entries transparent before the first IDAT.
        let mut chunks = file.get(8..)?;
        loop {
            match chunks.get(4..8)? {
                b"tRNS" => break,
                b"IDAT" => return None,
                _ => {
                    let len = u32::from_be_bytes(chunks[..4].try_into().ok()?) as usize;
                    chunks = chunks.get(12usize.checked_add(len)?..)?;
                }
            }
        }
    }
    let (w, h, pixels) = png_read::read(file, Image::MOST_PIXELS).ok()?;
    if pixels.iter().all(|p| p[3] == 255) {
        return None;
    }
    Some((w, h, pixels))
}
