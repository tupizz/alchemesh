//! Pure-Rust OpenUSD ASCII (`.usda`) and Apple USDZ (`.usdz`) importer & exporter.

use super::{
    ensure_outward_winding_if_closed, fmt_coord, mat4_apply, mat4_det3,
    mat4_from_axis_angle, mat4_identity, mat4_mul, push_unique_name, representative_color,
    scale_parts, unit_from_meters,
};
use super::weld::VertexWeld;
use crate::limits::{check_file_size, limits, most_unpacked, most_verts, too_many_faces, too_many_verts};
use crate::codecs::{read_zip_entries, write_zip_aligned_stored};
use crate::import::{GlbImportWarnings, LeftOut};
use crate::math::Vec3;
use crate::mesh::{Material, PolyMesh};
use crate::units::Unit;
use smallvec::SmallVec;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

fn usd_ident(raw: &str, used: &mut HashSet<String>) -> String {
    let mut out = String::with_capacity(raw.len().max(4));
    for (i, ch) in raw.chars().enumerate() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            if i == 0 && ch.is_ascii_digit() {
                out.push('_');
            }
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        out.push_str("Mesh");
    }
    push_unique_name(&out, used)
}

/// The material that most faces wear. A part can keep a material that no face uses any more.
fn main_material(mesh: &PolyMesh) -> usize {
    if mesh.materials.len() < 2 {
        return 0;
    }
    let mut faces = vec![0usize; mesh.materials.len()];
    for face in &mesh.faces {
        if let Some(count) = faces.get_mut(usize::from(face.mat_id)) {
            *count += 1;
        }
    }
    faces.iter().enumerate().rev().max_by_key(|(_, count)| *count).map_or(0, |(i, _)| i)
}

