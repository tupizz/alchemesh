//! Colours as people write them.

use crate::formats::svg_paint;

/// A colour as people write it: `#8a5a2b`, or a name of CSS such as `teal` or `dark green`.
#[must_use]
pub fn written_color(text: &str) -> Option<[f32; 4]> {
    svg_paint::color(&text.replace(' ', ""))
}
