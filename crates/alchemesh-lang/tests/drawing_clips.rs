//! An SVG with clips and masks comes in as a browser shows it.
//! The drawings are ours. The areas come from the geometry of each one, and not from the engine.

use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;

const EVERY_WAY: [&str; 3] = ["", ", colors=false", ", colors=true"];

struct Seen {
    /// The area of the top in each color, as `#rrggbb`. A face without a material is under "".
    areas: BTreeMap<String, f64>,
    shape: MeshInvariants,
    said: String,
    /// The corners and the faces, to compare two parts with.
    solid: String,
}

fn try_load(drawing: &str, options: &str) -> Result<Seen, String> {
    let mut scene = Scene::new();
    scene.insert_asset("a.svg", drawing.as_bytes().to_vec());
    let said = eval_script(&mut scene, Dialect::Pipe, &format!("a = load(\"a.svg\"{options})\n"))?.warnings.join("\n");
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
    let solid = format!("{:?}{:?}", mesh.verts, mesh.faces.iter().map(|face| face.verts.to_vec()).collect::<Vec<_>>());
    Ok(Seen { areas, shape: MeshInvariants::compute(mesh), said, solid })
}

fn load(drawing: &str, options: &str) -> Seen {
    try_load(drawing, options).unwrap_or_else(|error| panic!("{error}\n{options}\n{drawing}"))
}

/// A page of 40 x 40 with something in `defs`.
fn page(defs: &str, drawing: &str) -> String {
    format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs>{defs}</defs>{drawing}</svg>"#)
}

/// One closed solid of this area and of thickness 1.
#[track_caller]
fn assert_area(drawing: &str, options: &str, area: f64) -> Seen {
    let seen = load(drawing, options);
    let shape = &seen.shape;
    assert!((shape.signed_volume - area).abs() < 1e-4 * area.max(1.0), "{} and not {area}{options}\n{drawing}", shape.signed_volume);
    assert!(shape.watertight && shape.consistent_winding && shape.non_manifold_verts == 0, "{shape:?}{options}\n{drawing}");
    seen
}

/// The same area with colors and without, and nothing to say about clips and masks.
#[track_caller]
fn assert_cut(drawing: &str, area: f64) {
    for options in EVERY_WAY {
        let said = assert_area(drawing, options, area).said;
        assert!(!said.contains("clip") && !said.contains("mask"), "{said}{options}\n{drawing}");
    }
}

/// The area of the circle of 32 sides that the reader draws.
fn disc(radius: f64) -> f64 {
    16.0 * radius * radius * (std::f64::consts::PI / 16.0).sin()
}

const SQUARE: &str = r#"<rect width="20" height="20" CUT/>"#;
const HALF: &str = r#"<clipPath id="c"><rect width="10" height="40"/></clipPath>"#;