/// Export a multi-part scene to OpenUSD ASCII (`.usda`) bytes.
///
/// `yup`: when `true`, converts Z-up vertices to Y-up `(x, z, -y)` and declares `upAxis = "Y"`.
pub fn write_scene_usda_bytes_with_unit(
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
        return Err("cannot export empty scene to USDA".into());
    }

    let up_axis = if yup { "Y" } else { "Z" };
    let mpu = unit.meters_per_unit();
    let mut out = String::with_capacity(2048);
    let _ = writeln!(out, "#usda 1.0");
    let _ = writeln!(out, "(");
    let _ = writeln!(out, "    defaultPrim = \"AlchemeshScene\"");
    let _ = writeln!(
        out,
        "    doc = \"Exported by alchemesh-core {}\"",
        env!("CARGO_PKG_VERSION")
    );
    let _ = writeln!(out, "    metersPerUnit = {mpu}");
    let _ = writeln!(out, "    upAxis = \"{up_axis}\"");
    let _ = writeln!(out, ")");
    let _ = writeln!(out);
    let _ = writeln!(out, "def Xform \"AlchemeshScene\"");
    let _ = writeln!(out, "{{");

    // Emit UsdPreviewSurface materials scope.
    let mut used_names = HashSet::new();
    let mut part_idents = Vec::with_capacity(non_empty.len());
    for &(name, _) in &non_empty {
        part_idents.push(usd_ident(name, &mut used_names));
    }

    let _ = writeln!(out, "    def Scope \"Materials\"");
    let _ = writeln!(out, "    {{");
    let materials: Vec<_> = non_empty.iter().map(|(_, mesh)| {
        let slot = main_material(mesh);
        let mut mat = mesh.materials.get(slot).cloned().unwrap_or_else(|| Material {
            color: representative_color(mesh),
            ..Default::default()
        });
        // Take a corner of a face that actually wears this material. If they differ the caller names the loss.
        if let Some(face) = mesh.faces.iter().find(|f| usize::from(f.mat_id) == slot).filter(|f| !f.colors.is_empty()) {
            mat.color = crate::export::corner_color(mesh, face, 0);
        }
        mat
    }).collect();
    for (idx, mat) in materials.iter().enumerate() {
        let r = crate::export::srgb_to_linear(mat.color[0]);
        let g = crate::export::srgb_to_linear(mat.color[1]);
        let b = crate::export::srgb_to_linear(mat.color[2]);
        let a = mat.display_opacity();
        let er = crate::export::srgb_to_linear(mat.emissive[0]);
        let eg = crate::export::srgb_to_linear(mat.emissive[1]);
        let eb = crate::export::srgb_to_linear(mat.emissive[2]);
        let mat_name = format!("Mat_{idx}");
        let _ = writeln!(out, "        def Material \"{mat_name}\"");
        let _ = writeln!(out, "        {{");
        let _ = writeln!(
            out,
            "            token outputs:surface.connect = </AlchemeshScene/Materials/{mat_name}/Shader.outputs:surface>"
        );
        let _ = writeln!(out, "            def Shader \"Shader\"");
        let _ = writeln!(out, "            {{");
        let _ = writeln!(
            out,
            "                uniform token info:id = \"UsdPreviewSurface\""
        );
        let _ = writeln!(
            out,
            "                color3f inputs:diffuseColor = ({r:.5}, {g:.5}, {b:.5})"
        );
        let _ = writeln!(
            out,
            "                color3f inputs:emissiveColor = ({er:.5}, {eg:.5}, {eb:.5})"
        );
        let _ = writeln!(
            out,
            "                float inputs:metallic = {:.5}",
            mat.metallic.clamp(0.0, 1.0)
        );
        let _ = writeln!(
            out,
            "                float inputs:roughness = {:.5}",
            mat.roughness.clamp(0.0, 1.0)
        );
        let _ = writeln!(out, "                float inputs:opacity = {a:.5}");
        let _ = writeln!(out, "                float inputs:ior = {:.5}", mat.ior);
        let _ = writeln!(out, "                token outputs:surface");
        let _ = writeln!(out, "            }}");
        let _ = writeln!(out, "        }}");
    }
    let _ = writeln!(out, "    }}");

    for (idx, (&(_, mesh), ident)) in non_empty.iter().zip(&part_idents).enumerate() {
        let col = materials[idx].color;
        let _ = writeln!(out, "    def Mesh \"{ident}\" (");
        let _ = writeln!(out, "        prepend apiSchemas = [\"MaterialBindingAPI\"]");
        let _ = writeln!(out, "    )");
        let _ = writeln!(out, "    {{");
        let _ = writeln!(out, "        uniform token subdivisionScheme = \"none\"");
        let _ = writeln!(
            out,
            "        rel material:binding = </AlchemeshScene/Materials/Mat_{idx}>"
        );
        let _ = writeln!(
            out,
            "        color3f[] primvars:displayColor = [({:.5}, {:.5}, {:.5})]",
            crate::export::srgb_to_linear(col[0]),
            crate::export::srgb_to_linear(col[1]),
            crate::export::srgb_to_linear(col[2])
        );

        let opacity = materials[idx].display_opacity();
        if opacity < 1.0 {
            let _ = writeln!(out, "        float[] primvars:displayOpacity = [{opacity:.5}]");
        }

        let _ = write!(out, "        int[] faceVertexCounts = [");
        for (fi, f) in mesh.faces.iter().enumerate() {
            if fi > 0 {
                out.push_str(", ");
            }
            let _ = write!(out, "{}", f.verts.len());
        }
        let _ = writeln!(out, "]");

        let _ = write!(out, "        int[] faceVertexIndices = [");
        let mut first = true;
        for f in &mesh.faces {
            for &vi in &f.verts {
                if !first {
                    out.push_str(", ");
                }
                first = false;
                let _ = write!(out, "{vi}");
            }
        }
        let _ = writeln!(out, "]");

        let _ = write!(out, "        point3f[] points = [");
        for (vi, v) in mesh.verts.iter().enumerate() {
            if vi > 0 {
                out.push_str(", ");
            }
            let p = if yup { Vec3::new(v.x, v.z, -v.y) } else { *v };
            let _ = write!(
                out,
                "({}, {}, {})",
                fmt_coord(p.x),
                fmt_coord(p.y),
                fmt_coord(p.z)
            );
        }
        let _ = writeln!(out, "]");
        let _ = writeln!(out, "    }}");
    }

    let _ = writeln!(out, "}}");
    Ok(out.into_bytes())
}

/// Export a single `PolyMesh` to OpenUSD ASCII (`.usda`) bytes.
pub fn write_usda_bytes_with_unit(
    mesh: &PolyMesh,
    unit: Unit,
    yup: bool,
) -> Result<Vec<u8>, String> {
    write_scene_usda_bytes_with_unit(&[("mesh", mesh)], unit, yup)
}

/// Export a multi-part scene to an uncompressed 64-byte-aligned Apple `.usdz` archive.
pub fn write_scene_usdz_bytes_with_unit(
    parts: &[(&str, &PolyMesh)],
    unit: Unit,
    yup: bool,
) -> Result<Vec<u8>, String> {
    let usda = write_scene_usda_bytes_with_unit(parts, unit, yup)?;
    Ok(write_zip_aligned_stored(&[("scene.usda", &usda)], 64))
}

