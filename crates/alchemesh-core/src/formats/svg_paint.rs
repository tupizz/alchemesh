//! The colors of an SVG: how it writes them, its gradients and the simple rules of its style sheets.

use super::{XmlEvent, XmlTag};
use crate::sorting::SharedSort as _;

/// Display sRGB and opacity, from 0 to 1.
pub(super) type Rgba = [f32; 4];

pub(super) const BLACK: Rgba = [0.0, 0.0, 0.0, 1.0];

/// What the elements of a drawing refer to.
#[derive(Default)]
pub(super) struct Defs {
    /// The one color that stands for each gradient.
    gradients: Vec<(String, Rgba)>,
    /// A selector of one name, and what it declares. The most specific ones come last.
    rules: Vec<(String, String)>,
    /// Whether a style sheet has rules that are not read.
    pub has_other_rules: bool,
}

impl Defs {
    pub fn read(events: &[XmlEvent]) -> Self {
        let mut defs = Self::default();
        let mut is_style = false;
        for event in events {
            match event {
                XmlEvent::Tag(tag) if tag.local_name() == "style" => is_style = !tag.is_end && !tag.is_self_closing,
                XmlEvent::Text(text) if is_style => defs.read_rules(text),
                _ => {}
            }
        }
        // Stable, so a later rule wins over an earlier one of the same kind.
        defs.rules.sort_shared_by_key(|(selector, _)| match selector.as_bytes()[0] {
            b'#' => 2,
            b'.' => 1,
            _ => 0,
        });
        defs.read_gradients(events);
        defs
    }

    fn read_rules(&mut self, sheet: &str) {
        let mut text = String::new();
        let mut rest = sheet;
        while let Some((before, comment)) = rest.split_once("/*") {
            text += before;
            rest = comment.split_once("*/").map_or("", |(_, after)| after);
        }
        text += rest;
        let mut rest = text.trim_start();
        while !rest.is_empty() {
            let is_at = rest.starts_with('@');
            let (selectors, after) = rest.split_at(seek(rest, if is_at { "{;" } else { "{" }));
            let (declarations, after) = match after.strip_prefix('{') {
                Some(block) => split_block(block),
                None => ("", after.strip_prefix(';').unwrap_or_default()),
            };
            rest = after.trim_start();
            if is_at {
                // These say nothing about a shape. The others hold rules for another case, or in another file.
                self.has_other_rules |= !["@charset", "@namespace", "@font-face"].iter().any(|name| selectors.starts_with(name));
                continue;
            }
            // A rule inside this one is for something else, and starts after the last `;` before its brace.
            let nested = seek(declarations, "{");
            let declarations = if nested < declarations.len() {
                self.has_other_rules = true;
                declarations[..nested].rsplit_once(';').map_or("", |(own, _)| own)
            } else {
                declarations
            };
            for selector in selectors.split(',').map(str::trim) {
                let name = selector.trim_start_matches(['.', '#']);
                if !name.is_empty() && selector.len() - name.len() < 2 && name.chars().all(|c| c.is_alphanumeric() || "-_".contains(c)) {
                    self.rules.push((selector.into(), declarations.into()));
                } else {
                    self.has_other_rules = true;
                }
            }
        }
    }

    /// Everything that is declared for an element, with what wins at the end.
    pub fn style(&self, tag: &XmlTag) -> String {
        let mut style = String::new();
        for (selector, declarations) in &self.rules {
            let applies = if let Some(class) = selector.strip_prefix('.') {
                tag.attr("class").is_some_and(|classes| classes.split_whitespace().any(|name| name == class))
            } else if let Some(id) = selector.strip_prefix('#') {
                tag.attr("id") == Some(id)
            } else {
                tag.local_name() == selector
            };
            if applies {
                style += declarations;
                style.push(';');
            }
        }
        style.push_str(tag.attr("style").unwrap_or_default());
        style
    }

