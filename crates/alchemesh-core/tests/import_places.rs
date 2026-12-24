//! An import puts every triangle where the file says.

use alchemesh_core::import::import_mesh_bytes;
use alchemesh_core::invariants::MeshInvariants;

/// The box around the triangle (0 0 0), (1 0 0), (0 1 0) inside a `Transform` with these fields, in
/// the axes of the file.
fn place(ext: &str, fields: &[(&str, &str)]) -> [[f64; 2]; 3] {
    let file = if ext == "x3d" {
        let fields: String = fields.iter().map(|(name, value)| format!(" {name}=\"{value}\"")).collect();
        format!("<X3D><Scene><Transform{fields}><Shape><IndexedFaceSet coordIndex=\"0 1 2 -1\"><Coordinate point=\"0 0 0 1 0 0 0 1 0\"/></IndexedFaceSet></Shape></Transform></Scene></X3D>")
    } else {
        let fields: String = fields.iter().map(|(name, value)| format!("{name} {value} ")).collect();
        format!("#VRML V2.0 utf8\nTransform {{ {fields} children [ Shape {{ geometry IndexedFaceSet {{ coord Coordinate {{ point [ 0 0 0, 1 0 0, 0 1 0 ] }} coordIndex [ 0 1 2 -1 ] }} }} ] }}\n")
    };
    let seen = MeshInvariants::compute(&import_mesh_bytes(file.as_bytes(), ext).expect("a triangle"));
    // The file is Y-up: its y is our z, and its z is our -y.
    [
        [seen.bbox_min[0], seen.bbox_max[0]],
        [seen.bbox_min[2], seen.bbox_max[2]],
        [-seen.bbox_max[1], -seen.bbox_min[1]],
    ]
}

#[test]
fn a_transform_turns_and_scales_around_its_center() {
    let half_turn = ("rotation", "0 0 1 3.141592653589793");
    let quarter_turn = "0 0 1 1.5707963267948966";
    for ext in ["x3d", "wrl"] {
        for (fields, expected) in [
            (vec![half_turn], [[-1.0, 0.0], [-1.0, 0.0]]),
            (vec![("center", "1 0 0"), half_turn], [[1.0, 2.0], [-1.0, 0.0]]),
            (vec![("center", "1 0 0"), ("scale", "3 1 1")], [[-2.0, 1.0], [0.0, 1.0]]),
            (vec![("center", "1 0 0"), half_turn, ("translation", "0 5 0")], [[1.0, 2.0], [4.0, 5.0]]),
            // Longer along the x of the turned axes, which is the y of the file.
            (vec![("scale", "2 1 1"), ("scaleOrientation", quarter_turn)], [[0.0, 1.0], [0.0, 2.0]]),
        ] {
            let seen = place(ext, &fields);

            let near = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9;
            assert!(near(seen[0], expected[0]) && near(seen[1], expected[1]), ".{ext} {fields:?}: {seen:?}");
        }
    }
}

#[test]
fn a_triangle_fan_of_a_gltf_has_all_its_triangles() {
    // (0 0 0), (1 0 0), (1 1 0) and (0 1 0), the corners of a square of 1 x 1.
    let file = r##"{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
"meshes":[{"primitives":[{"attributes":{"POSITION":0},"mode":6}]}],
"accessors":[{"bufferView":0,"componentType":5126,"count":4,"type":"VEC3"}],"bufferViews":[{"buffer":0,"byteLength":48}],
"buffers":[{"byteLength":48,"uri":"data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAgD8AAAAAAAAAAAAAgD8AAAAA"}]}"##;

    let mesh = import_mesh_bytes(file.as_bytes(), "gltf").expect("a square");

    let seen = MeshInvariants::compute(&mesh);
    assert!((seen.surface_area - 1.0).abs() < 1e-6 && seen.boundary_edges == 4, "{seen:?}");
    assert!(seen.consistent_winding, "{seen:?}");
}

#[test]
fn a_usd_prim_applies_every_operation_of_its_order() {
    // The point (3 2 1) and two others near it, in a file that is Z-up.
    let place = |operations: &[(&str, &str)]| {
        let values: String = operations.iter().filter(|(_, value)| !value.is_empty()).map(|(op, value)| format!("        custom {op} = {value}\n")).collect();
        let name = |op: &str| format!("\"{}\"", op.split(' ').next_back().unwrap_or(op));
        let order: Vec<String> = operations.iter().map(|(op, _)| name(op)).collect();
        let file = format!(
            "#usda 1.0\n(\n    metersPerUnit = 1\n    upAxis = \"Z\"\n)\ndef Mesh \"part\"\n{{\n        int[] faceVertexCounts = [3]\n        int[] faceVertexIndices = [0, 1, 2]\n        point3f[] points = [(3, 2, 1), (3.001, 2, 1), (3, 2.001, 1)]\n{values}        uniform token[] xformOpOrder = [{}]\n}}\n",
            order.join(", ")
        );
        MeshInvariants::compute(&import_mesh_bytes(file.as_bytes(), "usda").expect("a triangle")).bbox_min
    };
    for (operations, expected) in [
        (vec![("float3 xformOp:rotateXYZ", "(90, 0, 90)")], [1.0, 3.0, 2.0]),
        // The first letter turns first: around x (3 -1 2), then around z (1 3 2). In the other order,
        // around z (-2 3 1), then around x (-2 -1 3).
        (vec![("float3 xformOp:rotateZYX", "(90, 0, 90)")], [-2.0, -1.0, 3.0]),
        (vec![("float3 xformOp:rotateXZY", "(90, 0, 90)")], [1.0, 3.0, 2.0]),
        // Half a turn around x: real part first.
        (vec![("quatf xformOp:orient", "(0, 1, 0, 0)")], [3.0, -2.0, -1.0]),
        // A quarter turn around z at (3 0 0).
        (
            vec![
                ("float3 xformOp:translate:pivot", "(3, 0, 0)"),
                ("float xformOp:rotateZ", "90"),
                ("!invert!xformOp:translate:pivot", ""),
            ],
            [1.0, 0.0, 1.0],
        ),
    ] {
        let seen = place(&operations);

        let near = seen.iter().zip(expected).all(|(a, b)| (a - b).abs() < 0.01);
        assert!(near, "{operations:?}: {seen:?}, not {expected:?}");
    }
}
