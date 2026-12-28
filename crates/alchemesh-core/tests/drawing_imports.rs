//! A 2D drawing comes in with the size and the shapes that it shows.

use alchemesh_core::convert::{convert_bytes, ConvertOptions};
use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::{Format, Scene, Unit};

/// What `load()` gives in a script in millimetres.
fn load(name: &str, file: &str) -> MeshInvariants {
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    scene.insert_asset(name, file.as_bytes().to_vec());
    MeshInvariants::compute(&scene.load_asset_mesh(name).unwrap_or_else(|error| panic!("{error}\n{file}")))
}

fn assert_size(file: &str, seen: [f64; 3], expected: [f64; 3]) {
    let near = (0..3).all(|axis| (seen[axis] - expected[axis]).abs() < 1e-6 * expected[axis]);
    assert!(near, "{seen:?} mm, not {expected:?}\n{file}");
}

/// A rectangle of 2 x 1, with these lines in the header.
fn dxf(header: &str) -> String {
    let corners = "10\n0\n20\n0\n10\n2\n20\n0\n10\n2\n20\n1\n10\n0\n20\n1\n";
    format!("0\nSECTION\n2\nHEADER\n{header}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n90\n4\n70\n1\n{corners}0\nENDSEC\n0\nEOF\n")
}

#[test]
fn a_dxf_comes_in_at_the_size_of_its_unit() {
    // The codes of $INSUNITS in the DXF reference, and the length of each one in millimetres.
    for (code, mm) in [
        (1, 25.4),
        (2, 304.8),
        (4, 1.0),
        (5, 10.0),
        (6, 1000.0),
        (9, 0.0254),
        (10, 914.4),
        (13, 0.001),
        (14, 100.0),
    ] {
        let file = dxf(&format!("9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n{code:>6}\n"));

        // The thickness is 1 in the unit of the file.
        assert_size(&file, load("plate.dxf", &file).size, [2.0 * mm, mm, mm]);
    }
}

#[test]
fn a_dxf_without_a_unit_comes_in_with_its_numbers() {
    // 0 is the code for no unit, and the reference has no 99.
    for header in ["", "9\n$INSUNITS\n70\n0\n", "9\n$INSUNITS\n70\n99\n", "9\n$INSUNITS\n70\n-1\n"] {
        let file = dxf(header);

        assert_size(&file, load("plate.dxf", &file).size, [2.0, 1.0, 1.0]);
    }
}

/// The layer is named twice, in the table (group 2) and on the rectangle (group 8).
#[test]
fn a_dxf_layer_name_does_not_change_the_contour() {
    let drawing = dxf("9\n$ACADVER\n1\nAC1015\n9\n$DWGCODEPAGE\n3\nANSI_1252\n")
        .replace("2\nENTITIES", concat!(
            "2\nTABLES\n0\nTABLE\n2\nLAYER\n0\nLAYER\n2\nParedes @\n",
            "0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES"
        ))
        .replace("LWPOLYLINE\n", "LWPOLYLINE\n8\nParedes @\n")
        .replace('\n', "\r\n");
    let names: [(&str, &[u8]); 4] = [
        ("Térreo in UTF-8", "Térreo".as_bytes()),
        ("Térreo in Windows-1252", b"T\xe9rreo"),
        ("Дом in Windows-1251", b"\xc4\xee\xec"),
        ("墙 in GBK", b"\xc7\xbd"),
    ];
    for (letters, name) in names {
        let file = drawing.as_bytes().split(|&c| c == b'@').collect::<Vec<_>>().join(name);
        let mut scene = Scene::new();
        scene.insert_asset("plan.dxf", file);

        let plan = scene.load_asset_mesh("plan.dxf").unwrap_or_else(|error| panic!("{letters}: {error}"));
        let mesh = MeshInvariants::compute(&plan);
        assert_eq!(mesh.size, [2.0, 1.0, 1.0], "{letters}");
        assert!(mesh.watertight && (mesh.volume - 2.0).abs() < 1e-6, "{letters}");
    }
}