/// Export a single `PolyMesh` to an uncompressed 64-byte-aligned Apple `.usdz` archive.
pub fn write_usdz_bytes_with_unit(
    mesh: &PolyMesh,
    unit: Unit,
    yup: bool,
) -> Result<Vec<u8>, String> {
    write_scene_usdz_bytes_with_unit(&[("mesh", mesh)], unit, yup)
}

// ---------------------------------------------------------------------------
// OpenUSD ASCII (.usda) & USDZ (.usdz) importer
// ---------------------------------------------------------------------------

/// Types of prim.
const USD_LEFT_OUT: &LeftOut = &[
    ("Camera", "cameras"),
    ("CylinderLight", "lights"),
    ("DiskLight", "lights"),
    ("DistantLight", "lights"),
    ("DomeLight", "lights"),
    ("RectLight", "lights"),
    ("SphereLight", "lights"),
    ("Capsule", OTHER_SHAPES),
    ("Cone", OTHER_SHAPES),
    ("Cube", OTHER_SHAPES),
    ("Cylinder", OTHER_SHAPES),
    ("NurbsPatch", OTHER_SHAPES),
    ("Plane", OTHER_SHAPES),
    ("Sphere", OTHER_SHAPES),
    ("BasisCurves", "lines and points"),
    ("NurbsCurves", "lines and points"),
    ("Points", "lines and points"),
    ("PointInstancer", "instances"),
    ("GeomSubset", "materials"),
    ("Skeleton", "skeletons and skin weights"),
    ("SkelAnimation", "animations"),
];
const OTHER_SHAPES: &str = "shapes other than Mesh";

/// How many prims, and how many variants, can be one inside another.
const MAX_USD_DEPTH: usize = 64;