    fn read_gradients(&mut self, events: &[XmlEvent]) {
        /// Its name, its stops, and the gradient that it takes them from.
        type Gradient<'a> = (&'a str, Vec<(f32, Rgba)>, Option<&'a str>);
        let mut found: Vec<Gradient> = Vec::new();
        let mut is_open = false;
        for event in events {
            let XmlEvent::Tag(tag) = event else { continue };
            match tag.local_name() {
                "linearGradient" | "radialGradient" => {
                    is_open = !tag.is_end && !tag.is_self_closing;
                    if !tag.is_end {
                        let from = tag.attr("href").map(|id| id.trim_start_matches('#'));
                        found.push((tag.attr("id").unwrap_or_default(), Vec::new(), from));
                    }
                }
                "stop" if is_open && !tag.is_end => {
                    let style = self.style(tag);
                    let says = |name: &str| declared(&style, name).or_else(|| tag.attr(name).map(str::trim));
                    let mut color = says("stop-color").and_then(|v| color_or(v, BLACK)).unwrap_or(BLACK);
                    color[3] *= says("stop-opacity").and_then(amount).unwrap_or(1.0);
                    let offset = tag.attr("offset").and_then(amount).unwrap_or(0.0);
                    if let Some((_, stops, _)) = found.last_mut() {
                        let least = stops.last().map_or(0.0, |(before, _)| *before);
                        stops.push((offset.max(least), color));
                    }
                }
                _ => {}
            }
        }
        for (id, stops, from) in &found {
            let mut stops = stops;
            let mut from = *from;
            // A chain that goes around ends here.
            for _ in 0..8 {
                let Some((_, others, next)) = from.filter(|_| stops.is_empty()).and_then(|from| found.iter().find(|other| other.0 == from)) else { break };
                (stops, from) = (others, *next);
            }
            if let Some(mean) = mean(stops) {
                self.gradients.push(((*id).into(), mean));
            }
        }
    }

    /// Whether the fill or the stroke of an element is a pattern, or something else that has no color here.
    pub fn has_other_paint(&self, tag: &XmlTag) -> bool {
        let style = self.style(tag);
        ["fill", "stroke"].iter().filter_map(|name| declared(&style, name).or_else(|| tag.attr(name).map(str::trim))).any(|value| value.starts_with("url(") && !matches!(self.paint(value, BLACK), Some((_, true))))
    }

    /// The color of `fill` or `stroke`, when it is one. The second is whether it is a gradient.
    pub fn paint(&self, value: &str, current: Rgba) -> Option<(Rgba, bool)> {
        let Some(link) = value.strip_prefix("url(") else { return Some((color_or(value, current)?, false)) };
        let (id, other) = link.split_once(')')?;
        let id = id.trim().trim_matches(['"', '\'']).trim_start_matches('#');
        match self.gradients.iter().find(|(name, _)| name == id) {
            Some((_, mean)) => Some((*mean, true)),
            None => Some((color_or(other.trim(), current)?, false)),
        }
    }
}

/// Where one of `signs` is in a style sheet, outside of quotes and brackets, or the end.
fn seek(sheet: &str, signs: &str) -> usize {
    let (mut quote, mut brackets, mut is_escaped) = (None, 0_usize, false);
    for (at, sign) in sheet.char_indices() {
        match (quote, sign) {
            _ if is_escaped => is_escaped = false,
            (_, '\\') => is_escaped = true,
            // A quote that nobody closes ends with its line.
            (Some(open), _) => quote = Some(open).filter(|open| sign != *open && sign != '\n'),
            (None, '"' | '\'') => quote = Some(sign),
            (None, '(') => brackets += 1,
            (None, ')') => brackets = brackets.saturating_sub(1),
            (None, _) if brackets == 0 && signs.contains(sign) => return at,
            _ => {}
        }
    }
    sheet.len()
}

/// What is before the brace that closes a block, and what comes after it. The end of the sheet closes it too.
fn split_block(sheet: &str) -> (&str, &str) {
    let (mut depth, mut at) = (1, 0);
    loop {
        at += seek(&sheet[at..], "{}");
        match sheet.as_bytes().get(at) {
            Some(b'{') => depth += 1,
            Some(_) if depth > 1 => depth -= 1,
            Some(_) => return (&sheet[..at], &sheet[at + 1..]),
            None => return (sheet, ""),
        }
        at += 1;
    }
}

/// The value of the last declaration of `name`.
pub(super) fn declared<'a>(style: &'a str, name: &str) -> Option<&'a str> {
    style.rsplit(';').find_map(|declaration| {
        let (key, value) = declaration.split_once(':')?;
        let value = value.split('!').next()?.trim();
        (key.trim().eq_ignore_ascii_case(name) && !value.is_empty()).then_some(value)
    })
}

/// A part of 1, as `0.5` or `50%`.
pub(super) fn amount(value: &str) -> Option<f32> {
    let (number, by) = value.trim().strip_suffix('%').map_or((value.trim(), 1.0), |number| (number, 0.01));
    Some((number.parse::<f32>().ok()? * by).clamp(0.0, 1.0))
}

