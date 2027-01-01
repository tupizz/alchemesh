//! The materials that people know by name. The name gives what a script leaves out.

use crate::formats::svg_paint;
use crate::mesh::{Drawing, Material, Paint, Pattern, Texture};
use crate::pattern::Draw;
use std::sync::{Arc, Mutex, PoisonError, Weak};

/// One material: its names, the first of which is the one that a hint shows, its colour on a screen, how much of a metal
/// it is, how rough, how much light goes through it, and what a person sees on it.
struct Known(&'static [&'static str], u32, [f32; 3], Look);

/// What the name of the material of the ends adds to the one of the sides.
pub(crate) const END: &str = " end";

/// What a person sees on a material from near.
enum Look {
    Plain,
    Wood,
    /// How wide and high the image is, in metres, and after how much a closed wall can go on
    Drawn(Drawing, [f64; 2], f64),
}

impl Look {
    /// The drawing on the sides of a part and on the ends of its grain, and how it lies on a part, in metres.
    fn drawings(&self) -> Option<(Option<Drawing>, Pattern)> {
        let pattern = |size, step, end, drawing| Pattern { size, step, end, is_end: false, drawing };
        match *self {
            Self::Plain => None,
            Self::Wood => Some((Some(Drawing::Rings), pattern([0.4, 1.6], 0.4, Some(0.3), Drawing::Grain))),
            // Joints have a colour of their own.
            Self::Drawn(drawing, size, step) => Some((None, pattern(size, step, None, drawing))),
        }
    }
}

/// To add one, add a line.
const KNOWN: &[Known] = &[
    Known(&["steel", "stainless steel"], 0xc0c3c7, [1.0, 0.35, 0.0], Look::Plain),
    Known(&["brushed steel"], 0xb4b7bb, [1.0, 0.45, 0.0], Look::Drawn(Drawing::Brushed, [0.12, 0.12], 0.12)),
    Known(&["iron", "cast iron", "wrought iron"], 0x5b5c5f, [1.0, 0.6, 0.0], Look::Plain),
    Known(&["aluminium", "aluminum"], 0xd6d8da, [1.0, 0.4, 0.0], Look::Plain),
    Known(&["chrome"], 0xdfe1e3, [1.0, 0.06, 0.0], Look::Plain),
    Known(&["silver"], 0xe8e6e1, [1.0, 0.2, 0.0], Look::Plain),
    Known(&["titanium"], 0x9b9995, [1.0, 0.4, 0.0], Look::Plain),
    Known(&["copper"], 0xcf8260, [1.0, 0.3, 0.0], Look::Plain),
    Known(&["bronze"], 0x94693c, [1.0, 0.4, 0.0], Look::Plain),
    Known(&["brass"], 0xc2a052, [1.0, 0.3, 0.0], Look::Plain),
    Known(&["gold"], 0xf0b83e, [1.0, 0.22, 0.0], Look::Plain),
    Known(&["oak", "wood"], 0xcb975f, [0.0, 0.6, 0.0], Look::Wood),
    Known(&["walnut"], 0x764d35, [0.0, 0.55, 0.0], Look::Wood),
    Known(&["pine"], 0xf2c688, [0.0, 0.65, 0.0], Look::Wood),
    Known(&["brick", "bricks"], 0x9e4b35, [0.0, 0.9, 0.0], Look::Drawn(Drawing::Brick, [0.88, 0.6], 0.22)),
    Known(&["concrete", "cement"], 0xa3a19c, [0.0, 0.9, 0.0], Look::Drawn(Drawing::Concrete, [1.6, 1.6], 1.6)),
    Known(&["stone"], 0x8f8b84, [0.0, 0.85, 0.0], Look::Drawn(Drawing::Stone, [0.6, 0.6], 0.6)),
    Known(&["marble"], 0xeae8e4, [0.0, 0.2, 0.0], Look::Drawn(Drawing::Marble, [3.2, 3.2], 3.2)),
    Known(&["granite"], 0x7f7b79, [0.0, 0.35, 0.0], Look::Drawn(Drawing::Granite, [0.25, 0.25], 0.25)),
    Known(&["tile", "tiles"], 0xe4e5e2, [0.0, 0.2, 0.0], Look::Drawn(Drawing::Tile, [0.4, 0.4], 0.2)),
    Known(&["ceramic", "porcelain"], 0xf1efea, [0.0, 0.15, 0.0], Look::Plain),
    Known(&["plastic"], 0xd9dadc, [0.0, 0.4, 0.0], Look::Plain),
    Known(&["rubber"], 0x232325, [0.0, 0.85, 0.0], Look::Plain),
    Known(&["glass"], 0xeef6f4, [0.0, 0.05, 0.9], Look::Plain),
    Known(&["leather"], 0x7a4a2c, [0.0, 0.6, 0.0], Look::Drawn(Drawing::Leather, [0.1, 0.1], 0.1)),
    Known(&["fabric", "cloth"], 0x8b919b, [0.0, 0.95, 0.0], Look::Drawn(Drawing::Fabric, [0.06, 0.06], 0.06)),
    Known(&["paper"], 0xf4f2ec, [0.0, 0.9, 0.0], Look::Plain),
];

