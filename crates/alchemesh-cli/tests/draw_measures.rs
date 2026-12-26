//! What a drawing says about a part: the measures are the real ones, in any unit, and each one fits
//! in its view.

use std::fmt::Write as _;
use std::process::{Command, Stdio};

/// A unit, and how many millimetres it has.
const UNITS: [(&str, f64); 4] = [("mm", 1.0), ("cm", 10.0), ("m", 1000.0), ("in", 25.4)];

/// The script that `alchemesh draw` receives, with every length written in `mm_per_unit`.
/// `{n}` is a length of `n` millimetres.
fn in_unit(script: &str, unit: &str, mm_per_unit: f64) -> String {
    let mut out = format!("units(\"{unit}\")\n");
    for (i, piece) in script.split(['{', '}']).enumerate() {
        if i % 2 == 0 {
            out.push_str(piece);
        } else {
            let length = piece.parse::<f64>().map_or(f64::NAN, |mm| mm / mm_per_unit);
            let _ = write!(out, "{length:?}");
        }
    }
    out
}

fn draw(script: &str, options: &[&str], format: &str) -> Result<Vec<u8>, String> {
    let name = format!(
        "alchemesh_draw_measures_{}_{:?}.{format}",
        std::process::id(),
        std::thread::current().id()
    );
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

fn draw_svg(script: &str, options: &[&str]) -> Result<String, String> {
    String::from_utf8(draw(script, options, "svg")?).map_err(|e| e.to_string())
}

/// The `<text ...>` tag and the content of every text.
fn texts(svg: &str) -> Vec<(&str, &str)> {
    svg.split("<text ")
        .skip(1)
        .filter_map(|rest| rest.split_once("</text>")?.0.split_once('>'))
        .collect()
}

fn attribute(tag: &str, name: &str) -> Option<f64> {
    let rest = tag.split_once(&format!("{name}=\""))?.1;
    rest.split_once('"')?.0.parse().ok()
}

fn numbers(text: &str) -> Vec<f64> {
    text.split(|c: char| !c.is_ascii_digit() && !matches!(c, '.' | '-' | 'e'))
        .filter_map(|word| word.parse().ok())
        .collect()
}

/// The callouts of the holes, such as `4 × Ø5 on Ø36 bolt circle`.
fn hole_callouts(svg: &str) -> Vec<&str> {
    texts(svg).into_iter().map(|(_, text)| text).filter(|text| text.contains('Ø')).collect()
}

type Line = [f64; 4];

/// The lines of the part, solid and then dashed: hidden lines are dashed.
fn lines(svg: &str) -> [Vec<Line>; 2] {
    let of = |dashed: bool| {
        svg.split("<g ")
            .filter(|group| {
                let style = group.split('>').next().unwrap_or_default();
                style.contains("stroke-linecap=\"round\"") && style.contains("dasharray") == dashed
            })
            .flat_map(|group| group.split("</g>").next().unwrap_or_default().split("<line ").skip(1))
            .filter_map(numbers_of_line)
            .collect()
    };
    [of(false), of(true)]
}

fn numbers_of_line(tag: &str) -> Option<Line> {
    Some([attribute(tag, "x1")?, attribute(tag, "y1")?, attribute(tag, "x2")?, attribute(tag, "y2")?])
}

fn distance_to_line([px, py]: [f64; 2], [x1, y1, x2, y2]: Line) -> f64 {
    let (dx, dy) = (x2 - x1, y2 - y1);
    let along = (((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
    (x1 + along * dx - px).hypot(y1 + along * dy - py)
}

/// How many points of `drawn` have no line of `other` within a quarter of a pixel.
/// A cut can split one edge in two in one unit and not in another, and both look the same.
fn points_without_a_line(drawn: &[Line], other: &[Line]) -> usize {
    drawn
        .iter()
        .flat_map(|&[x1, y1, x2, y2]| {
            let steps = ((x2 - x1).hypot(y2 - y1) / 3.0).ceil().max(1.0);
            (0..=steps as usize).map(move |i| {
                let t = i as f64 / steps;
                [x1 + t * (x2 - x1), y1 + t * (y2 - y1)]
            })
        })
        .filter(|&point| !other.iter().any(|&line| distance_to_line(point, line) < 0.25))
        .count()
}

/// How many points of each drawing are missing in the other. A solid line covers a dashed one.
fn visible_differences(a: &str, b: &str) -> usize {
    let [solid_a, dashed_a] = lines(a);
    let [solid_b, dashed_b] = lines(b);
    let all_a = [solid_a.clone(), dashed_a.clone()].concat();
    let all_b = [solid_b.clone(), dashed_b.clone()].concat();
    points_without_a_line(&solid_a, &solid_b)
        + points_without_a_line(&solid_b, &solid_a)
        + points_without_a_line(&dashed_a, &all_b)
        + points_without_a_line(&dashed_b, &all_a)
}

/// Where the notes are: the frame, the dimensions, the leaders, the circles and the texts.
fn note_coordinates(svg: &str) -> Vec<f64> {
    let mut rest = svg.to_string();
    while let Some((before, group)) = rest.split_once("stroke-linecap=\"round\">") {
        let after = group.split_once("</g>").map_or("", |(_, after)| after);
        rest = format!("{before}{after}");
    }
    let shapes = rest.split('<').filter(|tag| {
        ["line ", "circle ", "polyline ", "text "].iter().any(|kind| tag.starts_with(kind))
    });
    shapes.flat_map(|tag| numbers(tag.split_once('>').map_or(tag, |(inside, _)| inside))).collect()
}

/// Every length that is written, in millimetres: the dimensions, the callouts and the title block.
fn written_lengths(svg: &str, unit: &str, mm_per_unit: f64) -> Vec<f64> {
    let suffix = format!(" {unit}");
    let mut lengths = Vec::new();
    for (_, text) in texts(svg) {
        // `4 × Ø5 on Ø36 bolt circle`: the count is not a length.
        if text.contains('Ø') {
            lengths.extend(text.split('Ø').skip(1).filter_map(|t| numbers(t).first().copied()));
        } else if text.ends_with(&suffix) {
            lengths.extend(numbers(text));
        }
    }
    lengths.iter().map(|length| length * mm_per_unit).collect()
}

/// A plate with a bolt circle, a bore, a blind hole, a rib and an off-centre hole.
const PLATE: &str = "
p = box({60}, {46.35}, {8})
  | cut(cyl({7.5}, {20}, segs=48))
  | cut(cyl({1.7}, {20}, segs=24), at=[({16}*cos(2*pi*i/6), {16}*sin(2*pi*i/6), 0) for i in range(6)])
  | cut(cyl({1.725}, {20}, segs=24), at=[({26}, {19}, 0), ({-26}, {19}, 0)])
  | cut(cyl({2.5}, {5}, segs=32) | move({26}, {-18}, {3.5}))
  | add(box({4}, {30}, {6.123}) | move({-27}, 0, {6}))
";

#[test]
fn a_part_has_the_same_drawing_in_every_unit() {
    let reference = draw_svg(&in_unit(PLATE, "mm", 1.0), &["--callouts"]).expect("a drawing in millimetres");
    let notes = note_coordinates(&reference);
    let lengths = written_lengths(&reference, "mm", 1.0);
    let [solid, dashed] = lines(&reference);
    assert!(solid.len() > 500 && dashed.len() > 100 && notes.len() > 100 && lengths.len() >= 12);

    for (unit, mm_per_unit) in UNITS {
        let svg = draw_svg(&in_unit(PLATE, unit, mm_per_unit), &["--callouts"]).expect("a drawing");

        assert_eq!(visible_differences(&svg, &reference), 0, "{unit}: the part looks different");

        // Notes are written to a tenth of a pixel.
        let here = note_coordinates(&svg);
        assert_eq!(here.len(), notes.len(), "{unit}: another number of notes");
        let moved = here.iter().zip(&notes).filter(|(a, b)| (*a - *b).abs() > 0.11).count();
        assert_eq!(moved, 0, "{unit}: notes that moved");

        // 0.0001 in is the coarsest step, 2.54 micrometres, and a text is at most half a step away.
        let here = written_lengths(&svg, unit, mm_per_unit);
        assert_eq!(here.len(), lengths.len(), "{unit}: {here:?} and {lengths:?}");
        for (a, b) in here.iter().zip(&lengths) {
            assert!((a - b).abs() < 0.002, "{unit}: {a} mm is {b} mm in the drawing in millimetres");
        }
    }
}

#[test]
fn two_holes_share_a_callout_only_when_they_have_the_same_diameter() {
    // Three holes of 10, 10.05 and 20 mm. The first two are 0.5 % apart.
    let script = "a = box({90}, {60}, {10})
  | cut(cyl({5}, {20}) | move({-30}, 0, 0))
  | cut(cyl({5.025}, {20}))
  | cut(cyl({10}, {20}) | move({28}, 0, 0))
";
    for (unit, mm_per_unit) in UNITS {
        let svg = draw_svg(&in_unit(script, unit, mm_per_unit), &["--callouts"]).expect("a drawing");

        let callouts = hole_callouts(&svg);
        assert_eq!(callouts.len(), 3, "{unit}: {callouts:?}");
        assert!(callouts.iter().all(|text| text.starts_with('Ø')), "{unit}: {callouts:?}");
    }
}

#[test]
fn equal_holes_still_share_one_callout() {
    let script = "a = box({90}, {60}, {10}) | cut(cyl({5}, {20}), at=[({-30}, 0, 0), ({7}, {3}, 0)])\n";

    let svg = draw_svg(&in_unit(script, "m", 1000.0), &["--callouts"]).expect("a drawing");

    assert_eq!(hole_callouts(&svg), ["2 × Ø0.01"]);
}

#[test]
fn a_drawing_counts_every_hole() {
    for holes in [32, 36, 120] {
        let script = format!(
            "a = box({{210}}, {{70}}, {{4}}) | cut(cyl({{1}}, {{10}}, segs=16), at=[({{-100}} + {{10}}*(i % 20), {{-28}} + {{10}}*floor(i/20) + {{0.5}}*(i % 2), 0) for i in range({holes})])\n"
        );

        let svg = draw_svg(&in_unit(&script, "mm", 1.0), &["--callouts"]).expect("a drawing");

        assert_eq!(hole_callouts(&svg), [format!("{holes} × Ø2")]);
    }
}

#[test]
fn a_fit_goes_to_the_hole_of_its_diameter_only() {
    let script = "a = box({90}, {60}, {10})
  | cut(cyl({5}, {20}) | move({-30}, 0, 0))
  | cut(cyl({5.025}, {20}))
  | cut(cyl({10}, {20}) | move({28}, 0, 0))
";

    let svg = draw_svg(&in_unit(script, "m", 1000.0), &["--fit", "0.01=H7"]).expect("a drawing");

    assert_eq!(hole_callouts(&svg), ["Ø0.02", "Ø0.01005", "Ø0.01 H7"]);
}

#[test]
fn a_hole_at_an_angle_to_every_view_has_a_callout() {
    let script = "units(\"mm\")
a = box(60, 60, 10) | cut(cyl(3, 40, at=(-15, 0, 0)))
  | cut(cyl(2, 40, rot=(30, 0, 0), at=(15, 12, 0))) | cut(cyl(2, 40, rot=(30, 0, 0), at=(15, -12, 0)))
";

    let svg = draw_svg(script, &["--fit", "4=H7"]).expect("a drawing");

    assert_eq!(hole_callouts(&svg), ["Ø6", "2 × Ø4 H7 oblique"]);
}

#[test]
fn a_fit_without_a_hole_is_refused_with_the_diameters_that_exist() {
    let plate = "units(\"mm\")
a = box(90, 60, 10) | cut(cyl(1, 20), at=[(-30, 0, 0), (-20, 5, 0)]) | cut(cyl(2.5, 20))
";
    let ring = "units(\"mm\")
a = box(90, 90, 10) | cut(cyl(3, 20), at=[(30, 0, 0), (0, 30, 0), (-30, 0, 0)])
";
    // The part, the fits, and what the message has to say.
    let cases: [(&str, &[&str], &[&str]); 5] = [
        (plate, &["--fit", "9=H7"], &["fit 9=H7", "Ø5, Ø2"]),
        (plate, &["--fit", "5=H7", "--fit", "9=H7"], &["fit 9=H7", "Ø5, Ø2"]),
        (plate, &["--fit", "5=H7", "--fit", "5=G6"], &["fit 5=G6", "Ø5", "H7"]),
        (ring, &["--fit", "H7"], &["fit H7", "Ø6"]),
        ("a = box(1, 1, 1)\n", &["--fit", "H7"], &["fit H7", "no holes"]),
    ];
    for (part, options, words) in cases {
        let error = draw(part, options, "svg").expect_err("a fit that would be left out");

        assert!(words.iter().all(|word| error.contains(word)), "{options:?}: {error}");
    }
}

#[test]
fn holes_that_are_not_on_one_circle_have_no_bolt_circle() {
    // Three holes at 25 mm from the centre and one at 25.4 mm.
    let script = "a = box({70}, {70}, {8})
  | cut(cyl({3}, {20}), at=[({25}, 0, 0), (0, {25}, 0), ({-25}, 0, 0), (0, {-25.4}, 0)])
";
    for (unit, mm_per_unit) in UNITS {
        let svg = draw_svg(&in_unit(script, unit, mm_per_unit), &["--callouts"]).expect("a drawing");

        let callouts = hole_callouts(&svg);
        assert!(callouts.len() == 1 && callouts[0].starts_with("4 × Ø"), "{unit}: {callouts:?}");
        assert!(!callouts[0].contains("bolt circle"), "{unit}: {callouts:?}");
    }
}

/// Left, top, right and bottom of a text, for a font whose letters are 0.6 of its size.
/// The dimensions take the 12 of their group.
fn text_box(tag: &str, text: &str) -> Option<[f64; 4]> {
    let (x, y) = (attribute(tag, "x")?, attribute(tag, "y")?);
    let size = attribute(tag, "font-size").unwrap_or(12.0);
    let width = 0.6 * size * text.chars().count() as f64;
    let before = [("middle", 0.5), ("end", 1.0)]
        .iter()
        .find(|(anchor, _)| tag.contains(&format!("text-anchor=\"{anchor}\"")))
        .map_or(0.0, |(_, share)| share * width);
    // `rotate(-90 x y)` reads from the bottom to the top.
    Some(if tag.contains("rotate(-90 ") {
        [x - size, y + before - width, x, y + before]
    } else {
        [x - before, y - size, x - before + width, y]
    })
}

#[test]
fn a_dimension_stays_inside_its_view() {
    // Wide, tall, flat and long parts, up to a text of 13 characters.
    let parts = [
        "a = box({40}, {30}, {15})\n",
        "a = box({3000.125}, {2000.375}, {1500.875})\n",
        "a = box({15}, {15}, {400})\n",
        "a = box({900}, {900}, {0.5})\n",
    ];
    for part in parts {
        for (unit, mm_per_unit) in UNITS {
            let svg = draw_svg(&in_unit(part, unit, mm_per_unit), &[]).expect("a drawing");

            let suffix = format!(" {unit}");
            let dimensions: Vec<_> = texts(&svg)
                .into_iter()
                .filter(|(_, text)| text.ends_with(&suffix) && !text.starts_with("SIZE"))
                .collect();
            assert_eq!(dimensions.len(), 6, "two for each of the three views");
            for (tag, text) in dimensions {
                let [left, top, right, bottom] = text_box(tag, text).expect("a text with a place");
                // The frame is 20..1180 by 20..880, and dashed lines split it at x = 600 and y = 450.
                let (x0, x1) = if left < 600.0 { (20.0, 600.0) } else { (600.0, 1180.0) };
                let (y0, y1) = if top < 450.0 { (20.0, 450.0) } else { (450.0, 880.0) };
                assert!(
                    left > x0 && right < x1 && top > y0 && bottom < y1,
                    "'{text}' of {part} goes from {left:.0},{top:.0} to {right:.0},{bottom:.0}"
                );
            }
        }
    }
}

#[test]
fn the_size_of_a_large_part_stays_inside_its_cell() {
    // 123 m long, given to the micrometre.
    let part = in_unit("a = box({123456.789}, {234567.891}, {112233.445})\n", "m", 1000.0);

    let svg = draw_svg(&part, &[]).expect("a drawing");

    let (tag, size) = texts(&svg).into_iter().find(|(_, text)| text.starts_with("SIZE")).expect("a size");
    let [_, _, right, _] = text_box(tag, size).expect("a text with a place");
    assert_eq!(size, "SIZE: 123.456789 x 234.567891 x 112.233445 m");
    assert!(right < 900.0, "the cell ends at x = 900 and the text at {right:.0}");
}

#[test]
fn the_pdf_turns_the_same_text_as_the_svg() {
    let pdf = draw("units(\"mm\")\na = box(40, 30, 15)\n", &[], "pdf").expect("a drawing");

    // `0 1 -1 0 x y Tm` is the text matrix of a quarter turn to the left.
    let page = String::from_utf8_lossy(&pdf);
    let turned = page.lines().filter(|l| l.contains(" 0 1 -1 0 ") && l.contains(" Tm (")).count();
    assert_eq!(turned, 3, "one height for each of the three views");
}

/// `holes` holes of different diameters, from 2 mm on, in rows of `per_row`, `step` mm apart.
fn plate_with_diameters(holes: usize, per_row: usize, step: usize) -> String {
    let rows = holes.div_ceil(per_row);
    let (x0, y0) = ((per_row - 1) * step, (rows - 1) * step);
    format!(
        "units(\"mm\")\na = box({}, {}, 6) | cut([cyl(1 + 0.025*i, 20, segs=24, at=(-{x0}/2 + {step}*(i % {per_row}), -{y0}/2 + {step}*floor(i/{per_row}), 0)) for i in range({holes})])\n",
        per_row * step, rows * step
    )
}

#[test]
fn every_diameter_has_a_place_on_the_page() {
    // Up to 8 callouts, then a table, then a table that takes two sheets.
    for (holes, per_row, step) in [(8, 10, 22), (9, 10, 22), (24, 24, 15), (60, 10, 22), (200, 20, 12)] {
        let svg = draw_svg(&plate_with_diameters(holes, per_row, step), &["--callouts"]).expect("a drawing");

        let mut written: Vec<f64> = hole_callouts(&svg).iter().flat_map(|text| numbers(text)).collect();
        written.sort_by(f64::total_cmp);
        let expected: Vec<f64> = (0..holes).map(|i| 2.0 + 0.05 * i as f64).collect();
        let same = |(a, b): (&f64, &f64)| (a - b).abs() < 1e-6;
        assert!(written.len() == holes && written.iter().zip(&expected).all(same), "{holes}: {written:?}");

        let boxes: Vec<_> = texts(&svg)
            .into_iter()
            .map(|(tag, text)| (text, text_box(tag, text).expect("a text with a place")))
            .collect();
        for (i, &(text, [left, top, right, bottom])) in boxes.iter().enumerate() {
            // Each sheet is 900 high, with a frame at 20 from its border.
            let sheet = 900.0 * (bottom / 900.0).floor();
            let inside = left > 20.0 && right < 1180.0 && top > sheet + 20.0 && bottom < sheet + 880.0;
            assert!(inside, "{holes}: '{text}' at {left:.0},{top:.0} to {right:.0},{bottom:.0}");
            let over = boxes[i + 1..].iter().find(|(_, [l, t, r, b])| left < *r && *l < right && top < *b && *t < bottom);
            assert!(over.is_none(), "{holes}: '{text}' is written over {over:?}");
        }
    }
}

#[test]
fn a_hole_has_the_number_of_its_row_in_the_table() {
    let (holes, per_row, step) = (60, 10, 22);

    let svg = draw_svg(&plate_with_diameters(holes, per_row, step), &["--callouts"]).expect("a drawing");

    let [outline, _] = lines(&svg);
    let top_view: Vec<[f64; 2]> =
        outline.iter().flat_map(|l| [[l[0], l[1]], [l[2], l[3]]]).filter(|p| p[0] < 600.0 && p[1] > 450.0).collect();
    let left = top_view.iter().map(|p| p[0]).fold(f64::INFINITY, f64::min);
    let right = top_view.iter().map(|p| p[0]).fold(0.0, f64::max);
    let bottom = top_view.iter().map(|p| p[1]).fold(0.0, f64::max);
    let mm = (right - left) / (per_row * step) as f64;
    let placed: Vec<([f64; 2], &str)> = texts(&svg)
        .into_iter()
        .filter_map(|(tag, text)| Some(([attribute(tag, "x")?, attribute(tag, "y")?], text)))
        .collect();
    for i in 0..holes {
        let half = 0.5 * step as f64;
        let x = left + mm * (half + (step * (i % per_row)) as f64);
        let y = bottom - mm * (half + (step * (i / per_row)) as f64);
        let near = |p: [f64; 2]| (p[0] - x).hypot(p[1] - y) < mm * half;
        let number = placed.iter().find(|(p, text)| near(*p) && text.parse::<u32>().is_ok()).expect("a number at the hole").1;
        // The row of that number, on the second sheet.
        let row = placed.iter().find(|(p, text)| p[1] > 900.0 && *text == number).expect("a row with the number").0;
        let same_row = |p: [f64; 2]| p[1] == row[1] && p[0] > row[0] && p[0] < row[0] + 300.0;
        let size = placed.iter().find(|(p, text)| same_row(*p) && text.contains('Ø')).expect("a diameter in the row").1;
        assert!((numbers(size)[0] - (2.0 + 0.05 * i as f64)).abs() < 1e-6, "hole {i} has the number {number}, {size}");
    }
}

#[test]
fn a_drawing_has_the_part_where_its_joint_takes_it() {
    let hanging = "bar = box(10, 20, 100, at=(0, 0, -50))\njoint(\"hinge\", \"bar\", at=(0, 0, 0))\naim(\"hinge\", (300, 0, 0), along=(0, 0, -1))\n";
    let lying = "bar = box(100, 20, 10, at=(50, 0, 0))\n";

    for options in [&[][..], &["--scene"]] {
        let [turned, built] = [hanging, lying].map(|script| draw_svg(script, options).expect("a drawing"));

        assert_eq!(texts(&turned), texts(&built), "{options:?}");
    }
}
