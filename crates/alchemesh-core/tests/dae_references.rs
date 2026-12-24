//! A `.dae` names its parts by id. A name that leads nowhere is an error, never a guess.

use alchemesh_core::import::import_mesh_bytes;
use alchemesh_core::invariants::MeshInvariants;

/// A tetrahedron of 1 x 1 x 1, with normals that would measure 1 x 1 x 2 as positions.
/// The scene shows it once, in the node "Bracket".
const TETRAHEDRON: &str = r##"<?xml version="1.0"?><COLLADA version="1.4.1">
<library_geometries><geometry id="g" name="g"><mesh>
<source id="corners"><float_array id="ca" count="12">0 0 0 1 0 0 0 1 0 0 0 1</float_array></source>
<source id="normals"><float_array id="na" count="12">0 0 1 0 1 0 1 0 0 0 0 -1</float_array></source>
<vertices id="v"><input semantic="POSITION" source="#corners"/></vertices>
<triangles count="4"><input semantic="VERTEX" source="#v" offset="0"/><p>0 2 1 0 1 3 1 2 3 0 3 2</p></triangles>
</mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="s"><node id="n" name="Bracket"><instance_geometry url="#g"/></node></visual_scene></library_visual_scenes>
</COLLADA>"##;

/// Each case breaks one name of the file. The message says the name that is missing and who uses it.
#[test]
fn a_name_that_leads_nowhere_is_refused() {
    for (whole, broken, user, missing) in [
        ("source=\"#corners\"", "source=\"#cornes\"", "'g'", "'cornes'"),
        ("semantic=\"VERTEX\" source=\"#v\"", "semantic=\"VERTEX\" source=\"#w\"", "'g'", "'w'"),
        ("semantic=\"VERTEX\" source=\"#v\"", "semantic=\"POSITION\" source=\"#points\"", "'g'", "'points'"),
        ("url=\"#g\"", "url=\"#h\"", "'Bracket'", "'h'"),
    ] {
        let file = TETRAHEDRON.replace(whole, broken);
        assert_ne!(file, TETRAHEDRON, "{whole} is not in the file");

        let error = import_mesh_bytes(file.as_bytes(), "dae").map(|mesh| MeshInvariants::compute(&mesh).size);

        let error = error.expect_err(broken);
        assert!(error.contains(user) && error.contains(missing), "{broken}: {error}");
    }
}

#[test]
fn a_file_whose_names_exist_keeps_its_size() {
    // An empty mesh beside it is not a missing one: exporters write it for an object without faces.
    let empty = r##"<geometry id="e"><mesh><source id="none"><float_array id="ea" count="0"/></source><vertices id="ev"><input semantic="POSITION" source="#none"/></vertices></mesh></geometry></library_geometries>"##;
    let with_empty = TETRAHEDRON
        .replace("</library_geometries>", empty)
        .replace("</visual_scene>", r##"<node id="m"><instance_geometry url="#e"/></node></visual_scene>"##);

    for file in [TETRAHEDRON, &with_empty] {
        let mesh = import_mesh_bytes(file.as_bytes(), "dae").expect("a file with every name");

        assert_eq!(MeshInvariants::compute(&mesh).size, [1.0, 1.0, 1.0]);
    }
}
