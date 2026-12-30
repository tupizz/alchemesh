//! An SVG with colors comes in as it looks: each color in its place, in one closed part.
//! The drawings are ours. The areas come from the geometry of each one, and not from the engine.

use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;

struct Seen {
    /// The area of the top in each color, as `#rrggbb`. A face without a material is under "".
    areas: BTreeMap<String, f64>,
    shape: MeshInvariants,
    said: String,
}

fn try_load(drawing: &str, options: &str) -> Result<Seen, String> {
    let mut scene = Scene::new();
    scene.insert_asset("a.svg", drawing.as_bytes().to_vec());
    let script = format!("a = load(\"a.svg\"{options})\n");
    let said = eval_script(&mut scene, Dialect::Pipe, &script)?.warnings.join("\n");
    let mesh = scene.get_part("a").expect("the part");
    let mut areas = BTreeMap::new();
    for face in &mesh.faces {
        let at: Vec<_> = face.verts.iter().map(|&v| mesh.verts[v]).collect();
        if at.iter().any(|p| p.z < 0.5) {
            continue;
        }
        let area: f64 = (0..at.len()).map(|i| (at[i], at[(i + 1) % at.len()])).map(|(p, q)| p.x * q.y - q.x * p.y).sum::<f64>() / 2.0;
        let color = mesh.materials.get(face.mat_id as usize).map_or(String::new(), |m| {
            let [r, g, b, _] = m.color.map(|c| (c * 255.0).round() as u8);
            format!("#{r:02x}{g:02x}{b:02x}")
        });
        *areas.entry(color).or_default() += area;
    }
    Ok(Seen { areas, shape: MeshInvariants::compute(mesh), said })
}

fn load(drawing: &str, options: &str) -> Seen {
    try_load(drawing, options).unwrap_or_else(|error| panic!("{error}\n{drawing}"))
}

/// The drawing has these colors and nothing else, and is one closed solid of thickness 1.
#[track_caller]
fn assert_colors(drawing: &str, expected: &[(&str, f64)]) -> Seen {
    let seen = load(drawing, ", colors=true");
    let names: Vec<&str> = seen.areas.keys().map(String::as_str).collect();
    let mut wanted: Vec<&str> = expected.iter().map(|(name, _)| *name).collect();
    wanted.sort_unstable();
    assert_eq!(names, wanted, "{drawing}");
    for (name, area) in expected {
        assert!((seen.areas[*name] - area).abs() < 1e-3 * area.max(1.0), "{name}: {} and not {area}\n{drawing}", seen.areas[*name]);
    }
    let total: f64 = expected.iter().map(|(_, area)| area).sum();
    assert!(seen.shape.watertight && seen.shape.consistent_winding && seen.shape.non_manifold_verts == 0, "{:?}\n{drawing}", seen.shape);
    assert!((seen.shape.signed_volume - total).abs() < 1e-3 * total, "{}\n{drawing}", seen.shape.signed_volume);
    seen
}

/// Seconds. Without its limit, each drawing that has to end by then takes hours, and a busy computer takes ten times longer than an idle one.
const A_LONG_WAIT: u64 = 120;

const DARK: &str = "#203040";
const RED: &str = "#e03020";

/// The area of the circle of 32 sides that the reader draws.
fn disc(radius: f64) -> f64 {
    16.0 * radius * radius * (std::f64::consts::PI / 16.0).sin()
}

