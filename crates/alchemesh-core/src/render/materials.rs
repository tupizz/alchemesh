//! What the materials of a mesh look like in a picture, and the studio around them.

use super::OrthoCam;
use crate::math::Vec3;
use crate::mesh::{Material, Texture};
use alchemesh_raster::{to_linear, Eye, Image, Lamp, Studio, Surface, Wrap};
use std::cell::RefCell;
use std::rc::Rc;

pub(super) fn array(v: Vec3) -> [f32; 3] {
    [v.x as f32, v.y as f32, v.z as f32]
}

/// The eight brightest lights, as in the editor. Each one costs work at every visible pixel.
/// Positions use model units, but a point light's intensity is measured at one metre.
pub(super) fn lamps(scene: Option<&crate::Scene>, center: Vec3) -> Vec<Lamp> {
    use crate::SceneLightKind::{Directional, Spot};
    // A script with a sun is about the day, as in the editor.
    let Some(scene) = scene.filter(|s| !s.lights().iter().any(|light| light.kind == Directional)) else { return Vec::new() };
    let metre = scene.unit.meters_per_unit().recip();
    let mut lamps = Vec::new();
    for source in scene.lights().iter().filter(|light| light.intensity > 0.0) {
        let at = lamps.partition_point(|other: &&crate::SceneLight| other.intensity >= source.intensity);
        if at < 8 {
            lamps.insert(at, source);
            lamps.truncate(8);
        }
    }
    lamps.into_iter().map(|source| {
        // Keep this factor in sync with CANDELA in apps/playground/src/viewer/lighting/lamps.ts.
        let power = source.intensity * 0.07 * metre * metre;
        Lamp {
            at: Some(array(source.pos - center)),
            to: array((source.pos - source.target).normalized()),
            power: source.color.map(|c| to_linear(c as f32) * power.min(1e18) as f32),
            cone: (source.kind == Spot).then(|| [source.inner_cone_deg, source.outer_cone_deg].map(|angle| angle.to_radians().cos() as f32)),
        }
    }).collect()
}

/// The studio, as one camera sees it. Places are measured from `center`.
pub(super) fn studio<'a>(cam: &OrthoCam, eye: Option<Vec3>, center: Vec3, lamps: &'a [Lamp]) -> Studio<'a> {
    Studio {
        lamps,
        eye: eye.map_or(Eye::Far(array(-cam.fwd)), |eye| Eye::At(array(eye - center))),
        up: [0.0, 0.0, 1.0],
        key: array((cam.right * 0.45 + cam.up * 0.65 - cam.fwd * 0.62).normalized()),
        fill: array((cam.up * 0.3 - cam.right * 0.6 - cam.fwd * 0.5).normalized()),
    }
}

/// Whether two textures show the same pixels.
fn same(a: &Texture, b: &Texture) -> bool {
    a.data == b.data && crate::look::under(a) == crate::look::under(b)
}

/// An image that was read, from which file and how large at most.
type Known = (Texture, bool, usize, Rc<Image>);

thread_local! {
    /// The images of the last picture. A turntable and the next preview of a session use them again.
    static IMAGES: RefCell<Vec<Known>> = const { RefCell::new(Vec::new()) };
}

/// The images on the materials of a mesh, ready to be drawn.
pub(super) struct Images(Vec<Known>);

impl Images {
    /// More pixels than this are not kept for the next picture.
    const KEPT: usize = 1 << 24;

    /// `picture` is the longer side of the picture, in pixels.
    pub fn read(materials: &[Material], picture: usize) -> Self {
        // Half of an image can fill the picture and stay sharp.
        let side = 2 * picture;
        let textures = materials.iter().flat_map(|m| [
            (m.base_color_tex.as_ref(), false), (m.emissive_tex.as_ref(), false), (m.finish_tex.as_deref(), true),
        ]);
        IMAGES.with(|last| {
            let mut last = last.borrow_mut();
            let mut now: Vec<Known> = Vec::new();
            for (texture, finish) in textures {
                let Some(texture) = texture else { continue };
                if now.iter().any(|(file, data, ..)| *data == finish && same(file, texture)) {
                    continue;
                }
                let known = last.iter().find(|(file, data, size, _)| *size == side && *data == finish && same(file, texture)).cloned();
                // An image that cannot be read is magenta, which nobody takes for the real one.
                now.push(known.unwrap_or_else(|| {
                    let read = if finish { Image::read_finish } else { Image::read };
                    let image = read(&crate::look::pixels(texture), side)
                        .unwrap_or_else(|_| Image::new(1, 1, vec![[255, 0, 255, 255]], side));
                    (texture.clone(), finish, side, Rc::new(image))
                }));
            }
            last.clear();
            if now.iter().map(|(.., image)| image.pixels()).sum::<usize>() <= Self::KEPT {
                last.clone_from(&now);
            }
            Self(now)
        })
    }

    fn get(&self, texture: Option<&Texture>, finish: bool) -> Option<&Image> {
        let texture = texture?;
        self.0.iter().find(|(file, data, ..)| *data == finish && same(file, texture)).map(|(.., image)| &**image)
    }

    pub fn surface(&self, material: &Material) -> Surface<'_> {
        let clear = material.transmission.clamp(0.0, 1.0);
        let [r, g, b, _] = material.tint();
        let straight = (material.ior - 1.0) / (material.ior + 1.0);
        Surface {
            base: [r, g, b].map(|c| to_linear(c.clamp(0.0, 1.0))),
            metallic: material.metallic.clamp(0.0, 1.0),
            roughness: material.roughness.clamp(0.0, 1.0),
            reflectance: straight * straight,
            emissive: material.emissive.map(|c| to_linear(c.clamp(0.0, 1.0)) * material.emissive_strength.max(0.0)),
            // Glass and water show what is behind them in the software preview too.
            opacity: material.display_opacity(),
            glass: clear,
            image: self.get(material.base_color_tex.as_ref(), false),
            finish: self.get(material.finish_tex.as_deref(), true),
            emissive_image: self.get(material.emissive_tex.as_ref(), false),
        }
    }
}

/// How the sampler of a texture, with the numbers of glTF, repeats the image and enlarges it.
pub(super) fn sampler(texture: Option<&Texture>) -> ([Wrap; 2], bool) {
    let [enlarge, _, across, down] = texture.map_or([0; 4], |t| t.sampler);
    let wrap = |number| match number {
        33071 => Wrap::Clamp,
        33648 => Wrap::Mirror,
        _ => Wrap::Repeat,
    };
    ([wrap(across), wrap(down)], enlarge == 9728)
}