/// The material that people call `name`. Capitals, `_` and `-` make no difference.
#[must_use]
pub fn known_material(name: &str) -> Option<Material> {
    let Known(_, color, [metallic, roughness, transmission], _) = known(name)?;
    let [_, r, g, b] = color.to_be_bytes().map(|part| f32::from(part) / 255.0);
    Some(Material { name: name.to_string(), color: [r, g, b, 1.0], metallic: *metallic, roughness: *roughness, transmission: *transmission, ..Material::default() })
}

fn known(name: &str) -> Option<&'static Known> {
    let words = plain_name(name);
    KNOWN.iter().find(|known| known.0.contains(&words.as_str()))
}

/// Whether the material that people call `name` has a pattern, such as wood and brick.
#[must_use]
pub fn has_pattern(name: &str) -> bool {
    known(name).is_some_and(|known| known.3.drawings().is_some())
}

/// Draws the pattern of the material that people call `name` in the colour of `material`, for a model whose unit has this
/// many metres. Gives the material of the ends of its grain, if it has one.
pub fn draw_pattern(material: &mut Material, name: &str, metres: f64) -> Option<Material> {
    let (end, mut pattern) = known(name)?.3.drawings()?;
    pattern.size = pattern.size.map(|size| size / metres);
    pattern.step /= metres;
    pattern.end = pattern.end.map(|size| size / metres);
    material.pattern = Some(pattern);
    let [r, g, b, _] = material.color;
    let base = if pattern.drawing.has_color() { [r, g, b] } else { [1.0; 3] };
    material.base_color_tex = Some(image(pattern.drawing, base));
    let end = end.map(|end| Material {
        name: format!("{}{END}", material.name),
        base_color_tex: Some(image(end, base)),
        pattern: Some(Pattern { is_end: true, drawing: end, ..pattern }),
        ..material.clone()
    });
    end
}

/// The image of a drawing in this colour. Parts that show the same one share it.
fn image(drawing: Drawing, base: [f32; 3]) -> Texture {
    /// How many are kept, for a person who drags a colour
    const KEPT: usize = 32;
    static DRAWN: Mutex<Vec<(Drawing, [f32; 3], Texture)>> = Mutex::new(Vec::new());
    let mut drawn = DRAWN.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((.., image)) = drawn.iter().find(|(which, color, _)| *which == drawing && *color == base) {
        return image.clone();
    }
    // It repeats both ways, and is smooth from near and from far.
    let image = Texture { under: None, name: format!("{drawing:?}").to_lowercase(), mime: "image/png", data: drawing.png(base).into(), sampler: [9729, 9987, 10497, 10497] };
    if drawn.len() == KEPT {
        drawn.remove(0);
    }
    drawn.push((drawing, base, image.clone()));
    image
}

