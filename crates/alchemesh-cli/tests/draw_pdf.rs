//! The PDF and the SVG of a drawing say the same. Each file is read as a viewer reads it, so the
//! tests do not depend on how the file was written.

use std::collections::BTreeMap;
use std::process::{Command, Stdio};

/// What a person sees on one sheet, in the 1200 x 900 of the drawing.
#[derive(Default)]
struct Page {
    /// Length of line drawn, by color and by whether it is dashed.
    ink: BTreeMap<(Color, bool), f64>,
    /// Text and color, with the place where the text begins or its anchor.
    texts: Vec<(String, Color, [f64; 2])>,
    arrows: usize,
}

/// Red, green and blue in 32 steps, because the two files round a color in different ways.
type Color = [u8; 3];

fn color(rgb: [f64; 3]) -> Color {
    rgb.map(|c| (c * 31.0).round() as u8)
}

impl Page {
    fn line(&mut self, color: Color, dashed: bool, points: &[[f64; 2]]) {
        let length: f64 = points.windows(2).map(|p| (p[1][0] - p[0][0]).hypot(p[1][1] - p[0][1])).sum();
        *self.ink.entry((color, dashed)).or_default() += length;
    }

    fn sorted_texts(&self) -> Vec<(&str, Color)> {
        let mut texts: Vec<_> = self.texts.iter().map(|(text, color, _)| (text.as_str(), *color)).collect();
        texts.sort_unstable();
        texts
    }
}

fn draw(script: &str, options: &[&str], format: &str) -> Result<Vec<u8>, String> {
    let name = format!("alchemesh_draw_pdf_{}_{:?}.{format}", std::process::id(), std::thread::current().id());
    let path = std::env::temp_dir().join(name);
    let mut child = Command::new(env!("CARGO_BIN_EXE_alchemesh"))
        .arg("draw")
        .args(options)
        .arg("--out")
        .arg(&path)
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut child.stdin.take().ok_or("no stdin")?, script.as_bytes())
        .map_err(|e| e.to_string())?;
    let done = child.wait_with_output().map_err(|e| e.to_string())?;
    if !done.status.success() {
        return Err(String::from_utf8_lossy(&done.stderr).into_owned());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    Ok(bytes)
}

// ---- SVG: a shape takes what it does not say from the groups around it.

type Style<'a> = BTreeMap<&'a str, &'a str>;

fn attributes(tag: &str) -> Style<'_> {
    let mut words = tag.split('"');
    let mut found = Style::new();
    while let (Some(name), Some(value)) = (words.next(), words.next()) {
        found.insert(name.trim_end_matches('=').rsplit([' ', '\n']).next().unwrap_or(name), value);
    }
    found
}

fn paint(style: &Style<'_>, name: &str) -> Option<Color> {
    let hex = style.get(name)?.strip_prefix('#')?;
    let opacity = style.get(format!("{name}-opacity").as_str()).map_or(Some(1.0), |o| o.parse().ok())?;
    let mut rgb = [0.0; 3];
    for (i, channel) in rgb.iter_mut().enumerate() {
        let value = f64::from(u8::from_str_radix(hex.get(2 * i..2 * i + 2)?, 16).ok()?) / 255.0;
        *channel = 1.0 - opacity * (1.0 - value); // On white paper.
    }
    Some(color(rgb))
}