fn strip_usda_comments(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut in_str = false;
    let mut escaped = false;
    let mut in_comment = false;
    for ch in src.chars() {
        if in_comment {
            if ch == '\n' {
                in_comment = false;
                out.push('\n');
            }
            continue;
        }
        if in_str {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        if ch == '"' {
            in_str = true;
            out.push(ch);
        } else if ch == '#' {
            in_comment = true;
        } else {
            out.push(ch);
        }
    }
    out
}

fn find_matching_delim(s: &str, open_idx: usize, open: u8, close: u8) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut depth = 0usize;
    let mut in_str = false;
    let mut escaped = false;
    let mut i = open_idx;
    while i < bytes.len() {
        let b = bytes[i];
        if in_str {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_str = false;
            }
        } else if b == b'"' {
            in_str = true;
        } else if b == open {
            depth += 1;
        } else if b == close {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

fn parse_numbers(s: &str) -> Vec<f64> {
    s.split(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')))
        .filter(|tok| !tok.is_empty())
        .filter_map(|tok| tok.parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .collect()
}

fn extract_bracket_attr<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    // Match `key = [...]` avoiding nested prim blocks by searching direct lines/segments.
    let mut search_from = 0usize;
    while let Some(rel) = body[search_from..].find(key) {
        let pos = search_from + rel;
        let before_ok = pos == 0
            || body.as_bytes()[pos - 1].is_ascii_whitespace()
            || matches!(body.as_bytes()[pos - 1], b':' | b';');
        let after = pos + key.len();
        if before_ok {
            let rest = &body[after..];
            let trimmed = rest.trim_start();
            if let Some(after_eq) = trimmed.strip_prefix('=') {
                let after_eq_trim = after_eq.trim_start();
                if after_eq_trim.starts_with('[') {
                    let lb = body.len() - after_eq_trim.len();
                    if let Some(rb) = find_matching_delim(body, lb, b'[', b']') {
                        return Some(&body[lb + 1..rb]);
                    }
                }
            }
        }
        search_from = after;
    }
    None
}

fn extract_paren_attr<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    let mut search_from = 0usize;
    while let Some(rel) = body[search_from..].find(key) {
        let pos = search_from + rel;
        let before_ok = pos == 0
            || body.as_bytes()[pos - 1].is_ascii_whitespace()
            || matches!(body.as_bytes()[pos - 1], b':' | b';');
        let after = pos + key.len();
        if before_ok {
            let rest = body[after..].trim_start();
            if let Some(after_eq) = rest.strip_prefix('=') {
                let val = after_eq.trim_start();
                if val.starts_with('(') {
                    let lp = body.len() - val.len();
                    if let Some(rp) = find_matching_delim(body, lp, b'(', b')') {
                        return Some(&body[lp + 1..rp]);
                    }
                }
            }
        }
        search_from = after;
    }
    None
}

fn extract_scalar_attr(body: &str, key: &str) -> Option<f64> {
    let mut search_from = 0usize;
    while let Some(rel) = body[search_from..].find(key) {
        let pos = search_from + rel;
        let before_ok = pos == 0
            || body.as_bytes()[pos - 1].is_ascii_whitespace()
            || matches!(body.as_bytes()[pos - 1], b':' | b';');
        let after = pos + key.len();
        if before_ok {
            let rest = body[after..].trim_start();
            if let Some(after_eq) = rest.strip_prefix('=') {
                let val_tok = after_eq
                    .trim_start()
                    .split(|c: char| c.is_ascii_whitespace() || matches!(c, ';' | ',' | ')'))
                    .next()
                    .unwrap_or("");
                if let Ok(v) = val_tok.parse::<f64>() {
                    if v.is_finite() {
                        return Some(v);
                    }
                }
            }
        }
        search_from = after;
    }
    None
}

fn eval_usd_xform_op(own_body: &str, op: &str) -> Option<[[f64; 4]; 4]> {
    if op == "xformOp:transform" || op.starts_with("xformOp:transform:") {
        let tx = extract_paren_attr(own_body, op)?;
        let nums = parse_numbers(tx);
        if nums.len() == 16 {
            let mut mat = [[0.0f64; 4]; 4];
            for r in 0..4 {
                for c in 0..4 {
                    mat[c][r] = nums[r * 4 + c];
                }
            }
            return Some(mat);
        }
    } else if op == "xformOp:translate" || op.starts_with("xformOp:translate:") {
        let t = extract_paren_attr(own_body, op)?;
        let nums = parse_numbers(t);
        if nums.len() >= 3 {
            let mut tr = mat4_identity();
            tr[0][3] = nums[0];
            tr[1][3] = nums[1];
            tr[2][3] = nums[2];
            return Some(tr);
        }
    } else if let Some(order) = op.strip_prefix("xformOp:rotate").and_then(|rest| rest.split(':').next()).filter(|axes| axes.len() == 3) {
        let nums = parse_numbers(extract_paren_attr(own_body, op)?);
        // The first letter of the name turns first.
        return order.chars().try_fold(mat4_identity(), |turned, axis| {
            let (axis, degrees) = match axis {
                'X' => (Vec3::X, nums.first()),
                'Y' => (Vec3::Y, nums.get(1)),
                'Z' => (Vec3::Z, nums.get(2)),
                _ => return None,
            };
            Some(mat4_mul(mat4_from_axis_angle(axis, degrees?.to_radians()), turned))
        });
    } else if op == "xformOp:orient" || op.starts_with("xformOp:orient:") {
        // A quaternion with its real part first.
        if let [w, x, y, z] = parse_numbers(extract_paren_attr(own_body, op)?)[..] {
            let axis = Vec3::new(x, y, z);
            return Some(mat4_from_axis_angle(axis, 2.0 * axis.len().atan2(w)));
        }
    } else if let Some(pivot) = op.strip_prefix("!invert!").filter(|op| op.starts_with("xformOp:translate")) {
        let mut back = eval_usd_xform_op(own_body, pivot)?;
        for row in &mut back[..3] {
            row[3] = -row[3];
        }
        return Some(back);
    } else if op == "xformOp:rotateX" || op.starts_with("xformOp:rotateX:") {
        let deg = extract_scalar_attr(own_body, op)?;
        return Some(mat4_from_axis_angle(Vec3::X, deg.to_radians()));
    } else if op == "xformOp:rotateY" || op.starts_with("xformOp:rotateY:") {
        let deg = extract_scalar_attr(own_body, op)?;
        return Some(mat4_from_axis_angle(Vec3::Y, deg.to_radians()));
    } else if op == "xformOp:rotateZ" || op.starts_with("xformOp:rotateZ:") {
        let deg = extract_scalar_attr(own_body, op)?;
        return Some(mat4_from_axis_angle(Vec3::Z, deg.to_radians()));
    } else if op == "xformOp:scale" || op.starts_with("xformOp:scale:") {
        let s = extract_paren_attr(own_body, op)?;
        let nums = parse_numbers(s);
        if nums.len() >= 3 {
            let mut sc = mat4_identity();
            sc[0][0] = nums[0];
            sc[1][1] = nums[1];
            sc[2][2] = nums[2];
            return Some(sc);
        }
    }
    None
}

fn parse_prim_local_xform(own_body: &str, left_out: &mut GlbImportWarnings) -> [[f64; 4]; 4] {
    if let Some(order_str) = extract_bracket_attr(own_body, "xformOpOrder") {
        let mut m = mat4_identity();
        let mut cursor = order_str;
        while let Some(q1) = cursor.find('"') {
            let rest = &cursor[q1 + 1..];
            let Some(q2) = rest.find('"') else { break };
            let op = rest[..q2].trim();
            match eval_usd_xform_op(own_body, op) {
                Some(op_mat) => m = mat4_mul(m, op_mat),
                None => left_out.record("some transforms"),
            }
            cursor = &rest[q2 + 1..];
        }
        return m;
    }

    if let Some(mat) = eval_usd_xform_op(own_body, "xformOp:transform") {
        return mat;
    }
    let mut m = mat4_identity();
    for op in [
        "xformOp:translate",
        "xformOp:rotateXYZ",
        "xformOp:rotateZ",
        "xformOp:rotateY",
        "xformOp:rotateX",
        "xformOp:scale",
    ] {
        if let Some(op_mat) = eval_usd_xform_op(own_body, op) {
            m = mat4_mul(m, op_mat);
        }
    }
    m
}

/// A prim, or a variant, which has the same shape: `def Mesh "name" (metadata) { body }`.
struct UsdPrim<'a> {
    /// `def`, `over`, or nothing for a variant.
    specifier: &'a str,
    /// The type of the prim, such as `Mesh`.
    kind: &'a str,
    name: &'a str,
    /// Each place that speaks about the prim, the strongest first.
    metadata: Vec<&'a str>,
    bodies: Vec<&'a str>,
}

/// The prim at the start of `text`, and what comes after it.
fn parse_usd_prim(text: &str) -> Option<(UsdPrim<'_>, &str)> {
    let (header, rest) = text.split_once('"')?;
    let (name, rest) = rest.split_once('"')?;
    let mut words = header.split_whitespace();
    let (specifier, kind) = (words.next().unwrap_or(""), words.next().unwrap_or(""));
    // The metadata can hold dictionaries, and their braces are not the ones of the body.
    let (metadata, rest) = match rest.trim_start() {
        rest if rest.starts_with('(') => {
            let close = find_matching_delim(rest, 0, b'(', b')')?;
            (vec![&rest[1..close]], &rest[close + 1..])
        }
        rest => (Vec::new(), rest),
    };
    let open = rest.find('{')?;
    let close = find_matching_delim(rest, open, b'{', b'}')?;
    let bodies = vec![&rest[open + 1..close]];
    Some((UsdPrim { specifier, kind, name, metadata, bodies }, &rest[close + 1..]))
}

/// The set and the variant of each selection in `variants = { string set = "variant" }`.
fn variant_selections<'a>(metadata: &[&'a str]) -> Vec<(&'a str, &'a str)> {
    let mut selections = Vec::new();
    let after_key = metadata.iter().flat_map(|text| text.match_indices("variants").map(|(at, key)| &text[at + key.len()..]));
    for text in after_key {
        let value = text.trim_start().strip_prefix('=').map(str::trim_start);
        let Some(value) = value.filter(|value| value.starts_with('{')) else {
            continue;
        };
        let end = find_matching_delim(value, 0, b'{', b'}').unwrap_or(value.len());
        let pieces: Vec<&str> = value[1..end].split('"').collect();
        selections.extend(pieces.chunks_exact(2).filter_map(|pair| {
            let set = pair[0].trim_end().strip_suffix('=')?.split_whitespace().next_back()?;
            Some((set, pair[1]))
        }));
    }
    selections
}

