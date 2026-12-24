//! A `.dae` can keep its triangles as strips and fans. They are faces like the others.

use alchemesh_core::import::import_mesh_bytes;
use alchemesh_core::invariants::MeshInvariants;

/// A file with one mesh over the corners 0 = origin, 1 = x, 2 = y and 3 = z of a tetrahedron.
fn read(primitives: &str) -> MeshInvariants {
    let file = format!(
        r##"<?xml version="1.0"?><COLLADA version="1.4.1"><asset><up_axis>Z_UP</up_axis></asset>
<library_geometries><geometry id="g" name="g"><mesh>
<source id="corners"><float_array id="ca" count="12">0 0 0 1 0 0 0 1 0 0 0 1</float_array></source>
<source id="normals"><float_array id="na" count="3">0 0 1</float_array></source>
<vertices id="v"><input semantic="POSITION" source="#corners"/></vertices>
{primitives}
</mesh></geometry></library_geometries></COLLADA>"##
    );
    MeshInvariants::compute(&import_mesh_bytes(file.as_bytes(), "dae").expect("a mesh"))
}

const VERTEX: &str = r##"<input semantic="VERTEX" source="#v" offset="0"/>"##;

/// Closed, with every face turned outwards, and a sixth of a cube of side 1.
fn assert_whole(mesh: &MeshInvariants, case: &str) {
    assert!(mesh.watertight && mesh.consistent_winding, "{case}: {}", mesh.summary_line("p"));
    assert_eq!(mesh.faces, 4, "{case}");
    assert!((mesh.volume - 1.0 / 6.0).abs() < 1e-12, "{case}: {}", mesh.volume);
}

#[test]
fn a_strip_gives_all_its_triangles() {
    let triangles = r#"<p>1 2 3 0 3 2</p>"#;
    let cases = [
        ("one strip", format!("<tristrips count=\"1\">{VERTEX}<p>0 2 1 3 0 2</p></tristrips>")),
        ("two strips", format!("<tristrips count=\"2\">{VERTEX}<p>0 2 1 3</p><p>1 3 0 2</p></tristrips>")),
        (
            "a strip and triangles",
            format!("<triangles count=\"2\">{VERTEX}{triangles}</triangles><tristrips count=\"1\">{VERTEX}<p>2 1 0 3</p></tristrips>"),
        ),
        // 0 0 repeats a corner to turn the strip: two triangles without area, which are no faces.
        ("a strip with a repeated corner", format!("<tristrips count=\"1\">{VERTEX}<p>1 2 3 0 0 2 1</p></tristrips><triangles count=\"1\">{VERTEX}<p>0 1 3</p></triangles>")),
    ];
    for (case, primitives) in cases {
        assert_whole(&read(&primitives), case);
    }
}

#[test]
fn a_fan_gives_all_its_triangles() {
    let fan = format!(
        "<trifans count=\"1\">{VERTEX}<p>0 2 1 3 2</p></trifans><triangles count=\"1\">{VERTEX}<p>1 2 3</p></triangles>"
    );

    assert_whole(&read(&fan), "a fan and a triangle");
}

#[test]
fn a_strip_reads_the_corners_and_not_the_normals() {
    // Each corner has two numbers, its normal and its place.
    let inputs = r##"<input semantic="NORMAL" source="#normals" offset="0"/><input semantic="VERTEX" source="#v" offset="1"/>"##;
    let strip = format!("<tristrips count=\"1\">{inputs}<p>0 0 0 2 0 1 0 3 0 0 0 2</p></tristrips>");

    assert_whole(&read(&strip), "a strip with normals");
}

#[test]
fn a_strip_of_two_corners_has_no_face() {
    let short = format!(
        "<tristrips count=\"2\">{VERTEX}<p>0 1</p><p>0 2 1 3 0 2</p></tristrips><trifans count=\"1\">{VERTEX}<p>0</p></trifans>"
    );

    assert_whole(&read(&short), "strips that are too short");
}
