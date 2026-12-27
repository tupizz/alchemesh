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

/// The reader does not resolve CSS, so it cannot tell that these shapes are unpainted.
#[test]
fn a_shape_that_a_style_sheet_can_paint_is_kept() {
    for shape in [r#"<rect class="ink" width="12" height="8"/>"#, r#"<g class="ink"><rect width="12" height="8"/></g>"#, r#"<rect id="ink" width="12" height="8"/>"#] {
        let file = format!(r#"<svg fill="none"><style>.ink, #ink {{ fill: black }}</style>{shape}</svg>"#);
        assert_size(&file, load("icon.svg", &file).size, [12.0, 8.0, 1.0]);
    }
}

#[test]
fn an_svg_cut_keeps_its_contour_and_reports_the_loss_of_stroke_width() {
    // A section exported by Alchemesh uses stroked paths with no fill.
    for paint in [r#"stroke="black""#, r#"stroke="none" style="stroke: black""#] {
        let file = format!(r#"<svg><g fill="none" {paint} stroke-width="2"><path d="M2 2h20v20H2Z"/></g></svg>"#);
        let mut scene = Scene::new();
        scene.unit = Unit::Millimeter;
        scene.insert_asset("cut.svg", file.into_bytes());
        let mut warnings = alchemesh_core::import::GlbImportWarnings::default();
        let mesh = scene.load_asset_mesh_with_warnings("cut.svg", None, &mut warnings).expect("a cut");
        assert!((MeshInvariants::compute(&mesh).volume - 400.0).abs() < 1e-6);
        assert!(warnings.message().is_some_and(|message| message.contains("stroke width")));
    }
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
        r#"<rect width="12" height="8" fill-opacity="0" stroke="black"/>"#,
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