#[test]
fn a_shape_covers_what_is_under_it_and_cuts_nothing() {
    let badge = format!(r##"<svg><rect width="20" height="20" fill="{DARK}"/><circle cx="10" cy="10" r="6" fill="#fff"/></svg>"##);
    let seen = assert_colors(&badge, &[(DARK, 400.0 - disc(6.0)), ("#ffffff", disc(6.0))]);
    assert_eq!((seen.shape.genus, seen.shape.components), (0, 1));

    // The other way around, the square hides the disc.
    assert_colors(&format!(r##"<svg><circle cx="10" cy="10" r="6" fill="#fff"/><rect width="20" height="20" fill="{DARK}"/></svg>"##), &[(DARK, 400.0)]);
}

#[test]
fn shapes_that_cross_or_touch_are_one_solid() {
    let bar = format!(r##"<rect x="0" y="0" width="20" height="10" fill="{DARK}"/>"##);
    // One crosses the edge, one shares a whole side, one part of a side, and one the whole outline.
    assert_colors(&format!(r##"<svg>{bar}<rect x="15" y="5" width="10" height="10" fill="{RED}"/></svg>"##), &[(DARK, 175.0), (RED, 100.0)]);
    assert_colors(&format!(r##"<svg>{bar}<rect x="20" y="0" width="10" height="10" fill="{RED}"/></svg>"##), &[(DARK, 200.0), (RED, 100.0)]);
    assert_colors(&format!(r##"<svg>{bar}<rect x="20" y="3" width="10" height="4" fill="{RED}"/></svg>"##), &[(DARK, 200.0), (RED, 40.0)]);
    assert_colors(&format!(r##"<svg>{bar}<rect x="0" y="0" width="20" height="10" fill="{RED}"/></svg>"##), &[(RED, 200.0)]);
    // Two squares that share a corner and nothing else stay closed.
    assert_colors(&format!(r##"<svg>{bar}<rect x="20" y="10" width="5" height="5" fill="{RED}"/></svg>"##), &[(DARK, 200.0), (RED, 25.0)]);
    // Two tiles of one color, over a third: the seam between them is in the middle of what they cover.
    let tiles = format!(r##"<svg><rect width="10" height="10" fill="{DARK}"/><rect x="10" width="10" height="10" fill="{DARK}"/><rect y="10" width="10" height="10" fill="{RED}"/></svg>"##);
    assert_colors(&tiles, &[(DARK, 200.0), (RED, 100.0)]);
    // A bow tie, which is two triangles, with two points along one side. The space beside it stays empty.
    let bow = format!(r##"<svg><path fill="{RED}" d="M36.5 67L41.333333333 59.666666667L46.166666667 52.333333333L51 45L6.5 28.5L74.5 9.5z"/></svg>"##);
    assert_colors(&bow, &[(RED, 984.875)]);
    // A flag: three bands, and a triangle over them.
    let flag = r##"<svg viewBox="0 0 30 18"><path fill="#112233" d="M0 0h30v6H0z"/><path fill="#ddeeff" d="M0 6h30v6H0z"/><path fill="#aa2211" d="M0 12h30v6H0z"/><path fill="#117744" d="M0 0l9 9l-9 9z"/></svg>"##;
    assert_colors(flag, &[("#112233", 180.0 - 18.0), ("#ddeeff", 180.0 - 45.0), ("#aa2211", 180.0 - 18.0), ("#117744", 81.0)]);
}

#[test]
fn a_letter_keeps_its_hole_and_shows_what_is_behind() {
    let letter = |rule: &str| format!(r##"<path {rule} fill="{RED}" d="M4 4h12v12H4z M8 8h4v4H8z"/>"##);
    // The inner contour goes the same way, so only `evenodd` makes it a hole.
    assert_colors(&format!("<svg>{}</svg>", letter("")), &[(RED, 144.0)]);
    assert_eq!(assert_colors(&format!("<svg>{}</svg>", letter(r#"fill-rule="evenodd""#)), &[(RED, 128.0)]).shape.genus, 1);
    assert_colors(&format!(r##"<svg><rect width="20" height="20" fill="{DARK}"/><g fill-rule="evenodd">{}</g></svg>"##, letter("")), &[(DARK, 272.0), (RED, 128.0)]);
    // The other way, as fonts and most programs write it.
    assert_colors(&format!(r##"<svg><path fill="{RED}" d="M4 4h12v12H4z M8 8v4h4V8z"/></svg>"##), &[(RED, 128.0)]);
}

#[test]
fn many_shapes_in_one_come_in() {
    let mut dots = String::new();
    for i in 0..100 {
        dots += &format!(r##"<rect x="{}" y="{}" width="1" height="1" fill="{RED}"/>"##, 1 + 2 * (i % 10), 1 + 2 * (i / 10));
    }
    assert_colors(&format!(r##"<svg><rect width="21" height="21" fill="{DARK}"/>{dots}</svg>"##), &[(DARK, 341.0), (RED, 100.0)]);
}

#[test]
fn a_color_is_read_in_every_way_that_a_drawing_writes_it() {
    for (paint, color) in [
        (r##"fill="#E03020""##, RED),
        (r##"fill="#f80""##, "#ff8800"),
        (r#"fill="rgb(224, 48, 32)""#, RED),
        (r#"fill="rgb(100% 50% 0%)""#, "#ff8000"),
        (r#"fill="hsl(120, 100%, 25%)""#, "#008000"),
        (r#"fill="Tomato""#, "#ff6347"),
        (r##"fill="blue" style="fill: #e03020; stroke: none""##, RED),
        (r##"color="#e03020" fill="currentColor""##, RED),
        ("", "#000000"),
        // Half over the paper, which is white.
        (r##"fill="#000" fill-opacity="0.6""##, "#666666"),
        (r##"fill="rgba(0, 0, 0, .6)""##, "#666666"),
        (r##"fill="#000" opacity="60%""##, "#666666"),
    ] {
        assert_colors(&format!(r#"<svg><rect width="5" height="4" {paint}/></svg>"#), &[(color, 20.0)]);
    }
    // Half over another color, in a group.
    assert_colors(r##"<svg><rect width="10" height="4" fill="#0000ff"/><g opacity=".6"><rect width="5" height="4" fill="#ff0000"/></g></svg>"##, &[("#0000ff", 20.0), ("#990066", 20.0)]);
    // The classes of a style sheet, which Illustrator writes.
    let sheet = r##"<svg><defs><style>.cls-1,.cls-2{fill:#203040} .cls-2{fill:#e03020;}</style></defs><rect class="cls-1" width="10" height="4"/><rect class="b cls-2" width="5" height="4"/></svg>"##;
    assert_colors(sheet, &[(DARK, 20.0), (RED, 20.0)]);
}

#[test]
fn a_gradient_is_one_color_and_says_so() {
    let gradient = r##"<svg><defs><linearGradient id="a"><stop offset="0" stop-color="#000"/><stop offset="1" style="stop-color:#ff0000"/></linearGradient><radialGradient id="b" xlink:href="#a"/></defs><rect width="5" height="4" fill="url(#PAINT)"/></svg>"##;
    for paint in ["a", "b"] {
        let seen = assert_colors(&gradient.replace("PAINT", paint), &[("#800000", 20.0)]);
        assert!(seen.said.contains("gradients"), "{}", seen.said);
    }
}

#[test]
fn a_stroke_is_as_wide_as_it_looks_and_lies_over_its_fill() {
    let drawing = format!(r##"<svg><rect x="1" y="1" width="18" height="18" fill="{RED}" stroke="{DARK}" stroke-width="2"/></svg>"##);
    let seen = assert_colors(&drawing, &[(DARK, 400.0 - 256.0), (RED, 256.0)]);
    assert!(!seen.said.contains("stroke of filled"), "{}", seen.said);
}

#[test]
fn a_drawing_that_already_opened_keeps_its_shape_and_offers_its_colors() {
    let badge = format!(r##"<svg><rect width="20" height="20" fill="{DARK}"/><circle cx="10" cy="10" r="6" fill="#fff"/></svg>"##);
    let (old, kept) = (load(&badge, ""), load(&badge, ", colors=false"));
    for seen in [&old, &kept] {
        assert_eq!(seen.shape.genus, 1);
        assert!((seen.shape.volume - (400.0 - disc(6.0))).abs() < 1e-6);
        assert_eq!(seen.areas.len(), 1);
    }
    assert!(old.said.contains("colors=true") && old.said.contains("colors=false"), "{}", old.said);
    assert_eq!(kept.said, "");
    assert_eq!(load(&badge, ", colors=true").said, "");
}

#[test]
fn a_drawing_in_one_color_offers_it_only_when_the_shape_stays() {
    // One shape: the color is all that changes.
    assert!(load(r##"<svg><path fill="#e03020" d="M0 0h9v9H0z M3 3v3h3V3z"/></svg>"##, "").said.contains("colors=true"));
    for quiet in [
        r#"<svg><rect width="9" height="9"/></svg>"#,
        // A plate and its hole, which many programs draw in the color of the last shape.
        r##"<svg fill="#e03020"><rect width="9" height="9"/><circle cx="4" cy="4" r="2"/></svg>"##,
        // Lines to cut along have the colors that the cutter asks for.
        r##"<svg fill="none"><rect width="90" height="90" stroke="red" stroke-width=".1"/><circle cx="40" cy="40" r="20" stroke="blue" stroke-width=".1"/></svg>"##,
    ] {
        let said = load(quiet, "").said;
        assert!(!said.contains("colors="), "{said}\n{quiet}");
    }
}

#[test]
fn a_drawing_that_was_refused_comes_in_with_its_colors() {
    let crossing = format!(r##"<svg><rect width="20" height="10" fill="{DARK}"/><rect x="15" y="0" width="10" height="5" fill="{RED}"/></svg>"##);
    let seen = load(&crossing, "");
    assert!((seen.areas[DARK] - 175.0).abs() < 1e-6 && (seen.areas[RED] - 50.0).abs() < 1e-6);
    assert!(seen.said.contains("colors=true"), "{}", seen.said);
}

#[test]
fn what_cannot_come_in_says_what_the_drawing_has_and_what_to_do() {
    for (drawing, has, how) in [
        (r#"<svg><text x="1" y="9">Hello</text></svg>"#, "texts", "outlines"),
        (r#"<svg><image href="a.png" width="9" height="9"/></svg>"#, "images", "shapes"),
        (r#"<svg><path d="M0 0L5 5" fill="red"/></svg>"#, "no closed", "shapes"),
        ("<svg></svg>", "no shapes", "shapes"),
    ] {
        for options in ["", ", colors=true", ", colors=false"] {
            let error = try_load(drawing, options).err().unwrap_or_else(|| panic!("{drawing} came in"));
            assert!(error.contains(has) && error.contains(how) && !error.contains("extrude"), "{error}\n{drawing}");
        }
    }
}

#[test]
fn only_a_drawing_takes_colors() {
    let mut scene = Scene::new();
    scene.insert_asset("a.obj", b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n".to_vec());
    let error = eval_script(&mut scene, Dialect::Pipe, "a = load(\"a.obj\", colors=true)\n").expect_err("no colors in an OBJ");
    assert!(error.contains("colors=") && error.contains(".svg"), "{error}");
}

/// Two plates of 40 side by side, `a` and `c`, painted by a style sheet.
fn styled(sheet: &str) -> String {
    format!(r#"<svg><style>{sheet}</style><rect class="a" width="10" height="4"/><rect class="c" x="10" width="10" height="4"/></svg>"#)
}

#[test]
fn a_style_sheet_can_name_things_in_any_alphabet() {
    let sheet = styled(&format!("é{{fill:#00f}}日本{{fill:#00f}}.é{{fill:#00f}}#é{{fill:#00f}}.a{{fill:{RED}}}.c{{fill:{DARK}}}"));
    assert_colors(&sheet, &[(RED, 40.0), (DARK, 40.0)]);
    assert!((load(&sheet, "").shape.signed_volume - 80.0).abs() < 1e-6);
    assert_colors(&format!(r#"<svg><style>.é{{fill:{RED}}}</style><rect class="é" width="10" height="4"/></svg>"#), &[(RED, 40.0)]);
}

#[test]
fn what_a_style_sheet_says_for_another_case_stays_out_and_the_rest_counts() {
    let plain = format!(".a{{fill:{RED}}}.c{{fill:{DARK}}}");
    let dark = "@media (prefers-color-scheme: dark){.x{fill:#fff}.y{fill:#fff}.c{fill:#fff}}";
    for sheet in [
        format!("{plain}{dark}"),
        format!("{dark}{plain}"),
        format!("@supports (fill: red){{{dark}}}{plain}"),
        format!("@font-face{{font-family:x;src:url(y)}} {plain}"),
        format!("@font-face{{font-family:x;src:url(data:font/woff;base64,AA}}A)}} {plain}"),
        format!("@import url(\"x.css\"); {plain}"),
        format!("@charset \"utf-8\";@import url(data:text/css;base64,AAAA) screen;\n{plain}"),
        format!(".x::after{{content:\"}} .c{{fill:#fff}}\"}}{plain}"),
        // The end of the sheet closes what is open.
        format!(".a{{fill:{RED}}}.c{{fill:{DARK}"),
        // A rule inside a rule is for something else.
        format!(".a{{fill:{RED};&:hover{{stroke:none;fill:#fff}}}}.c{{fill:{DARK}}}"),
    ] {
        assert_colors(&styled(&sheet), &[(RED, 40.0), (DARK, 40.0)]);
    }
}

/// Large triangles at random places, each of them over most of the others.
fn wild(count: u32) -> String {
    let corner = |i: f64, a: f64, b: f64| format!("{} {}", (i * a).cos() * 100.0, (i * b).sin() * 100.0);
    let shapes = (0..count).map(|n| {
        let i = f64::from(n);
        format!(r##"<path fill="#{n:03x}" d="M{}L{}L{}Z"/>"##, corner(i, 1.0, 1.7), corner(i, 3.0, 5.0), corner(i, 7.0, 11.0))
    });
    format!("<svg>{}</svg>", shapes.collect::<String>())
}

#[test]
fn a_drawing_with_too_many_crossings_is_refused_and_not_waited_for() {
    assert!(load(&wild(40), ", colors=true").shape.watertight);
    let error = try_load(&wild(600), ", colors=true").err().expect("too many crossings");
    assert!(error.contains("cross in too many places") && error.contains("Simplify"), "{error}");
}

/// Five shapes, and one side that the triangles had no place for in the order that the shapes gave.
#[test]
fn a_few_shapes_that_cross_always_come_in() {
    let drawing = r##"<svg viewBox="0 0 100 100"><circle cx="35.33" cy="40.68" r="30.68" fill="#221a68"/><rect x="11.58" y="0.02" width="49.80" height="31.86" fill="#776ab8"/><polygon points="50.00,63.85 81.42,14.28 31.13,71.05 72.40,35.81" fill="#c85365"/><polygon points="28.11,67.17 7.42,72.92 81.69,64.59 51.24,42.38 12.05,81.58 88.56,9.20" fill="#f41549"/><circle cx="43.47" cy="67.78" r="28.82" fill="#f5efb8"/></svg>"##;
    let shape = load(drawing, ", colors=true").shape;
    assert!(shape.watertight && shape.non_manifold_verts == 0, "{shape:?}");
    // Counted on a grid of the test: every point that is in one of the shapes.
    let polygons = [vec![(50.0, 63.85), (81.42, 14.28), (31.13, 71.05), (72.4, 35.81)], vec![(28.11, 67.17), (7.42, 72.92), (81.69, 64.59), (51.24, 42.38), (12.05, 81.58), (88.56, 9.2)]];
    let turns = |polygon: &[(f64, f64)], x: f64, y: f64| -> i32 {
        let sides = polygon.iter().zip(polygon.iter().cycle().skip(1));
        sides.filter(|(a, b)| (a.1 > y) != (b.1 > y) && x < a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0)).map(|(a, b)| if b.1 > a.1 { 1 } else { -1 }).sum()
    };
    let is_there = |x: f64, y: f64| {
        (x - 35.33).hypot(y - 40.68) < 30.68 || (x - 43.47).hypot(y - 67.78) < 28.82 || (x > 11.58 && x < 61.38 && y > 0.02 && y < 31.88) || polygons.iter().any(|polygon| turns(polygon, x, y) != 0)
    };
    let counted = (0..250_000).filter(|i| is_there(f64::from(i % 500) * 0.2 + 0.1, f64::from(i / 500) * 0.2 + 0.1)).count() as f64 * 0.04;
    // The circles of the reader have 32 sides.
    assert!((shape.signed_volume / counted - 1.0).abs() < 0.01, "{} and not {counted}", shape.signed_volume);
}

#[test]
fn a_filter_that_stays_out_is_told() {
    let blur = r#"<filter id="f"><feGaussianBlur stdDeviation="2"/></filter>"#;
    for drawing in [
        format!(r#"<svg>{blur}<rect width="9" height="9" filter="url(#f)"/></svg>"#),
        format!(r#"<svg>{blur}<g style="filter:url(#f)"><rect width="9" height="9"/></g></svg>"#),
        r#"<svg><rect width="9" height="9" style="filter: drop-shadow(1px 1px 2px black)"/></svg>"#.into(),
    ] {
        for options in ["", ", colors=true"] {
            let seen = load(&drawing, options);
            assert!(seen.said.contains("filters") && (seen.shape.signed_volume - 81.0).abs() < 1e-6, "{}\n{drawing}", seen.said);
        }
    }
    // One that nothing uses, and one that is turned off.
    let quiet = format!(r#"<svg>{blur}<rect width="9" height="9" filter="none"/></svg>"#);
    assert_eq!(load(&quiet, ", colors=true").said, "");
}

#[test]
fn a_drawing_inside_another_has_its_own_place_and_size() {
    let inside = |own: &str| {
        format!(r#"<svg viewBox="0 0 40 20"><rect width="20" height="20" fill="{DARK}"/><svg {own}><rect width="10" height="10" fill="{RED}"/></svg></svg>"#)
    };
    for (own, area, left, right) in [
        (r#"x="20" width="20" height="20" viewBox="0 0 10 10""#, 400.0, 20.0, 40.0),
        // It keeps its proportions, in the middle of its place.
        (r#"x="20" width="20" height="10" viewBox="0 0 10 10""#, 100.0, 25.0, 35.0),
        (r#"x="20" width="20" height="10" viewBox="0 0 10 10" preserveAspectRatio="xMinYMid""#, 100.0, 20.0, 30.0),
        (r#"x="20" width="20" height="10" viewBox="0 0 10 10" preserveAspectRatio="none""#, 200.0, 20.0, 40.0),
        (r#"x="50%" width="25%" height="10px" viewBox="0 0 10 10""#, 100.0, 20.0, 30.0),
        // Without a view box, only its place counts.
        (r#"x="22" width="18" height="18""#, 100.0, 22.0, 32.0),
        // Without a size, it has all the room.
        (r#"x="20" viewBox="0 0 10 10" preserveAspectRatio="xMinYMin""#, 400.0, 20.0, 40.0),
    ] {
        let seen = assert_colors(&inside(own), &[(DARK, 400.0), (RED, area)]);
        assert_eq!(seen.said, "", "{own}");
        // The dark one is left out, to see where the other one is.
        let alone = inside(own).replace(&format!(r#"<rect width="20" height="20" fill="{DARK}"/>"#), "");
        let mut scene = Scene::new();
        scene.insert_asset("a.svg", alone.into_bytes());
        eval_script(&mut scene, Dialect::Pipe, "a = load(\"a.svg\", colors=true)\n").expect(own);
        let xs = scene.get_part("a").expect("the part").verts.iter().map(|p| p.x);
        let (low, high) = xs.fold((f64::INFINITY, f64::NEG_INFINITY), |(low, high), x| (low.min(x), high.max(x)));
        assert!((low - left).abs() < 1e-9 && (high - right).abs() < 1e-9, "{low} to {high}\n{own}");
    }
    // What is outside of its place does not show in a browser, and the part has it.
    assert!(load(&inside(r#"x="20" width="5" height="5""#), ", colors=true").said.contains("clips"));
}

#[test]
fn a_length_can_have_a_unit() {
    for (size, area) in [("width=\"100%\" height=\"50%\"", 400.0), ("width=\"10px\" height=\"4\"", 40.0), ("width=\"1in\" height=\"72pt\"", 9216.0)] {
        assert_colors(&format!(r#"<svg viewBox="0 0 40 20"><rect {size} fill="{RED}"/></svg>"#), &[(RED, area)]);
    }
    let unknown = format!(r#"<svg viewBox="0 0 40 20"><rect width="9" height="9" fill="{RED}"/><rect width="calc(1px + 2px)" height="9"/></svg>"#);
    assert!(load(&unknown, ", colors=true").said.contains("lengths"));
}

#[test]
fn many_long_lines_that_never_cross_are_refused_at_once() {
    let hatch: String = (0..49_000).map(|i| format!(r#"<path fill="{RED}" d="M0 {i}H100000V{i}.5H0Z"/>"#)).collect();
    // The page reads a drawing without the option first.
    for options in ["", ", colors=true", ", colors=false"] {
        let start = std::time::Instant::now();
        let error = try_load(&format!("<svg>{hatch}</svg>"), options).err().expect("too many lines side by side");
        assert!(error.contains("side by side") && error.contains("fewer"), "{error}");
        assert!(start.elapsed().as_secs() < A_LONG_WAIT, "{options}: {:?}", start.elapsed());
    }
}

/// Left, top, right and bottom of the part, on the paper, where y goes down.
fn bounds(drawing: &str, options: &str) -> [f64; 4] {
    let mut scene = Scene::new();
    scene.insert_asset("a.svg", drawing.as_bytes().to_vec());
    eval_script(&mut scene, Dialect::Pipe, &format!("a = load(\"a.svg\"{options})\n")).unwrap_or_else(|error| panic!("{error}\n{drawing}"));
    let around = scene.get_part("a").expect("the part").aabb();
    [around.min.x, -around.max.y, around.max.x, -around.min.y].map(|side| (side * 1e6).round() / 1e6)
}

#[test]
fn a_shape_that_is_repeated_is_where_the_drawing_puts_it() {
    let drawing = |defs: &str, uses: &str| format!(r#"<svg viewBox="0 0 80 40"><defs>{defs}</defs>{uses}</svg>"#);
    let square = r#"<rect id="a" width="10" height="10"/>"#;
    for (defs, uses, area, place) in [
        (square, r##"<use href="#a" x="20" y="5"/>"##, 100.0, [20.0, 5.0, 30.0, 15.0]),
        (square, r##"<use xlink:href="#a"/>"##, 100.0, [0.0, 0.0, 10.0, 10.0]),
        // It moves first, and then the transform counts.
        (square, r##"<use href="#a" x="5" transform="translate(20 0) scale(2)"/>"##, 400.0, [30.0, 0.0, 50.0, 20.0]),
        (square, r##"<g transform="translate(0 20)"><use href="#a" x="10px"/></g>"##, 100.0, [10.0, 20.0, 20.0, 30.0]),
        // One that repeats another one.
        (r##"<rect id="a" width="10" height="10"/><g id="b"><use href="#a"/><use href="#a" x="20"/></g>"##, r##"<use href="#b" y="10"/>"##, 200.0, [0.0, 10.0, 30.0, 20.0]),
        // A symbol fills the room that it gets, and keeps its proportions in the middle of it.
        (r#"<symbol id="a" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol>"#, r##"<use href="#a" x="40" width="20" height="20"/>"##, 400.0, [40.0, 0.0, 60.0, 20.0]),
        (r#"<symbol id="a" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol>"#, r##"<use href="#a" width="40" height="20"/>"##, 400.0, [10.0, 0.0, 30.0, 20.0]),
        // Any other shape has its own size.
        (square, r##"<use href="#a" width="40" height="40"/>"##, 100.0, [0.0, 0.0, 10.0, 10.0]),
        // What nothing repeats is not drawn.
        (r#"<rect id="a" width="10" height="10"/><circle cx="60" cy="20" r="9"/>"#, r##"<use href="#a"/>"##, 100.0, [0.0, 0.0, 10.0, 10.0]),
    ] {
        let drawing = drawing(defs, &format!(r#"<g fill="{RED}">{uses}</g>"#));
        assert_eq!(assert_colors(&drawing, &[(RED, area)]).said, "", "{drawing}");
        for options in ["", ", colors=false", ", colors=true"] {
            assert_eq!(bounds(&drawing, options), place, "{options}\n{drawing}");
        }
    }
}

#[test]
fn a_repeated_shape_takes_the_color_of_its_place_unless_it_has_its_own() {
    let drawing = format!(
        r##"<svg viewBox="0 0 40 20"><g fill="#00ff00"><g id="a"><rect width="5" height="5"/><rect y="5" width="5" height="5" fill="{RED}"/></g></g><use href="#a" x="20" fill="{DARK}"/></svg>"##
    );
    assert_colors(&drawing, &[("#00ff00", 25.0), (DARK, 25.0), (RED, 50.0)]);
}

/// Images are not read. The shape of a mask is the nearest thing to the image that it cuts.
#[test]
fn a_shape_that_only_a_mask_repeats_stands_in_for_what_it_shows() {
    let drawing = |more: &str| {
        format!(r##"<svg viewBox="0 0 40 20"><defs><rect id="a" width="10" height="10"/></defs><mask id="m"><use href="#a"/></mask><image mask="url(#m)" width="30" height="20"/>{more}</svg>"##)
    };
    assert!(assert_colors(&drawing(""), &[("#000000", 100.0)]).said.contains("clips and masks, images"));
    // A shape that a mask cuts is read, so nothing has to stand in for it.
    let of_shape = drawing("").replace("<image", &format!(r#"<rect fill="{DARK}""#)).replace(r#"id="a""#, r#"id="a" fill="white""#);
    assert_colors(&of_shape, &[(DARK, 100.0)]);
    // Also when the drawing has an image somewhere else.
    assert_colors(&of_shape.replace("</svg>", r#"<image width="9" height="9"/></svg>"#), &[(DARK, 100.0)]);
    // Once the drawing shows the shape itself, there is nothing to stand in for.
    assert_colors(&drawing(&format!(r##"<use href="#a" x="20" fill="{RED}"/>"##)), &[(RED, 100.0)]);
}

/// One closed solid of this area and of thickness 1.
#[track_caller]
fn assert_area(shapes: &str, options: &str, area: f64) {
    let seen = load(&format!(r#"<svg viewBox="0 0 40 40">{shapes}</svg>"#), options);
    assert!((seen.shape.signed_volume - area).abs() < 1e-4 * area, "{} and not {area}{options}\n{shapes}", seen.shape.signed_volume);
    assert!(seen.shape.watertight && seen.shape.consistent_winding && seen.shape.non_manifold_verts == 0, "{:?}{options}\n{shapes}", seen.shape);
}

#[test]
fn what_two_shapes_cover_together_counts_once() {
    let at = |x: f64, y: f64, size: f64| format!(r#"<rect x="{x}" y="{y}" width="{size}" height="{size}"/>"#);
    let hole = r#"<rect x="6" y="6" width="3" height="3"/>"#;
    let two = [at(0.0, 0.0, 10.0), at(5.0, 5.0, 10.0)].concat();
    for (drawing, area) in [
        (two.clone(), 175.0),
        ([at(5.0, 5.0, 10.0), at(0.0, 0.0, 10.0)].concat(), 175.0),
        // The larger one first, and the smaller one first.
        ([at(0.0, 0.0, 12.0), at(5.0, 5.0, 10.0)].concat(), 144.0 + 100.0 - 49.0),
        ([at(5.0, 5.0, 11.0), at(0.0, 0.0, 10.0)].concat(), 121.0 + 100.0 - 25.0),
        // Three in a row, and one four times.
        ([at(0.0, 0.0, 10.0), at(5.0, 0.0, 10.0), at(10.0, 0.0, 10.0)].concat(), 200.0),
        (at(0.0, 0.0, 10.0).repeat(4), 100.0),
        // The two outlines of one path.
        (r#"<path d="M0 0H10V10H0Z M5 5H15V15H5Z"/>"#.into(), 175.0),
        // Beside them, a line with a width.
        (format!(r#"{two}<path d="M0 30H40" stroke="black" stroke-width="2"/>"#), 175.0 + 80.0),
    ] {
        assert_area(&drawing, "", area);
        assert_area(&drawing, ", colors=false", area);
        assert_area(&drawing, ", colors=true", area);
    }
    // A hole is still one: in a plate that another one crosses, in both of them, and drawn twice.
    for (drawing, area) in [
        ([at(0.0, 0.0, 10.0), at(1.0, 1.0, 3.0), at(5.0, 5.0, 10.0)].concat(), 175.0 - 9.0),
        (format!("{two}{hole}"), 175.0 - 9.0),
        (format!("{two}{hole}{hole}"), 175.0 - 9.0),
        // Two holes that cross are one.
        ([at(0.0, 0.0, 20.0), at(2.0, 2.0, 6.0), at(5.0, 5.0, 6.0)].concat(), 400.0 - 72.0 + 9.0),
        // And with a piece in the hole.
        ([at(0.0, 0.0, 20.0), at(2.0, 2.0, 10.0), at(4.0, 4.0, 4.0), at(15.0, 15.0, 20.0)].concat(), 400.0 - 100.0 + 16.0 + 400.0 - 25.0),
        (format!(r#"{two}{hole}<path d="M0 30H40" stroke="black" stroke-width="2"/>"#), 175.0 - 9.0 + 80.0),
    ] {
        assert_area(&drawing, ", colors=false", area);
    }
}

/// A script that has such a drawing keeps the part that it had before the engine made copies.
/// A path that crosses itself or whose outlines cross fills what a browser fills, by the rule that it names.
/// The areas are worked out by hand from the corners.
#[test]
fn a_path_that_crosses_itself_covers_what_its_rule_says() {
    // Every tip of this star has a winding of 1, and the five-sided middle has 2. The corners give 152 for both, and the middle is 35.8743.
    let star = "M10 0 L16 18 L0 7 L20 7 L4 18 Z";
    // It is a corner of both halves, so no two sides cross there.
    let bow_through_a_corner = "M0 0 L10 10 L20 20 L20 0 L10 10 L0 20 Z";
    // In and out along the same line, as programs without holes write a ring.
    let ring_with_a_seam = "M0 0 H20 V20 H0 V0 L5 5 V15 H15 V5 H5 Z";
    for (d, nonzero, evenodd) in [
        (star, 116.125_706, 80.251_412),
        // Two halves, one of each direction: 200 less 200 is not nothing.
        ("M0 0 L20 20 L20 0 L0 20 Z", 200.0, 200.0),
        (bow_through_a_corner, 200.0, 200.0),
        ("M0 0h10v10h-10z M5 0h10v10h-10z", 150.0, 100.0),
        ("M0 0h10v10h-10z M5 5h10v10h-10z", 175.0, 150.0),
        // The other way round, so what both cover is a gap by either rule.
        ("M0 0h10v10h-10z M5 5v10h10v-10z", 150.0, 150.0),
        // Once around twice.
        ("M0 0h10v10h-10v-10h10v10h-10z", 100.0, 0.0),
    ] {
        for (rule, area) in [("nonzero", nonzero), ("evenodd", evenodd)] {
            let drawing = format!(r#"<svg><path fill-rule="{rule}" d="{d}"/><rect x="40" width="5" height="4"/></svg>"#);
            for options in ["", ", colors=false", ", colors=true"] {
                let volume = load(&drawing, options).shape.signed_volume;
                assert!((volume - area - 20.0).abs() < 1e-3, "{volume} and not {} with {options:?}\n{drawing}", area + 20.0);
            }
        }
    }
    // What only touches itself has its hole as before.
    let ring = load(&format!(r#"<svg><path d="{ring_with_a_seam}"/></svg>"#), ", colors=false");
    assert!((ring.shape.signed_volume - 300.0).abs() < 1e-3, "{}", ring.shape.signed_volume);
}

#[test]
fn copies_that_are_too_much_for_a_part_stay_out_and_the_rest_comes_in() {
    // 220 shapes of 1,000 sides: too many faces in one color, and too many sides in colors.
    let round: String = (0..1_000).map(|i| f64::from(i) * std::f64::consts::TAU / 1_000.0).map(|a| format!("{},{} ", 0.5 + 0.4 * a.cos(), 0.5 + 0.4 * a.sin())).collect();
    let more: String = (1..220).map(|i| format!(r##"<use href="#c" x="{}" y="{}"/>"##, i % 20, i / 20)).collect();
    let many = format!(r##"<svg viewBox="0 0 20 11"><polygon id="c" points="{round}"/>{more}</svg>"##);
    let one = 500.0 * 0.4 * 0.4 * (std::f64::consts::TAU / 1_000.0).sin();
    // The copy crosses the hole that it copies, and together they are one hole.
    let crossing = r##"<svg viewBox="0 0 30 20"><rect width="30" height="20"/><rect id="a" x="2" y="2" width="10" height="10"/><use href="#a" x="5" y="3"/></svg>"##;
    for (drawing, options, area, why) in [
        (many.as_str(), "", one, "faces, and 200000 is the most"),
        (&many, ", colors=true", one, "sides, and 200000 is the most"),
    ] {
        let seen = load(drawing, options);
        assert!((seen.shape.signed_volume - area).abs() < 1e-6, "{options}: {}", seen.shape.signed_volume);
        assert!(seen.said.contains("without the copies") && seen.said.contains(why) && seen.said.contains("shapes repeated with use"), "{}", seen.said);
    }
    assert!((load(crossing, "").shape.signed_volume - 600.0).abs() < 1e-6);
    assert!((load(crossing, ", colors=false").shape.signed_volume - (600.0 - 2.0 * 100.0 + 35.0)).abs() < 1e-6);
}

/// Each of these ends at once, keeps the plain square, and says that something is missing.
#[test]
fn a_shape_that_repeats_itself_or_has_no_end_is_told_and_not_waited_for() {
    let doubled: String = (0..60).map(|i| format!(r##"<g id="n{}"><use href="#n{i}"/><use href="#n{i}" x="1"/></g>"##, i + 1)).collect();
    let chain: String = (0..20_000).map(|i| format!(r##"<g id="n{}"><use href="#n{i}"/></g>"##, i + 1)).collect();
    let nested = ["<defs>", "</defs>"].map(|tag| tag.repeat(20_000)).concat();
    let long = format!(r##"<defs><path id="p" d="{}"/></defs>{}"##, "M0 0h1v1z".repeat(100_000), r##"<use href="#p"/>"##.repeat(20_000));
    for (what, more, is_told) in [
        ("itself", r##"<use id="a" href="#a"/>"##.to_string(), true),
        ("its own group", r##"<g id="a"><use href="#a"/></g>"##.into(), true),
        ("in a circle", r##"<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>"##.into(), true),
        ("nothing", r##"<use href="#gone"/><use href="other.svg#a"/><use/>"##.into(), true),
        ("twice as many each time", format!(r##"<defs><rect id="n0" width="1" height="1"/>{doubled}</defs><use href="#n60"/>"##), true),
        ("a long chain", format!(r##"<defs><rect id="n0" width="1" height="1"/>{chain}</defs><use href="#n20000"/>"##), true),
        ("a long path many times", long, true),
        ("deep in each other", nested, false),
    ] {
        let start = std::time::Instant::now();
        let drawing = format!(r#"<svg viewBox="0 0 40 20"><rect x="20" width="20" height="20"/>{more}</svg>"#);
        match try_load(&drawing, ", colors=true") {
            Ok(seen) => assert_eq!(seen.said.contains("shapes repeated with use"), is_told, "{what}: {}", seen.said),
            Err(why) => assert!(why.contains("sides") || why.contains("too many"), "{what}: {why}"),
        }
        assert!(start.elapsed().as_secs() < A_LONG_WAIT, "{what}: {:?}", start.elapsed());
    }
}

#[test]
fn a_file_with_nothing_but_symbols_keeps_them_and_says_so() {
    let sprite = r#"<svg><symbol id="a" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol></svg>"#;
    for options in ["", ", colors=true"] {
        let seen = load(sprite, options);
        assert!((seen.shape.signed_volume - 100.0).abs() < 1e-6 && seen.said.contains("no browser draws"), "{}", seen.said);
    }
}
