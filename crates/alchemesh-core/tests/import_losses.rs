//! An import says what the file has and the part does not, in every format.

use alchemesh_core::import::GlbImportWarnings;
use alchemesh_core::Scene;

/// Load a file with [`Scene::load_asset_mesh_with_warnings`], as `load()` does.
fn left_out(ext: &str, file: &[u8]) -> Option<String> {
    let mut scene = Scene::new();
    let name = format!("part.{ext}");
    scene.insert_asset(&name, file.to_vec());
    let mut warnings = GlbImportWarnings::default();
    let mesh = scene.load_asset_mesh_with_warnings(&name, None, &mut warnings);
    assert!(!mesh.expect("a file with a part").faces.is_empty(), "{ext}");
    warnings.message()
}

/// A file with one triangle, and additions that the reader leaves out. An addition is a text of the
/// file, the text that goes in front of it, and what the message says.
struct Case {
    ext: &'static str,
    file: &'static str,
    additions: &'static [(&'static str, &'static str, &'static str)],
}

const CUT_SHORT: &str = "outlines from a mistake in them on";

const CASES: &[Case] = &[
    Case {
        ext: "gltf",
        // The positions are (0 0 0), (1 0 0) and (0 1 0).
        file: r##"{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],
"nodes":[{"mesh":0}],
"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],
"accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}],
"bufferViews":[{"buffer":0,"byteLength":36}],
"buffers":[{"byteLength":36,"uri":"data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA"}]}"##,
        additions: &[
            ("\"mesh\":0", "\"camera\":0,", "cameras"),
            ("\"mesh\":0", "\"extensions\":{\"KHR_lights_punctual\":{\"light\":0}},", "lights"),
            ("\"mesh\":0", "\"skin\":0,", "skeletons and skin weights"),
            ("\"attributes\"", "\"targets\":[{\"POSITION\":0}],", "morph targets"),
            ("\"nodes\":[{", "\"animations\":[{\"channels\":[],\"samplers\":[]}],", "animations"),
            ("{\"attributes\"", "{\"mode\":1,\"attributes\":{\"POSITION\":0}},", "lines and points"),
        ],
    },
    Case {
        ext: "dae",
        file: r##"<COLLADA><library_geometries><geometry id="g"><mesh>
<source id="c"><float_array>0 0 0 1 0 0 0 1 0</float_array></source>
<vertices id="v"><input semantic="POSITION" source="#c"/></vertices>
<triangles material="red"><input semantic="VERTEX" source="#v" offset="0"/><p>0 1 2</p></triangles>
</mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene><node><instance_geometry url="#g"/></node></visual_scene></library_visual_scenes>
</COLLADA>"##,
        additions: &[
            ("<instance_geometry", "<instance_camera url=\"#k\"/>", "cameras"),
            ("<instance_geometry", "<instance_light url=\"#k\"/>", "lights"),
            ("<instance_geometry", "<instance_controller url=\"#k\"/>", "skinned and morphed meshes"),
            ("<instance_geometry", "<instance_node url=\"#k\"/>", "library nodes"),
            ("<instance_geometry", "<skew>30 0 1 0 1 0 0</skew>", "skew and lookat transforms"),
            ("</mesh>", "<lines count=\"1\"><input semantic=\"VERTEX\" source=\"#v\" offset=\"0\"/><p>0 1</p></lines>", "lines and points"),
            ("</mesh>", "<triangles material=\"blue\"><input semantic=\"VERTEX\" source=\"#v\" offset=\"0\"/><p>0 2 1</p></triangles>", "all materials of a geometry but the first"),
            ("<p>", "<input semantic=\"COLOR\" source=\"#c\" offset=\"0\"/>", "vertex colors"),
            ("<p>", "<input semantic=\"TEXCOORD\" source=\"#c\" offset=\"0\"/>", "UV coordinates"),
            ("<library_geometries>", "<library_effects><effect id=\"e\"><diffuse><texture texture=\"t\"/></diffuse></effect></library_effects>", "images"),
            ("<library_geometries>", "<library_animations><animation/></library_animations>", "animations"),
        ],
    },
    Case {
        ext: "x3d",
        file: r##"<X3D><Scene><Transform><Shape><Appearance><Material diffuseColor="1 0 0"/></Appearance>
<IndexedFaceSet coordIndex="0 1 2 -1"><Coordinate point="0 0 0 1 0 0 0 1 0"/></IndexedFaceSet></Shape></Transform></Scene></X3D>"##,
        additions: &[
            ("<Transform>", "<Viewpoint position=\"0 0 9\"/>", "cameras"),
            ("<Transform>", "<PointLight/>", "lights"),
            ("<Transform>", "<Shape><Sphere radius=\"2\"/></Shape>", "shapes other than face sets"),
            ("<Transform>", "<Shape><IndexedLineSet coordIndex=\"0 1 -1\"/></Shape>", "lines and points"),
            ("<Transform>", "<Shape USE=\"other\"/>", "nodes repeated with USE"),
            ("<Transform>", "<Inline url=\"other.x3d\"/>", "files named by Inline"),
            ("<Coordinate", "<Color color=\"1 0 0 0 1 0 0 0 1\"/>", "vertex colors"),
            ("<Coordinate", "<TextureCoordinate point=\"0 0 1 0 0 1\"/>", "UV coordinates"),
            ("<Material", "<ImageTexture url=\"wood.png\"/>", "images"),
            ("<Transform>", "<PositionInterpolator/>", "animations"),
        ],
    },
    Case {
        ext: "wrl",
        file: "#VRML V2.0 utf8\nTransform { children [ Shape { appearance Appearance { material Material { diffuseColor 1 0 0 } }\n\
geometry IndexedFaceSet { coord Coordinate { point [ 0 0 0, 1 0 0, 0 1 0 ] } coordIndex [ 0 1 2 -1 ] } } ] }\n",
        additions: &[
            ("Transform", "Viewpoint { position 0 0 9 }\n", "cameras"),
            ("Transform", "DirectionalLight { direction 0 0 -1 }\n", "lights"),
            ("Shape", "Shape { geometry Box { size 1 1 1 } }\n", "shapes other than face sets"),
            ("Shape", "Shape { geometry PointSet { coord Coordinate { point [ 0 0 0 ] } } }\n", "lines and points"),
            ("Shape", "USE other\n", "nodes repeated with USE"),
            ("coord ", "color Color { color [ 1 0 0, 0 1 0, 0 0 1 ] } ", "vertex colors"),
            ("material", "texture ImageTexture { url \"wood.png\" } ", "images"),
        ],
    },
    Case {
        ext: "usda",
        file: r##"#usda 1.0
(
    metersPerUnit = 1
    upAxis = "Z"
)
def Xform "root"
{
    def Mesh "part"
    {
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
    }
}
"##,
        additions: &[
            ("def Mesh", "def Camera \"eye\"\n{\n}\n", "cameras"),
            ("def Mesh", "def SphereLight \"lamp\"\n{\n}\n", "lights"),
            ("def Mesh", "def Cube \"block\"\n{\ndouble size = 2\n}\n", "shapes other than Mesh"),
            ("def Mesh", "def BasisCurves \"wire\"\n{\n}\n", "lines and points"),
            ("def Mesh", "def PointInstancer \"trees\"\n{\n}\n", "instances"),
            ("def Mesh", "def Skeleton \"bones\"\n{\n}\n", "skeletons and skin weights"),
            ("def Mesh", "def \"door\" (\n    references = @door.usda@\n)\n{\n}\n", "referenced files"),
            ("def Mesh", "uniform token[] xformOpOrder = [\"!resetXformStack!\"]\n", "some transforms"),
            ("int[] faceVertexCounts", "rel material:binding = </steel>\n", "materials"),
            ("int[] faceVertexCounts", "color3f[] primvars:displayColor = [(1, 0, 0), (0, 1, 0), (0, 0, 1)]\n", "vertex colors"),
            ("int[] faceVertexCounts", "texCoord2f[] primvars:st = [(0, 0), (1, 0), (0, 1)]\n", "UV coordinates"),
        ],
    },
    Case {
        ext: "fbx",
        file: r##"; FBX 7.4.0 project file
Objects:  {
	Geometry: 10, "Geometry::part", "Mesh" {
		Vertices: *9 { a: 0,0,0,1,0,0,0,1,0 }
		PolygonVertexIndex: *3 { a: 0,1,-3 }
	}
	Model: 20, "Model::part", "Mesh" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",1,2,3
		}
	}
	Material: 30, "Material::red", "" {
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",1,0,0
		}
	}
}
Connections:  {
	C: "OO",10,20
	C: "OO",30,20
}
"##,
        additions: &[
            ("\tModel: 20", "\tModel: 40, \"Model::eye\", \"Camera\" {\n\t}\n", "cameras"),
            ("\tModel: 20", "\tModel: 40, \"Model::lamp\", \"Light\" {\n\t}\n", "lights"),
            ("\tModel: 20", "\tDeformer: 40, \"Deformer::skin\", \"Skin\" {\n\t}\n", "skeletons and skin weights"),
            ("\tModel: 20", "\tDeformer: 40, \"Deformer::face\", \"BlendShape\" {\n\t}\n", "morph targets"),
            ("\tModel: 20", "\tGeometry: 40, \"Geometry::patch\", \"NurbsSurface\" {\n\t}\n", "surfaces other than meshes"),
            ("\tModel: 20", "\tTexture: 40, \"Texture::wood\", \"\" {\n\t}\n", "images"),
            ("\tModel: 20", "\tAnimationCurve: 40, \"AnimCurve::\", \"\" {\n\t}\n", "animations"),
            ("\t\tVertices", "\t\tLayerElementColor: 0 {\n\t\t}\n", "vertex colors"),
            ("\t\tVertices", "\t\tLayerElementUV: 0 {\n\t\t}\n", "UV coordinates"),
            ("\t\t\tP: \"Lcl", "\t\t\tP: \"GeometricTranslation\", \"Vector3D\", \"Vector\", \"\",0,0,5\n", "some transforms"),
            ("\t\t\tP: \"Lcl", "\t\t\tP: \"RotationOrder\", \"enum\", \"\", \"\",6\n\t\t\tP: \"RotationActive\", \"bool\", \"\", \"\",1\n\t\t\tP: \"Lcl Rotation\", \"Lcl Rotation\", \"\", \"A\",90,0,90\n", "some transforms"),
            ("\tC: \"OO\",30", "\tC: \"OO\",30,20\n", "all materials of a model but the first"),
        ],
    },
    Case {
        ext: "amf",
        file: r##"<amf unit="meter"><object id="1"><mesh><vertices>
<vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex><vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex></vertices>
<volume materialid="2"><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>"##,
        additions: &[
            ("</amf>", "<constellation id=\"9\"><instance objectid=\"1\"><deltax>5</deltax></instance></constellation>", "constellations"),
            ("</amf>", "<texture id=\"9\" width=\"1\" height=\"1\" depth=\"1\" type=\"grayscale\">AA==</texture>", "images"),
            ("<v1>", "<color><r>1</r><g>0</g><b>0</b></color>", "vertex and triangle colors"),
            ("</mesh>", "<volume materialid=\"3\"><triangle><v1>0</v1><v2>2</v2><v3>1</v3></triangle></volume>", "all materials of an object but the first"),
        ],
    },
    Case {
        ext: "obj",
        file: "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
        additions: &[
            ("f 1", "usemtl steel\n", "materials"),
            ("f 1", "vt 0 0\n", "UV coordinates"),
            ("f 1", "l 1 2\n", "lines and points"),
            ("f 1", "curv 0 1 1 2 3\n", "free-form curves and surfaces"),
            ("f 1", "v 0 0 1 1 0 0\n", "vertex colors"),
            ("f 1", "lattice 1 2\n", "lattice lines"),
            // What says how to show the model or how to read its curves is no loss of its own.
            ("f 1", "# 1\nmtllib a.mtl\ng all\ns off\nvn 0 0 1\nf 1 2 \\\n 3\n", ""),
        ],
    },
    Case {
        ext: "ply",
        file: "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\n\
property list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n",
        additions: &[
            ("element vertex", "comment TextureFile wood.png\n", "images"),
            ("end_header", "element edge 0\nproperty int vertex1\n", ""),
        ],
    },
    Case {
        ext: "dxf",
        file: "0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n10\n0\n20\n0\n40\n5\n0\nENDSEC\n0\nEOF\n",
        additions: &[
            ("0\nCIRCLE", "0\nSPLINE\n70\n8\n", "splines and ellipses"),
            ("0\nCIRCLE", "0\nELLIPSE\n10\n0\n", "splines and ellipses"),
            ("0\nCIRCLE", "0\nINSERT\n2\nbolt\n", "blocks"),
            ("0\nCIRCLE", "0\nTEXT\n1\nhello\n", "texts and dimensions"),
            ("0\nCIRCLE", "0\n3DFACE\n10\n0\n", "3D faces and solids"),
            ("0\nCIRCLE", "0\nLINE\n10\n0\n20\n9\n11\n5\n21\n9\n", "open contours"),
            ("0\nCIRCLE", "0\nREGION\n8\n0\n", "REGION"),
            ("0\nCIRCLE", "0\nMLINE\n8\n0\n0\nREGION\n8\n0\n0\nMLINE\n8\n0\n", "MLINE (2), REGION"),
            // Every sheet to print has one, and it draws nothing.
            ("0\nCIRCLE", "0\nVIEWPORT\n8\n0\n", ""),
        ],
    },
    Case {
        ext: "svg",
        file: r##"<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="5" height="5"/></svg>"##,
        additions: &[
            ("<rect", "<text x=\"1\" y=\"1\">hello</text>", "texts"),
            ("<rect", "<image href=\"wood.png\"/>", "images"),
            ("<rect", "<use href=\"#other\"/>", "shapes repeated with use"),
            ("<rect", "<clipPath id=\"a\"><circle r=\"9\"/></clipPath>", "clips and masks"),
            ("<rect", "<mask id=\"a\"><circle r=\"9\"/></mask>", "clips and masks"),
            ("<rect", "<pattern id=\"a\"><circle r=\"9\"/></pattern>", "patterns"),
            ("<rect", "<marker id=\"a\"><circle r=\"9\"/></marker>", "markers"),
            ("<rect", "<line x1=\"0\" y1=\"0\" x2=\"5\" y2=\"5\"/>", ""),
            ("width=\"5\"", "stroke=\"black\" ", "the stroke of filled shapes"),
            ("<rect", r#"<style>.edge { stroke: black }</style><path d="M2 3H22" fill="none" class="edge"/>"#, "CSS style sheets"),
            ("x=\"0\"", "rx=\"1\" ", ""),
            ("x=\"0\"", "rx=\"10%\" ", "rounded corners of rectangles in percent or units"),
            ("<rect", "<gear r=\"9\"/><gear r=\"3\"/>", "gear elements (2)"),
            ("<rect", "<animateTransform attributeName=\"transform\"/>", "animations"),
            ("<rect", "<g style=\"mix-blend-mode: multiply\"><rect x=\"9\" width=\"2\" height=\"2\"/></g>", "blend modes"),
            ("<rect", "<path d=\"M9 0h2v2h-2z L oops\"/>", CUT_SHORT),
            // A number after the end of an outline kept the reader there for ever.
            ("<rect", "<path d=\"M9 0h2v2h-2z 5\"/>", CUT_SHORT),
            ("<rect", "<polygon points=\"9,0 11,0 11,2 9\"/>", CUT_SHORT),
            ("<rect", "<path d=\"none\"/><path d=\"M9 0h2v2h-2z \"/>", ""),
            ("<rect", "<title>a</title><metadata/><sodipodi:namedview/><linearGradient id=\"a\"><stop/></linearGradient>", ""),
        ],
    },
];