/// The sheets of an SVG are one below the other, and each one is 900 high.
fn read_svg(svg: &str) -> Option<Vec<Page>> {
    let mut pages: Vec<Page> = Vec::new();
    let mut around: Vec<Style<'_>> = vec![Style::new()];
    let (before, rest) = svg.split_once("<defs>")?;
    let after = rest.split_once("</defs>")?.1;
    for (tag, body) in before.split('<').chain(after.split('<')).filter_map(|piece| piece.split_once('>')) {
        if tag.starts_with("/g") {
            around.pop();
        }
        let mut style = around.last()?.clone();
        style.extend(attributes(tag));
        let number = |name: &str| style.get(name).and_then(|v| v.parse::<f64>().ok());
        let dashed = style.contains_key("stroke-dasharray");
        let sheet = ["y", "y1", "cy"].iter().find_map(|name| number(name)).map_or(0, |y| (y / 900.0) as usize);
        while pages.len() <= sheet {
            pages.push(Page::default());
        }
        let page = pages.get_mut(sheet)?;
        let points: Vec<[f64; 2]> = match tag.split([' ', '\n']).next()? {
            "g" => {
                around.push(style);
                continue;
            }
            "text" => {
                let text = body.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&amp;", "&");
                page.texts.push((text.trim().to_string(), paint(&style, "fill")?, [number("x")?, number("y")?]));
                continue;
            }
            "line" => vec![[number("x1")?, number("y1")?], [number("x2")?, number("y2")?]],
            "polyline" => {
                let pairs = style.get("points")?.split(' ').filter_map(|p| p.split_once(','));
                pairs.filter_map(|(x, y)| Some([x.parse().ok()?, y.parse().ok()?])).collect()
            }
            "rect" if style.contains_key("stroke") => {
                let (x, y, w, h) = (number("x")?, number("y")?, number("width")?, number("height")?);
                vec![[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]
            }
            "circle" => vec![[0.0, 0.0], [std::f64::consts::TAU * number("r")?, 0.0]],
            _ => continue,
        };
        page.arrows += ["marker-start", "marker-end"].iter().filter(|m| style.contains_key(*m)).count();
        page.line(paint(&style, "stroke")?, dashed, &points);
    }
    Some(pages)
}

// ---- PDF: the operators of ISO 32000-1 that a drawing needs. An unknown one is an error.

/// The number of the object that `key` names inside `object`.
fn reference(object: &str, key: &str) -> Option<usize> {
    object.split_once(key)?.1.trim_start_matches([' ', '[']).split(' ').next()?.parse().ok()
}

fn read_pdf(pdf: &[u8]) -> Result<Vec<Page>, String> {
    // One char for each byte, so that offsets and codes stay as they are in the file.
    let file: String = pdf.iter().map(|&b| char::from(b)).collect();
    let object = |id: usize| {
        let start = file.find(&format!("\n{id} 0 obj")).ok_or(format!("no object {id}"))?;
        let end = file[start..].find("endobj").ok_or("an object without an end")?;
        Ok(&file[start..start + end])
    };
    let kids = object(2)?.split_once("/Kids [").and_then(|(_, k)| k.split_once(']')).ok_or("no pages")?.0;
    let kids: Vec<usize> = kids.split(" 0 R").filter_map(|id| id.trim().parse().ok()).collect();
    kids.iter().map(|&id| read_pdf_page(object, object(id)?)).collect()
}

fn read_pdf_page<'a>(object: impl Fn(usize) -> Result<&'a str, String>, page: &str) -> Result<Page, String> {
    let font = object(reference(page, "/F1").ok_or("no font")?)?;
    // Without a named encoding, Helvetica uses its own, where the codes above 127 are other signs.
    let latin = font.contains("/WinAnsiEncoding");
    let content = object(reference(page, "/Contents").ok_or("no content")?)?;
    let content = content.split_once("stream\n").ok_or("no stream")?.1;
    let content = content.split("endstream").next().ok_or("no end of stream")?;

    let mut seen = Page::default();
    let (mut stroke, mut fill, mut dashed) = ([0.0; 3], [0.0; 3], false);
    let (mut path, mut place, mut size) = (Vec::new(), [0.0; 2], 0.0);
    let mut stack: Vec<String> = Vec::new();
    // 1200 x 900 inside 842 x 595, with a margin of 18.
    let scale = ((842.0 - 36.0) / 1200.0_f64).min((595.0 - 36.0) / 900.0);
    let to_drawing = |x: f64, y: f64| [600.0 + (x - 421.0) / scale, 450.0 - (y - 297.5) / scale];
    let mut rest = content.trim_start();
    while !rest.is_empty() {
        if let Some(open) = rest.strip_prefix('(') {
            let mut text = String::new();
            let mut chars = open.char_indices();
            let end = loop {
                match chars.next().ok_or("a text without an end")? {
                    (at, ')') => break at,
                    (_, '\\') => text.push(chars.next().ok_or("an escape without a sign")?.1),
                    (_, c) => text.push(if c.is_ascii() || latin { c } else { '\u{fffd}' }),
                }
            };
            stack.push(text);
            rest = open[end + 1..].trim_start();
            continue;
        }
        let end = rest.find([' ', '\n']).unwrap_or(rest.len());
        let word = &rest[..end];
        rest = rest[end..].trim_start();
        if word.starts_with(['[', '-', '.']) || word.starts_with(|c: char| c.is_ascii_digit()) || word.starts_with('/') {
            stack.push(word.to_string());
            continue;
        }
        let n: Vec<f64> = stack.iter().filter_map(|w| w.trim_matches(['[', ']']).parse().ok()).collect();
        let last = |k: usize| n.len().checked_sub(k).and_then(|at| n.get(at)).copied().ok_or(format!("{word} needs more"));
        match word {
            "BT" | "ET" | "w" => {}
            "RG" => stroke = [last(3)?, last(2)?, last(1)?],
            "rg" => fill = [last(3)?, last(2)?, last(1)?],
            "d" => dashed = n.len() > 1,
            "m" => path = vec![to_drawing(last(2)?, last(1)?)],
            "l" => path.push(to_drawing(last(2)?, last(1)?)),
            "re" => {
                let (x, y, w, h) = (last(4)?, last(3)?, last(2)?, last(1)?);
                path = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(|[x, y]| to_drawing(x, y)).to_vec();
            }
            "S" => seen.line(color(stroke), dashed, &path),
            "f" => seen.arrows += usize::from(path.len() == 3),
            "Tf" => size = last(1)?,
            "Td" | "Tm" => place = to_drawing(last(2)?, last(1)?),
            "Tj" => {
                if size <= 0.0 {
                    return Err("a text without a size".into());
                }
                let text = stack.pop().ok_or("no text")?;
                seen.texts.push((text, color(fill), place));
            }
            other => return Err(format!("unknown operator {other}")),
        }
        stack.clear();
    }
    Ok(seen)
}