/// The statements of a prim and the prims inside it, the strongest first.
#[derive(Default)]
struct UsdContent<'a> {
    own_text: String,
    children: Vec<UsdPrim<'a>>,
    /// Where the last child with each name is.
    child_at: HashMap<&'a str, usize>,
}

impl<'a> UsdContent<'a> {
    /// The content of a prim, with the variants that it selects.
    fn of(prim: &UsdPrim<'a>, left_out: &mut GlbImportWarnings) -> Result<Self, String> {
        let mut content = Self::default();
        content.add(prim, &[], 0, left_out)?;
        Ok(content)
    }

    /// Add what a prim or a variant holds. `selections` are stronger than its own ones.
    fn add(
        &mut self,
        prim: &UsdPrim<'a>,
        selections: &[(&'a str, &'a str)],
        depth: usize,
        left_out: &mut GlbImportWarnings,
    ) -> Result<(), String> {
        if depth > MAX_USD_DEPTH {
            return Err("USDA variants exceed max nesting depth".into());
        }
        let selections = [selections, &variant_selections(&prim.metadata)].concat();
        for body in &prim.bodies {
            for set in self.add_statements(body) {
                let selected = selections.iter().find(|(name, _)| *name == set.name);
                match selected.and_then(|(_, variant)| find_variant(&set, variant)) {
                    Some(variant) => self.add(&variant, &selections, depth + 1, left_out)?,
                    None => left_out.record("variants without a selection"),
                }
            }
        }
        Ok(())
    }