/// The mean along the gradient. What one stop paints alone, before the first and after the last, counts too.
fn mean(stops: &[(f32, Rgba)]) -> Option<Rgba> {
    let (first, last) = (stops.first()?, stops.last()?);
    let ends = [(0.0, first.1), (1.0, last.1)];
    let line: Vec<&(f32, Rgba)> = ends[..1].iter().chain(stops).chain(&ends[1..]).collect();
    let mut mean = [0.0; 4];
    for pair in line.windows(2) {
        for (mean, (a, b)) in mean.iter_mut().zip(pair[0].1.iter().zip(pair[1].1)) {
            *mean += (pair[1].0 - pair[0].0) * (a + b) / 2.0;
        }
    }
    Some(mean)
}

/// A color as CSS writes it, where `currentcolor` is `current`.
fn color_or(value: &str, current: Rgba) -> Option<Rgba> {
    if value.trim().eq_ignore_ascii_case("currentcolor") { Some(current) } else { color(value) }
}

/// A color as CSS writes it.
pub(crate) fn color(value: &str) -> Option<Rgba> {
    let value = value.trim().to_ascii_lowercase();
    if let Some(hex) = value.strip_prefix('#') {
        let digits: Vec<u8> = hex.chars().map(|c| c.to_digit(16).map(|d| d as u8)).collect::<Option<_>>()?;
        let parts: Vec<u8> = match digits.len() {
            3 | 4 => digits.iter().map(|d| d * 17).collect(),
            6 | 8 => digits.chunks(2).map(|d| d[0] * 16 + d[1]).collect(),
            _ => return None,
        };
        return Some(std::array::from_fn(|i| parts.get(i).map_or(1.0, |part| f32::from(*part) / 255.0)));
    }
    if let Some((name, inside)) = value.split_once('(') {
        let parts: Vec<&str> = inside.trim_end_matches(')').split([',', ' ', '/']).filter(|part| !part.is_empty()).collect();
        let [a, b, c, alpha @ ..] = &parts[..] else { return None };
        let alpha = alpha.first().map_or(Some(1.0), |alpha| amount(alpha))?;
        let [r, g, b] = match name {
            "rgb" | "rgba" => {
                let part = |text: &str| if text.ends_with('%') { amount(text) } else { Some((text.parse::<f32>().ok()? / 255.0).clamp(0.0, 1.0)) };
                [part(a)?, part(b)?, part(c)?]
            }
            "hsl" | "hsla" => {
                let (hue, full, light) = (a.trim_end_matches("deg").parse::<f32>().ok()?, amount(b)?, amount(c)?);
                [0.0, 8.0, 4.0].map(|n| {
                    let k = (n + hue / 30.0).rem_euclid(12.0);
                    light - full * light.min(1.0 - light) * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)
                })
            }
            _ => return None,
        };
        return Some([r, g, b, alpha]);
    }
    if value == "transparent" {
        return Some([0.0; 4]);
    }
    let at = NAMES.binary_search_by_key(&value.as_str(), |(name, _)| name).ok()?;
    let [_, r, g, b] = NAMES[at].1.to_be_bytes().map(|part| f32::from(part) / 255.0);
    Some([r, g, b, 1.0])
}

