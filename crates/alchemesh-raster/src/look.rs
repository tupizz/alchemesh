//! What colour a point of a surface has, from its material and the studio around it.
//!
//! All light is linear. A surface that gets a light of 1 straight on shows its own colour.

use crate::image::Image;

type Rgb = [f32; 3];

/// The material of a surface.
#[derive(Clone, Copy, Debug)]
pub struct Surface<'a> {
    pub base: Rgb,
    pub metallic: f32,
    pub roughness: f32,
    /// How much a surface that is not metal reflects when it is seen straight on.
    pub reflectance: f32,
    pub emissive: Rgb,
    /// How much of what is behind the surface it hides.
    pub opacity: f32,
    /// How much of `opacity` is glass, whose reflections stay whole.
    pub glass: f32,
    /// Images that multiply `base` and `emissive`.
    pub image: Option<&'a Image>,
    pub finish: Option<&'a Image>,
    pub emissive_image: Option<&'a Image>,
}

/// From where a point is seen.
#[derive(Clone, Copy, Debug)]
pub enum Eye {
    /// Every ray has this direction to the eye.
    Far([f32; 3]),
    At([f32; 3]),
}

/// Light in scene coordinates, relative to the centre of the picture. A sun has
/// no position. A spot has inner and outer cone cosines and points away from `to`.
#[derive(Clone, Debug)]
pub struct Lamp {
    pub at: Option<Rgb>,
    pub to: Rgb,
    pub power: Rgb,
    pub cone: Option<[f32; 2]>,
}

impl Lamp {
    fn incident(&self, place: Rgb) -> (Rgb, Rgb) {
        let Some(at) = self.at else { return (self.to, self.power) };
        let ray = sub(at, place);
        let distance2 = dot(ray, ray).max(1e-12);
        let to = scale(ray, distance2.sqrt().recip());
        let beam = self.cone.map_or(1.0, |[inner, outer]| {
            smooth((dot(to, self.to) - outer) / (inner - outer))
        });
        (to, scale(self.power, beam / distance2))
    }
}

/// A photo studio: a dark floor, a bright ceiling, and two lights that follow the camera.
#[derive(Clone, Debug)]
pub struct Studio<'a> {
    pub lamps: &'a [Lamp],
    pub eye: Eye,
    pub up: [f32; 3],
    pub key: [f32; 3],
    pub fill: [f32; 3],
}

/// How much of the room a surface that is not metal or glass mirrors when it is seen straight on.
const ROOM_ON_PAINT: f32 = 0.2;

/// Keep the studio share in sync with LEFT in apps/playground/src/viewer/lighting/dusk.ts.
const ROOM_WITH_LAMPS: f32 = 0.38;

/// The light that leaves a point: what the material gives, and what its gloss reflects.
pub(crate) struct Light {
    pub body: Rgb,
    pub shine: Rgb,
}

