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

/// The point (3 2 1), and two others near it, of an ASCII `.fbx` that is Z-up and turns its model by
/// 90 degrees around x and around z. `properties` are the other ones of the model.
fn turned_fbx(properties: &str) -> [f64; 3] {
    let file = format!(
        r#"; FBX 7.4.0 project file
GlobalSettings: {{
    Properties70: {{
        P: "UpAxis", "int", "Integer", "", 2
        P: "UnitScaleFactor", "double", "Number", "", 100
    }}
}}
Objects: {{
    Geometry: 1, "Geometry::part", "Mesh" {{
        Vertices: *9 {{ a: 3,2,1, 3.001,2,1, 3,2.001,1 }}
        PolygonVertexIndex: *3 {{ a: 0,1,-3 }}
    }}
    Model: 2, "Model::part", "Mesh" {{
        Properties70: {{
{properties}
            P: "Lcl Rotation", "Lcl Rotation", "", "A",90,0,90
        }}
    }}
}}
Connections: {{
    C: "OO",1,2
}}
"#
    );
    MeshInvariants::compute(&import_mesh_bytes(file.as_bytes(), "fbx").expect("a triangle")).bbox_min
}

fn assert_place(seen: [f64; 3], expected: [f64; 3], case: &str) {
    let near = (0..3).all(|axis| (seen[axis] - expected[axis]).abs() < 0.01);
    assert!(near, "{case}: at {seen:?}, not {expected:?}");
}

#[test]
fn an_fbx_model_turns_in_the_order_that_it_declares() {
    // Around x and then z, (3 2 1) goes to (3 -1 2) and to (1 3 2).
    // Around z and then x, it goes to (-2 3 1) and to (-2 -1 3).
    let (x_first, z_first) = ([1.0, 3.0, 2.0], [-2.0, -1.0, 3.0]);
    // The numbers of the FBX SDK: EulerXYZ, XZY, YZX, YXZ, ZXY and ZYX. The first letter turns first.
    for (order, expected) in [(0, x_first), (1, x_first), (2, z_first), (3, x_first), (4, z_first), (5, z_first)] {
        let seen = turned_fbx(&format!(
            "P: \"RotationOrder\", \"enum\", \"\", \"\",{order}\nP: \"RotationActive\", \"bool\", \"\", \"\",1"
        ));

        assert_place(seen, expected, &format!("RotationOrder {order}"));
    }
}

#[test]
fn an_fbx_model_ignores_an_order_that_is_not_active() {
    // The FBX SDK reads RotationOrder only when RotationActive is on, and it is off by default.
    let order = "P: \"RotationOrder\", \"enum\", \"\", \"\",5";
    for properties in [order.to_string(), format!("{order}\nP: \"RotationActive\", \"bool\", \"\", \"\",0")] {
        assert_place(turned_fbx(&properties), [1.0, 3.0, 2.0], &properties);
    }
}

#[test]
fn the_order_of_an_fbx_model_does_not_change_its_pre_rotation() {
    // The pre-rotation always goes x, y, z, and after the rotation of the model.
    // ZYX takes (3 2 1) to (-2 -1 3), and then x takes it to (-2 -3 -1) and z to (3 -2 -1).
    let seen = turned_fbx(
        "P: \"RotationOrder\", \"enum\", \"\", \"\",5\nP: \"RotationActive\", \"bool\", \"\", \"\",1\nP: \"PreRotation\", \"Vector3D\", \"Vector\", \"\",90,0,90",
    );

    assert_place(seen, [3.0, -2.0, -1.0], "ZYX after a pre-rotation");
}