/// The names of CSS, in order.
const NAMES: [(&str, u32); 148] = [
    ("aliceblue", 0xf0f8ff), ("antiquewhite", 0xfaebd7), ("aqua", 0x00ffff), ("aquamarine", 0x7fffd4),
    ("azure", 0xf0ffff), ("beige", 0xf5f5dc), ("bisque", 0xffe4c4), ("black", 0x000000), ("blanchedalmond", 0xffebcd),
    ("blue", 0x0000ff), ("blueviolet", 0x8a2be2), ("brown", 0xa52a2a), ("burlywood", 0xdeb887), ("cadetblue", 0x5f9ea0),
    ("chartreuse", 0x7fff00), ("chocolate", 0xd2691e), ("coral", 0xff7f50), ("cornflowerblue", 0x6495ed),
    ("cornsilk", 0xfff8dc), ("crimson", 0xdc143c), ("cyan", 0x00ffff), ("darkblue", 0x00008b), ("darkcyan", 0x008b8b),
    ("darkgoldenrod", 0xb8860b), ("darkgray", 0xa9a9a9), ("darkgreen", 0x006400), ("darkgrey", 0xa9a9a9),
    ("darkkhaki", 0xbdb76b), ("darkmagenta", 0x8b008b), ("darkolivegreen", 0x556b2f), ("darkorange", 0xff8c00),
    ("darkorchid", 0x9932cc), ("darkred", 0x8b0000), ("darksalmon", 0xe9967a), ("darkseagreen", 0x8fbc8f),
    ("darkslateblue", 0x483d8b), ("darkslategray", 0x2f4f4f), ("darkslategrey", 0x2f4f4f), ("darkturquoise", 0x00ced1),
    ("darkviolet", 0x9400d3), ("deeppink", 0xff1493), ("deepskyblue", 0x00bfff), ("dimgray", 0x696969),
    ("dimgrey", 0x696969), ("dodgerblue", 0x1e90ff), ("firebrick", 0xb22222), ("floralwhite", 0xfffaf0),
    ("forestgreen", 0x228b22), ("fuchsia", 0xff00ff), ("gainsboro", 0xdcdcdc), ("ghostwhite", 0xf8f8ff),
    ("gold", 0xffd700), ("goldenrod", 0xdaa520), ("gray", 0x808080), ("green", 0x008000), ("greenyellow", 0xadff2f),
    ("grey", 0x808080), ("honeydew", 0xf0fff0), ("hotpink", 0xff69b4), ("indianred", 0xcd5c5c), ("indigo", 0x4b0082),
    ("ivory", 0xfffff0), ("khaki", 0xf0e68c), ("lavender", 0xe6e6fa), ("lavenderblush", 0xfff0f5),
    ("lawngreen", 0x7cfc00), ("lemonchiffon", 0xfffacd), ("lightblue", 0xadd8e6), ("lightcoral", 0xf08080),
    ("lightcyan", 0xe0ffff), ("lightgoldenrodyellow", 0xfafad2), ("lightgray", 0xd3d3d3), ("lightgreen", 0x90ee90),
    ("lightgrey", 0xd3d3d3), ("lightpink", 0xffb6c1), ("lightsalmon", 0xffa07a), ("lightseagreen", 0x20b2aa),
    ("lightskyblue", 0x87cefa), ("lightslategray", 0x778899), ("lightslategrey", 0x778899),
    ("lightsteelblue", 0xb0c4de), ("lightyellow", 0xffffe0), ("lime", 0x00ff00), ("limegreen", 0x32cd32),
    ("linen", 0xfaf0e6), ("magenta", 0xff00ff), ("maroon", 0x800000), ("mediumaquamarine", 0x66cdaa),
    ("mediumblue", 0x0000cd), ("mediumorchid", 0xba55d3), ("mediumpurple", 0x9370db), ("mediumseagreen", 0x3cb371),
    ("mediumslateblue", 0x7b68ee), ("mediumspringgreen", 0x00fa9a), ("mediumturquoise", 0x48d1cc),
    ("mediumvioletred", 0xc71585), ("midnightblue", 0x191970), ("mintcream", 0xf5fffa), ("mistyrose", 0xffe4e1),
    ("moccasin", 0xffe4b5), ("navajowhite", 0xffdead), ("navy", 0x000080), ("oldlace", 0xfdf5e6), ("olive", 0x808000),
    ("olivedrab", 0x6b8e23), ("orange", 0xffa500), ("orangered", 0xff4500), ("orchid", 0xda70d6),
    ("palegoldenrod", 0xeee8aa), ("palegreen", 0x98fb98), ("paleturquoise", 0xafeeee), ("palevioletred", 0xdb7093),
    ("papayawhip", 0xffefd5), ("peachpuff", 0xffdab9), ("peru", 0xcd853f), ("pink", 0xffc0cb), ("plum", 0xdda0dd),
    ("powderblue", 0xb0e0e6), ("purple", 0x800080), ("rebeccapurple", 0x663399), ("red", 0xff0000),
    ("rosybrown", 0xbc8f8f), ("royalblue", 0x4169e1), ("saddlebrown", 0x8b4513), ("salmon", 0xfa8072),
    ("sandybrown", 0xf4a460), ("seagreen", 0x2e8b57), ("seashell", 0xfff5ee), ("sienna", 0xa0522d),
    ("silver", 0xc0c0c0), ("skyblue", 0x87ceeb), ("slateblue", 0x6a5acd), ("slategray", 0x708090),
    ("slategrey", 0x708090), ("snow", 0xfffafa), ("springgreen", 0x00ff7f), ("steelblue", 0x4682b4), ("tan", 0xd2b48c),
    ("teal", 0x008080), ("thistle", 0xd8bfd8), ("tomato", 0xff6347), ("turquoise", 0x40e0d0), ("violet", 0xee82ee),
    ("wheat", 0xf5deb3), ("white", 0xffffff), ("whitesmoke", 0xf5f5f5), ("yellow", 0xffff00), ("yellowgreen", 0x9acd32),
];