impl Studio<'_> {
    /// True when every point of a flat, plain face has one colour.
    pub(crate) fn is_even(&self) -> bool {
        matches!(self.eye, Eye::Far(_)) && self.lamps.iter().all(|light| light.at.is_none())
    }

    /// How bright the room and the two lights are in the direction `d`, blurred as `roughness` blurs a
    /// reflection.
    fn mirrored(&self, d: [f32; 3], roughness: f32) -> (f32, f32) {
        let spread = roughness * roughness;
        // The ceiling is brightest at the horizon, and the floor is darkest there.
        let height = dot(d, self.up);
        let above = smooth(0.5 + height / (0.16 + 1.9 * spread));
        let around = if height > 0.0 { 0.92 - 0.45 * height } else { 0.92 } * above + (0.07 - 0.30 * height.min(0.0)) * (1.0 - above);
        // A light box is a disc in the sky. The lobe of GGX, about twice as wide as `spread`, makes
        // it wider and as much weaker, so a rough surface reflects the same light in all.
        let soft = 0.01 + spread * (0.4 + 0.5 * spread);
        let disc = |to: [f32; 3], edge: f32, light: f32| {
            let size = 1.0 - edge;
            light * smooth(0.5 + (dot(d, to) - edge) / (2.0 * soft)) * size / (size + 2.0 * spread * spread)
        };
        (around, disc(self.key, 0.975, 14.0) + disc(self.fill, 0.985, 5.0))
    }

    /// `n` is the normal of the surface, `place` where the point is.
    pub(crate) fn light(&self, s: &Surface<'_>, base: Rgb, glow: Rgb, n: [f32; 3], place: [f32; 3]) -> Light {
        let view = match self.eye {
            Eye::Far(v) => v,
            Eye::At(eye) => unit(sub(eye, place)),
        };
        let facing = dot(n, view).clamp(1e-3, 1.0);
        let straight: Rgb = std::array::from_fn(|k| s.reflectance + (base[k] - s.reflectance) * s.metallic);
        let mut lit = [[0.0; 3]; 2];
        if !self.lamps.is_empty() {
            // Direct diffuse and GGX specular light, on top of what the room keeps.
            let [body, shine] = &mut lit;
            let alpha = (s.roughness * s.roughness).max(0.01);
            let a2 = alpha * alpha;
            let mask = |d: f32| d + (a2 + (1.0 - a2) * d * d).sqrt();
            for lamp in self.lamps {
                let (to, power) = lamp.incident(place);
                let cosine = dot(n, to);
                if cosine <= 0.0 {
                    continue;
                }
                let half = unit([to[0] + view[0], to[1] + view[1], to[2] + view[2]]);
                let nh = dot(n, half).clamp(0.0, 1.0);
                let d = 1.0 + (a2 - 1.0) * nh * nh;
                let specular = a2 / (d * d * mask(cosine) * mask(facing));
                let rim = fifth(1.0 - dot(view, half).clamp(0.0, 1.0));
                for k in 0..3 {
                    let f = straight[k] + (1.0 - straight[k]) * rim;
                    let light = cosine * power[k] * std::f32::consts::FRAC_1_PI;
                    body[k] += light * base[k] * (1.0 - s.metallic) * (1.0 - f);
                    shine[k] += light * f * specular;
                }
            }
        }
        let left = if self.lamps.is_empty() { 1.0 } else { ROOM_WITH_LAMPS };
        // Fresnel, as Schlick: everything reflects at a flat angle, less when it is rough.
        let rim = fifth(1.0 - facing);
        let gloss: Rgb = straight.map(|f| f + ((1.0 - s.roughness).max(f) - f) * rim);
        let (room, lights) = self.mirrored(sub(scale(n, 2.0 * dot(n, view)), view), s.roughness);
        // The room is as bright as metal and glass need, which have little else to show, and much brighter
        // than the light that a matte surface gets from it. Black paint that mirrored all of it would be grey.
        let paint = (1.0 - s.metallic) * (1.0 - s.glass);
        let seen = 1.0 - paint * (1.0 - ROOM_ON_PAINT) * (1.0 - rim);
        let shine: Rgb = std::array::from_fn(|k| gloss[k] * (room * seen + lights) * left + lit[1][k]);

        // A metal has no colour of its own under its reflections.
        let matte = base.map(|b| b * (1.0 - s.metallic));
        let arriving = 0.05
            + 0.09 * (0.5 + 0.5 * dot(n, self.up))
            + 0.72 * dot(n, self.key).max(0.0)
            + 0.12 * dot(n, self.fill).max(0.0);
        Light { body: std::array::from_fn(|k| matte[k] * (1.0 - gloss[k]) * arriving * left + glow[k] + lit[0][k]), shine }
    }
}

/// Keeps colours up to 0.8 as they are. Brighter ones approach white, without a change of hue.
pub(crate) fn exposed(c: Rgb) -> Rgb {
    const START: f32 = 0.8;
    const ROOM: f32 = 1.0 - START;
    let peak = c[0].max(c[1]).max(c[2]);
    if peak <= START {
        return c;
    }
    let over = peak - START;
    let kept = START + ROOM * over / (over + ROOM);
    let white = 1.0 - 1.0 / (1.0 + 0.05 * (peak - kept));
    c.map(|v| { let v = v * kept / peak; v + (kept - v) * white })
}

fn smooth(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn fifth(x: f32) -> f32 {
    let square = x * x;
    square * square * x
}

pub(crate) fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn scale(a: [f32; 3], s: f32) -> [f32; 3] {
    a.map(|v| v * s)
}

pub(crate) fn unit(a: [f32; 3]) -> [f32; 3] {
    scale(a, dot(a, a).max(1e-30).sqrt().recip())
}