    /// Add the statements and the prims of `body`, and give its variant sets.
    fn add_statements(&mut self, body: &'a str) -> Vec<UsdPrim<'a>> {
        let mut variant_sets = Vec::new();
        // The statements read so far that are not in `own_text` yet start at `from`.
        let (mut from, mut at) = (0, 0);
        let mut starts_word = true;
        while let Some(&byte) = body.as_bytes().get(at) {
            let rest = &body.as_bytes()[at..];
            if starts_word && ["def ", "over ", "variantSet "].iter().any(|word| rest.starts_with(word.as_bytes())) {
                if let Some((prim, after)) = parse_usd_prim(&body[at..]) {
                    if prim.specifier == "variantSet" {
                        variant_sets.push(prim);
                    } else {
                        self.add_prim(prim);
                    }
                    self.own_text.push_str(&body[from..at]);
                    at = body.len() - after.len();
                    from = at;
                    starts_word = false;
                    continue;
                }
            }
            starts_word = byte.is_ascii_whitespace() || byte == b';';
            at += 1;
        }
        self.own_text.push_str(&body[from..]);
        self.own_text.push('\n');
        variant_sets
    }

    /// Add a prim, or what an `over` says about a prim that is already there.
    fn add_prim(&mut self, new: UsdPrim<'a>) {
        let there = self.child_at.get(new.name).and_then(|at| self.children.get_mut(*at));
        let Some(prim) = there.filter(|prim| prim.specifier == "over" || new.specifier == "over") else {
            self.child_at.insert(new.name, self.children.len());
            self.children.push(new);
            return;
        };
        if prim.specifier == "over" {
            prim.specifier = new.specifier;
        }
        if prim.kind.is_empty() {
            prim.kind = new.kind;
        }
        prim.metadata.extend(new.metadata);
        prim.bodies.extend(new.bodies);
    }
}

fn find_variant<'a>(set: &UsdPrim<'a>, name: &str) -> Option<UsdPrim<'a>> {
    set.bodies.iter().find_map(|body| {
        let mut variants = std::iter::successors(parse_usd_prim(body), |(_, rest)| parse_usd_prim(rest));
        variants.find(|(variant, _)| variant.name == name).map(|(variant, _)| variant)
    })
}

struct UsdParseCtx<'a> {
    is_yup: bool,
    left_out: &'a mut GlbImportWarnings,
    parts: Vec<(String, PolyMesh)>,
    used_names: HashSet<String>,
    total_faces: usize,
}

/// Read the prims inside a prim that is not a `Mesh`.
fn parse_usda_group(
    group: &UsdPrim,
    parent_xf: [[f64; 4]; 4],
    depth: usize,
    ctx: &mut UsdParseCtx<'_>,
) -> Result<(), String> {
    let content = UsdContent::of(group, ctx.left_out)?;
    let local_xf = parse_prim_local_xform(&content.own_text, ctx.left_out);
    parse_usda_prims(&content.children, mat4_mul(parent_xf, local_xf), depth, ctx)
}

