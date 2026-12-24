//! A USD file with variants brings in the one that it selects, as `usdcat --flatten` does.

use alchemesh_core::import::{read_usda_parts, GlbImportWarnings};
use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;

/// A tetrahedron with three edges of `size` along the axes. Its volume is `size`^3 / 6.
fn tetrahedron(name: &str, size: f64) -> String {
    format!(
        "def Mesh \"{name}\" {{\n int[] faceVertexCounts = [3, 3, 3, 3]\n int[] faceVertexIndices = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]\n point3f[] points = [(0, 0, 0), ({size}, 0, 0), (0, {size}, 0), (0, 0, {size})]\n}}\n"
    )
}

/// A file in metres and Z-up with one prim, `Toy`.
fn toy(metadata: &str, body: &str) -> String {
    format!("#usda 1.0\n(\n    metersPerUnit = 1\n    upAxis = \"Z\"\n)\ndef Xform \"Toy\" (\n{metadata}\n)\n{{\n{body}\n}}\n")
}

/// A variant set `size` with a tetrahedron of 1 in `small` and one of 4 in `big`.
fn sizes() -> String {
    format!(
        "variantSet \"size\" = {{\n \"small\" {{\n{}}}\n \"big\" {{\n{}}}\n}}\n",
        tetrahedron("Small", 1.0),
        tetrahedron("Big", 4.0)
    )
}

/// The name, the lowest corner and the volume of each part.
fn parts(file: &str) -> Vec<(String, [f64; 3], f64)> {
    let (_, _, parts) = read_usda_parts(file.as_bytes()).unwrap_or_else(|error| panic!("{error}\n{file}"));
    parts
        .into_iter()
        .map(|(name, mesh)| {
            let seen = MeshInvariants::compute(&mesh);
            (name, seen.bbox_min, seen.volume)
        })
        .collect()
}

fn assert_parts(file: &str, expected: &[(&str, [f64; 3], f64)]) {
    let seen = parts(file);
    let same = seen.len() == expected.len()
        && seen.iter().zip(expected).all(|((name, low, volume), (expected_name, expected_low, expected_volume))| {
            let near = |a: f64, b: f64| (a - b).abs() < 1e-6;
            name == expected_name && near(*volume, *expected_volume) && (0..3).all(|axis| near(low[axis], expected_low[axis]))
        });
    assert!(same, "{seen:?}, not {expected:?}\n{file}");
}

const ORIGIN: [f64; 3] = [0.0; 3];

#[test]
fn only_the_selected_variant_comes_in() {
    for (selection, expected) in [("small", ("Small", ORIGIN, 1.0 / 6.0)), ("big", ("Big", ORIGIN, 64.0 / 6.0))] {
        let metadata = format!("variants = {{\n string size = \"{selection}\"\n}}\nprepend variantSets = \"size\"");

        assert_parts(&toy(&metadata, &sizes()), &[expected]);
    }
}

#[test]
fn a_set_without_a_selection_brings_nothing_and_says_so() {
    let body = [tetrahedron("Base", 2.0), sizes()].concat();
    let load = |metadata: &str| {
        let mut scene = Scene::new();
        scene.insert_asset("toy.usda", toy(metadata, &body).into_bytes());
        let mut warnings = GlbImportWarnings::default();
        let mesh = scene.load_asset_mesh_with_warnings("toy.usda", None, &mut warnings).expect("the base");
        (MeshInvariants::compute(&mesh).volume, warnings.message())
    };

    for metadata in ["prepend variantSets = \"size\"", "variants = { string size = \"huge\" }\nprepend variantSets = \"size\""] {
        let (volume, message) = load(metadata);

        assert!((volume - 8.0 / 6.0).abs() < 1e-6, "{metadata}: {volume}");
        assert_eq!(message.as_deref(), Some("USDA features not kept on import: variants without a selection"));
    }
    assert_eq!(load("variants = { string size = \"big\" }\nprepend variantSets = \"size\"").1, None);
}

#[test]
fn a_file_with_only_unselected_variants_says_why_it_is_empty() {
    let error = read_usda_parts(toy("prepend variantSets = \"size\"", &sizes()).as_bytes()).expect_err("no part");

    assert!(error.contains("variants without a selection"), "{error}");
}

#[test]
fn a_variant_can_select_inside_itself() {
    // The outer variant holds another set, and selects in it with its own metadata.
    let outer = format!("variantSet \"kind\" = {{\n \"toy\" (\n variants = {{ string size = \"big\" }}\n prepend variantSets = \"size\"\n ) {{\n{}}}\n \"none\" {{\n}}\n}}\n", sizes());

    assert_parts(&toy("variants = { string kind = \"toy\" }\nprepend variantSets = \"kind\"", &outer), &[("Big", ORIGIN, 64.0 / 6.0)]);
    // What the prim selects is stronger.
    assert_parts(
        &toy("variants = {\n string kind = \"toy\"\n string size = \"small\"\n}\nprepend variantSets = \"kind\"", &outer),
        &[("Small", ORIGIN, 1.0 / 6.0)],
    );
    assert!(read_usda_parts(toy("variants = { string kind = \"none\" }\nprepend variantSets = \"kind\"", &outer).as_bytes()).is_err());
}

#[test]
fn a_variant_changes_the_prims_that_are_already_there() {
    let place = |x: u32| format!(" double3 xformOp:translate = ({x}, 0, 0)\n uniform token[] xformOpOrder = [\"xformOp:translate\"]\n");
    let moved = |body: &str| format!("variantSet \"where\" = {{\n \"far\" {{\n{body}}}\n}}\n");
    let far = "variants = { string where = \"far\" }\nprepend variantSets = \"where\"";
    let group = |own: &str| format!("def Xform \"Group\" {{\n{own}{}}}\n", tetrahedron("Part", 1.0));

    // The variant moves the prim itself, or a prim inside it.
    assert_parts(&toy(far, &[group(""), moved(&place(5))].concat()), &[("Part", [5.0, 0.0, 0.0], 1.0 / 6.0)]);
    let over = moved(&format!("over \"Group\" {{\n{}}}\n", place(5)));
    assert_parts(&toy(far, &[group(""), over.clone()].concat()), &[("Part", [5.0, 0.0, 0.0], 1.0 / 6.0)]);
    // It can also select for a prim inside it.
    let inner = format!("def Xform \"Inner\" (\n prepend variantSets = \"size\"\n) {{\n{}}}\n", sizes());
    let selects = moved("over \"Inner\" (\n variants = { string size = \"big\" }\n) {\n}\n");
    assert_parts(&toy(far, &[inner, selects].concat()), &[("Big", ORIGIN, 64.0 / 6.0)]);
    // What the prim says outside of the variant is stronger.
    assert_parts(&toy(far, &[over, group(&place(2))].concat()), &[("Part", [2.0, 0.0, 0.0], 1.0 / 6.0)]);
}

#[test]
fn a_dictionary_in_the_metadata_does_not_hide_the_prim() {
    let metadata = "(\n customData = {\n string note = \"a ) and a } in a text\"\n }\n) {";
    let mesh = tetrahedron("Part", 1.0).replacen('{', metadata, 1);

    assert_parts(&toy("", &mesh), &[("Part", ORIGIN, 1.0 / 6.0)]);
}
