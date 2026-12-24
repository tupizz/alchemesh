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
