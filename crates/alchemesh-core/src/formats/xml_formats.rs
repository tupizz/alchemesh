//! Pure-Rust XML-based 3D format codecs:
//! - Collada (`.dae`) 1.4/1.5 import & export
//! - Additive Manufacturing Format (`.amf`) plain XML & ZIP-compressed import & export
//! - X3D (`.x3d`) XML import & export

use super::{
    ensure_outward_winding_if_closed, exact_position_key, fmt_coord, mat4_apply, mat4_det3,
    mat4_from_axis_angle, mat4_identity, mat4_mul, push_unique_name, representative_color,
    scale_parts, scan_xml_events, unit_from_meters, xml_escape, XmlEvent, MAX_IMPORT_BYTES, MAX_IMPORT_FACES,
    MAX_IMPORT_VERTS,
};
use crate::codecs::read_zip_entries;
use crate::curves::triangulate_face_with_holes;
use crate::import::{GlbImportWarnings, LeftOut};
use crate::math::Vec3;
use crate::mesh::{Material, PolyMesh};
use crate::units::Unit;
use smallvec::SmallVec;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

fn parse_f64_list(text: &str) -> Vec<f64> {
    text.split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .collect()
}

fn parse_isize_list(text: &str) -> Vec<isize> {
    text.split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<isize>().ok())
        .collect()
}

fn parse_usize_list(text: &str) -> Vec<usize> {
    text.split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<usize>().ok())
        .collect()
}

// ===========================================================================
// 1. Collada (.dae)
// ===========================================================================