/// `drawing` with each character in one byte, as programs before AutoCAD 2007 write it in Portuguese.
fn windows_1252(drawing: &str) -> Vec<u8> {
    drawing.chars().map(|c| u8::try_from(u32::from(c)).expect("a letter of Windows-1252")).collect()
}

/// A plan with a label, a note, a line type and two blocks whose names differ in one accent.
fn labelled_plan() -> String {
    let insert = |name| format!("0\nINSERT\n8\n0\n2\n{name}\n10\n0\n20\n0\n");
    let labels = format!(
        "0\nTEXT\n10\n0\n20\n0\n40\n1\n1\nTérreo\n7\nPadrão\n0\nMTEXT\n10\n0\n20\n0\n3\nPavimento térreo\n1\nSaída\n{}{}",
        insert("Porção"),
        insert("Porçao")
    );
    let block = |name| format!("0\nBLOCK\n8\n0\n2\n{name}\n10\n0\n20\n0\n0\nCIRCLE\n10\n50\n20\n50\n40\n9\n0\nENDBLK\n");
    dxf("999\nVersão de março\n")
        .replace("0\nSECTION\n2\nENTITIES\n", &format!("0\nSECTION\n2\nBLOCKS\n{}{}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n{labels}", block("Porção"), block("Porçao")))
        .replace("LWPOLYLINE\n", "LWPOLYLINE\n6\nTraço\n1000\nObservação\n")
}

#[test]
fn the_encoding_of_the_labels_does_not_change_what_a_dxf_plan_gives() {
    let read = |file: Vec<u8>| {
        let mut scene = Scene::new();
        scene.insert_asset("plan.dxf", file);
        let mut warnings = alchemesh_core::import::GlbImportWarnings::default();
        let plan = scene.load_asset_mesh_with_warnings("plan.dxf", None, &mut warnings).unwrap_or_else(|error| panic!("{error}"));
        (MeshInvariants::compute(&plan), warnings.message().expect("labels and blocks are left out"))
    };
    let (old, old_warning) = read(windows_1252(&labelled_plan()));
    let (new, new_warning) = read(labelled_plan().into_bytes());

    assert_eq!(old.size, [2.0, 1.0, 1.0]);
    assert!((old.volume - 2.0).abs() < 1e-6);
    assert_eq!((old.size, old.volume, old_warning), (new.size, new.volume, new_warning));
}

/// The kind of an entity and the numbers decide the shape, so a letter that cannot be read there is damage.
#[test]
fn an_unreadable_letter_outside_a_label_is_refused() {
    let plan = labelled_plan();
    for (good, bad) in [("0\nLWPOLYLINE", "0\nLWPOLYLINé"), ("70\n1\n", "70\n1é\n"), ("10\n2\n", "1é\n2\n"), ("20\n1\n", "20\né\n")] {
        let file = plan.replacen(good, bad, 1);
        assert_ne!(file, plan, "{good:?}");
        let mut scene = Scene::new();
        scene.insert_asset("plan.dxf", windows_1252(&file));
        assert!(scene.load_asset_mesh("plan.dxf").is_err(), "{bad:?}");
    }
}

#[test]
fn a_binary_dxf_is_refused_with_what_to_do() {
    let mut scene = Scene::new();
    scene.insert_asset("plan.dxf", b"AutoCAD Binary DXF\r\n\x1a\0\0SECTION\0\x02ENTITIES\0\xff\xfe\x80".to_vec());
    let error = scene.load_asset_mesh("plan.dxf").expect_err("no drawing");
    assert!(error.contains("save it again as ASCII DXF"), "{error}");
}

#[test]
fn a_corrupt_dxf_must_not_silently_lose_a_corner() {
    let drawing = dxf("");
    let (before, after) = drawing.split_once("10\n2\n").unwrap();
    for bad in [b"10\n2q\n".as_slice(), b"10\nNaN\n", b"10\n2\xe9\n", b"8\nA\0B\n10\n2\n"] {
        let mut scene = Scene::new();
        scene.insert_asset("plan.dxf", [before.as_bytes(), bad, after.as_bytes()].concat());
        assert!(scene.load_asset_mesh("plan.dxf").is_err(), "{bad:?}");
    }
}

