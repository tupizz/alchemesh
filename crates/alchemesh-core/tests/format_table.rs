//! What holds for every file format, whichever ones the build has. A new format is covered here
//! as soon as it appears in the public lists.

use alchemesh_core::convert::{
    convert_bytes, export_loaded_to_bytes, load_scene_from_bytes, ConvertOptions, Format,
    LoadedConversion, PartMode, UpAxis,
};
use alchemesh_core::math::Vec3;
use alchemesh_core::mesh::PolyMesh;
use alchemesh_core::primitives::make_box;
use alchemesh_core::scene::Scene;
use alchemesh_core::units::Unit;
use std::path::PathBuf;

/// A 40 x 30 x 5 mm plate with a 6 x 6 x 10 mm pin standing on it.
fn plate_with_pin() -> Scene {
    let mut scene = Scene::new();
    scene.unit = Unit::Millimeter;
    let mut plate = make_box(40.0, 30.0, 5.0, 1);
    plate.translate(Vec3::new(0.0, 0.0, 2.5));
    let mut pin = make_box(6.0, 6.0, 10.0, 1);
    pin.translate(Vec3::new(0.0, 0.0, 10.0));
    scene
        .set_part("plate", plate)
        .expect("a box is a valid part");
    scene.set_part("pin", pin).expect("a box is a valid part");
    scene
}

/// A new folder for the files of one test.
fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alchemesh_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create a temporary folder");
    dir
}

/// Every spelling of every format that is written without the help of a Blender installation.
fn spellings_to_write() -> Vec<&'static str> {
    let by_blender = [Format::Blend, Format::Fbx];
    let written = Format::ALL
        .iter()
        .filter(|format| format.can_export() && !by_blender.contains(format));
    written.flat_map(|format| format.names()).collect()
}

fn write_and_read_back(scene: &Scene, ext: &str) -> Scene {
    let bytes = scene
        .export_scene_bytes(ext)
        .unwrap_or_else(|e| panic!("write .{ext}: {e}"));
    let format = Format::from_extension(ext).unwrap_or_else(|e| panic!("name .{ext}: {e}"));
    let opts = ConvertOptions {
        to_unit: Some(Unit::Millimeter),
        ..ConvertOptions::default()
    };
    load_scene_from_bytes(&bytes, format, &opts)
        .unwrap_or_else(|e| panic!("read .{ext}: {e}"))
        .scene
}

#[test]
fn a_scene_keeps_its_size_through_every_format_that_writes_and_reads() {
    let scene = plate_with_pin();
    // Voxels round the size to the grid, and 2D drawings read back as outlines to extrude.
    let approximate = ["vox", "dxf", "svg"];
    let exact: Vec<&str> = Format::EXPORT_EXTENSIONS
        .iter()
        .copied()
        .filter(|ext| Format::IMPORT_EXTENSIONS.contains(ext))
        .filter(|ext| !approximate.contains(ext))
        // Needs a Blender installation.
        .filter(|ext| !["blend", "fbx"].contains(ext))
        .collect();
    assert!(exact.len() >= 13, "formats to check: {exact:?}");

    for ext in exact {
        let size = write_and_read_back(&scene, ext)
            .merged_scene_mesh()
            .unwrap_or_else(|e| panic!(".{ext}: {e}"))
            .aabb()
            .size();

        let error = (size - Vec3::new(40.0, 30.0, 15.0)).len_sq().sqrt();
        assert!(error < 1e-3, ".{ext} came back as {size:?} mm");
    }
}

/// A closed 4 x 3 x 1.5 tetrahedron, in centimetres because the file says so.
const FBX_IN_CENTIMETRES: &str = r#"; FBX 7.4.0 project file
GlobalSettings: {
    Properties70: {
        P: "UpAxis", "int", "Integer", "", 2
        P: "UnitScaleFactor", "double", "Number", "", 1
    }
}
Objects: {
    Geometry: 1, "Geometry::Wedge", "Mesh" {
        Vertices: *12 { a: 0,0,0, 4,0,0, 0,3,0, 0,0,1.5 }
        PolygonVertexIndex: *12 { a: 0,2,-2, 0,1,-4, 1,2,-4, 0,3,-3 }
    }
}
"#;

