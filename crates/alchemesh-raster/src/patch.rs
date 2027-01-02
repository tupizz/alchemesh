//! Triangles that are ready for their colours, and the pass that gives each pixel its colour once.

use crate::framebuffer::{blend_pixel, Framebuffer};
use crate::image::{Tones, Wrap};
use crate::look::{dot, exposed, unit, Light, Studio, Surface};
use crate::triangle::{Corners, EyeDepth};

type Viewport = (i32, i32, i32, i32);

/// What the corners of a triangle say about the points between them.
#[derive(Clone, Copy, Debug)]
pub struct Patch<'a> {
    pub surface: &'a Surface<'a>,
    /// Where the corners are in the picture, with their depth.
    pub screen: [[f32; 3]; 3],
    /// Where they are in the scene.
    pub places: [[f32; 3]; 3],
    pub normals: [[f32; 3]; 3],
    /// Colours that multiply the one of the surface.
    pub paint: Option<[[f32; 3]; 3]>,
    /// Places in the images of the surface, and what is outside of them.
    pub uvs: Option<[[f32; 2]; 3]>,
    pub wrap: [Wrap; 2],
    /// Shows the pixels of the images as squares.
    pub sharp: bool,
    /// A cut through a solid: these two colours, in stripes, and nothing else.
    pub stripes: Option<[[u8; 3]; 2]>,
}

impl Patch<'_> {
    fn mix<const N: usize>(corners: &[[f32; N]; 3], [a, b, c]: [f32; 3]) -> [f32; N] {
        std::array::from_fn(|k| corners[0][k] * a + corners[1][k] * b + corners[2][k] * c)
    }

    /// True when all of its pixels have one colour.
    fn is_even(&self, studio: &Studio) -> bool {
        let same = |c: &[[f32; 3]; 3]| c[0] == c[1] && c[1] == c[2];
        self.uvs.is_none() && self.paint.as_ref().is_none_or(same) && same(&self.normals) && studio.is_even()
    }

    /// How much of its images one pixel covers, from 0 to 1.
    fn area(&self, corners: &Corners, x: usize, y: usize) -> f32 {
        let Some(uvs) = &self.uvs else { return 0.0 };
        let [here, right, below] = [(0.5, 0.5), (1.5, 0.5), (0.5, 1.5)]
            .map(|(dx, dy)| Self::mix(uvs, corners.at(x as f64 + dx, y as f64 + dy)));
        ((right[0] - here[0]) * (below[1] - here[1]) - (right[1] - here[1]) * (below[0] - here[0])).abs()
    }

    /// The light of a pixel, and how much of the surface is there. `area` is known when it is the
    /// same for the whole triangle, which needs an eye that is far away.
    fn light(&self, studio: &Studio, corners: &Corners, x: usize, y: usize, area: Option<f32>) -> (Light, f32, f32) {
        let weights = corners.at(x as f64 + 0.5, y as f64 + 0.5);
        let mut s = self.surface;
        let mut coated;
        let (mut base, mut glow, mut there) = (s.base, s.emissive, 1.0);
        if let Some(paint) = &self.paint {
            let paint = Self::mix(paint, weights);
            base = std::array::from_fn(|k| base[k] * paint[k]);
        }
        if let Some(uvs) = &self.uvs {
            let uv = Self::mix(uvs, weights);
            let area = area.unwrap_or_else(|| self.area(corners, x, y));
            let colour = |image: &crate::Image| image.sample(uv, area, self.wrap, self.sharp);
            if let Some([r, g, b, a]) = s.image.map(colour) {
                base = [base[0] * r, base[1] * g, base[2] * b];
                there = a;
            }
            if let Some([light, rough, metal, _]) = s.finish.map(colour) {
                coated = *s;
                coated.metallic *= metal;
                coated.roughness = rough;
                if s.glass > 0.0 {
                    coated.glass *= light;
                    coated.opacity += (1.0 - s.opacity) * (1.0 - light);
                }
                s = &coated;
            }
            if let Some([r, g, b, _]) = s.emissive_image.map(colour) {
                glow = [glow[0] * r, glow[1] * g, glow[2] * b];
            }
        }
        let normal = unit(Self::mix(&self.normals, weights));
        (studio.light(s, base, glow, normal, Self::mix(&self.places, weights)), there * s.opacity, s.glass)
    }
}

impl Framebuffer {
    /// Like [`place`](Self::place), for a triangle that is only there where its alpha is `level` or more.
    /// `alphas` are the ones of its corners, which its image multiplies.
    pub fn place_cut_out(&mut self, owner: u32, patch: &Patch<'_>, alphas: [f32; 3], level: f32, eye_depth: Option<EyeDepth>, vp: Viewport) {
        let corners = Corners::new(patch.screen, eye_depth);
        self.each_visible(patch.screen, vp, |picture, x, y, i, depth| {
            let weights = corners.at(x as f64 + 0.5, y as f64 + 0.5);
            let [mut alpha] = Patch::mix(&alphas.map(|alpha| [alpha]), weights);
            if let (Some(uvs), Some(image)) = (&patch.uvs, patch.surface.image) {
                alpha *= image.sample(Patch::mix(uvs, weights), patch.area(&corners, x, y), patch.wrap, patch.sharp)[3];
            }
            // The weights can add up to a little less than 1.
            if alpha > level - 1e-5 {
                picture.zbuf[i] = depth;
                picture.owners[i] = owner;
            }
        });
    }