/// DOS programs close the file with Ctrl-Z, and some disks pad it with zeros.
#[test]
fn what_follows_the_end_of_a_dxf_is_not_read() {
    for rest in ["\u{1a}", "\0\0\0", "saved by a plotter\n"] {
        let mesh = load("plan.dxf", &format!("{}{rest}", dxf("")));
        assert_eq!(mesh.size, [2.0, 1.0, 1.0], "{rest:?}");
    }
}

/// A rectangle of 20 x 10 in the units of the drawing.
fn svg(root: &str) -> String {
    format!("<svg xmlns=\"http://www.w3.org/2000/svg\" {root}><rect x=\"5\" y=\"5\" width=\"20\" height=\"10\"/></svg>")
}

#[test]
fn an_svg_comes_in_at_the_size_of_its_page() {
    // A page 100 wide in the units of the drawing, which has this width on paper. The thickness is 1
    // in the unit that the page uses, and points and picas are parts of an inch.
    for (width, mm, thickness) in [
        ("100mm", 1.0, 1.0),
        ("50mm", 0.5, 1.0),
        ("100cm", 10.0, 10.0),
        (" 10in ", 2.54, 25.4),
        ("7.2e1pt", 0.254, 25.4),
        ("6pc", 0.254, 25.4),
        ("400Q", 1.0, 1.0),
        ("100MM", 1.0, 1.0),
    ] {
        let file = svg(&format!("width=\"{width}\" viewBox=\"0 0 100 50\""));

        assert_size(&file, load("plate.svg", &file).size, [20.0 * mm, 10.0 * mm, thickness]);
    }
}

#[test]
fn the_height_of_an_svg_page_counts_as_its_width_does() {
    // The drawing keeps its proportions inside the page: the smaller scale wins.
    for root in [
        "height=\"100mm\" viewBox=\"0 0 100 50\"",
        "width=\"100%\" height=\"100mm\" viewBox=\"0,0,100,50\"",
        "width=\"200mm\" height=\"300mm\" viewBox=\"0 0 100 50\"",
        "width=\"300mm\" height=\"100mm\" viewBox=\"0 0 100 50\"",
    ] {
        let file = svg(root);

        assert_size(&file, load("plate.svg", &file).size, [40.0, 20.0, 1.0]);
    }
}

#[test]
fn an_svg_page_without_a_view_box_is_in_css_pixels() {
    // 96 pixels are an inch, whatever the size of the page.
    let file = svg("width=\"2in\" height=\"1in\"");

    assert_size(&file, load("plate.svg", &file).size, [20.0 * 25.4 / 96.0, 10.0 * 25.4 / 96.0, 25.4]);
}

#[test]
fn an_svg_without_a_unit_comes_in_with_its_numbers() {
    for root in [
        "",
        "viewBox=\"0 0 100 50\"",
        "width=\"200\" height=\"100\" viewBox=\"0 0 100 50\"",
        "width=\"200px\" viewBox=\"0 0 100 50\"",
        "width=\"100%\" viewBox=\"0 0 100 50\"",
        "width=\"0mm\" viewBox=\"0 0 100 50\"",
        "width=\"100mm\" viewBox=\"0 0 0 0\"",
    ] {
        let file = svg(root);

        assert_size(&file, load("plate.svg", &file).size, [20.0, 10.0, 1.0]);
    }
}

#[test]
fn a_conversion_uses_the_unit_of_the_drawing_unless_told_otherwise() {
    let inches = dxf("9\n$INSUNITS\n70\n1\n");
    let to_3mf = |options: &ConvertOptions| {
        let (file, report) = convert_bytes(inches.as_bytes(), Format::Dxf, Format::ThreeMf, options).expect("a plate");
        let mut scene = Scene::new();
        scene.unit = Unit::Millimeter;
        scene.insert_asset("plate.3mf", file);
        let size = MeshInvariants::compute(&scene.load_asset_mesh("plate.3mf").expect("read back")).size;
        (report.source_unit, size)
    };
    let mut options = ConvertOptions::new();
    options.extrude_depth = 0.5;

    let (unit, size) = to_3mf(&options);
    assert_eq!(unit, "in");
    assert_size(&inches, size, [50.8, 25.4, 12.7]);

    options.from_unit = Some(Unit::Centimeter);
    let (unit, size) = to_3mf(&options);
    assert_eq!(unit, "cm");
    assert_size(&inches, size, [20.0, 10.0, 5.0]);
}