fn parse_usda_prims(
    prims: &[UsdPrim],
    world_xf: [[f64; 4]; 4],
    depth: usize,
    ctx: &mut UsdParseCtx<'_>,
) -> Result<(), String> {
    if depth > MAX_USD_DEPTH {
        return Err("USDA prim hierarchy exceeds max nesting depth".into());
    }
    for prim in prims {
        let (kind, name) = (prim.kind, prim.name);
        ctx.left_out.seen(kind, USD_LEFT_OUT);
        if kind == "Mesh" {
            let UsdContent { own_text: mesh_own, children, .. } = UsdContent::of(prim, ctx.left_out)?;
            let child_xf = mat4_mul(world_xf, parse_prim_local_xform(&mesh_own, ctx.left_out));
            let pts_str = extract_bracket_attr(&mesh_own, "points");
            let counts_str = extract_bracket_attr(&mesh_own, "faceVertexCounts");
            let indices_str = extract_bracket_attr(&mesh_own, "faceVertexIndices");
            if let (Some(ps), Some(cs), Some(is)) = (pts_str, counts_str, indices_str) {
                let pnums = parse_numbers(ps);
                let cnums = parse_numbers(cs);
                let inums = parse_numbers(is);
                if pnums.len() / 3 > most_verts() {
                    return Err(too_many_verts("USDA"));
                }
                let flip = mat4_det3(&child_xf) < 0.0;
                let mut raw_pts = Vec::with_capacity(pnums.len() / 3);
                for chunk in pnums.chunks_exact(3) {
                    let wp = mat4_apply(&child_xf, Vec3::new(chunk[0], chunk[1], chunk[2]));
                    let zp = if ctx.is_yup {
                        Vec3::new(wp.x, -wp.z, wp.y)
                    } else {
                        wp
                    };
                    raw_pts.push(zp);
                }

                let mut mesh = PolyMesh::new();
                if mesh_own.contains("primvars:st") {
                    ctx.left_out.record("UV coordinates");
                }
                let display_color = extract_bracket_attr(&mesh_own, "primvars:displayColor");
                if display_color.is_none() && mesh_own.contains("material:binding") {
                    ctx.left_out.record("materials");
                }
                if let Some(dcol) = display_color {
                    let cvals = parse_numbers(dcol);
                    if cvals.len() > 3 {
                        ctx.left_out.record("vertex colors");
                    }
                    if cvals.len() >= 3 {
                        let alpha = extract_bracket_attr(&mesh_own, "primvars:displayOpacity")
                            .and_then(|s| parse_numbers(s).first().copied())
                            .map(|v| (v as f32).clamp(0.0, 1.0))
                            .unwrap_or(1.0);
                        mesh.materials.push(Material {
                            name: if name.is_empty() {
                                "usd_mat".to_string()
                            } else {
                                name.to_string()
                            },
                            color: crate::export::linear_rgba_to_srgb([
                                cvals[0] as f32,
                                cvals[1] as f32,
                                cvals[2] as f32,
                                alpha,
                            ]),
                            ..Default::default()
                        });
                    }
                }
                let mut weld = VertexWeld::default();
                let imported_tag = [crate::mesh::Tag::from("imported")];
                let mut cursor = 0usize;
                for &cf in &cnums {
                    if cf < 3.0 {
                        cursor = cursor.saturating_add(cf.max(0.0) as usize);
                        continue;
                    }
                    let cnt = cf as usize;
                    if cursor + cnt > inums.len() {
                        return Err("USDA faceVertexIndices truncated".into());
                    }
                    if ctx.total_faces >= limits().faces {
                        return Err(too_many_faces("USDA"));
                    }
                    let mut ring: SmallVec<[usize; 4]> = SmallVec::new();
                    for &idx_f in &inums[cursor..cursor + cnt] {
                        if idx_f < 0.0 {
                            return Err("USDA negative face vertex index".into());
                        }
                        let raw_vi = idx_f as usize;
                        let Some(&p) = raw_pts.get(raw_vi) else {
                            return Err("USDA face vertex index out of bounds".into());
                        };
                        let vi = weld.vertex(&mut mesh, p);
                        if ring.last() != Some(&vi) {
                            ring.push(vi);
                        }
                    }
                    cursor += cnt;
                    if ring.len() >= 3 && ring.first() == ring.last() {
                        ring.pop();
                    }
                    if flip {
                        ring.reverse();
                    }
                    if ring.len() >= 3 {
                        mesh.add_face_with_tags(ring, 0, None, &imported_tag);
                        ctx.total_faces += 1;
                    }
                }
                if !mesh.faces.is_empty() {
                    ensure_outward_winding_if_closed(&mut mesh);
                    let unique = push_unique_name(name, &mut ctx.used_names);
                    ctx.parts.push((unique, mesh));
                }
            }
            // Recurse into any nested child prims, inheriting this Mesh's transform without re-applying it.
            parse_usda_prims(&children, child_xf, depth + 1, ctx)?;
        } else if !matches!(kind, "Material" | "Shader") {
            parse_usda_group(prim, world_xf, depth + 1, ctx)?;
        }
    }
    Ok(())
}

/// Import an OpenUSD ASCII (`.usda`) file as `(declared_unit, is_yup, Vec<(part_name, PolyMesh)>)`.
///
/// Returned geometry is normalized to Alchemesh's Z-up convention in the file's declared unit.
pub fn read_usda_parts(bytes: &[u8]) -> Result<(Unit, bool, super::NamedParts), String> {
    read_usda(bytes, &mut GlbImportWarnings::default())
}