    /// Colours the pixels of `vp` that a triangle owns. `patch` describes the triangle of a number
    /// that was given to [`place`](Self::place).
    pub fn shade<'a>(
        &mut self,
        vp: Viewport,
        studio: &Studio,
        eye_depth: Option<EyeDepth>,
        patch: &mut dyn FnMut(u32) -> Patch<'a>,
    ) {
        let tones = Tones::get();
        let [x0, y0, x1, y1] = [vp.0, vp.1, vp.2, vp.3].map(|v| v as usize);
        for y in y0..y1 {
            let mut x = x0;
            while x < x1 {
                let i = y * self.w + x;
                if self.zbuf[i] > 1.5 {
                    x += 1;
                    continue;
                }
                // Neighbours often belong to one triangle, so it is described once for all of them.
                let owner = self.owners[i];
                let row = i..y * self.w + x1;
                let run = self.owners[row.clone()].iter().zip(&self.zbuf[row])
                    .take_while(|(&o, &z)| o == owner && z <= 1.5)
                    .count();
                let patch = patch(owner);
                let corners = Corners::new(patch.screen, eye_depth);
                let area = studio.is_even().then(|| patch.area(&corners, x, y));
                let colour = |x: usize| {
                    let (light, ..) = patch.light(studio, &corners, x, y, area);
                    tones.write(exposed(std::array::from_fn(|k| light.body[k] + light.shine[k])))
                };
                let pixels = self.rgb[i * 3..(i + run) * 3].chunks_exact_mut(3).zip(x..);
                if let Some([light, dark]) = patch.stripes {
                    pixels.for_each(|(p, x)| p.copy_from_slice(if (x + y) % 7 < 2 { &dark } else { &light }));
                } else if patch.is_even(studio) {
                    let even = colour(x);
                    pixels.for_each(|(p, _)| p.copy_from_slice(&even));
                } else {
                    pixels.for_each(|(p, x)| p.copy_from_slice(&colour(x)));
                }
                x += run;
            }
        }
    }

    /// Draws a see-through triangle over the picture. What it covers stays visible through it.
    pub fn glaze(&mut self, patch: &Patch<'_>, studio: &Studio, eye_depth: Option<EyeDepth>, vp: Viewport) {
        let tones = Tones::get();
        let corners = Corners::new(patch.screen, eye_depth);
        self.each_visible(patch.screen, vp, |picture, x, y, i, _| {
            let (Light { body, shine }, opacity, glass) = patch.light(studio, &corners, x, y, None);
            // Glass lets through what is behind it, and still reflects everything that it reflects.
            let bright = dot(shine, [0.2126, 0.7152, 0.0722]).min(1.0);
            let whole = opacity + (1.0 - opacity) * glass * bright;
            if whole <= 1e-4 {
                return;
            }
            let shine_share = (opacity + (1.0 - opacity) * glass) / whole;
            let light = std::array::from_fn(|k| (body[k] * opacity / whole) + shine[k] * shine_share);
            let colour = tones.write(exposed(light)).map(f32::from);
            blend_pixel(&mut picture.rgb[i * 3..i * 3 + 3], picture.alpha.get_mut(i), colour, whole);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::look::Eye;

    #[test]
    fn a_see_through_diagonal_is_drawn_exactly_once_in_either_winding() {
        let black = Surface {
            base: [0.0; 3], metallic: 0.0, roughness: 1.0, reflectance: 0.0, emissive: [0.0; 3],
            opacity: 0.5, glass: 0.0, image: None, finish: None, emissive_image: None,
        };
        let dark = Studio {
            lamps: &[],
            eye: Eye::Far([0.0, 0.0, 1.0]), up: [0.0, 1.0, 0.0], key: [0.0, 0.0, 1.0], fill: [0.0, 0.0, 1.0],
        };
        let [a, b, c, d] = [[0., 0., 0.5], [9., 0., 0.5], [9., 9., 0.5], [0., 9., 0.5]];
        let mut fb = Framebuffer::new();
        for triangles in [[[a, b, c], [a, c, d]], [[c, b, a], [d, c, a]]] {
            fb.reset(9, 9);
            fb.rgb.fill(200);
            for screen in triangles {
                let patch = Patch {
                    surface: &black, screen, places: [[0.0; 3]; 3], normals: [[0.0, 0.0, 1.0]; 3], paint: None,
                    uvs: None, wrap: [Wrap::Repeat; 2], sharp: false, stripes: None,
                };
                fb.glaze(&patch, &dark, None, (0, 0, 9, 9));
            }
            // A pixel that nothing drew stays at 200, and one drawn twice falls to 50.
            assert!(fb.rgb.iter().all(|&v| v == 100));
        }
    }
}