#[test]
fn an_unpainted_svg_frame_does_not_turn_the_icon_into_a_hole() {
    let frame = r#"<rect width="24" height="24"/>"#;
    let icon = r#"<rect x="6" y="8" width="12" height="8" fill="blue"/>"#;
    for file in [
        format!(r#"<svg><path fill="none" d="M0 0h24v24H0V0z"/>{icon}</svg>"#),
        format!(r#"<svg fill="none"><g>{frame}{icon}</g></svg>"#),
        format!(r#"<svg fill="none"><g fill="inherit">{frame}</g><rect style="fill: initial" width="12" height="8"/></svg>"#),
        format!(r#"<svg><g fill="none" stroke="black"><g stroke="none">{frame}</g></g>{icon}</svg>"#),
        format!(r#"<svg><g fill="blue" style="fill: none">{frame}{icon}</g></svg>"#),
        format!(r#"<svg><g fill="none">{frame}</g><rect x="6" y="8" width="12" height="8"/></svg>"#),
    ] {
        let mesh = load("icon.svg", &file);
        assert_size(&file, mesh.size, [12.0, 8.0, 1.0]);
        assert!((mesh.volume - 96.0).abs() < 1e-6, "{file}");
        assert_eq!(mesh.genus, 0, "{file}");
    }
}

#[test]
fn an_svg_rectangle_has_its_round_corners() {
    // Each corner is a quarter of an ellipse of 32 sides, as a circle is.
    let ellipse = |rx: f64, ry: f64| 16.0 * (std::f64::consts::PI / 16.0).sin() * rx * ry;
    for (corners, rx, ry) in [
        (r#"rx="2""#, 2.0, 2.0),
        (r#"ry="2""#, 2.0, 2.0),
        (r#"rx="3" ry="1""#, 3.0, 1.0),
        (r#"rx="auto" ry="1""#, 1.0, 1.0),
        // No corner is larger than half a side.
        (r#"rx="50""#, 10.0, 5.0),
        (r#"rx="0" ry="3""#, 0.0, 0.0),
    ] {
        let file = format!(r#"<svg><rect {corners} width="20" height="10"/></svg>"#);
        let mesh = load("plate.svg", &file);
        assert_size(&file, mesh.size, [20.0, 10.0, 1.0]);
        let expected = 200.0 - 4.0 * rx * ry + ellipse(rx, ry);
        assert!((mesh.volume - expected).abs() < 1e-4, "{corners}: {} is not {expected}", mesh.volume);
    }
}

/// The reader does not resolve CSS, so it cannot tell that these shapes are unpainted.
#[test]
fn a_shape_that_a_style_sheet_can_paint_is_kept() {
    for shape in [r#"<rect class="ink" width="12" height="8"/>"#, r#"<g class="ink"><rect width="12" height="8"/></g>"#, r#"<rect id="ink" width="12" height="8"/>"#] {
        let file = format!(r#"<svg fill="none"><style>.ink, #ink {{ fill: black }}</style>{shape}</svg>"#);
        assert_size(&file, load("icon.svg", &file).size, [12.0, 8.0, 1.0]);
    }
}

/// The size, the volume, and what the person reads.
fn load_and_hear(file: &str) -> (MeshInvariants, String) {
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    scene.insert_asset("a.svg", file.as_bytes().to_vec());
    let mut warnings = alchemesh_core::import::GlbImportWarnings::default();
    let mesh = scene.load_asset_mesh_with_warnings("a.svg", None, &mut warnings).unwrap_or_else(|error| panic!("{error}\n{file}"));
    (MeshInvariants::compute(&mesh), warnings.message().unwrap_or_default())
}

/// A square of 20 whose line is 1.4% or 1.6% of it, drawn at several scales.
#[test]
fn the_width_of_a_line_against_its_drawing_says_if_it_is_a_cut_or_ink() {
    for (width, is_ink) in [(0.28, false), (0.32, true)] {
        for (page, scale) in [("", 1.0), (r#"viewBox="0 0 24 24""#, 1.0), (r#"viewBox="-500 -500 9000 9000""#, 1.0), ("", 0.001), ("", 250.0), (r#"width="24mm" height="24mm" viewBox="0 0 240 240""#, 10.0)] {
            for drawing in [
                format!(r#"<path d="M{a} {a}h{b}v{b}H{a}Z" stroke-width="{w}"/>"#, a = 2.0 * scale, b = 20.0 * scale, w = width * scale),
                format!(r#"<g transform="scale({scale})"><path d="M2 2h20v20H2Z" stroke-width="{width}"/></g>"#),
            ] {
                let file = format!(r#"<svg {page} fill="none" stroke="black">{drawing}</svg>"#);
                let (mesh, said) = load_and_hear(&file);
                assert_eq!(mesh.genus, i64::from(is_ink), "{file}");
                let (reading, other) = if is_ink { ("drawn lines", "cut lines") } else { ("cut lines", "drawn lines") };
                assert!(said.contains(reading) && said.contains("1.5%") && !said.contains(other), "{said}\n{file}");
            }
        }
    }
}

#[test]
fn the_stroke_of_a_filled_shape_is_left_out_and_reported() {
    let (mesh, said) = load_and_hear(r#"<svg><rect width="20" height="20" stroke="black" stroke-width="2"/></svg>"#);
    assert!((mesh.volume - 400.0).abs() < 1e-6);
    assert!(said.contains("the stroke of filled shapes"), "{said}");
}

/// A plate of 20 x 10 with a round hole of radius 2, and `extra` in front of it or after it.
fn plate_with_hole(before: &str, after: &str) -> MeshInvariants {
    load(
        "plate.svg",
        &format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:x=\"urn:x\">{before}<g transform=\"translate(3 4)\"><rect width=\"20\" height=\"10\"/><circle cx=\"10\" cy=\"5\" r=\"2\"/></g>{after}</svg>"
        ),
    )
}

#[test]
fn a_shape_that_svg_never_draws_does_not_become_solid() {
    let plain = plate_with_hole("", "");
    assert_eq!(plain.genus, 1);

    // As large as the page, crossing the plate, and inside it.
    let shapes = "<rect width=\"100\" height=\"100\"/><path d=\"M 5 5 H 50 V 9 H 5 Z\"/><g transform=\"scale(2)\"><circle cx=\"4\" cy=\"4\" r=\"1\"/></g>";
    for name in ["clipPath", "mask", "pattern", "marker", "svg:clipPath"] {
        let definition = format!("<{name} id=\"a\" transform=\"translate(1 1)\">{shapes}</{name}>");
        for (before, after) in [
            (definition.clone(), String::new()),
            (String::new(), definition.clone()),
            (format!("<defs>{definition}</defs>"), String::new()),
            // One inside another, and one without content.
            (format!("<mask id=\"b\"><{name}/>{definition}{shapes}</mask>"), String::new()),
        ] {
            let seen = plate_with_hole(&before, &after);

            assert_eq!((seen.bbox_min, seen.bbox_max), (plain.bbox_min, plain.bbox_max), "{before}{after}");
            assert_eq!((seen.genus, seen.volume), (plain.genus, plain.volume), "{before}{after}");
        }
    }
}

#[test]
fn a_shape_that_the_drawing_hides_does_not_become_solid() {
    let icon = r#"<rect x="6" y="8" width="12" height="8"/>"#;
    let frame = r#"<rect width="24" height="24"/>"#;
    for hidden in [
        r#"<rect width="24" height="24" display="none"/>"#.to_string(),
        r#"<rect width="24" height="24" style="display: none !important"/>"#.to_string(),
        r#"<rect width="24" height="24" visibility="hidden"/>"#.to_string(),
        r#"<rect width="24" height="24" style="visibility:collapse"/>"#.to_string(),
        r#"<rect width="24" height="24" opacity="0"/>"#.to_string(),
        r#"<rect width="24" height="24" opacity="0%"/>"#.to_string(),
        r#"<rect width="24" height="24" fill-opacity="0.0"/>"#.to_string(),
        r#"<rect width="24" height="24" fill="transparent"/>"#.to_string(),
        r#"<rect width="24" height="24" fill="none" stroke="red" stroke-opacity="0"/>"#.to_string(),
        // A layer that Inkscape and Illustrator hide. Nothing in it can show itself again.
        format!(r#"<g style="display:none"><g display="inline">{frame}<text>note</text></g></g>"#),
        format!(r#"<g opacity="0"><g opacity="1" visibility="visible">{frame}</g></g>"#),
        format!(r#"<style>.a {{ fill: red }}</style><g class="a" id="guides" display="none">{frame}</g>"#),
        format!(r#"<g visibility="hidden">{frame}</g>"#),
    ] {
        for file in [format!("<svg>{hidden}{icon}</svg>"), format!("<svg>{icon}{hidden}</svg>")] {
            let mesh = load("icon.svg", &file);
            assert_size(&file, mesh.size, [12.0, 8.0, 1.0]);
            assert!((mesh.volume - 96.0).abs() < 1e-6 && mesh.genus == 0, "{file}");
        }
    }
}

#[test]
fn a_shape_that_is_only_faint_or_shows_itself_again_stays() {
    for shape in [
        r#"<rect width="12" height="8" opacity="0.01"/>"#,
        r#"<g visibility="hidden"><rect width="12" height="8" visibility="visible"/></g>"#,
        r#"<g fill-opacity="0"><rect width="12" height="8" fill-opacity="1"/></g>"#,
        r#"<rect width="12" height="8" fill-opacity="0" stroke="black" stroke-width="0.1"/>"#,
        r#"<rect width="12" height="8" display="inline" style="opacity: 1"/>"#,
        r#"<rect width="12" height="8" display="none" style="display: block"/>"#,
    ] {
        let file = format!("<svg>{shape}</svg>");
        assert_size(&file, load("icon.svg", &file).size, [12.0, 8.0, 1.0]);
    }
}

#[test]
fn what_a_hidden_layer_holds_is_not_reported_as_lost() {
    let mut scene = Scene::new();
    scene.insert_asset("a.svg", br#"<svg><g display="none"><text>note</text><image/></g><rect width="12" height="8"/></svg>"#.to_vec());
    let mut warnings = alchemesh_core::import::GlbImportWarnings::default();
    scene.load_asset_mesh_with_warnings("a.svg", None, &mut warnings).expect("a plate");
    assert_eq!(warnings.message(), None);
}

/// What the lines of an icon cover, by hand: a pen of 2 on a page of 24.
#[test]
fn a_line_with_a_width_becomes_what_its_ink_covers() {
    let pi = std::f64::consts::PI;
    let square = r#"<rect x="2" y="2" width="20" height="20"/>"#;
    for (paint, shape, size, volume, genus) in [
        ("", r#"<path d="M5 12h14"/>"#, [14.0, 2.0], 28.0, 0),
        ("", r#"<line x1="5" y1="12" x2="19" y2="12"/>"#, [14.0, 2.0], 28.0, 0),
        // A fill is black unless the drawing says otherwise, and a line has nothing to fill.
        (r#"fill="black""#, r#"<path d="M5 12h14"/>"#, [14.0, 2.0], 28.0, 0),
        (r#"stroke-linecap="square""#, r#"<path d="M5 12h14"/>"#, [16.0, 2.0], 32.0, 0),
        (r#"stroke-linecap="round""#, r#"<path d="M5 12h14"/>"#, [16.0, 2.0], 28.0 + pi, 0),
        ("", square, [22.0, 22.0], 160.0, 1),
        (r#"stroke-linejoin="round""#, square, [22.0, 22.0], 156.0 + pi, 1),
        (r#"stroke-linejoin="bevel""#, square, [22.0, 22.0], 158.0, 1),
        // An open corner has ends, and nothing closes it.
        ("", r#"<polyline points="2 2 2 22 22 22"/>"#, [21.0, 21.0], 80.0, 0),
        // The parts of a cross are one shape.
        ("", r#"<path d="M12 5v14M5 12h14"/>"#, [14.0, 14.0], 52.0, 0),
        ("", r#"<path d="M12 5v14"/><path d="M5 12h14"/>"#, [14.0, 14.0], 52.0, 0),
        ("", r#"<g transform="scale(2 -2)"><path d="M5 12h14"/></g>"#, [28.0, 4.0], 112.0, 0),
        (r#"style="stroke-width: 4px""#, r#"<path d="M5 12h14"/>"#, [14.0, 4.0], 56.0, 0),
        // A dot, as in the icon of a warning.
        (r#"stroke-linecap="round""#, r#"<path d="M5 12h14"/><path d="M12 17h.01"/>"#, [16.0, 7.0], 28.0 + 2.0 * pi + 0.02, 0),
    ] {
        let file = format!(r#"<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><g {paint}>{shape}</g></svg>"#);
        let mesh = load("icon.svg", &file);
        assert!(mesh.watertight, "{file}");
        assert_size(&file, mesh.size, [size[0], size[1], 1.0]);
        assert!((mesh.volume - volume).abs() < volume * 0.003, "{file}: {} and not {volume}", mesh.volume);
        if !file.contains("17h.01") {
            assert_eq!(mesh.genus, genus, "{file}");
        }
    }
}

#[test]
fn ink_over_a_filled_shape_covers_its_hole_and_does_not_cut_it() {
    // A plate of 20 with a hole of 8, and a bar of 2 across it.
    let plate = r#"<path fill="black" d="M0 0h20v20h-20Z M6 6h8v8h-8Z"/>"#;
    let file = format!(r#"<svg>{plate}<path d="M0 10h20" fill="none" stroke="black" stroke-width="2"/></svg>"#);
    let mesh = load("plate.svg", &file);
    assert_size(&file, mesh.size, [20.0, 20.0, 1.0]);
    assert!((mesh.volume - (400.0 - 64.0 + 16.0)).abs() < 1e-3, "{}", mesh.volume);
    assert_eq!(mesh.genus, 2);
}

/// Out and back, with the hole and the second piece that a real part has.
#[test]
fn a_section_that_this_program_writes_comes_back_as_the_same_shape() {
    let plate = load("plate.svg", PLATE);
    for size in [0.02, 1.0, 400.0] {
        let mut scene = Scene::new();
        scene.insert_asset("plate.svg", PLATE.as_bytes().to_vec());
        let mut part = scene.load_asset_mesh("plate.svg").unwrap();
        part.scale(alchemesh_core::math::Vec3::new(size, size, 1.0));
        let file = alchemesh_core::export::write_svg_section_bytes(&part, 0.5).expect("a section");
        let (back, said) = load_and_hear(std::str::from_utf8(&file).unwrap());
        assert!((back.volume / (plate.volume * size * size) - 1.0).abs() < 1e-3, "{size}: {} and not {}", back.volume, plate.volume);
        assert_eq!((back.genus, back.components), (plate.genus, plate.components), "{size}");
        assert!(said.contains("cut lines"), "{said}");
    }
}
const PLATE: &str = r#"<svg><path d="M0 0h20v10h-20Z M4 3h5v4h-5Z"/><circle cx="26" cy="5" r="3"/></svg>"#;

#[test]
fn dashes_are_reported() {
    let (_, said) = load_and_hear(r#"<svg><path d="M0 0h20" stroke="black" stroke-width="2" fill="none" stroke-dasharray="4 2"/></svg>"#);
    assert!(said.contains("dashes"), "{said}");
}

/// Lines that cross at small angles leave slivers between them. The area is that of the pixels that librsvg paints.
#[test]
fn lines_that_cross_at_any_angle_keep_every_opening() {
    let file = r#"<svg fill="none" stroke="black" stroke-width="0.6" stroke-linecap="round" stroke-linejoin="miter"><path d="M10.99 18.27H9.35L11.52 2.29L8.21 20.17M14.55 16.71L18.59 17.49H10.32L10.30 12.40ZM20.04 5.01L17.25 4.44L7.11 21.11H5.92M10.38 14.27L14.23 19.80L12.92 9.84L16.22 13.63"/></svg>"#;
    let mesh = load("lines.svg", file);
    assert!(mesh.watertight);
    assert!((mesh.volume / 51.733 - 1.0).abs() < 0.002, "{}", mesh.volume);
}