#[test]
fn a_clip_cuts_wherever_the_drawing_names_it() {
    for cut in [r#"clip-path="url(#c)""#, r#"style="clip-path: url('#c')""#, r##"style='fill:red;clip-path:url("#c")'"##, r#"class="x""#, r#"id="y""#, r#"clip-path="none" style="clip-path:url( #c )""#] {
        let sheet = "<style>.x, #y { clip-path: url(#c) }</style>";
        for drawing in [
            SQUARE.replace("CUT", cut),
            format!(r#"<g {cut}>{}</g>"#, SQUARE.replace("CUT", "")),
            format!(r#"<g {cut}><g><rect width="20" height="10"/><rect y="10" width="20" height="10"/></g></g>"#),
        ] {
            assert_cut(&page(&format!("{sheet}{HALF}"), &drawing), 200.0);
        }
    }
    // What is written on the element wins over the attribute, and nothing cuts it.
    assert_cut(&page(HALF, &SQUARE.replace("CUT", r#"clip-path="url(#c)" style="clip-path:none""#)), 400.0);
    // A clip says nothing about the shapes beside it.
    assert_cut(&page(HALF, &format!(r#"{}<rect x="20" y="20" width="20" height="20"/>"#, SQUARE.replace("CUT", r#"clip-path="url(#c)""#))), 600.0);
}

#[test]
fn a_repeated_shape_is_cut_in_its_place() {
    let defs = format!(r#"{HALF}<rect id="r" width="10" height="10"/><rect id="own" width="20" height="10" clip-path="url(#c)"/>"#);
    // The clip moves with the copy, as in a browser.
    assert_cut(&page(&defs, r##"<use href="#r" x="25" transform="scale(1 2)" clip-path="url(#c)"/>"##), 200.0);
    assert_cut(&page(&defs, r##"<g clip-path="url(#c)"><use href="#r" x="5"/><use href="#r" x="5" y="20"/></g>"##), 100.0);
    assert_cut(&page(&defs, r##"<use href="#own" x="15" y="3"/>"##), 100.0);
}

#[test]
fn a_circle_cut_by_a_rectangle_is_the_half_of_it() {
    let circle = r#"<circle cx="20" cy="20" r="12" clip-path="url(#c)"/>"#;
    assert_cut(&page(r#"<clipPath id="c"><rect width="20" height="40"/></clipPath>"#, circle), disc(12.0) / 2.0);
    // The other way around: a quarter of a disc out of a square.
    assert_cut(&page(r#"<clipPath id="c"><circle cx="0" cy="0" r="16"/></clipPath>"#, &SQUARE.replace("CUT", r#"clip-path="url(#c)""#)), disc(16.0) / 4.0);
}

#[test]
fn the_units_and_the_transforms_of_a_clip_are_those_of_a_browser() {
    let cut = |clip: &str, shape: &str| page(&format!(r#"<clipPath id="c" {clip}</clipPath>"#), shape);
    let of = |transform: &str| format!(r#"<rect x="10" y="10" width="20" height="10" {transform} clip-path="url(#c)"/>"#);
    for (clip, shape, area) in [
        // A quarter of the box of the shape.
        (r#"clipPathUnits="objectBoundingBox"><rect width=".5" height=".5"/>"#, of(""), 50.0),
        (r#"clipPathUnits="objectBoundingBox"><rect width=".5" height=".5"/>"#, of(r#"transform="translate(-4 3) scale(2)""#), 200.0),
        (r#"clipPathUnits="userSpaceOnUse"><rect width="15" height="40"/>"#, of(""), 50.0),
        // The clip moves with the shape that it cuts.
        (r#"><rect width="15" height="40"/>"#, of(r#"transform="translate(5 0)""#), 50.0),
        (r#"transform="translate(12 0)"><rect width="10" height="40"/>"#, of(""), 100.0),
        (r#"><rect width="5" height="10" transform="translate(12 5) scale(2 1)"/>"#, of(""), 50.0),
        (r#"transform="translate(12 0)"><rect width="5" height="40" transform="scale(2 1)"/>"#, of(""), 100.0),
        // First the box, and then the transform: from 11 to 21 across, and from 11 to 16 up.
        (r#"transform="translate(1 1)" clipPathUnits="objectBoundingBox"><rect width=".5" height=".5"/>"#, of(""), 50.0),
        // A square on its corner covers half of the one around it.
        (r#"clipPathUnits="objectBoundingBox"><rect width="1" height="1" transform="translate(.5 0) rotate(45) scale(.7071067811865476)"/>"#, of(""), 100.0),
    ] {
        assert_cut(&cut(clip, &shape), area);
    }
    // The box of a group goes around all that is in it, also what is not painted, and not around its stroke.
    let clip = r#"clipPathUnits="objectBoundingBox"><rect width=".5" height="1"/>"#;
    let group = |more: &str| cut(clip, &format!(r#"<g transform="translate(3 0)" clip-path="url(#c)"><rect width="10" height="10"/>{more}</g>"#));
    assert_cut(&group(r#"<rect x="20" width="10" height="10"/>"#), 100.0);
    assert_cut(&group(r#"<g transform="translate(10 0)"><rect width="10" height="10" fill="none"/></g>"#), 100.0);
    let stroked = cut(clip, r#"<path d="M10 10V20H30V10Z" fill="none" stroke="black" stroke-width="4" clip-path="url(#c)"/>"#);
    // The box is that of the line, from 10 to 30 by 10 to 20. In its left half, the inside starts at 12 by 12 and ends at 18.
    assert_cut(&stroked, 10.0 * 10.0 - 8.0 * 6.0);
}

#[test]
fn a_clip_has_its_own_rule() {
    // Both outlines go the same way, so only `evenodd` makes the inner one a hole.
    let ring = r#"d="M0 0h20v20h-20z M5 5h10v10h-10z""#;
    let cut = |clip: &str| page(&format!(r#"<clipPath id="c" {clip}</clipPath>"#), &SQUARE.replace("CUT", r#"clip-path="url(#c)""#));
    assert_cut(&cut(&format!("><path {ring}/>")), 400.0);
    assert_cut(&cut(&format!(r#"><path fill-rule="evenodd" {ring}/>"#)), 400.0);
    assert_cut(&cut(&format!(r#"><path clip-rule="evenodd" {ring}/>"#)), 300.0);
    assert_cut(&cut(&format!(r#"clip-rule="evenodd"><path {ring}/>"#)), 300.0);
    assert_cut(&cut(&format!(r#"><path style="clip-rule:evenodd" {ring}/>"#)), 300.0);
    // A shape fills the hole of another one in the same clip. Chromium takes from the clip where such shapes lie over each other.
    let filled = r#"><path clip-rule="evenodd" d="M0 0h10v20h-10z M5 0h10v20h-10z"/><rect x="5" width="5" height="20" clip-rule="evenodd"/>"#;
    assert_cut(&cut(filled), 300.0);
    // The clip leaves a hole, and it stays one.
    let ring = cut(&format!(r#"><path clip-rule="evenodd" {ring}/>"#));
    assert!(EVERY_WAY.iter().all(|options| load(&ring, options).shape.genus == 1));
    // A shape with a rule of its own, cut across its hole: half of a ring.
    let shape = r#"<path fill-rule="evenodd" d="M0 0h20v20h-20z M5 5h10v10h-10z" clip-path="url(#c)"/>"#;
    assert_cut(&page(HALF, shape), 150.0);
}

#[test]
fn a_clip_inside_another_leaves_what_both_leave() {
    let low = r#"<clipPath id="d"><rect width="40" height="5"/></clipPath>"#;
    let square = SQUARE.replace("CUT", r#"clip-path="url(#c)""#);
    assert_cut(&page(&format!("{HALF}{low}"), &format!(r#"<g clip-path="url(#d)">{square}</g>"#)), 50.0);
    assert_cut(&page(&format!(r#"{low}<clipPath id="c" clip-path="url(#d)"><rect width="10" height="40"/></clipPath>"#), &square), 50.0);
    // One of its shapes is cut, and the other one is not. Together they are an L.
    assert_cut(&page(&format!(r#"{low}<clipPath id="c"><rect width="20" height="40" clip-path="url(#d)"/><rect width="5" height="40"/></clipPath>"#), &square), 175.0);
}

/// The outer clip is in the units of the page, and the one that cuts it takes half of the box of each shape.
#[test]
fn a_clip_that_another_one_fits_to_the_shape_is_new_for_each_shape() {
    let defs = r#"<clipPath id="h" clipPathUnits="objectBoundingBox"><rect width=".5" height="1"/></clipPath><clipPath id="c" clip-path="url(#h)"><rect width="40" height="40"/></clipPath>"#;
    let shapes = r#"<rect width="10" height="10" clip-path="url(#c)"/><rect x="20" y="10" width="20" height="20" clip-path="url(#c)"/>"#;
    assert_cut(&page(defs, shapes), 50.0 + 200.0);
}

#[test]
fn the_shapes_of_a_clip_count_as_a_browser_counts_them() {
    let shape = r#"<rect id="r" width="10" height="40"/>"#;
    let cut = |clip: &str| page(&format!(r##"{shape}<g id="g"><rect width="20" height="40"/></g><clipPath id="c">{clip}</clipPath>"##), &SQUARE.replace("CUT", r#"clip-path="url(#c)""#));
    for (clip, area) in [
        // As Illustrator writes it.
        (r##"<use xlink:href="#r" style="overflow:visible;"/>"##, 200.0),
        (r##"<use href="#r" x="5"/>"##, 200.0),
        // Two shapes that cross count once.
        (r##"<use href="#r"/><rect width="20" height="10"/>"##, 300.0),
        // How it is painted says nothing.
        (r#"<rect width="10" height="40" fill="none" opacity="0"/>"#, 200.0),
        // What is not drawn, and a group, count for nothing.
        (r##"<use href="#r"/><rect width="20" height="20" display="none"/><rect width="20" height="20" visibility="hidden"/><g><rect width="20" height="20"/></g><use href="#g"/><path d="M0 0H20" stroke="#000" stroke-width="30"/>"##, 200.0),
    ] {
        assert_cut(&cut(clip), area);
    }
}

#[test]
fn what_a_clip_hides_whole_is_gone() {
    let gone = SQUARE.replace("CUT", r#"clip-path="url(#c)""#);
    let left = r#"<rect x="20" y="20" width="20" height="20"/>"#;
    for clip in ["", r#"<rect x="30" width="5" height="5"/>"#, r#"<rect width="0" height="5"/>"#] {
        let defs = format!(r#"<clipPath id="c">{clip}</clipPath>"#);
        assert_cut(&page(&defs, &format!("{gone}{left}")), 400.0);
        for options in EVERY_WAY {
            let error = try_load(&page(&defs, &gone), options).err().expect("nothing is left");
            assert!(error.contains("clip") && !error.contains("extrude"), "{error}");
        }
    }
}

/// With a color, a clip or not, the part is the same down to its last corner.
#[test]
fn a_clip_that_takes_nothing_changes_nothing() {
    let drawing = |cut: &str| page(r#"<clipPath id="c"><rect width="40" height="40"/></clipPath><mask id="m"><rect width="40" height="40" fill="white"/></mask>"#, &format!(r##"<g {cut}><path fill="#123456" d="M0 0H40V40H0Z M5 5H9V9H5Z"/><circle cx="20" cy="20" r="9" fill="red"/></g>"##));
    for options in EVERY_WAY {
        let plain = load(&drawing(""), options);
        for cut in [r#"clip-path="url(#c)""#, r#"mask="url(#m)""#] {
            let seen = load(&drawing(cut), options);
            assert!(seen.solid == plain.solid && seen.said == plain.said, "{cut}{options}: {}", seen.said);
        }
    }
}

#[test]
fn a_mask_of_white_and_black_cuts_as_a_browser_shows_it() {
    let white = r#"<rect width="20" height="20" fill="white"/>"#;
    for (mask, area) in [
        (format!(">{white}"), 400.0),
        (r##"><rect width="10" height="20" fill="#fff"/>"##.into(), 200.0),
        // Black makes a hole in the white, and white on it fills a part of it again.
        (format!(r#">{white}<rect x="5" y="5" width="10" height="10"/>"#), 300.0),
        (format!(r#">{white}<g fill="black"><rect x="5" y="5" width="10" height="10"/><rect x="5" y="5" width="10" height="5" fill="rgb(255,255,255)"/></g>"#), 350.0),
        // Where nothing is painted, nothing shows. It takes its color from the mask.
        (r#"fill="white"><path d="M0 0H20V5H0Z"/>"#.into(), 100.0),
        (r#"><path d="M0 10H20" stroke="white" stroke-width="4"/>"#.into(), 80.0),
        (r#"maskContentUnits="objectBoundingBox"><rect width=".5" height=".5" fill="white"/>"#.into(), 100.0),
        (format!(r#"maskUnits="userSpaceOnUse" x="0" y="0" width="20" height="5">{white}"#), 100.0),
        (format!(r#"x="0" y="0" width=".5" height="50%">{white}"#), 100.0),
        // Which paint it has does not matter here, and only how much it covers.
        (r##"style="mask-type:alpha"><rect width="10" height="20" fill="#d9d9d9"/>"##.into(), 200.0),
        (r##"mask-type="alpha"><rect width="10" height="20"/>"##.into(), 200.0),
        // What does not show at all does not make it gray.
        (format!(r#">{white}<rect width="9" height="9" fill="red" opacity="0"/><rect width="9" height="9" fill="none"/>"#), 400.0),
        (r##"><use href="#w"/>"##.into(), 200.0),
        (format!(r#">{white}<rect width="20" height="20" clip-path="url(#h)"/>"#), 200.0),
    ] {
        let defs = format!(r#"<rect id="w" width="10" height="20" fill="white"/><clipPath id="h"><rect width="10" height="40"/></clipPath><mask id="m" {mask}</mask>"#);
        for cut in [r#"mask="url(#m)""#, r#"style="mask:url(#m)""#] {
            assert_cut(&page(&defs, &SQUARE.replace("CUT", cut)), area);
        }
        assert_cut(&page(&defs, &format!(r#"<g mask="url(#m)">{}</g>"#, SQUARE.replace("CUT", ""))), area);
    }
    // A mask reaches one tenth over each side of the shape, and cuts a wide stroke there: 16 + 2 * 1.6 each way.
    let wide = r#"<rect x="12" y="12" width="16" height="16" stroke="black" stroke-width="10" fill="none" mask="url(#m)"/>"#;
    let mask = r#"<mask id="m"><rect width="40" height="40" fill="white"/></mask>"#;
    assert_cut(&page(mask, wide), 19.2 * 19.2 - 36.0);
}

#[test]
fn a_mask_that_would_be_a_guess_is_told_and_leaves_the_shape_whole() {
    let image = "data:image/png;base64,AA==";
    for (mask, why) in [
        (r##"<rect width="10" height="20" fill="#808080"/>"##.to_string(), "gray"),
        (r#"<rect width="10" height="20" fill="red"/>"#.into(), "gray"),
        (r#"<rect width="10" height="20" fill="white" opacity=".5"/>"#.into(), "transparen"),
        (r#"<g opacity=".5"><rect width="10" height="20" fill="white"/></g>"#.into(), "transparen"),
        (r##"<rect width="10" height="20" fill="url(#l)"/>"##.into(), "gradient"),
        (r##"<rect width="10" height="20" fill="url(#p)"/>"##.into(), "pattern"),
        (format!(r#"<image width="10" height="20" href="{image}"/>"#), "image"),
        (r#"<text y="20" fill="white">M</text>"#.into(), "text"),
        (r#"<rect width="10" height="20" fill="white" style="filter:blur(2px)"/>"#.into(), "filter"),
        (r#"<path d="M0 10H20" stroke="white" stroke-width="4" stroke-dasharray="2"/>"#.into(), "dashes"),
        // The mask of a shape in the mask counts too.
        (r##"<rect width="10" height="20" fill="white" mask="url(#n)"/>"##.into(), "gray"),
    ] {
        let defs = format!(r##"<linearGradient id="l"><stop stop-color="white"/><stop offset="1"/></linearGradient><pattern id="p" width="1" height="1"/><mask id="n"><rect width="9" height="9" fill="gray"/></mask><mask id="m">{mask}</mask>"##);
        for options in EVERY_WAY {
            let said = assert_area(&page(&defs, &SQUARE.replace("CUT", r#"mask="url(#m)""#)), options, 400.0).said;
            assert!(said.contains("mask") && said.contains(why) && said.contains("whole"), "{why}: {said}{options}");
            // Nobody uses it, so nothing is missing.
            let said = load(&page(&defs, &SQUARE.replace("CUT", "")), options).said;
            assert!(!said.contains("mask"), "{why}: {said}{options}");
        }
    }
}

#[test]
fn a_clip_that_leads_nowhere_is_as_in_a_browser() {
    let cut = |clips: &str, cut: &str| page(clips, &SQUARE.replace("CUT", cut));
    let by_c = r#"clip-path="url(#c)""#;
    for (clips, by, area) in [
        // Nothing has the name, or something that is no clip. Then nothing cuts.
        ("", by_c, 400.0),
        (r#"<rect id="c" width="5" height="5"/>"#, by_c, 400.0),
        ("", r#"mask="url(#c)""#, 400.0),
        (HALF, r#"mask="url(#c)""#, 400.0),
        (r#"<clipPath id="c" display="none"><rect width="10" height="40"/></clipPath>"#, by_c, 400.0),
        // Of two with one name, the first counts.
        (r#"<clipPath id="c"><rect width="10" height="40"/></clipPath><clipPath id="c"><rect width="1" height="1"/></clipPath>"#, by_c, 200.0),
        // One that comes back to itself stops there, and the rest of it cuts.
        (r##"<clipPath id="c" clip-path="url(#c)"><rect width="10" height="40"/></clipPath>"##, by_c, 200.0),
        (r##"<clipPath id="c"><rect width="10" height="40" clip-path="url(#c)"/></clipPath>"##, by_c, 200.0),
        (r##"<clipPath id="c" clip-path="url(#d)"><rect width="10" height="40"/></clipPath><clipPath id="d" clip-path="url(#c)"><rect width="40" height="10"/></clipPath>"##, by_c, 100.0),
        (r##"<mask id="c" fill="white"><rect width="10" height="40" mask="url(#c)"/></mask>"##, r#"mask="url(#c)""#, 200.0),
    ] {
        assert_cut(&cut(clips, by), area);
    }
    for (by, word) in [
        (r#"clip-path="url(other.svg#c)""#, "another file"),
        (r#"style="mask:url(other.svg#c)""#, "another file"),
        (r#"style="clip-path: circle(5px at 10px 10px)""#, "CSS"),
        (r#"style="mask: linear-gradient(black, white)""#, "CSS"),
    ] {
        for options in EVERY_WAY {
            let said = assert_area(&cut(HALF, by), options, 400.0).said;
            assert!(said.contains(word) && said.contains("whole"), "{by}: {said}");
        }
    }
}

#[test]
fn a_text_in_a_clip_is_told() {
    let square = SQUARE.replace("CUT", r#"clip-path="url(#c)""#);
    let said = assert_area(&page(r#"<clipPath id="c"><text y="20">M</text></clipPath>"#, &square), "", 400.0).said;
    assert!(said.contains("clip") && said.contains("text") && said.contains("whole"), "{said}");
}

#[test]
fn a_stroke_is_cut_too() {
    // Ink: a bar of 4 x 40, from which the clip leaves 10.
    let line = r#"<path d="M0 20H40" stroke="black" stroke-width="4" clip-path="url(#c)"/>"#;
    assert_cut(&page(HALF, line), 40.0);
    // The clip takes half of its width.
    assert_cut(&page(r#"<clipPath id="c"><rect width="40" height="20"/></clipPath>"#, line), 80.0);
    // The stroke over its fill, each with its color. The frame goes from 1 to 21, and the fill shows from 3 to 19.
    let frame = r##"<rect x="2" y="2" width="18" height="18" fill="#e03020" stroke="#203040" stroke-width="2" clip-path="url(#c)"/>"##;
    let seen = assert_area(&page(HALF, frame), ", colors=true", 9.0 * 20.0);
    assert!((seen.areas["#e03020"] - 7.0 * 16.0).abs() < 1e-6 && (seen.areas["#203040"] - (180.0 - 112.0)).abs() < 1e-6, "{:?}", seen.areas);
    // A line to cut along is what it encloses.
    let thin = r#"<circle cx="20" cy="20" r="12" fill="none" stroke="red" stroke-width=".1" clip-path="url(#c)"/>"#;
    assert_area(&page(r#"<clipPath id="c"><rect width="20" height="40"/></clipPath>"#, thin), "", disc(12.0) / 2.0);
}

#[test]
fn a_clip_cuts_each_color() {
    // A flag in a round badge.
    let flag = r##"<g clip-path="url(#c)"><rect width="40" height="20" fill="#e03020"/><rect y="20" width="40" height="20" fill="#203040"/></g>"##;
    let badge = page(r#"<clipPath id="c"><circle cx="20" cy="20" r="16"/></clipPath>"#, flag);
    let seen = assert_area(&badge, ", colors=true", disc(16.0));
    assert!(seen.areas.values().all(|area| (area - disc(16.0) / 2.0).abs() < 1e-3) && seen.areas.len() == 2, "{:?}", seen.areas);
    assert_eq!((seen.shape.components, seen.said.as_str()), (1, ""));
}

#[test]
fn a_shape_inside_another_is_its_hole_also_when_a_clip_cuts_both() {
    // The hole stays inside, reaches the edge of the clip, or is cut by it alone.
    let plate = r#"<rect width="20" height="20"/>"#;
    for (drawing, area) in [
        (format!(r##"<g clip-path="url(#c)">{plate}<rect x="2" y="2" width="4" height="4" fill="red"/></g>"##), 200.0 - 16.0),
        (format!(r##"<g clip-path="url(#c)">{plate}<rect x="5" y="5" width="10" height="10" fill="red"/></g>"##), 200.0 - 50.0),
        (format!(r##"{plate}<rect x="5" y="5" width="10" height="10" fill="red" clip-path="url(#c)"/>"##), 400.0 - 50.0),
    ] {
        assert_area(&page(HALF, &drawing), ", colors=false", area);
    }
}

/// A number from 0 to 1.
fn random(seed: &mut u64) -> f64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    (*seed >> 11) as f64 / (1_u64 << 53) as f64
}

/// Whether a point is in a polygon that goes once around it, or any odd number of times.
fn is_in(polygon: &[(f64, f64)], (x, y): (f64, f64)) -> bool {
    let sides = polygon.iter().zip(polygon.iter().cycle().skip(1));
    sides.filter(|(a, b)| (a.1 > y) != (b.1 > y) && x < a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0)).count() % 2 == 1
}

/// What a clip keeps and what the mask of the same shape takes away are the whole, whatever the shapes are.
/// The area of each one is also counted on a grid, by the test itself.
#[test]
fn a_clip_and_its_opposite_make_the_whole() {
    let grid = 200;
    for start in 1..=40_u64 {
        let mut seed = start * 0x9E37_79B9;
        let mut star = |x: f64, y: f64| -> Vec<(f64, f64)> {
            let count = 3 + (random(&mut seed) * 9.0) as usize;
            let turn = random(&mut seed);
            (0..count).map(|i| ((i as f64 + turn) / count as f64 * std::f64::consts::TAU, 4.0 + 11.0 * random(&mut seed))).map(|(angle, far)| (x + far * angle.cos(), y + far * angle.sin())).collect()
        };
        let (shape, clip) = (star(18.0, 20.0), star(23.0, 19.0));
        let path = |polygon: &[(f64, f64)]| polygon.iter().map(|(x, y)| format!("{x},{y} ")).collect::<String>();
        let defs = format!(
            r#"<clipPath id="c"><polygon points="{0}"/></clipPath><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="40" height="40"><rect width="40" height="40" fill="white"/><polygon points="{0}"/></mask>"#,
            path(&clip)
        );
        let area = |cut: &str, options: &str| match try_load(&page(&defs, &format!(r#"<polygon points="{}" {cut}/>"#, path(&shape))), options) {
            Ok(seen) => seen.shape.signed_volume,
            // One of the two can have nothing left.
            Err(error) if error.contains("leave nothing") => 0.0,
            Err(error) => panic!("seed {start}{options}: {error}"),
        };
        let cells = (0..grid * grid).map(|i| (f64::from(i % grid) + 0.5, f64::from(i / grid) + 0.5)).map(|(x, y)| (x * 40.0 / f64::from(grid), y * 40.0 / f64::from(grid)));
        let counted = cells.filter(|&p| is_in(&shape, p) && is_in(&clip, p)).count() as f64 * (40.0 / f64::from(grid)).powi(2);
        for options in EVERY_WAY {
            let (whole, kept, taken) = (area("", options), area(r#"clip-path="url(#c)""#, options), area(r#"mask="url(#m)""#, options));
            assert!((kept + taken - whole).abs() < 1e-5 * whole, "seed {start}{options}: {kept} + {taken} is not {whole}");
            assert!((kept - counted).abs() < 2.0, "seed {start}{options}: {kept} and not {counted}");
        }
    }
}

/// Seconds. A busy computer takes ten times longer than an idle one, and without a limit some of these take hours.
const A_LONG_WAIT: u64 = 120;

const ONE: &str = r##"<rect width="40" height="40" clip-path="url(#c1)"/>"##;

/// The drawing is refused at the end of its work, and the error says what to do.
#[track_caller]
fn assert_too_much(defs: &str, drawing: &str) {
    for options in EVERY_WAY {
        let start = std::time::Instant::now();
        let error = try_load(&page(defs, drawing), options).err().expect("too much work");
        assert!(start.elapsed().as_secs() < A_LONG_WAIT, "{:?}", start.elapsed());
        assert!(error.contains("clips and masks") && error.contains("too many parts") && error.contains("Simplify"), "{error}");
    }
}

/// A gear with this many corners. Its area is the mean of r^2 / 2, once around.
fn gear(corners: u32) -> String {
    let angles = (0..corners).map(|i| f64::from(i) * std::f64::consts::TAU / f64::from(corners));
    angles.map(|a| (a, 18.0 + (a * 900.0).sin())).map(|(a, r)| format!("{:.6},{:.6} ", 20.0 + r * a.cos(), 20.0 + r * a.sin())).collect()
}

#[test]
fn clips_that_ask_for_each_other_without_end_do_end() {
    // Each one asks twice for the next one: 2 to the power of 1,000.
    let chain = |count: u32, next: &dyn Fn(u32) -> u32| -> String {
        (1..=count).map(|i| format!(r##"<clipPath id="c{i}"><rect width="39" height="40" clip-path="url(#c{0})"/><rect width="38" height="40" transform="translate(.01 0)" clip-path="url(#c{0})"/></clipPath>"##, next(i))).collect()
    };
    assert_too_much(&chain(1_000, &|i| i + 1), ONE);
    // The last one asks for the first one, so none of them is the same twice.
    assert_too_much(&chain(30, &|i| i % 30 + 1), ONE);
}

#[test]
fn a_long_clip_that_cuts_many_shapes_ends() {
    let dots = |count: u32| (0..count).map(|i| format!(r##"<rect x="{}" y="{}" width=".3" height=".3" clip-path="url(#c1)"/>"##, f64::from(i % 100) * 0.4, f64::from(i / 100) * 0.4)).collect::<String>();
    let long = format!(r#"<clipPath id="c1"><polygon points="{}"/></clipPath>"#, gear(100_000));
    assert_too_much(&long, &dots(10_000));
    assert_too_much(&long.replace("<clipPath", r#"<clipPath clipPathUnits="objectBoundingBox""#).replace("<polygon", r#"<polygon transform="scale(.025)""#), &dots(1_000));
}

#[test]
fn a_long_clip_leaves_all_of_its_corners() {
    let long = |corners: u32| page(&format!(r#"<clipPath id="c1"><polygon points="{}"/></clipPath>"#, gear(corners)), ONE);
    let start = std::time::Instant::now();
    let seen = load(&long(50_000), "");
    let area = std::f64::consts::PI * (18.0 * 18.0 + 0.5);
    assert!((seen.shape.signed_volume / area - 1.0).abs() < 1e-3 && !seen.said.contains("clip"), "{} {}", seen.shape.signed_volume, seen.said);
    // A part with twice as many has too many faces, with a clip or without it.
    let error = try_load(&long(100_000), "").err().expect("too many faces");
    assert!(error.contains("faces") && start.elapsed().as_secs() < A_LONG_WAIT, "{error} {:?}", start.elapsed());
}

#[test]
fn thousands_of_groups_in_each_other_are_cut_or_refused() {
    let groups = format!("{}{ONE}{}", r##"<g clip-path="url(#c1)">"##.repeat(5_000), "</g>".repeat(5_000));
    assert_cut(&page(&HALF.replace("\"c\"", "\"c1\""), &groups), 400.0);
    // To fit each group, its clip has to look at all that is in it.
    assert_too_much(r##"<clipPath id="c1" clipPathUnits="objectBoundingBox"><rect width=".999" height="1"/></clipPath>"##, &groups);
}