/// The names of all of them, as [`plain_name`] writes them.
pub fn material_names() -> impl Iterator<Item = &'static str> {
    KNOWN.iter().flat_map(|known| known.0).copied()
}

/// A name in small letters, with one space between its words.
#[must_use]
pub fn plain_name(name: &str) -> String {
    name.to_lowercase().split(['_', '-', ' ']).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ")
}

/// A colour as people write it: `#8a5a2b`, or a name of CSS such as `teal` or `dark green`.
#[must_use]
pub fn written_color(text: &str) -> Option<[f32; 4]> {
    svg_paint::color(&text.replace(' ', ""))
}

/// An image painted on a part is a label. Use the same opaque pixels for the screen,
/// the preview and glTF. An explicit tint already multiplies the whole image.
pub fn paint_label(texture: &mut Texture, mesh: &crate::PolyMesh, faces: &crate::FaceSelector, tinted: bool) {
    if texture.mime != "image/png" {
        return;
    }
    let paint = if tinted {
        [1.0; 3]
    } else {
        let before = if mesh.materials.len() < 2 {
            mesh.materials.first()
        } else {
            faces.select(mesh).first().and_then(|&i| mesh.materials.get(usize::from(mesh.faces[i].mat_id)))
        };
        let [r, g, b, _] = before.map_or_else(|| Material::default().color, |m| m.color);
        [r, g, b]
    };
    texture.under = Some(Paint { color: paint.map(f32::to_bits), pattern: None, clear: false });
}

/// A label's gaps do not depend on the paint. Reuse the answer across surfaces,
/// and the finish map across repeated labels. Neither file stays alive for this.
struct Label {
    file: Weak<Vec<u8>>,
    clear: bool,
    roughness: Option<f32>,
    map: Weak<Texture>,
}

fn label_image(image: &Texture, roughness: Option<f32>) -> (bool, Option<Arc<Texture>>) {
    thread_local! {
        static SEEN: std::cell::RefCell<Vec<Label>> = const { std::cell::RefCell::new(Vec::new()) };
    }
    SEEN.with_borrow_mut(|seen| {
        seen.retain(|label| label.file.strong_count() > 0 && (label.roughness.is_none() || label.map.strong_count() > 0));
        for label in &*seen {
            if !label.file.upgrade().is_some_and(|bytes| Arc::ptr_eq(&bytes, &image.data) || bytes == image.data) {
                continue;
            }
            if roughness.is_none() {
                return (label.clear, None);
            }
            if roughness != label.roughness {
                continue;
            }
            if let Some(map) = label.map.upgrade().filter(|map| map.sampler == image.sampler) {
                return (label.clear, Some(map));
            }
        }
        let (clear, map) = if let Some(r) = roughness {
            let (clear, data) = alchemesh_raster::ink_finish(&image.data, r);
            let texture = Texture { name: String::new(), mime: "image/png", data: data.into(), under: None, sampler: image.sampler };
            (clear, Some(Arc::new(texture)))
        } else {
            (alchemesh_raster::png_has_clear(&image.data), None)
        };
        seen.push(Label {
            file: Arc::downgrade(&image.data),
            clear,
            roughness,
            map: map.as_ref().map_or_else(Weak::new, Arc::downgrade),
        });
        (clear, map)
    })
}