#[test]
fn load_gives_a_part_its_real_size_from_every_format_that_declares_a_unit() {
    let plate = plate_with_pin();
    let mut files: Vec<(&str, Vec<u8>)> = ["glb", "gltf", "3mf", "usda", "usdz", "dae", "amf"]
        .into_iter()
        .map(|ext| {
            let bytes = plate.export_scene_bytes(ext);
            (ext, bytes.unwrap_or_else(|e| panic!("write .{ext}: {e}")))
        })
        .collect();
    files.push(("fbx", FBX_IN_CENTIMETRES.as_bytes().to_vec()));

    for (ext, bytes) in files {
        // The same 40 x 30 x 15 mm part, in a scene that works in metres.
        let mut scene = Scene::new();
        scene.insert_asset(format!("part.{ext}"), bytes);

        let size = scene
            .load_asset_mesh(&format!("part.{ext}"))
            .unwrap_or_else(|e| panic!("load .{ext}: {e}"))
            .aabb()
            .size();

        let error = (size - Vec3::new(0.040, 0.030, 0.015)).len_sq().sqrt();
        assert!(error < 1e-6, ".{ext} loaded as {size:?} m");
    }
}

#[test]
fn load_keeps_the_real_size_of_a_file_in_decimetres() {
    // No unit name here means 0.1 m, so the size has to survive without one.
    let plate = plate_with_pin();
    let text = |ext| {
        let bytes = plate.export_scene_bytes(ext).expect("write the plate");
        String::from_utf8(bytes).expect("a text format")
    };
    let files = [
        (
            "usda",
            text("usda").replace("metersPerUnit = 0.001", "metersPerUnit = 0.1"),
        ),
        ("dae", text("dae").replace("meter=\"0.001\"", "meter=\"0.1\"")),
        (
            "fbx",
            FBX_IN_CENTIMETRES.replace(r#""Number", "", 1"#, r#""Number", "", 10"#),
        ),
    ];
    // The plate is 40 units wide and the wedge is 4.
    let widths = [4.0, 4.0, 0.4];

    for ((ext, file), width) in files.into_iter().zip(widths) {
        let mut scene = Scene::new();
        scene.insert_asset(format!("part.{ext}"), file.into_bytes());

        let size = scene
            .load_asset_mesh(&format!("part.{ext}"))
            .unwrap_or_else(|e| panic!("load .{ext}: {e}"))
            .aabb()
            .size();

        assert!(
            (size.x - width).abs() < 1e-6,
            ".{ext} loaded {} m wide, not {width}",
            size.x
        );
    }
}

#[test]
fn part_names_come_back_from_the_formats_that_store_them() {
    let scene = plate_with_pin();

    for ext in [
        "glb", "gltf", "obj", "3mf", "usda", "usdz", "dae", "amf", "x3d", "wrl",
    ] {
        let mut names = write_and_read_back(&scene, ext).part_names();
        names.sort();

        assert_eq!(names, ["pin", "plate"], ".{ext}");
    }
}

#[test]
fn every_spelling_of_a_format_leads_back_to_it() {
    for &format in Format::ALL {
        for name in format.names() {
            let found = Format::from_extension(name).unwrap_or_else(|e| panic!(".{name}: {e}"));

            assert_eq!(found, format, ".{name} belongs to two formats");
        }
    }
}

#[test]
fn a_pdf_drawing_is_written_for_a_part_and_for_a_scene() {
    let scene = plate_with_pin();
    let dir = folder("pdf");
    let (part, all) = (dir.join("part.pdf"), dir.join("all.pdf"));

    scene.export(&part, Some("plate")).expect("draw the part");
    scene.export_scene_path(&all).expect("draw the scene");

    let read = |path| std::fs::read(path).expect("read the drawing");
    let (part, all) = (read(&part), read(&all));
    let _ = std::fs::remove_dir_all(dir);
    assert!(part.starts_with(b"%PDF-") && all.starts_with(b"%PDF-"));
    assert_ne!(part, all, "the scene also shows the pin");
}

#[test]
fn a_part_and_a_scene_are_written_under_every_spelling_of_a_format() {
    let scene = plate_with_pin();
    let dir = folder("spellings");

    let mut refused = Vec::new();
    for ext in spellings_to_write() {
        let (part, all) = (
            dir.join(format!("part.{ext}")),
            dir.join(format!("all.{ext}")),
        );
        let results = [
            ("part", scene.export(&part, None).map(|_| ())),
            ("scene", scene.export_scene_path(&all).map(|_| ())),
        ];
        for ((kind, result), path) in results.into_iter().zip([part, all]) {
            let size = std::fs::metadata(path).map_or(0, |file| file.len());
            if result.is_err() || size == 0 {
                refused.push(format!("{kind} .{ext}: {size} bytes, {result:?}"));
            }
        }
    }

    let _ = std::fs::remove_dir_all(dir);
    assert!(refused.is_empty(), "{}", refused.join("\n"));
}

/// A rectangle of 4 x 2, which loads as a plate of thickness 1.
const DXF_OUTLINE: &str = "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n\
    10\n0\n20\n0\n10\n4\n20\n0\n10\n4\n20\n2\n10\n0\n20\n2\n0\nENDSEC\n0\nEOF\n";
const SVG_OUTLINE: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="4" height="2"/></svg>"#;

/// The corners of the bounding box after a part lies down: what was up points to -Y.
fn laid_down((min, max): (Vec3, Vec3)) -> (Vec3, Vec3) {
    (Vec3::new(min.x, -max.z, min.y), Vec3::new(max.x, -min.z, max.y))
}

/// The opposite turn: what pointed to +Y points down.
fn stood_up((min, max): (Vec3, Vec3)) -> (Vec3, Vec3) {
    (Vec3::new(min.x, min.z, -max.y), Vec3::new(max.x, max.z, -min.y))
}

#[test]
fn load_reads_the_axis_that_the_caller_names_in_every_format() {
    let plate = plate_with_pin();
    // Name, whether its coordinates are Y-up, and content.
    let mut files: Vec<(&str, bool, Vec<u8>)> = vec![
        ("fbx", false, FBX_IN_CENTIMETRES.into()),
        ("dxf", false, DXF_OUTLINE.into()),
        ("svg", false, SVG_OUTLINE.into()),
    ];
    for ext in Format::LOAD_EXTENSIONS.iter().copied().filter(|ext| !["fbx", "dxf", "svg"].contains(ext)) {
        let format = Format::from_extension(ext).unwrap_or_else(|e| panic!("name .{ext}: {e}"));
        let bytes = plate.export_scene_bytes(ext).unwrap_or_else(|e| panic!("write .{ext}: {e}"));
        files.push((ext, format.is_yup_by_default(), bytes));
    }
    assert_eq!(files.len(), Format::LOAD_EXTENSIONS.len());

    let mut wrong = Vec::new();
    for (ext, file_is_yup, bytes) in files {
        let name = format!("part.{ext}");
        let mut scene = Scene::new();
        scene.unit = Unit::Millimeter;
        scene.insert_asset(name.clone(), bytes);
        let load = |yup| {
            let mesh = scene.load_asset_mesh_with_opts(&name, yup);
            let bb = mesh.unwrap_or_else(|e| panic!("load .{ext}: {e}")).aabb();
            (bb.min, bb.max)
        };
        let as_written = load(None);
        // Reading Z-up coordinates as Y-up lays the part down, and the other way round.
        let turned = if file_is_yup { stood_up(as_written) } else { laid_down(as_written) };
        for (yup, expected) in [(file_is_yup, as_written), (!file_is_yup, turned)] {
            let found = load(Some(yup));
            let far = |a: Vec3, b: Vec3| (a - b).len_sq().sqrt() > 1e-3;
            if far(found.0, expected.0) || far(found.1, expected.1) {
                wrong.push(format!(".{ext} with yup={yup}: {found:?}, not {expected:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn the_axis_that_the_caller_gives_wins_over_the_header_of_an_obj() {
    // 1 wide, 2 along the second axis of the file, 1 along the third.
    let shape = "v 0 0 0\nv 1 0 0\nv 0 0 1\nv 0 2 0\nf 1 2 3\nf 1 4 2\nf 2 4 3\nf 1 3 4\n";
    let (standing, lying) = (Vec3::new(1.0, 1.0, 2.0), Vec3::new(1.0, 2.0, 1.0));
    let cases = [
        ("", UpAxis::Auto, "z", lying),
        ("", UpAxis::YUp, "y", standing),
        ("", UpAxis::ZUp, "z", lying),
        ("# up: Y\n", UpAxis::Auto, "y", standing),
        ("# up: Y\n", UpAxis::YUp, "y", standing),
        ("# up: Y\n", UpAxis::ZUp, "z", lying),
        ("# up: Z\n", UpAxis::Auto, "z", lying),
        ("# up: Z\n", UpAxis::YUp, "y", standing),
        ("# up: Z\n", UpAxis::ZUp, "z", lying),
    ];

    let mut wrong = Vec::new();
    for parts in [PartMode::Preserve, PartMode::Merge] {
        for (header, from_up, axis, size) in cases {
            let opts = ConvertOptions {
                from_up,
                parts,
                ..ConvertOptions::default()
            };

            let obj = format!("{header}{shape}");
            let (_, report) = convert_bytes(obj.as_bytes(), Format::Obj, Format::Stl, &opts)
                .expect("convert the OBJ");

            if report.size != [size.x, size.y, size.z] || report.source_up != axis {
                wrong.push(format!(
                    "{header:?} from {from_up}: {:?}, up {}",
                    report.size, report.source_up
                ));
            }
        }
    }

    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_dxf_of_one_part_names_its_layer_after_the_part() {
    let scene = plate_with_pin();
    let dir = folder("dxf_layer");
    let path = dir.join("part.dxf");

    scene.export(&path, Some("plate")).expect("write the DXF");

    let text = std::fs::read_to_string(&path).expect("read the DXF");
    let _ = std::fs::remove_dir_all(dir);
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    // Group code 8 holds the layer of an entity.
    let mut layers: Vec<&str> = lines
        .chunks(2)
        .filter(|pair| pair[0] == "8")
        .map(|pair| pair[1])
        .collect();
    layers.dedup();
    assert_eq!(layers, ["plate"]);
}

#[test]
fn an_empty_part_is_refused_by_every_format_with_the_same_message() {
    let mut scene = Scene::new();
    scene.strict_manifold = false;
    scene
        .set_part("gone", PolyMesh::new())
        .expect("an empty part is allowed outside strict mode");
    let dir = folder("empty");
    let opts = ConvertOptions::default();

    let mut wrong = Vec::new();
    for ext in spellings_to_write() {
        let path = dir.join(format!("gone.{ext}"));
        let format = Format::from_extension(ext).expect("a listed format");
        let loaded =
            LoadedConversion::from_scene(plate_with_pin(), "test", &opts).map(|mut loaded| {
                loaded.scene = scene.clone();
                loaded
            });
        let results = [
            ("part", scene.export(&path, None).err().map(|e| e.to_string())),
            (
                "scene",
                scene.export_scene_path(&path).err().map(|e| e.to_string()),
            ),
            (
                "convert",
                loaded
                    .and_then(|loaded| export_loaded_to_bytes(&loaded, format, &opts))
                    .err()
                    .map(|e| e.to_string()),
            ),
        ];
        for (kind, error) in results {
            let error = error.unwrap_or_else(|| "written".into());
            if !error.ends_with("failed: nothing to export: the geometry has no faces") {
                wrong.push(format!("{kind} .{ext}: {error}"));
            }
        }
        if path.exists() {
            wrong.push(format!(".{ext} left a file"));
        }
    }

    let _ = std::fs::remove_dir_all(dir);
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
