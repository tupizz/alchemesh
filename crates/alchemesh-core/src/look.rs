//! The materials that people know by name. The name gives what a script leaves out.

use crate::formats::svg_paint;
use crate::mesh::Material;

/// One material: its names, the first of which is the one that a hint shows, its colour on a screen, how much of a metal
/// it is, how rough, and how much light goes through it.
struct Known(&'static [&'static str], u32, [f32; 3]);

/// To add one, add a line.
const KNOWN: &[Known] = &[
    Known(&["steel", "stainless steel"], 0xc0c3c7, [1.0, 0.35, 0.0]),
    Known(&["brushed steel"], 0xb4b7bb, [1.0, 0.45, 0.0]),
    Known(&["iron", "cast iron", "wrought iron"], 0x5b5c5f, [1.0, 0.6, 0.0]),
    Known(&["aluminium", "aluminum"], 0xd6d8da, [1.0, 0.4, 0.0]),
    Known(&["chrome"], 0xdfe1e3, [1.0, 0.06, 0.0]),
    Known(&["silver"], 0xe8e6e1, [1.0, 0.2, 0.0]),
    Known(&["titanium"], 0x9b9995, [1.0, 0.4, 0.0]),
    Known(&["copper"], 0xcf8260, [1.0, 0.3, 0.0]),
    Known(&["bronze"], 0x94693c, [1.0, 0.4, 0.0]),
    Known(&["brass"], 0xc2a052, [1.0, 0.3, 0.0]),
    Known(&["gold"], 0xf0b83e, [1.0, 0.22, 0.0]),
    Known(&["oak", "wood"], 0xb98a56, [0.0, 0.6, 0.0]),
    Known(&["walnut"], 0x6b4630, [0.0, 0.55, 0.0]),
    Known(&["pine"], 0xdcb47c, [0.0, 0.65, 0.0]),
    Known(&["brick", "bricks"], 0x9e4b35, [0.0, 0.9, 0.0]),
    Known(&["concrete", "cement"], 0xa3a19c, [0.0, 0.9, 0.0]),
    Known(&["stone"], 0x8f8b84, [0.0, 0.85, 0.0]),
    Known(&["marble"], 0xeae8e4, [0.0, 0.2, 0.0]),
    Known(&["granite"], 0x7f7b79, [0.0, 0.35, 0.0]),
    Known(&["tile", "tiles"], 0xe4e5e2, [0.0, 0.2, 0.0]),
    Known(&["ceramic", "porcelain"], 0xf1efea, [0.0, 0.15, 0.0]),
    Known(&["plastic"], 0xd9dadc, [0.0, 0.4, 0.0]),
    Known(&["rubber"], 0x232325, [0.0, 0.85, 0.0]),
    Known(&["glass"], 0xeef6f4, [0.0, 0.05, 0.9]),
    Known(&["leather"], 0x7a4a2c, [0.0, 0.6, 0.0]),
    Known(&["fabric", "cloth"], 0x8b919b, [0.0, 0.95, 0.0]),
    Known(&["paper"], 0xf4f2ec, [0.0, 0.9, 0.0]),
];

/// The material that people call `name`. Capitals, `_` and `-` make no difference.
#[must_use]
pub fn known_material(name: &str) -> Option<Material> {
    let words = plain_name(name);
    let Known(_, color, [metallic, roughness, transmission]) = KNOWN.iter().find(|known| known.0.contains(&words.as_str()))?;
    let [_, r, g, b] = color.to_be_bytes().map(|part| f32::from(part) / 255.0);
    Some(Material { name: name.to_string(), color: [r, g, b, 1.0], metallic: *metallic, roughness: *roughness, transmission: *transmission, ..Material::default() })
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