/// Put an image on each selected finish. Keep the coordinates the caller chose for
/// the label, even when the surface used to have its own pattern coordinates.
/// Returns whether the label replaces an image file on any of those faces.
pub fn label(mesh: &mut crate::PolyMesh, faces: &crate::FaceSelector, image: &Texture, color: Option<[f32; 4]>) -> bool {
    let mut replaces_image = false;
    if mesh.materials.is_empty() {
        mesh.materials.push(Material::default());
    }
    let mut slots = vec![None; mesh.materials.len()];
    for at in faces.select(mesh) {
        let old = usize::from(mesh.faces[at].mat_id);
        let slot = slots[old].get_or_insert_with(|| {
            let mut surface = mesh.materials[old].clone();
            if let Some(rgb) = color {
                surface.color[..3].copy_from_slice(&rgb.map(|v| v.clamp(0.0, 1.0))[..3]);
            }
            replaces_image |= !surface.label && surface.pattern.is_none() && surface.base_color_tex.is_some();
            let mut label = image.clone();
            // Transmission passes light through the glass. A clear pixel should reveal
            // that glass, even in a viewer that ignores the alpha of a transmitting map.
            if label.mime == "image/png" && (surface.transmission > 0.0 || !surface.is_alpha_blended()) {
                let [r, g, b, _] = surface.color;
                let pattern = surface.pattern.map(|p| p.drawing).or_else(|| surface.base_color_tex.as_ref()?.under.as_ref()?.pattern);
                label.under = Some(Paint { color: [r, g, b].map(f32::to_bits), pattern, clear: false });
            }
            let coat = surface.metallic > 0.0 || surface.transmission > 0.0 || surface.roughness < 0.5;
            surface.finish_tex = if coat { label_image(image, Some(surface.roughness)).1 } else { None };
            surface.base_color_tex = Some(label);
            surface.pattern = None;
            surface.label = true;
            mesh.add_material(surface)
        });
        mesh.faces[at].mat_id = *slot;
    }
    keep_clear(mesh);
    replaces_image
}

/// A translucent face can share its label with opaque ones. Keep one material
/// for each treatment of the clear pixels, even if vertex paint changes again.
pub fn keep_clear(mesh: &mut crate::PolyMesh) {
    let mut variants = Vec::new();
    let count = mesh.materials.len();
    for at in 0..mesh.faces.len() {
        let face = &mesh.faces[at];
        let clear = face.colors.iter().any(|color| color[3] < 1.0);
        let slot = usize::from(face.mat_id);
        let Some(material) = mesh.materials.get_mut(slot) else { continue };
        let Some(texture) = material.base_color_tex.as_mut() else { continue };
        if !material.label {
            if clear {
                texture.under = None;
            }
            continue;
        }
        if material.transmission > 0.0 || texture.under.as_ref().is_none_or(|paint| paint.clear == clear) {
            continue;
        }
        if variants.is_empty() {
            variants.resize(count, None);
        }
        let variant = if let Some(id) = variants[slot] {
            id
        } else {
            let mut other = material.clone();
            if let Some(paint) = other.base_color_tex.as_mut().and_then(|t| t.under.as_mut()) {
                paint.clear = clear;
            }
            let id = mesh.add_material(other);
            variants[slot] = Some(id);
            id
        };
        mesh.faces[at].mat_id = variant;
    }
}

/// The paint that shows through an image. An opaque one is the same image on every paint.
pub(crate) fn under(texture: &Texture) -> Option<&Paint> {
    let paint = texture.under.as_ref().filter(|paint| !paint.clear)?;
    label_image(texture, None).0.then_some(paint)
}

/// Only the preview, the GLB writer and the editor need pixels. The script shares the original file.
pub fn pixels(texture: &Texture) -> crate::mesh::FileBytes {
    under(texture)
        .and_then(|paint| {
            let color = paint.color.map(f32::from_bits);
            let (base, tint) = if paint.pattern.is_some_and(Drawing::has_color) { (color, [1.0; 3]) } else { ([1.0; 3], color) };
            let pattern = paint.pattern.map(|drawing| image(drawing, base).data);
            alchemesh_raster::png_over(&texture.data, tint, pattern.as_deref().map(Vec::as_slice))
        })
        .map_or_else(|| Arc::clone(&texture.data), Into::into)
}