#[test]
fn a_message_names_what_the_file_has_and_the_part_does_not() {
    let mut wrong = Vec::new();
    for Case { ext, file, additions } in CASES {
        assert_eq!(left_out(ext, file.as_bytes()), None, "the plain .{ext}");
        // glTF has two containers, and the message calls both GLB.
        let from = if *ext == "gltf" { "GLB".to_string() } else { ext.to_uppercase() };
        for (before, addition, name) in *additions {
            assert_eq!(file.matches(before).count().min(1), 1, "'{before}' is in the .{ext}");
            let whole = file.replacen(before, &format!("{addition}{before}"), 1);

            let message = left_out(ext, whole.as_bytes());

            let expected = (!name.is_empty()).then(|| format!("{from} features not kept on import: {name}"));
            if message != expected {
                wrong.push(format!(".{ext} with {name}: {message:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{} are wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A chunk of a `.vox` without children.
fn vox_chunk(id: &[u8; 4], content: &[u8]) -> Vec<u8> {
    let size = (content.len() as u32).to_le_bytes();
    [&id[..], &size, &[0; 4], content].concat()
}

#[test]
fn a_vox_says_that_its_models_lose_their_places() {
    // One voxel at (0, 0, 0) with color 1, and a transform node.
    let model = vox_chunk(b"XYZI", &[1, 0, 0, 0, 0, 0, 0, 1]);
    let place = vox_chunk(b"nTRN", &[0; 28]);
    let file = |chunks: &[&[u8]]| {
        let children = chunks.concat();
        let sizes = [0, children.len() as u32].map(u32::to_le_bytes).concat();
        [&b"VOX \x96\0\0\0MAIN"[..], &sizes, &children].concat()
    };

    let alone = left_out("vox", &file(&[&model, &place]));
    let several = left_out("vox", &file(&[&model, &model, &place]));

    assert_eq!(alone, None);
    assert_eq!(several.as_deref(), Some("VOX features not kept on import: places of the models"));
}

/// A `.zip` with one file, without compression.
fn zip_of(name: &str, data: &[u8]) -> Vec<u8> {
    let crc = !data.iter().fold(!0u32, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte), |c, _| if c & 1 == 1 { (c >> 1) ^ 0xEDB8_8320 } else { c >> 1 })
    });
    let size = (data.len() as u32).to_le_bytes();
    let length = (name.len() as u16).to_le_bytes();
    // From the version to the length of the extra field, which both headers have.
    let about = [&[20, 0, 0, 0, 0, 0, 0, 0, 0, 0][..], &crc.to_le_bytes(), &size, &size, &length, &[0; 2]].concat();
    let local = [b"PK\x03\x04", &about[..], name.as_bytes(), data].concat();
    let central = [b"PK\x01\x02\x14\0", &about[..], &[0; 14], name.as_bytes()].concat();
    let ends = [central.len() as u32, local.len() as u32].map(u32::to_le_bytes).concat();
    [&local[..], &central, b"PK\x05\x06\0\0\0\0\x01\0\x01\0", &ends, &[0; 2]].concat()
}

#[test]
fn a_3mf_says_what_it_leaves_out() {
    let plain = r##"<model unit="meter"><resources><object id="1" pid="5" pindex="0"><mesh><vertices>
<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2" p1="0"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>"##;
    let message = |xml: &str| left_out("3mf", &zip_of("3D/3dmodel.model", xml.as_bytes()));
    assert_eq!(message(plain), None);
    assert_eq!(message(&plain.replace("p1=\"0\"", "p1=\"0\" p2=\"0\" p3=\"0\"")), None);

    for (before, addition, name) in [
        ("<object", "<m:texture2d id=\"7\" path=\"/wood.png\" contenttype=\"image/png\"/>", "images"),
        ("<object", "<m:compositematerials id=\"7\" matid=\"5\" matindices=\"0 1\"/>", "composite and multiple materials"),
        ("</mesh>", "<b:beamlattice radius=\"1\" minlength=\"1\"/>", "beam lattices"),
        ("p1=", "p2=\"1\" p3=\"2\" ", "vertex colors"),
    ] {
        let xml = plain.replacen(before, &format!("{addition}{before}"), 1);

        let expected = format!("3MF features not kept on import: {name}");
        assert_eq!(message(&xml), Some(expected));
    }
}

#[test]
fn an_stl_says_that_its_colors_stay_out() {
    let stl = |header: &[u8], color: u16| {
        let mut file = header.to_vec();
        file.resize(80, 0);
        file.extend(1u32.to_le_bytes());
        file.extend([0f32, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0].map(f32::to_le_bytes).concat());
        file.extend(color.to_le_bytes());
        left_out("stl", &file)
    };
    let told = Some("STL features not kept on import: colors".to_string());

    assert_eq!(stl(b"plain", 0), None);
    // Some programs count with these two bytes, and only the highest bit says that they are a color.
    assert_eq!(stl(b"plain", 12), None);
    assert_eq!(stl(b"plain", 0x801f), told);
    assert_eq!(stl(b"COLOR=\xff\x00\x00\xff,MATERIAL=", 0x001f), told);
}

#[test]
fn an_off_keeps_a_color_and_says_when_it_has_only_the_number_of_one() {
    let off = |head: &str, corner: &str, face: &str| left_out("off", format!("{head}\n3 1 0\n0 0 0{corner}\n1 0 0{corner}\n0 1 0{corner}\n3 0 1 2{face}\n").as_bytes());

    assert_eq!(off("OFF", "", " 255 0 0"), None);
    assert_eq!(off("COFF", " 255 0 0 255", ""), None);
    assert_eq!(off("OFF", "", " 4").as_deref(), Some("OFF features not kept on import: colors from a palette"));
    assert_eq!(off("STOFF", " 0 1", "").as_deref(), Some("OFF features not kept on import: UV coordinates"));
}

/// A circle on each of these layers. The first one is the plain part.
fn layers(table: &str, entities: &[(&str, &str)]) -> Vec<u8> {
    let circles: Vec<String> = entities.iter().enumerate().map(|(i, (layer, more))| format!("0\nCIRCLE\n8\n{layer}\n{more}10\n{}\n20\n0\n40\n5\n", 20 * i)).collect();
    format!("0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n{table}0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n{}0\nENDSEC\n0\nEOF\n", circles.concat()).into_bytes()
}

#[test]
fn what_a_dxf_hides_comes_in_and_the_message_names_its_layer() {
    let table = "0\nLAYER\n2\nwalls\n70\n0\n62\n7\n0\nLAYER\n2\nOld walls\n70\n0\n62\n-7\n0\nLAYER\n2\nnotes\n70\n1\n62\n7\n0\nLAYER\n2\nempty\n70\n1\n62\n7\n";
    let said = |entities: &[(&str, &str)]| left_out("dxf", &layers(table, entities));

    assert_eq!(said(&[("walls", "")]), None);
    // Programs write the name of one layer in more than one case.
    assert_eq!(
        said(&[("walls", ""), ("Old walls", ""), ("OLD WALLS", ""), ("notes", ""), ("walls", "60\n1\n")]).as_deref(),
        Some("DXF hides these shapes, and they came in too: layer \"Old walls\" (2), layer \"notes\", hidden shapes on layer \"walls\"")
    );
    // Old programs write a name in the letters of their country. Nothing tells which of two such layers is hidden.
    let table = format!("{}0\nLAYER\n2\nP@tio\n70\n0\n62\n7\n", table.replace("Old walls", "T@rreo"));
    let old = |file: Vec<u8>| left_out("dxf", &file.into_iter().map(|c| if c == b'@' { 0xe9 } else { c }).collect::<Vec<_>>());
    assert_eq!(old(layers(&table, &[("walls", ""), ("P@tio", ""), ("P@tio", ""), ("T@rreo", "")])), None);
    assert_eq!(old(layers(&table, &[("P@tio", "60\n1\n"), ("notes", "")])).as_deref(), Some("DXF hides these shapes, and they came in too: hidden shapes, layer \"notes\""));

    let table = table.replace("T@rreo", "Old walls").replace("P@tio", "Yard");
    let mut scene = Scene::new();
    scene.insert_asset("plan.dxf", layers(&table, &[("walls", ""), ("Old walls", "")]));
    let around = scene.load_asset_mesh("plan.dxf").expect("a plan").aabb();
    assert!((around.max.x - around.min.x - 30.0).abs() < 1e-6, "both circles are there");
}

/// The names come from the file, so a file can have as many and as long ones as it wants.
#[test]
fn a_file_with_many_unknown_names_gives_a_short_message() {
    let many: String = (0..5_000).map(|i| format!("0\nODD{i}{}\n8\n0\n", "X".repeat(500))).collect();
    let file = String::from_utf8(layers("", &[("0", "")])).expect("text").replace("0\nCIRCLE", &format!("{many}0\nCIRCLE"));

    let message = left_out("dxf", file.as_bytes()).expect("a message");

    assert!(message.starts_with("DXF features not kept on import: ODD0X") && message.ends_with("and others"), "{message}");
    assert!(message.len() < 500, "{} letters", message.len());
}