/// Holes of three kinds, a pocket below, a name and a fit that need care in both files.
const BRACKET: &str = r#"units("mm")
bracket = box(80, 50, 12)
  | cut(cyl(3, 40), at=[(30, 18, 0), (-30, 18, 0), (-30, -18, 0), (30, -18, 0)])
  | cut(cyl(9, 40))
  | cut(box(20, 30, 6, at=(20, 0, -6)))
  | cut(cyl(2, 100, axis="x"), at=[(0, 20, 0)])
"#;

/// More diameters than callouts fit in a view, so the drawing has a table on a second sheet.
const GRID: &str = "units(\"mm\")
grid = box(220, 70, 6) | cut([cyl(1 + 0.1*i, 20, at=(-99 + 22*(i % 10), -20 + 20*floor(i/10), 0)) for i in range(24)])
";

fn both(script: &str, options: &[&str]) -> Result<[Vec<Page>; 2], String> {
    let svg = String::from_utf8(draw(script, options, "svg")?).map_err(|e| e.to_string())?;
    Ok([read_svg(&svg).ok_or("an SVG that cannot be read")?, read_pdf(&draw(script, options, "pdf")?)?])
}

#[test]
fn the_pdf_has_the_texts_of_the_svg() {
    let [svg, pdf] = both(BRACKET, &["--callouts", "--fit", "18=H7 (A&B) \\ <C>"]).expect("two drawings");

    let texts = svg[0].sorted_texts();
    assert!(texts.iter().any(|(text, _)| *text == "Ø18 H7 (A&B) \\ <C>"), "{texts:?}");
    assert!(texts.iter().any(|(text, _)| text.starts_with("4 × Ø6 on Ø")), "{texts:?}");
    assert_eq!(pdf[0].sorted_texts(), texts);
}

#[test]
fn the_pdf_has_the_lines_of_the_svg() {
    let [svg, pdf] = both(BRACKET, &["--callouts"]).expect("two drawings");

    let (svg, pdf) = (&svg[0], &pdf[0]);
    // Hidden lines, dimensions, callouts, frame and outline: solid and dashed, each in its color.
    assert!(svg.ink.len() >= 8 && svg.ink.keys().any(|(_, dashed)| *dashed), "{:?}", svg.ink);
    assert_eq!(pdf.ink.keys().collect::<Vec<_>>(), svg.ink.keys().collect::<Vec<_>>());
    for (style, length) in &svg.ink {
        let here = pdf.ink[style];
        assert!((here - length).abs() < 0.01 * length + 1.0, "{style:?}: {here:.0} in the PDF, {length:.0} in the SVG");
    }
    assert_eq!(pdf.arrows, svg.arrows);
}

#[test]
fn a_sheet_of_the_svg_is_a_page_of_the_pdf() {
    let [svg, pdf] = both(GRID, &["--callouts"]).expect("two drawings");

    assert_eq!((svg.len(), pdf.len()), (2, 2));
    for (svg, pdf) in svg.iter().zip(&pdf) {
        assert_eq!(pdf.sorted_texts(), svg.sorted_texts());
        for (text, _, [x, y]) in &pdf.texts {
            assert!((20.0..1180.0).contains(x) && (20.0..880.0).contains(y), "'{text}' at {x:.0},{y:.0}");
        }
    }
}