/// [`read_usda_parts`], which also says what it leaves out.
pub(super) fn read_usda(bytes: &[u8], left_out: &mut GlbImportWarnings) -> Result<(Unit, bool, super::NamedParts), String> {
    check_file_size("USDA", bytes)?;
    let raw = std::str::from_utf8(bytes).map_err(|e| format!("USDA invalid UTF-8: {e}"))?;
    let trimmed = raw.trim_start_matches('\u{FEFF}').trim_start();
    if !trimmed.starts_with("#usda") {
        return Err("USDA file must start with '#usda'".into());
    }
    let clean = strip_usda_comments(trimmed);

    // Parse layer metadata header `(...)` before first `def` if present.
    let mut unit = Unit::Centimeter; // OpenUSD default metersPerUnit = 0.01 (cm)
    let mut scale = 1.0;
    let mut is_yup = true; // OpenUSD default upAxis = "Y"
    let first_def = clean.find("def ").unwrap_or(clean.len());
    if let Some(lp) = clean[..first_def].find('(') {
        if let Some(rp) = find_matching_delim(&clean, lp, b'(', b')') {
            let meta = &clean[lp + 1..rp];
            if let Some(pos) = meta.find("metersPerUnit") {
                if let Some(eq) = meta[pos..].find('=') {
                    let nums = parse_numbers(&meta[pos + eq + 1..]);
                    if let Some(&mpu) = nums.first() {
                        if mpu > 0.0 {
                            (unit, scale) = unit_from_meters(mpu);
                        }
                    }
                }
            }
            if let Some(pos) = meta.find("upAxis") {
                if let Some(q1) = meta[pos..].find('"') {
                    let rest = &meta[pos + q1 + 1..];
                    if let Some(q2) = rest.find('"') {
                        is_yup = !rest[..q2].eq_ignore_ascii_case("Z");
                    }
                }
            }
        }
    }

    for composed in ["references", "payload", "subLayers"] {
        let named = |(at, _): (usize, &str)| clean[at + composed.len()..].trim_start().starts_with('=');
        if clean.match_indices(composed).any(named) {
            left_out.record("referenced files");
        }
    }
    let mut ctx = UsdParseCtx {
        is_yup,
        left_out,
        parts: Vec::new(),
        used_names: HashSet::new(),
        total_faces: 0,
    };
    let layer = UsdPrim { specifier: "", kind: "", name: "", metadata: Vec::new(), bodies: vec![&clean] };
    parse_usda_group(&layer, mat4_identity(), 0, &mut ctx)?;
    if ctx.parts.is_empty() {
        let why = ctx.left_out.message().map(|message| format!(" ({message})")).unwrap_or_default();
        return Err(format!("USDA contained no valid Mesh prims{why}"));
    }
    scale_parts(&mut ctx.parts, scale);
    Ok((unit, is_yup, ctx.parts))
}

/// Import an OpenUSD ASCII (`.usda`) file merged into a single `PolyMesh`.
pub fn read_usda_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    let (_, _, parts) = read_usda_parts(bytes)?;
    let mut iter = parts.into_iter();
    let (_, mut merged) = iter
        .next()
        .ok_or_else(|| "USDA contained no valid Mesh prims".to_string())?;
    for (_, part) in iter {
        merged.append_mesh(&part);
    }
    Ok(merged)
}

/// Import an Apple `.usdz` archive containing a `.usda` layer.
pub fn read_usdz_parts(bytes: &[u8]) -> Result<(Unit, bool, super::NamedParts), String> {
    read_usdz(bytes, &mut GlbImportWarnings::default())
}

/// [`read_usdz_parts`], which also says what it leaves out.
pub(super) fn read_usdz(bytes: &[u8], left_out: &mut GlbImportWarnings) -> Result<(Unit, bool, super::NamedParts), String> {
    check_file_size("USDZ", bytes)?;
    let entries = read_zip_entries(bytes, most_unpacked())?;
    if let Some((_, data)) = entries
        .iter()
        .find(|(n, _)| n.to_ascii_lowercase().ends_with(".usda"))
    {
        return read_usda(data, left_out);
    }
    if entries.iter().any(|(n, _)| {
        n.to_ascii_lowercase().ends_with(".usdc") || n.to_ascii_lowercase().ends_with(".usd")
    }) {
        return Err(
            "USDZ contains a binary Crate (.usdc) layer; convert it to ASCII first with `usdcat in.usdz -o out.usda`"
                .into(),
        );
    }
    Err("USDZ archive does not contain a .usda layer".into())
}

/// Import an Apple `.usdz` archive merged into a single `PolyMesh`.
pub fn read_usdz_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    let (_, _, parts) = read_usdz_parts(bytes)?;
    let mut iter = parts.into_iter();
    let (_, mut merged) = iter
        .next()
        .ok_or_else(|| "USDZ contained no valid Mesh prims".to_string())?;
    for (_, part) in iter {
        merged.append_mesh(&part);
    }
    Ok(merged)
}