/// Export a multi-part scene to Collada 1.4.1 (`.dae`) XML bytes.
pub fn write_scene_dae_bytes_with_unit(
    parts: &[(&str, &PolyMesh)],
    unit: Unit,
    yup: bool,
) -> Result<Vec<u8>, String> {
    let non_empty: Vec<(&str, &PolyMesh)> = parts
        .iter()
        .copied()
        .filter(|(_, m)| !m.verts.is_empty() && !m.faces.is_empty())
        .collect();
    if non_empty.is_empty() {
        return Err("cannot export empty scene to DAE".into());
    }
    let mut out = String::with_capacity(4096);
    let _ = writeln!(out, r#"<?xml version="1.0" encoding="UTF-8"?>"#);
    let _ = writeln!(
        out,
        r#"<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">"#
    );
    let _ = writeln!(out, "  <asset>");
    let _ = writeln!(
        out,
        "    <contributor><authoring_tool>alchemesh-core {}</authoring_tool></contributor>",
        env!("CARGO_PKG_VERSION")
    );
    let _ = writeln!(
        out,
        r#"    <unit name="{}" meter="{}"/>"#,
        unit.threemf_name(),
        unit.meters_per_unit()
    );
    let _ = writeln!(
        out,
        "    <up_axis>{}</up_axis>",
        if yup { "Y_UP" } else { "Z_UP" }
    );
    let _ = writeln!(out, "  </asset>");

    let _ = writeln!(out, "  <library_effects>");
    for (idx, &(_, mesh)) in non_empty.iter().enumerate() {
        let col = representative_color(mesh);
        let _ = writeln!(out, r#"    <effect id="eff_{idx}">"#);
        let _ = writeln!(
            out,
            "      <profile_COMMON><technique sid=\"common\"><lambert>"
        );
        let _ = writeln!(
            out,
            "        <diffuse><color>{:.5} {:.5} {:.5} {:.5}</color></diffuse>",
            col[0], col[1], col[2], col[3]
        );
        let _ = writeln!(out, "      </lambert></technique></profile_COMMON>");
        let _ = writeln!(out, "    </effect>");
    }
    let _ = writeln!(out, "  </library_effects>");

    let _ = writeln!(out, "  <library_materials>");
    for idx in 0..non_empty.len() {
        let _ = writeln!(
            out,
            r##"    <material id="mat_{idx}" name="mat_{idx}"><instance_effect url="#eff_{idx}"/></material>"##
        );
    }
    let _ = writeln!(out, "  </library_materials>");

    let _ = writeln!(out, "  <library_geometries>");
    for (idx, &(name, mesh)) in non_empty.iter().enumerate() {
        let mut tris: Vec<[usize; 3]> = Vec::new();
        for fi in 0..mesh.faces.len() {
            tris.extend(mesh.triangulate_face(fi));
        }
        let _ = writeln!(
            out,
            r#"    <geometry id="geo_{idx}" name="{}"><mesh>"#,
            xml_escape(name)
        );
        let _ = write!(
            out,
            r#"      <source id="pos_{idx}"><float_array id="pos_arr_{idx}" count="{}">"#,
            mesh.verts.len() * 3
        );
        for (vi, v) in mesh.verts.iter().enumerate() {
            if vi > 0 {
                out.push(' ');
            }
            let p = if yup { Vec3::new(v.x, v.z, -v.y) } else { *v };
            let _ = write!(
                out,
                "{} {} {}",
                fmt_coord(p.x),
                fmt_coord(p.y),
                fmt_coord(p.z)
            );
        }
        let _ = writeln!(out, "</float_array>");
        let _ = writeln!(
            out,
            r##"        <technique_common><accessor source="#pos_arr_{idx}" count="{}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>"##,
            mesh.verts.len()
        );
        let _ = writeln!(
            out,
            r##"      <vertices id="verts_{idx}"><input semantic="POSITION" source="#pos_{idx}"/></vertices>"##
        );
        let _ = write!(
            out,
            r##"      <triangles material="mat_{idx}" count="{}"><input semantic="VERTEX" source="#verts_{idx}" offset="0"/><p>"##,
            tris.len()
        );
        for (ti, [a, b, c]) in tris.iter().enumerate() {
            if ti > 0 {
                out.push(' ');
            }
            let _ = write!(out, "{a} {b} {c}");
        }
        let _ = writeln!(out, "</p></triangles>");
        let _ = writeln!(out, "    </mesh></geometry>");
    }
    let _ = writeln!(out, "  </library_geometries>");

    let _ = writeln!(out, "  <library_visual_scenes>");
    let _ = writeln!(out, r#"    <visual_scene id="Scene" name="Scene">"#);
    for (idx, &(name, _)) in non_empty.iter().enumerate() {
        let _ = writeln!(
            out,
            r##"      <node id="node_{idx}" name="{}"><instance_geometry url="#geo_{idx}"><bind_material><technique_common><instance_material symbol="mat_{idx}" target="#mat_{idx}"/></technique_common></bind_material></instance_geometry></node>"##,
            xml_escape(name)
        );
    }
    let _ = writeln!(out, "    </visual_scene>");
    let _ = writeln!(out, "  </library_visual_scenes>");
    let _ = writeln!(
        out,
        r##"  <scene><instance_visual_scene url="#Scene"/></scene>"##
    );
    let _ = writeln!(out, "</COLLADA>");
    Ok(out.into_bytes())
}

/// Export a single `PolyMesh` to Collada 1.4.1 (`.dae`) XML bytes.
pub fn write_dae_bytes_with_unit(
    mesh: &PolyMesh,
    unit: Unit,
    yup: bool,
) -> Result<Vec<u8>, String> {
    write_scene_dae_bytes_with_unit(&[("mesh", mesh)], unit, yup)
}

struct DaeGeometry {
    name: String,
    positions: Vec<Vec3>,
    faces: Vec<SmallVec<[usize; 4]>>,
    material_symbol: Option<String>,
}

const DAE_LEFT_OUT: &LeftOut = &[
    ("instance_camera", "cameras"),
    ("instance_light", "lights"),
    ("instance_controller", "skinned and morphed meshes"),
    ("instance_node", "library nodes"),
    ("skew", "skew and lookat transforms"),
    ("lookat", "skew and lookat transforms"),
    ("lines", "lines and points"),
    ("linestrips", "lines and points"),
    ("spline", "splines"),
    ("texture", "images"),
    ("animation", "animations"),
];

const AMF_LEFT_OUT: &LeftOut = &[
    ("constellation", "constellations"),
    ("texture", "images"),
    ("composite", "composite materials"),
];

/// Nodes of X3D and of VRML 2.0, which is its older form. The kind of a surface node of X3D that
/// VRML does not have is the same.
pub(super) const VRML_LEFT_OUT: &LeftOut = &[
    ("Viewpoint", "cameras"),
    ("OrthoViewpoint", "cameras"),
    ("DirectionalLight", "lights"),
    ("PointLight", "lights"),
    ("SpotLight", "lights"),
    ("Box", OTHER_SHAPES),
    ("Sphere", OTHER_SHAPES),
    ("Cylinder", OTHER_SHAPES),
    ("Cone", OTHER_SHAPES),
    ("ElevationGrid", OTHER_SHAPES),
    ("Extrusion", OTHER_SHAPES),
    ("Text", OTHER_SHAPES),
    ("TriangleSet", OTHER_SHAPES),
    ("TriangleFanSet", OTHER_SHAPES),
    ("TriangleStripSet", OTHER_SHAPES),
    ("IndexedTriangleFanSet", OTHER_SHAPES),
    ("IndexedTriangleStripSet", OTHER_SHAPES),
    ("QuadSet", OTHER_SHAPES),
    ("IndexedQuadSet", OTHER_SHAPES),
    ("IndexedLineSet", "lines and points"),
    ("LineSet", "lines and points"),
    ("PointSet", "lines and points"),
    ("Inline", "files named by Inline"),
    ("ImageTexture", "images"),
    ("PixelTexture", "images"),
    ("MovieTexture", "images"),
    ("Color", "vertex colors"),
    ("ColorRGBA", "vertex colors"),
    ("TextureCoordinate", "UV coordinates"),
    ("PositionInterpolator", "animations"),
    ("OrientationInterpolator", "animations"),
    ("CoordinateInterpolator", "animations"),
];
const OTHER_SHAPES: &str = "shapes other than face sets";
pub(super) const REPEATED_NODES: &str = "nodes repeated with USE";

/// The fields of a `Transform` node of X3D and VRML.
pub(super) struct VrmlTransform {
    translation: [f64; 3],
    center: [f64; 3],
    /// Axis and radians.
    rotation: [f64; 4],
    scale: [f64; 3],
    scale_orientation: [f64; 4],
}

impl Default for VrmlTransform {
    fn default() -> Self {
        Self {
            translation: [0.0; 3],
            center: [0.0; 3],
            rotation: [0.0, 0.0, 1.0, 0.0],
            scale: [1.0; 3],
            scale_orientation: [0.0, 0.0, 1.0, 0.0],
        }
    }
}

impl VrmlTransform {
    /// Set a field by its name. A list that is too short leaves it as it is.
    pub fn set(&mut self, field: &str, values: &[f64]) {
        let target: &mut [f64] = match field {
            "translation" => &mut self.translation,
            "center" => &mut self.center,
            "rotation" => &mut self.rotation,
            "scale" => &mut self.scale,
            "scaleOrientation" => &mut self.scale_orientation,
            _ => return,
        };
        if let Some(values) = values.get(..target.len()) {
            target.copy_from_slice(values);
        }
    }

    /// Turn and scale around the center, and then move: `T C R O S O' C'`, where `'` undoes.
    pub fn matrix(&self) -> [[f64; 4]; 4] {
        let shift = |[x, y, z]: [f64; 3]| [[1.0, 0.0, 0.0, x], [0.0, 1.0, 0.0, y], [0.0, 0.0, 1.0, z], [0.0, 0.0, 0.0, 1.0]];
        let turn = |[x, y, z, angle]: [f64; 4], sign: f64| mat4_from_axis_angle(Vec3::new(x, y, z), sign * angle);
        let [sx, sy, sz] = self.scale;
        let scale = [[sx, 0.0, 0.0, 0.0], [0.0, sy, 0.0, 0.0], [0.0, 0.0, sz, 0.0], [0.0, 0.0, 0.0, 1.0]];
        [
            shift(self.center),
            turn(self.rotation, 1.0),
            turn(self.scale_orientation, 1.0),
            scale,
            turn(self.scale_orientation, -1.0),
            shift(self.center.map(|c| -c)),
        ]
        .into_iter()
        .fold(shift(self.translation), mat4_mul)
    }
}

/// Sum, over the polygons with holes of a file, of the corners to the third power, which is how the
/// time to cut them into triangles grows. This is about two seconds, or one polygon of 3,684 corners.
const MAX_HOLE_WORK: u64 = 50_000_000_000;

/// The error for a name in a `.dae` that leads nowhere.
fn missing_id(user: &str, id: &str, kind: &str, missing: &str) -> String {
    format!("DAE {user} '{id}' uses the {kind} '{missing}', which is not in the file")
}

/// Import a Collada (`.dae`) file as `(declared_unit, is_yup, Vec<(part_name, PolyMesh)>)`.
///
/// Returned geometry is normalized to Alchemesh's Z-up convention in the file's declared unit.
pub fn read_dae_parts(bytes: &[u8]) -> Result<(Unit, bool, super::NamedParts), String> {
    read_dae(bytes, &mut GlbImportWarnings::default())
}

/// [`read_dae_parts`], which also says what it leaves out.
pub(super) fn read_dae(bytes: &[u8], left_out: &mut GlbImportWarnings) -> Result<(Unit, bool, super::NamedParts), String> {
    if bytes.len() > MAX_IMPORT_BYTES {
        return Err(format!("DAE exceeds max size ({MAX_IMPORT_BYTES} bytes)"));
    }
    let xml = std::str::from_utf8(bytes).map_err(|e| format!("DAE invalid UTF-8: {e}"))?;
    let events = scan_xml_events(xml)?;

    let mut unit = Unit::Meter;
    let mut scale = 1.0;
    let mut up_axis = "Y_UP".to_string(); // Collada spec default is Y_UP

    // Material / effect color maps (`effect_id -> rgba`, `material_id -> effect_id`)
    let mut effect_colors: HashMap<String, [f32; 4]> = HashMap::new();
    let mut material_to_effect: HashMap<String, String> = HashMap::new();
    let mut cur_effect_id: Option<String> = None;
    let mut in_diffuse = false;
    let mut cur_material_id: Option<String> = None;

    // Geometry parsing state
    let mut geometries: HashMap<String, DaeGeometry> = HashMap::new();
    let mut geom_order: Vec<String> = Vec::new();
    // Every geometry of the file, including one without faces, which makes no part.
    let mut geometry_ids: HashSet<String> = HashSet::new();
    let mut cur_geom_id: Option<String> = None;
    let mut cur_geom_name = String::new();
    let mut cur_geom_mat: Option<String> = None;
    // In file order: a geometry that does not say which source has its positions uses the first.
    // A source that is empty stays here, so naming it is not the same as naming a missing one.
    let mut sources: Vec<(String, Vec<f64>)> = Vec::new();
    let mut cur_source_id: Option<String> = None;
    let mut in_float_array = false;
    // The source that each `<vertices>` names for its positions.
    let mut vertices_to_source: HashMap<String, Option<String>> = HashMap::new();
    let mut cur_vertices_id: Option<String> = None;

    // Primitive state (`triangles`, `tristrips`, `trifans`, `polylist`, `polygons`)
    let mut in_prim: Option<&'static str> = None;
    let mut prim_vertex_offset: usize = 0;
    let mut prim_max_offset: usize = 0;
    let mut prim_vcounts: Vec<usize> = Vec::new();
    let mut prim_p_chunks: Vec<Vec<usize>> = Vec::new();
    // The outline and the holes of the current `<ph>`, and of all those in the primitive.
    let mut cur_ph: Option<Vec<Vec<usize>>> = None;
    let mut prim_ph: Vec<Vec<Vec<usize>>> = Vec::new();
    let mut cur_faces: Vec<SmallVec<[usize; 4]>> = Vec::new();
    // Outline first. They become triangles when the positions of the geometry are known.
    let mut cur_holed: Vec<Vec<Vec<usize>>> = Vec::new();
    let mut hole_work = 0u64;
    let mut cur_pos_source: Option<String> = None;

    // Scene node hierarchy
    struct DaeInstance {
        name: String,
        gid: String,
        xf: [[f64; 4]; 4],
        bound_mat: Option<String>,
    }
    let mut in_visual_scene = false;
    let mut node_stack: Vec<(String, [[f64; 4]; 4])> = Vec::new();
    let mut instances: Vec<DaeInstance> = Vec::new();

    // Text capture target
    let mut text_tag: Option<String> = None;
    let mut text_buf = String::new();
    let mut total_faces = 0usize;

    for ev in events {
        match ev {
            XmlEvent::Text(t) => {
                if text_tag.is_some() {
                    if !text_buf.is_empty() {
                        text_buf.push(' ');
                    }
                    text_buf.push_str(&t);
                }
            }
            XmlEvent::Tag(tag) => {
                let local = tag.local_name();
                if tag.is_end {
                    let captured = if text_tag.as_deref() == Some(local) {
                        text_tag = None;
                        Some(std::mem::take(&mut text_buf))
                    } else {
                        None
                    };
                    match local {
                        "up_axis" => {
                            if let Some(s) = captured {
                                up_axis = s.trim().to_ascii_uppercase();
                            }
                        }
                        "color" if in_diffuse => {
                            if let (Some(eid), Some(txt)) = (&cur_effect_id, captured) {
                                let vals = parse_f64_list(&txt);
                                if vals.len() >= 3 {
                                    let a = vals.get(3).copied().unwrap_or(1.0);
                                    effect_colors.insert(
                                        eid.clone(),
                                        [
                                            (vals[0] as f32).clamp(0.0, 1.0),
                                            (vals[1] as f32).clamp(0.0, 1.0),
                                            (vals[2] as f32).clamp(0.0, 1.0),
                                            (a as f32).clamp(0.0, 1.0),
                                        ],
                                    );
                                }
                            }
                        }
                        "diffuse" => in_diffuse = false,
                        "effect" => {
                            cur_effect_id = None;
                            in_diffuse = false;
                        }
                        "material" => cur_material_id = None,
                        "float_array" => {
                            if in_float_array {
                                in_float_array = false;
                                if let (Some(sid), Some(txt)) = (&cur_source_id, captured) {
                                    let vals = parse_f64_list(&txt);
                                    if vals.len() / 3 > MAX_IMPORT_VERTS {
                                        return Err(format!(
                                            "DAE exceeds max vertex budget ({MAX_IMPORT_VERTS})"
                                        ));
                                    }
                                    if let Some((_, values)) = sources.iter_mut().rfind(|(id, _)| id == sid) {
                                        *values = vals;
                                    }
                                }
                            }
                        }
                        "source" => cur_source_id = None,
                        "vertices" => cur_vertices_id = None,
                        "vcount" => {
                            if let Some(txt) = captured {
                                prim_vcounts = parse_usize_list(&txt);
                            }
                        }
                        "p" | "h" => {
                            if let Some(txt) = captured {
                                cur_ph.as_mut().unwrap_or(&mut prim_p_chunks).push(parse_usize_list(&txt));
                            }
                        }
                        "ph" => prim_ph.extend(cur_ph.take()),
                        "triangles" | "tristrips" | "trifans" | "polylist" | "polygons" => {
                            if let Some(kind) = in_prim.take() {
                                let stride = prim_max_offset + 1;
                                cur_holed.extend(prim_ph.drain(..).map(|loops| {
                                    let corners = |p: Vec<usize>| {
                                        p.chunks_exact(stride).map(|c| c[prim_vertex_offset]).collect::<Vec<_>>()
                                    };
                                    loops.into_iter().map(corners).collect()
                                }));
                                for p_vals in prim_p_chunks.drain(..) {
                                    if matches!(kind, "triangles" | "tristrips" | "trifans") {
                                        let corners: Vec<usize> =
                                            p_vals.chunks_exact(stride).map(|c| c[prim_vertex_offset]).collect();
                                        let count = match kind {
                                            "triangles" => corners.len() / 3,
                                            _ => corners.len().saturating_sub(2),
                                        };
                                        total_faces += count;
                                        if total_faces > MAX_IMPORT_FACES {
                                            return Err(format!("DAE exceeds max face budget ({MAX_IMPORT_FACES})"));
                                        }
                                        cur_faces.extend((0..count).map(|i| {
                                            let places = match kind {
                                                "triangles" => [3 * i, 3 * i + 1, 3 * i + 2],
                                                "trifans" => [0, i + 1, i + 2],
                                                // Every second triangle of a strip turns the other way.
                                                _ => [i + i % 2, i + 1 - i % 2, i + 2],
                                            };
                                            SmallVec::from_slice(&places.map(|place| corners[place]))
                                        }));
                                    } else if kind == "polylist" {
                                        let mut cursor = 0usize;
                                        for &vc in &prim_vcounts {
                                            let need = vc.saturating_mul(stride);
                                            if cursor + need > p_vals.len() {
                                                break;
                                            }
                                            if vc >= 3 {
                                                if total_faces >= MAX_IMPORT_FACES {
                                                    return Err(format!(
                                                        "DAE exceeds max face budget ({MAX_IMPORT_FACES})"
                                                    ));
                                                }
                                                let mut ring: SmallVec<[usize; 4]> =
                                                    SmallVec::new();
                                                for k in 0..vc {
                                                    ring.push(
                                                        p_vals[cursor
                                                            + k * stride
                                                            + prim_vertex_offset],
                                                    );
                                                }
                                                cur_faces.push(ring);
                                                total_faces += 1;
                                            }
                                            cursor += need;
                                        }
                                    } else {
                                        // `<polygons>` has one `<p>` per polygon.
                                        let vc = p_vals.len() / stride;
                                        if vc >= 3 {
                                            if total_faces >= MAX_IMPORT_FACES {
                                                return Err(format!(
                                                    "DAE exceeds max face budget ({MAX_IMPORT_FACES})"
                                                ));
                                            }
                                            let mut ring: SmallVec<[usize; 4]> = SmallVec::new();
                                            for k in 0..vc {
                                                ring.push(p_vals[k * stride + prim_vertex_offset]);
                                            }
                                            cur_faces.push(ring);
                                            total_faces += 1;
                                        }
                                    }
                                }
                                prim_vcounts.clear();
                            }
                        }
                        "geometry" => {
                            if let Some(gid) = cur_geom_id.take() {
                                let pos_floats = match cur_pos_source.as_deref() {
                                    Some(named) => {
                                        let found = sources.iter().rfind(|(id, _)| id == named);
                                        Some(found.ok_or_else(|| missing_id("geometry", &gid, "source", named))?)
                                    }
                                    None => sources.iter().find(|(_, floats)| !floats.is_empty()),
                                };
                                if let Some((_, floats)) = pos_floats {
                                    let positions: Vec<Vec3> = floats
                                        .chunks_exact(3)
                                        .map(|c| Vec3::new(c[0], c[1], c[2]))
                                        .collect();
                                    for loops in cur_holed.drain(..) {
                                        let Some((outline, holes)) = loops.split_first().filter(|(outline, _)| outline.len() >= 3) else {
                                            continue;
                                        };
                                        let corners: usize = loops.iter().map(Vec::len).sum();
                                        hole_work = hole_work.saturating_add((corners as u64).saturating_pow(3));
                                        if hole_work > MAX_HOLE_WORK {
                                            return Err(format!(
                                                "DAE geometry '{gid}' has polygons with holes of too many corners ({corners} in this one). Export it with triangles"
                                            ));
                                        }
                                        let triangles = triangulate_face_with_holes(&positions, outline, holes)
                                            .map_err(|e| format!("DAE geometry '{gid}' has a polygon with holes that cannot be read: {e}"))?;
                                        total_faces += triangles.len();
                                        if total_faces > MAX_IMPORT_FACES {
                                            return Err(format!("DAE exceeds max face budget ({MAX_IMPORT_FACES})"));
                                        }
                                        cur_faces.extend(triangles.iter().map(|t| SmallVec::from_slice(t)));
                                    }
                                    if !positions.is_empty() && !cur_faces.is_empty() {
                                        geometries.insert(
                                            gid.clone(),
                                            DaeGeometry {
                                                name: std::mem::take(&mut cur_geom_name),
                                                positions,
                                                faces: std::mem::take(&mut cur_faces),
                                                material_symbol: cur_geom_mat.take(),
                                            },
                                        );
                                        geom_order.push(gid);
                                    }
                                }
                            }
                            sources.clear();
                            vertices_to_source.clear();
                            cur_pos_source = None;
                            cur_faces.clear();
                            cur_holed.clear();
                        }
                        "matrix" => {
                            if let (Some((_, ref mut xf)), Some(txt)) =
                                (node_stack.last_mut(), captured)
                            {
                                let vals = parse_f64_list(&txt);
                                if vals.len() == 16 {
                                    let mat = [
                                        [vals[0], vals[1], vals[2], vals[3]],
                                        [vals[4], vals[5], vals[6], vals[7]],
                                        [vals[8], vals[9], vals[10], vals[11]],
                                        [vals[12], vals[13], vals[14], vals[15]],
                                    ];
                                    *xf = mat4_mul(*xf, mat);
                                }
                            }
                        }
                        "translate" => {
                            if let (Some((_, ref mut xf)), Some(txt)) =
                                (node_stack.last_mut(), captured)
                            {
                                let vals = parse_f64_list(&txt);
                                if vals.len() >= 3 {
                                    let mut tr = mat4_identity();
                                    tr[0][3] = vals[0];
                                    tr[1][3] = vals[1];
                                    tr[2][3] = vals[2];
                                    *xf = mat4_mul(*xf, tr);
                                }
                            }
                        }
                        "scale" => {
                            if let (Some((_, ref mut xf)), Some(txt)) =
                                (node_stack.last_mut(), captured)
                            {
                                let vals = parse_f64_list(&txt);
                                if vals.len() >= 3 {
                                    let mut sc = mat4_identity();
                                    sc[0][0] = vals[0];
                                    sc[1][1] = vals[1];
                                    sc[2][2] = vals[2];
                                    *xf = mat4_mul(*xf, sc);
                                }
                            }
                        }
                        "rotate" => {
                            if let (Some((_, ref mut xf)), Some(txt)) =
                                (node_stack.last_mut(), captured)
                            {
                                let vals = parse_f64_list(&txt);
                                if vals.len() >= 4 {
                                    let rot = mat4_from_axis_angle(
                                        Vec3::new(vals[0], vals[1], vals[2]),
                                        vals[3].to_radians(),
                                    );
                                    *xf = mat4_mul(*xf, rot);
                                }
                            }
                        }
                        "node" => {
                            if in_visual_scene {
                                node_stack.pop();
                            }
                        }
                        "visual_scene" => in_visual_scene = false,
                        _ => {}
                    }
                    continue;
                }

                // Start / self-closing tag
                left_out.seen(local, DAE_LEFT_OUT);
                match local {
                    "unit" => {
                        if let Some(m) = tag.attr("meter").and_then(|v| v.parse::<f64>().ok()) {
                            if m.is_finite() && m > 0.0 {
                                (unit, scale) = unit_from_meters(m);
                            }
                        }
                    }
                    "up_axis" if !tag.is_self_closing => {
                        text_tag = Some("up_axis".into());
                        text_buf.clear();
                    }
                    "effect" if !tag.is_self_closing => {
                        cur_effect_id = tag.attr("id").map(str::to_string);
                    }
                    "diffuse" if cur_effect_id.is_some() && !tag.is_self_closing => {
                        in_diffuse = true;
                    }
                    "color" if in_diffuse && !tag.is_self_closing => {
                        text_tag = Some("color".into());
                        text_buf.clear();
                    }
                    "material" if !tag.is_self_closing => {
                        cur_material_id = tag.attr("id").map(str::to_string);
                    }
                    "instance_effect" => {
                        if let (Some(mid), Some(url)) = (&cur_material_id, tag.attr("url")) {
                            material_to_effect
                                .insert(mid.clone(), url.trim_start_matches('#').to_string());
                        }
                    }
                    "geometry" => {
                        cur_geom_id = tag.attr("id").map(str::to_string);
                        geometry_ids.extend(cur_geom_id.clone());
                        cur_geom_name = tag
                            .attr("name")
                            .or_else(|| tag.attr("id"))
                            .unwrap_or("mesh")
                            .to_string();
                        cur_geom_mat = None;
                        sources.clear();
                        vertices_to_source.clear();
                        cur_faces.clear();
                        cur_pos_source = None;
                    }
                    "source" => {
                        cur_source_id = tag.attr("id").map(str::to_string);
                        sources.extend(cur_source_id.clone().map(|id| (id, Vec::new())));
                    }
                    "float_array" if !tag.is_self_closing => {
                        in_float_array = true;
                        text_tag = Some("float_array".into());
                        text_buf.clear();
                    }
                    "vertices" => {
                        let id = tag.attr("id").map(str::to_string);
                        vertices_to_source.extend(id.clone().map(|id| (id, None)));
                        cur_vertices_id = id.filter(|_| !tag.is_self_closing);
                    }
                    "input" => {
                        let sem = tag.attr("semantic").unwrap_or("");
                        let src = tag.attr("source").unwrap_or("").trim_start_matches('#');
                        if let Some(ref vid) = cur_vertices_id {
                            if sem.eq_ignore_ascii_case("POSITION") {
                                vertices_to_source.insert(vid.clone(), Some(src.to_string()));
                            }
                        } else if in_prim.is_some() {
                            let off = tag
                                .attr("offset")
                                .and_then(|v| v.parse::<usize>().ok())
                                .unwrap_or(0);
                            if off > prim_max_offset {
                                prim_max_offset = off;
                            }
                            left_out.seen(sem, &[("COLOR", "vertex colors"), ("TEXCOORD", "UV coordinates")]);
                            if sem.eq_ignore_ascii_case("VERTEX") {
                                prim_vertex_offset = off;
                                let vertices = vertices_to_source.get(src).ok_or_else(|| {
                                    missing_id("geometry", cur_geom_id.as_deref().unwrap_or(""), "vertices", src)
                                })?;
                                cur_pos_source = vertices.clone().or(cur_pos_source);
                            } else if sem.eq_ignore_ascii_case("POSITION") {
                                prim_vertex_offset = off;
                                cur_pos_source = Some(src.to_string());
                            }
                        }
                    }
                    "triangles" | "tristrips" | "trifans" | "polylist" | "polygons" if !tag.is_self_closing => {
                        in_prim = Some(match local {
                            "triangles" => "triangles",
                            "tristrips" => "tristrips",
                            "trifans" => "trifans",
                            "polylist" => "polylist",
                            _ => "polygons",
                        });
                        match (cur_geom_mat.as_deref(), tag.attr("material")) {
                            (None, material) => cur_geom_mat = material.map(str::to_string),
                            (Some(first), Some(other)) if first != other => {
                                left_out.record("all materials of a geometry but the first");
                            }
                            _ => {}
                        }
                        prim_vertex_offset = 0;
                        prim_max_offset = 0;
                        prim_vcounts.clear();
                        prim_p_chunks.clear();
                        prim_ph.clear();
                        cur_ph = None;
                    }
                    "vcount" if !tag.is_self_closing => {
                        text_tag = Some("vcount".into());
                        text_buf.clear();
                    }
                    "p" if !tag.is_self_closing => {
                        text_tag = Some("p".into());
                        text_buf.clear();
                    }
                    "ph" if !tag.is_self_closing => cur_ph = Some(Vec::new()),
                    "h" if cur_ph.is_some() && !tag.is_self_closing => {
                        text_tag = Some("h".into());
                        text_buf.clear();
                    }
                    "visual_scene" => in_visual_scene = true,
                    "node" if in_visual_scene && !tag.is_self_closing => {
                        let parent_xf = node_stack
                            .last()
                            .map(|(_, xf)| *xf)
                            .unwrap_or_else(mat4_identity);
                        let nname = tag
                            .attr("name")
                            .or_else(|| tag.attr("id"))
                            .unwrap_or("node")
                            .to_string();
                        node_stack.push((nname, parent_xf));
                    }
                    "matrix" | "translate" | "scale" | "rotate"
                        if in_visual_scene && !tag.is_self_closing =>
                    {
                        text_tag = Some(local.to_string());
                        text_buf.clear();
                    }
                    "instance_geometry" if in_visual_scene => {
                        if let Some(url) = tag.attr("url") {
                            let gid = url.trim_start_matches('#').to_string();
                            let (nname, xf) = node_stack
                                .last()
                                .cloned()
                                .unwrap_or_else(|| ("mesh".to_string(), mat4_identity()));
                            instances.push(DaeInstance {
                                name: nname,
                                gid,
                                xf,
                                bound_mat: None,
                            });
                        }
                    }
                    "instance_material" if in_visual_scene => {
                        if let (Some(last), Some(target)) =
                            (instances.last_mut(), tag.attr("target"))
                        {
                            if last.bound_mat.is_none() {
                                last.bound_mat = Some(target.trim_start_matches('#').to_string());
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    let is_yup = up_axis == "Y_UP";
    let is_xup = up_axis == "X_UP";
    let mut parts = Vec::new();
    let mut used = HashSet::new();

    let emit_list: Vec<DaeInstance> = if !instances.is_empty() {
        instances
    } else {
        geom_order
            .into_iter()
            .filter_map(|gid| {
                geometries.get(&gid).map(|g| DaeInstance {
                    name: g.name.clone(),
                    gid,
                    xf: mat4_identity(),
                    bound_mat: g.material_symbol.clone(),
                })
            })
            .collect()
    };

    for DaeInstance {
        name,
        gid,
        xf,
        bound_mat,
    } in emit_list
    {
        let Some(geo) = geometries.get(&gid) else {
            if geometry_ids.contains(&gid) {
                continue;
            }
            return Err(missing_id("node", &name, "geometry", &gid));
        };
        let flip = mat4_det3(&xf) < 0.0;
        let mut mesh = PolyMesh::new();
        let mat_key = bound_mat.as_deref().or(geo.material_symbol.as_deref());
        if let Some(mk) = mat_key {
            let rgba = material_to_effect
                .get(mk)
                .and_then(|eid| effect_colors.get(eid))
                .or_else(|| effect_colors.get(mk))
                .copied();
            if let Some(color) = rgba {
                mesh.materials.push(Material {
                    name: mk.to_string(),
                    color,
                    ..Default::default()
                });
            }
        }
        let mut weld: HashMap<(u64, u64, u64), usize> = HashMap::new();
        let imported_tag = [crate::mesh::Tag::from("imported")];
        for f in &geo.faces {
            let mut ring: SmallVec<[usize; 4]> = SmallVec::new();
            for &raw_vi in f {
                let Some(&p0) = geo.positions.get(raw_vi) else {
                    return Err("DAE face vertex index out of bounds".into());
                };
                let wp = mat4_apply(&xf, p0);
                let zp = if is_yup {
                    Vec3::new(wp.x, -wp.z, wp.y)
                } else if is_xup {
                    Vec3::new(-wp.z, wp.y, wp.x)
                } else {
                    wp
                };
                let vi = *weld
                    .entry(exact_position_key(zp))
                    .or_insert_with(|| mesh.add_vert(zp));
                if ring.last() != Some(&vi) {
                    ring.push(vi);
                }
            }
            if ring.len() >= 3 && ring.first() == ring.last() {
                ring.pop();
            }
            if flip {
                ring.reverse();
            }
            if ring.len() >= 3 {
                mesh.add_face_with_tags(ring, 0, None, &imported_tag);
            }
        }
        if !mesh.faces.is_empty() {
            ensure_outward_winding_if_closed(&mut mesh);
            let unique = push_unique_name(&name, &mut used);
            parts.push((unique, mesh));
        }
    }

    if parts.is_empty() {
        return Err("DAE contained no valid geometry".into());
    }
    scale_parts(&mut parts, scale);
    Ok((unit, is_yup, parts))
}

/// Import a Collada (`.dae`) file merged into a single `PolyMesh`.
pub fn read_dae_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    let (_, _, parts) = read_dae_parts(bytes)?;
    let mut iter = parts.into_iter();
    let (_, mut merged) = iter
        .next()
        .ok_or_else(|| "DAE contained no valid geometry".to_string())?;
    for (_, part) in iter {
        merged.append_mesh(&part);
    }
    Ok(merged)
}

// ===========================================================================
// 2. Additive Manufacturing Format (.amf)
// ===========================================================================

/// Export a multi-part scene to Additive Manufacturing Format (`.amf`) XML bytes.
pub fn write_scene_amf_bytes_with_unit(
    parts: &[(&str, &PolyMesh)],
    unit: Unit,
) -> Result<Vec<u8>, String> {
    let non_empty: Vec<(&str, &PolyMesh)> = parts
        .iter()
        .copied()
        .filter(|(_, m)| !m.verts.is_empty() && !m.faces.is_empty())
        .collect();
    if non_empty.is_empty() {
        return Err("cannot export empty scene to AMF".into());
    }
    let mut out = String::with_capacity(4096);
    let _ = writeln!(out, r#"<?xml version="1.0" encoding="UTF-8"?>"#);
    let _ = writeln!(out, r#"<amf unit="{}" version="1.1">"#, unit.threemf_name());
    let _ = writeln!(
        out,
        "  <metadata type=\"producer\">alchemesh-core {}</metadata>",
        env!("CARGO_PKG_VERSION")
    );
    for (idx, &(name, mesh)) in non_empty.iter().enumerate() {
        let col = representative_color(mesh);
        let _ = writeln!(out, r#"  <object id="{}">"#, idx + 1);
        let _ = writeln!(
            out,
            r#"    <metadata type="name">{}</metadata>"#,
            xml_escape(name)
        );
        let _ = writeln!(out, "    <mesh>");
        let _ = writeln!(out, "      <vertices>");
        for v in &mesh.verts {
            let _ = writeln!(
                out,
                "        <vertex><coordinates><x>{}</x><y>{}</y><z>{}</z></coordinates></vertex>",
                fmt_coord(v.x),
                fmt_coord(v.y),
                fmt_coord(v.z)
            );
        }
        let _ = writeln!(out, "      </vertices>");
        let _ = writeln!(out, "      <volume>");
        let _ = writeln!(
            out,
            "        <color><r>{:.5}</r><g>{:.5}</g><b>{:.5}</b><a>{:.5}</a></color>",
            col[0], col[1], col[2], col[3]
        );
        for fi in 0..mesh.faces.len() {
            for [a, b, c] in mesh.triangulate_face(fi) {
                let _ = writeln!(
                    out,
                    "        <triangle><v1>{a}</v1><v2>{b}</v2><v3>{c}</v3></triangle>"
                );
            }
        }
        let _ = writeln!(out, "      </volume>");
        let _ = writeln!(out, "    </mesh>");
        let _ = writeln!(out, "  </object>");
    }
    let _ = writeln!(out, "</amf>");
    Ok(out.into_bytes())
}

/// Export a single `PolyMesh` to `.amf` XML bytes.
pub fn write_amf_bytes_with_unit(mesh: &PolyMesh, unit: Unit) -> Result<Vec<u8>, String> {
    write_scene_amf_bytes_with_unit(&[("mesh", mesh)], unit)
}

fn parse_amf_unit(s: &str) -> Unit {
    match s.trim().to_ascii_lowercase().as_str() {
        "micron" | "micrometer" | "um" => Unit::Micrometer,
        "millimeter" | "mm" => Unit::Millimeter,
        "centimeter" | "cm" => Unit::Centimeter,
        "meter" | "m" => Unit::Meter,
        "inch" | "in" => Unit::Inch,
        "foot" | "ft" => Unit::Foot,
        _ => Unit::Millimeter,
    }
}

/// Import an `.amf` file (either plain XML or ZIP-compressed `.amf`) as `(Unit, Vec<(String, PolyMesh)>)`.
pub fn read_amf_parts(bytes: &[u8]) -> Result<(Unit, Vec<(String, PolyMesh)>), String> {
    read_amf(bytes, &mut GlbImportWarnings::default())
}

/// [`read_amf_parts`], which also says what it leaves out.
pub(super) fn read_amf(bytes: &[u8], left_out: &mut GlbImportWarnings) -> Result<(Unit, Vec<(String, PolyMesh)>), String> {
    if bytes.len() > MAX_IMPORT_BYTES {
        return Err(format!("AMF exceeds max size ({MAX_IMPORT_BYTES} bytes)"));
    }
    let owned_xml: Vec<u8>;
    let xml_bytes: &[u8] = if bytes.starts_with(b"PK\x03\x04") {
        let entries = read_zip_entries(bytes, MAX_IMPORT_BYTES.saturating_mul(2))?;
        let (_, data) = entries
            .into_iter()
            .find(|(n, _)| {
                let low = n.to_ascii_lowercase();
                low.ends_with(".amf") || low.ends_with(".xml")
            })
            .ok_or_else(|| "compressed AMF archive contains no XML payload".to_string())?;
        owned_xml = data;
        &owned_xml
    } else {
        bytes
    };
    let xml = std::str::from_utf8(xml_bytes).map_err(|e| format!("AMF invalid UTF-8: {e}"))?;
    let events = scan_xml_events(xml)?;

    let mut unit = Unit::Millimeter;
    let mut parts = Vec::new();
    let mut used = HashSet::new();

    let mut in_object = false;
    let mut obj_name = String::new();
    let mut raw_verts: Vec<Vec3> = Vec::new();
    let mut raw_tris: Vec<[usize; 3]> = Vec::new();
    let mut vol_color: Option<[f32; 4]> = None;
    let mut vol_mat_id: Option<String> = None;
    let mut amf_materials: HashMap<String, [f32; 4]> = HashMap::new();
    let mut cur_amf_mat_id: Option<String> = None;

    let mut cur_xyz = [0.0f64; 3];
    let mut cur_tri = [0usize; 3];
    let mut cur_rgba = [1.0f32; 4];
    let mut in_color = false;
    let mut in_corner = false;
    let mut in_meta_name = false;
    let mut text_tag: Option<&'static str> = None;
    let mut text_buf = String::new();
    let mut total_faces = 0usize;

    for ev in events {
        match ev {
            XmlEvent::Text(t) => {
                if text_tag.is_some() {
                    text_buf.push_str(&t);
                }
            }
            XmlEvent::Tag(tag) => {
                let local = tag.local_name();
                if tag.is_end {
                    let txt = if text_tag == Some(local) {
                        text_tag = None;
                        Some(std::mem::take(&mut text_buf))
                    } else {
                        None
                    };
                    in_corner &= !matches!(local, "vertex" | "triangle");
                    match local {
                        "metadata" if in_meta_name => {
                            in_meta_name = false;
                            if let Some(s) = txt {
                                let trimmed = s.trim();
                                if !trimmed.is_empty() {
                                    obj_name = trimmed.to_string();
                                }
                            }
                        }
                        "x" => {
                            if let Some(s) = txt {
                                cur_xyz[0] = s.trim().parse().map_err(|e| format!("AMF x: {e}"))?;
                            }
                        }
                        "y" => {
                            if let Some(s) = txt {
                                cur_xyz[1] = s.trim().parse().map_err(|e| format!("AMF y: {e}"))?;
                            }
                        }
                        "z" => {
                            if let Some(s) = txt {
                                cur_xyz[2] = s.trim().parse().map_err(|e| format!("AMF z: {e}"))?;
                            }
                        }
                        "vertex" => {
                            if raw_verts.len() >= MAX_IMPORT_VERTS {
                                return Err(format!(
                                    "AMF exceeds max vertex budget ({MAX_IMPORT_VERTS})"
                                ));
                            }
                            if !cur_xyz.iter().all(|v| v.is_finite()) {
                                return Err("AMF contains non-finite vertex coordinate".into());
                            }
                            raw_verts.push(Vec3::new(cur_xyz[0], cur_xyz[1], cur_xyz[2]));
                            cur_xyz = [0.0; 3];
                        }
                        "v1" => {
                            if let Some(s) = txt {
                                cur_tri[0] =
                                    s.trim().parse().map_err(|e| format!("AMF v1: {e}"))?;
                            }
                        }
                        "v2" => {
                            if let Some(s) = txt {
                                cur_tri[1] =
                                    s.trim().parse().map_err(|e| format!("AMF v2: {e}"))?;
                            }
                        }
                        "v3" => {
                            if let Some(s) = txt {
                                cur_tri[2] =
                                    s.trim().parse().map_err(|e| format!("AMF v3: {e}"))?;
                            }
                        }
                        "triangle" => {
                            if total_faces >= MAX_IMPORT_FACES {
                                return Err(format!(
                                    "AMF exceeds max face budget ({MAX_IMPORT_FACES})"
                                ));
                            }
                            raw_tris.push(cur_tri);
                            total_faces += 1;
                            cur_tri = [0; 3];
                        }
                        "r" if in_color => {
                            if let Some(Ok(v)) = txt.as_deref().map(|s| s.trim().parse::<f32>()) {
                                if v.is_finite() {
                                    cur_rgba[0] = v.clamp(0.0, 1.0);
                                }
                            }
                        }
                        "g" if in_color => {
                            if let Some(Ok(v)) = txt.as_deref().map(|s| s.trim().parse::<f32>()) {
                                if v.is_finite() {
                                    cur_rgba[1] = v.clamp(0.0, 1.0);
                                }
                            }
                        }
                        "b" if in_color => {
                            if let Some(Ok(v)) = txt.as_deref().map(|s| s.trim().parse::<f32>()) {
                                if v.is_finite() {
                                    cur_rgba[2] = v.clamp(0.0, 1.0);
                                }
                            }
                        }
                        "a" if in_color => {
                            if let Some(Ok(v)) = txt.as_deref().map(|s| s.trim().parse::<f32>()) {
                                if v.is_finite() {
                                    cur_rgba[3] = v.clamp(0.0, 1.0);
                                }
                            }
                        }
                        "color" => {
                            in_color = false;
                            if let Some(ref mid) = cur_amf_mat_id {
                                amf_materials.insert(mid.clone(), cur_rgba);
                            } else if in_object {
                                vol_color = Some(cur_rgba);
                            }
                        }
                        "material" => {
                            cur_amf_mat_id = None;
                        }
                        "object" if in_object => {
                            in_object = false;
                            let mut mesh = PolyMesh::new();
                            let resolved_color = vol_color.take().or_else(|| {
                                vol_mat_id
                                    .as_deref()
                                    .and_then(|id| amf_materials.get(id).copied())
                            });
                            vol_mat_id = None;
                            if let Some(rgba) = resolved_color {
                                mesh.materials.push(Material {
                                    name: if obj_name.is_empty() {
                                        "amf_mat".into()
                                    } else {
                                        obj_name.clone()
                                    },
                                    color: rgba,
                                    ..Default::default()
                                });
                            }
                            let mut weld: HashMap<(u64, u64, u64), usize> = HashMap::new();
                            let imported_tag = [crate::mesh::Tag::from("imported")];
                            for [i0, i1, i2] in raw_tris.drain(..) {
                                let (Some(&p0), Some(&p1), Some(&p2)) =
                                    (raw_verts.get(i0), raw_verts.get(i1), raw_verts.get(i2))
                                else {
                                    return Err("AMF triangle vertex index out of bounds".into());
                                };
                                let a = *weld
                                    .entry(exact_position_key(p0))
                                    .or_insert_with(|| mesh.add_vert(p0));
                                let b = *weld
                                    .entry(exact_position_key(p1))
                                    .or_insert_with(|| mesh.add_vert(p1));
                                let c = *weld
                                    .entry(exact_position_key(p2))
                                    .or_insert_with(|| mesh.add_vert(p2));
                                if a != b && b != c && c != a {
                                    mesh.add_face_with_tags(
                                        SmallVec::from_slice(&[a, b, c]),
                                        0,
                                        None,
                                        &imported_tag,
                                    );
                                }
                            }
                            raw_verts.clear();
                            if !mesh.faces.is_empty() {
                                ensure_outward_winding_if_closed(&mut mesh);
                                let unique = push_unique_name(&obj_name, &mut used);
                                parts.push((unique, mesh));
                            }
                            obj_name.clear();
                        }
                        _ => {}
                    }
                    continue;
                }

                left_out.seen(local, AMF_LEFT_OUT);
                if tag.is_self_closing {
                    if local == "amf" {
                        if let Some(u) = tag.attr("unit") {
                            unit = parse_amf_unit(u);
                        }
                    }
                    continue;
                }
                match local {
                    "amf" => {
                        if let Some(u) = tag.attr("unit") {
                            unit = parse_amf_unit(u);
                        }
                    }
                    "material" if !in_object => {
                        cur_amf_mat_id = tag.attr("id").map(str::to_string);
                    }
                    "object" => {
                        in_object = true;
                        obj_name = tag
                            .attr("id")
                            .map(|id| format!("object_{id}"))
                            .unwrap_or_else(|| "object".into());
                        raw_verts.clear();
                        raw_tris.clear();
                        vol_color = None;
                        vol_mat_id = None;
                    }
                    "volume" if in_object => match (vol_mat_id.as_deref(), tag.attr("materialid")) {
                        (None, material) => vol_mat_id = material.map(str::to_string),
                        (Some(first), Some(other)) if first != other => {
                            left_out.record("all materials of an object but the first");
                        }
                        _ => {}
                    },
                    "vertex" | "triangle" => in_corner = true,
                    "metadata" if in_object => {
                        if tag
                            .attr("type")
                            .is_some_and(|t| t.eq_ignore_ascii_case("name"))
                        {
                            in_meta_name = true;
                            text_tag = Some("metadata");
                            text_buf.clear();
                        }
                    }
                    "color" if in_object || cur_amf_mat_id.is_some() => {
                        in_color = true;
                        cur_rgba = [1.0; 4];
                        if in_corner {
                            left_out.record("vertex and triangle colors");
                        }
                    }
                    "x" => {
                        text_tag = Some("x");
                        text_buf.clear();
                    }
                    "y" => {
                        text_tag = Some("y");
                        text_buf.clear();
                    }
                    "z" => {
                        text_tag = Some("z");
                        text_buf.clear();
                    }
                    "v1" => {
                        text_tag = Some("v1");
                        text_buf.clear();
                    }
                    "v2" => {
                        text_tag = Some("v2");
                        text_buf.clear();
                    }
                    "v3" => {
                        text_tag = Some("v3");
                        text_buf.clear();
                    }
                    "r" if in_color => {
                        text_tag = Some("r");
                        text_buf.clear();
                    }
                    "g" if in_color => {
                        text_tag = Some("g");
                        text_buf.clear();
                    }
                    "b" if in_color => {
                        text_tag = Some("b");
                        text_buf.clear();
                    }
                    "a" if in_color => {
                        text_tag = Some("a");
                        text_buf.clear();
                    }
                    _ => {}
                }
            }
        }
    }

    if parts.is_empty() {
        return Err("AMF contained no valid triangle meshes".into());
    }
    Ok((unit, parts))
}

/// Import an `.amf` file merged into a single `PolyMesh`.
pub fn read_amf_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    let (_, parts) = read_amf_parts(bytes)?;
    let mut iter = parts.into_iter();
    let (_, mut merged) = iter
        .next()
        .ok_or_else(|| "AMF contained no valid triangle meshes".to_string())?;
    for (_, part) in iter {
        merged.append_mesh(&part);
    }
    Ok(merged)
}

// ===========================================================================
// 3. X3D (.x3d) XML
// ===========================================================================

/// Export a multi-part scene to X3D 3.3 (`.x3d`) XML bytes.
pub fn write_scene_x3d_bytes(parts: &[(&str, &PolyMesh)], yup: bool) -> Result<Vec<u8>, String> {
    let non_empty: Vec<(&str, &PolyMesh)> = parts
        .iter()
        .copied()
        .filter(|(_, m)| !m.verts.is_empty() && !m.faces.is_empty())
        .collect();
    if non_empty.is_empty() {
        return Err("cannot export empty scene to X3D".into());
    }
    let mut out = String::with_capacity(4096);
    let _ = writeln!(out, r#"<?xml version="1.0" encoding="UTF-8"?>"#);
    let _ = writeln!(
        out,
        r#"<X3D profile="Interchange" version="3.3" xmlns:xsd="http://www.w3.org/2001/XMLSchema-instance">"#
    );
    let _ = writeln!(
        out,
        r#"  <head><meta name="generator" content="alchemesh-core {}"/></head>"#,
        env!("CARGO_PKG_VERSION")
    );
    let _ = writeln!(out, "  <Scene>");

    for &(name, mesh) in &non_empty {
        let col = representative_color(mesh);
        let _ = writeln!(out, r#"    <Group DEF="{}">"#, xml_escape(name));
        let _ = writeln!(out, "      <Shape>");
        let _ = writeln!(
            out,
            r#"        <Appearance><Material diffuseColor="{:.5} {:.5} {:.5}" transparency="{:.5}"/></Appearance>"#,
            col[0],
            col[1],
            col[2],
            (1.0 - col[3]).clamp(0.0, 1.0)
        );
        let _ = write!(out, r#"        <IndexedFaceSet solid="true" coordIndex=""#);
        let mut first = true;
        for f in &mesh.faces {
            for &vi in &f.verts {
                if !first {
                    out.push(' ');
                }
                first = false;
                let _ = write!(out, "{vi}");
            }
            out.push_str(" -1");
        }
        let _ = writeln!(out, r#"">"#);
        let _ = write!(out, r#"          <Coordinate point=""#);
        for (vi, v) in mesh.verts.iter().enumerate() {
            if vi > 0 {
                out.push(' ');
            }
            let p = if yup { Vec3::new(v.x, v.z, -v.y) } else { *v };
            let _ = write!(
                out,
                "{} {} {}",
                fmt_coord(p.x),
                fmt_coord(p.y),
                fmt_coord(p.z)
            );
        }
        let _ = writeln!(out, r#""/>"#);
        let _ = writeln!(out, "        </IndexedFaceSet>");
        let _ = writeln!(out, "      </Shape>");
        let _ = writeln!(out, "    </Group>");
    }

    let _ = writeln!(out, "  </Scene>");
    let _ = writeln!(out, "</X3D>");
    Ok(out.into_bytes())
}

/// Export a single `PolyMesh` to X3D 3.3 (`.x3d`) XML bytes.
pub fn write_x3d_bytes(mesh: &PolyMesh, yup: bool) -> Result<Vec<u8>, String> {
    write_scene_x3d_bytes(&[("mesh", mesh)], yup)
}

/// Import an X3D (`.x3d`) XML file as named parts.
///
/// X3D uses Y-up by specification; `convert_yup` converts Y-up to Alchemesh's Z-up when `true`.
pub fn read_x3d_parts(bytes: &[u8], convert_yup: bool) -> Result<Vec<(String, PolyMesh)>, String> {
    read_x3d(bytes, convert_yup, &mut GlbImportWarnings::default())
}

/// [`read_x3d_parts`], which also says what it leaves out.
pub(super) fn read_x3d(bytes: &[u8], convert_yup: bool, left_out: &mut GlbImportWarnings) -> Result<Vec<(String, PolyMesh)>, String> {
    if bytes.len() > MAX_IMPORT_BYTES {
        return Err(format!("X3D exceeds max size ({MAX_IMPORT_BYTES} bytes)"));
    }
    let xml = std::str::from_utf8(bytes).map_err(|e| format!("X3D invalid UTF-8: {e}"))?;
    let events = scan_xml_events(xml)?;

    let mut xf_stack: Vec<[[f64; 4]; 4]> = vec![mat4_identity()];
    let mut name_stack: Vec<String> = Vec::new();
    let mut cur_color: Option<[f32; 4]> = None;
    let mut cur_coord_index: Option<Vec<isize>> = None;
    let mut cur_tri_index: Option<Vec<usize>> = None;
    let mut cur_points: Vec<Vec3> = Vec::new();
    let mut parts = Vec::new();
    let mut used = HashSet::new();
    let mut total_faces = 0usize;

    let flush_shape = |pts: &[Vec3],
                       coord_idx: Option<&[isize]>,
                       tri_idx: Option<&[usize]>,
                       xf: &[[f64; 4]; 4],
                       col: Option<[f32; 4]>,
                       name: &str,
                       total_faces: &mut usize,
                       used: &mut HashSet<String>,
                       parts: &mut Vec<(String, PolyMesh)>|
     -> Result<(), String> {
        if pts.is_empty() {
            return Ok(());
        }
        let mut faces: Vec<SmallVec<[usize; 4]>> = Vec::new();
        if let Some(cidx) = coord_idx {
            let mut ring: SmallVec<[usize; 4]> = SmallVec::new();
            for &idx in cidx {
                if idx < 0 {
                    if ring.len() >= 3 {
                        faces.push(std::mem::take(&mut ring));
                    } else {
                        ring.clear();
                    }
                } else {
                    ring.push(idx as usize);
                }
            }
            if ring.len() >= 3 {
                faces.push(ring);
            }
        } else if let Some(tidx) = tri_idx {
            for c in tidx.chunks_exact(3) {
                faces.push(SmallVec::from_slice(c));
            }
        }
        if faces.is_empty() {
            return Ok(());
        }
        let flip = mat4_det3(xf) < 0.0;
        let mut mesh = PolyMesh::new();
        if let Some(rgba) = col {
            mesh.materials.push(Material {
                name: if name.is_empty() {
                    "x3d_mat".into()
                } else {
                    name.to_string()
                },
                color: rgba,
                ..Default::default()
            });
        }
        let mut weld: HashMap<(u64, u64, u64), usize> = HashMap::new();
        let imported_tag = [crate::mesh::Tag::from("imported")];
        for f in faces {
            if *total_faces >= MAX_IMPORT_FACES {
                return Err(format!("X3D exceeds max face budget ({MAX_IMPORT_FACES})"));
            }
            let mut ring: SmallVec<[usize; 4]> = SmallVec::new();
            for raw_vi in f {
                let Some(&p0) = pts.get(raw_vi) else {
                    return Err("X3D coordinate index out of bounds".into());
                };
                let wp = mat4_apply(xf, p0);
                let zp = if convert_yup {
                    Vec3::new(wp.x, -wp.z, wp.y)
                } else {
                    wp
                };
                let vi = *weld
                    .entry(exact_position_key(zp))
                    .or_insert_with(|| mesh.add_vert(zp));
                if ring.last() != Some(&vi) {
                    ring.push(vi);
                }
            }
            if ring.len() >= 3 && ring.first() == ring.last() {
                ring.pop();
            }
            if flip {
                ring.reverse();
            }
            if ring.len() >= 3 {
                mesh.add_face_with_tags(ring, 0, None, &imported_tag);
                *total_faces += 1;
            }
        }
        if !mesh.faces.is_empty() {
            ensure_outward_winding_if_closed(&mut mesh);
            let unique = push_unique_name(name, used);
            parts.push((unique, mesh));
        }
        Ok(())
    };

    for ev in events {
        let XmlEvent::Tag(tag) = ev else { continue };
        let local = tag.local_name();
        if tag.is_end {
            match local {
                "Transform" => {
                    if xf_stack.len() > 1 {
                        xf_stack.pop();
                    }
                    name_stack.pop();
                }
                "Group" => {
                    name_stack.pop();
                }
                "IndexedFaceSet" | "IndexedTriangleSet" => {
                    let xf = *xf_stack.last().unwrap_or(&mat4_identity());
                    let name = name_stack
                        .iter()
                        .rev()
                        .find(|s| !s.is_empty())
                        .map(String::as_str)
                        .unwrap_or("shape");
                    flush_shape(
                        &cur_points,
                        cur_coord_index.as_deref(),
                        cur_tri_index.as_deref(),
                        &xf,
                        cur_color,
                        name,
                        &mut total_faces,
                        &mut used,
                        &mut parts,
                    )?;
                    cur_points.clear();
                    cur_coord_index = None;
                    cur_tri_index = None;
                }
                "Shape" => {
                    cur_color = None;
                    name_stack.pop();
                }
                _ => {}
            }
            continue;
        }

        left_out.seen(local, VRML_LEFT_OUT);
        if tag.attr("USE").is_some() {
            left_out.record(REPEATED_NODES);
        }
        match local {
            "Transform" if !tag.is_self_closing => {
                let mut placed = VrmlTransform::default();
                for field in ["translation", "center", "rotation", "scale", "scaleOrientation"] {
                    if let Some(values) = tag.attr(field) {
                        placed.set(field, &parse_f64_list(values));
                    }
                }
                let parent = *xf_stack.last().unwrap_or(&mat4_identity());
                xf_stack.push(mat4_mul(parent, placed.matrix()));
                name_stack.push(tag.attr("DEF").unwrap_or("").to_string());
            }
            "Group" if !tag.is_self_closing => {
                name_stack.push(tag.attr("DEF").unwrap_or("").to_string());
            }
            "Shape" if !tag.is_self_closing => {
                name_stack.push(tag.attr("DEF").unwrap_or("").to_string());
            }
            "Material" => {
                if let Some(dc) = tag.attr("diffuseColor") {
                    let c = parse_f64_list(dc);
                    if c.len() >= 3 {
                        let trans = tag
                            .attr("transparency")
                            .and_then(|t| t.parse::<f64>().ok())
                            .unwrap_or(0.0);
                        cur_color = Some([
                            (c[0] as f32).clamp(0.0, 1.0),
                            (c[1] as f32).clamp(0.0, 1.0),
                            (c[2] as f32).clamp(0.0, 1.0),
                            (1.0 - trans as f32).clamp(0.0, 1.0),
                        ]);
                    }
                }
            }
            "IndexedFaceSet" => {
                cur_points.clear();
                cur_tri_index = None;
                cur_coord_index = tag.attr("coordIndex").map(parse_isize_list);
            }
            "IndexedTriangleSet" => {
                cur_points.clear();
                cur_coord_index = None;
                cur_tri_index = tag.attr("index").map(parse_usize_list);
            }
            "Coordinate" => {
                if let Some(p) = tag.attr("point") {
                    let nums = parse_f64_list(p);
                    if nums.len() / 3 > MAX_IMPORT_VERTS {
                        return Err(format!(
                            "X3D exceeds max vertex budget ({MAX_IMPORT_VERTS})"
                        ));
                    }
                    cur_points = nums
                        .chunks_exact(3)
                        .map(|c| Vec3::new(c[0], c[1], c[2]))
                        .collect();
                }
            }
            _ => {}
        }
    }

    if parts.is_empty() {
        return Err("X3D contained no valid IndexedFaceSet/IndexedTriangleSet meshes".into());
    }
    Ok(parts)
}

/// Import an X3D (`.x3d`) XML file merged into a single `PolyMesh`.
pub fn read_x3d_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    let parts = read_x3d_parts(bytes, true)?;
    let mut iter = parts.into_iter();
    let (_, mut merged) = iter
        .next()
        .ok_or_else(|| "X3D contained no valid meshes".to_string())?;
    for (_, part) in iter {
        merged.append_mesh(&part);
    }
    Ok(merged)
}
