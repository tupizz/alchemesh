//! Geomview OFF (`.off`): `OFF`, `COFF`, `NOFF`, `CNOFF`, `STOFF` and `4OFF` in, `OFF` and `COFF` out.

use super::table::{write_merged, FormatPlugin, Loaded, NOTHING};
use super::{
    collect_export_vertex_colors, ensure_outward_winding_if_closed, fmt_coord,
    MAX_IMPORT_BYTES, MAX_IMPORT_FACES, MAX_IMPORT_VERTS,
};
use super::weld::VertexWeld;
use super::words::words;
use crate::import::GlbImportWarnings;
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use smallvec::SmallVec;
use std::io::Write;

pub(super) const PLUGIN: FormatPlugin = FormatPlugin {
    names: &["off"],
    read: Some(|input| {
        let mut left_out = GlbImportWarnings::of("OFF");
        let mesh = read_off(input.bytes, &mut left_out)?;
        Ok(Loaded::one(input, mesh).without(left_out))
    }),
    write_part: Some(|input| write_off_bytes(input.mesh)),
    write_scene: Some(|input| write_merged(&input.turned(), write_off_bytes)),
    ..NOTHING
};

/// Import a Geomview `.off` mesh (`OFF`, `COFF`, `NOFF`, `CNOFF`, `STOFF`, `4OFF`).
pub fn read_off_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    read_off(bytes, &mut GlbImportWarnings::default())
}

/// [`read_off_bytes`], which also says what it leaves out.
fn read_off(bytes: &[u8], left_out: &mut GlbImportWarnings) -> Result<PolyMesh, String> {
    if bytes.len() > MAX_IMPORT_BYTES {
        return Err(format!("OFF exceeds max size ({MAX_IMPORT_BYTES} bytes)"));
    }
    let text = std::str::from_utf8(bytes).map_err(|e| format!("OFF invalid UTF-8: {e}"))?;
    let mut lines = text
        .lines()
        .map(|l| l.split('#').next().unwrap_or("").trim())
        .filter(|l| !l.is_empty());

    let first = lines.next().ok_or("OFF file is empty")?;
    let mut has_colors = false;
    let mut has_normals = false;
    let mut is_4d = false;

    let mut first_tokens = first.split_whitespace();
    let header_tok = first_tokens.next().ok_or("OFF header is empty")?;
    let count_line_tokens: Vec<&str> = if header_tok.ends_with("OFF") {
        let prefix = header_tok.strip_suffix("OFF").unwrap_or("");
        has_colors = prefix.contains('C');
        has_normals = prefix.contains('N');
        is_4d = prefix.contains('4');
        if prefix.contains("ST") {
            left_out.record("UV coordinates");
        }
        let rest: Vec<&str> = first_tokens.collect();
        if rest.len() >= 2 {
            rest
        } else {
            lines
                .next()
                .ok_or("OFF missing vertex/face count line")?
                .split_whitespace()
                .collect()
        }
    } else {
        // Headless OFF starting directly with counts
        std::iter::once(header_tok).chain(first_tokens).collect()
    };

    if count_line_tokens.len() < 2 {
        return Err("OFF count line must contain vertex and face counts".into());
    }
    let num_verts: usize = count_line_tokens[0]
        .parse()
        .map_err(|e| format!("OFF vertex count: {e}"))?;
    let num_faces: usize = count_line_tokens[1]
        .parse()
        .map_err(|e| format!("OFF face count: {e}"))?;
    if num_verts > MAX_IMPORT_VERTS {
        return Err(format!(
            "OFF exceeds max vertex budget ({MAX_IMPORT_VERTS})"
        ));
    }
    if num_faces > MAX_IMPORT_FACES {
        return Err(format!("OFF exceeds max face budget ({MAX_IMPORT_FACES})"));
    }

    let mut raw_verts = Vec::with_capacity(num_verts);
    let mut vert_colors: Vec<Option<[f32; 4]>> =
        Vec::with_capacity(if has_colors { num_verts } else { 0 });

    for _ in 0..num_verts {
        let line = lines.next().ok_or("truncated OFF vertex list")?;
        let toks: Vec<&str> = words(line).collect();
        let min_coords = if is_4d { 4 } else { 3 };
        if toks.len() < min_coords {
            return Err("OFF vertex line has fewer than 3 coordinates".into());
        }
        let mut x: f64 = toks[0].parse().map_err(|e| format!("OFF vertex x: {e}"))?;
        let mut y: f64 = toks[1].parse().map_err(|e| format!("OFF vertex y: {e}"))?;
        let mut z: f64 = toks[2].parse().map_err(|e| format!("OFF vertex z: {e}"))?;
        if is_4d {
            let w: f64 = toks[3].parse().map_err(|e| format!("OFF vertex w: {e}"))?;
            if w.is_finite() && w.abs() > 1e-12 {
                x /= w;
                y /= w;
                z /= w;
            }
        }
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            return Err("OFF contains non-finite vertex coordinate".into());
        }
        raw_verts.push(Vec3::new(x, y, z));
        if has_colors {
            let mut c_off = min_coords;
            if has_normals {
                c_off += 3;
            }
            let col = toks.get(c_off..).and_then(parse_off_color);
            vert_colors.push(col);
        }
    }

    let mut mesh = PolyMesh::new();
    let mut weld = VertexWeld::default();
    let imported_tag = [crate::mesh::Tag::from("imported")];
    for _ in 0..num_faces {
        let line = lines.next().ok_or("truncated OFF face list")?;
        let toks: Vec<&str> = words(line).collect();
        if toks.is_empty() {
            continue;
        }
        let k: usize = toks[0]
            .parse()
            .map_err(|e| format!("OFF face vertex count: {e}"))?;
        if toks.len() < 1 + k {
            return Err("OFF face line missing vertex indices".into());
        }
        // One number is the place of a color in a list that the file does not have.
        if toks.len() == 2 + k {
            left_out.record("colors from a palette");
        }
        let fcol = if toks.len() >= 1 + k + 3 {
            parse_off_color(&toks[1 + k..])
        } else {
            None
        };
        let mut mapped: SmallVec<[usize; 4]> = SmallVec::new();
        let mut corner_cols: Vec<[f32; 4]> = Vec::new();
        for tok in &toks[1..1 + k] {
            let raw_vi: usize = tok.parse().map_err(|e| format!("OFF face index: {e}"))?;
            if raw_vi >= raw_verts.len() {
                return Err("OFF face vertex index out of bounds".into());
            }
            let p = raw_verts[raw_vi];
            let vi = weld.vertex(&mut mesh, p);
            if mapped.last() != Some(&vi) {
                mapped.push(vi);
                if has_colors {
                    if let Some(c) = vert_colors[raw_vi] {
                        corner_cols.push(c);
                    }
                } else if let Some(c) = fcol {
                    corner_cols.push(c);
                }
            }
        }
        if mapped.len() >= 3 && mapped.first() == mapped.last() {
            mapped.pop();
            if !corner_cols.is_empty() {
                corner_cols.pop();
            }
        }
        if mapped.len() >= 3 {
            let fi = mesh.add_face_with_tags(mapped, 0, None, &imported_tag);
            if corner_cols.len() == mesh.faces[fi].verts.len() {
                mesh.faces[fi].colors = corner_cols;
            }
        }
    }

    if mesh.faces.is_empty() {
        return Err("OFF contained no valid faces".into());
    }
    ensure_outward_winding_if_closed(&mut mesh);
    Ok(mesh)
}

/// Export a `PolyMesh` to Geomview `.off` bytes (`COFF` when colored, `OFF` otherwise).
pub fn write_off_bytes(mesh: &PolyMesh) -> Result<Vec<u8>, String> {
    if mesh.verts.is_empty() || mesh.faces.is_empty() {
        return Err("cannot export empty mesh to OFF".into());
    }
    let colors = collect_export_vertex_colors(mesh);
    let mut out = Vec::with_capacity(64 + mesh.verts.len() * 36 + mesh.faces.len() * 24);
    if colors.is_some() {
        writeln!(out, "COFF").map_err(|e| e.to_string())?;
    } else {
        writeln!(out, "OFF").map_err(|e| e.to_string())?;
    }
    writeln!(out, "{} {} 0", mesh.verts.len(), mesh.faces.len()).map_err(|e| e.to_string())?;
    for (vi, v) in mesh.verts.iter().enumerate() {
        let (x, y, z) = (fmt_coord(v.x), fmt_coord(v.y), fmt_coord(v.z));
        if let Some(ref cols) = colors {
            let [r, g, b, a] = cols[vi];
            writeln!(out, "{x} {y} {z} {r} {g} {b} {a}").map_err(|e| e.to_string())?;
        } else {
            writeln!(out, "{x} {y} {z}").map_err(|e| e.to_string())?;
        }
    }
    for f in &mesh.faces {
        write!(out, "{}", f.verts.len()).map_err(|e| e.to_string())?;
        for &vi in &f.verts {
            write!(out, " {vi}").map_err(|e| e.to_string())?;
        }
        writeln!(out).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

fn parse_off_color(tokens: &[&str]) -> Option<[f32; 4]> {
    if tokens.len() < 3 {
        return None;
    }
    let r: f64 = tokens[0].parse().ok()?;
    let g: f64 = tokens[1].parse().ok()?;
    let b: f64 = tokens[2].parse().ok()?;
    let a: f64 = tokens.get(3).and_then(|s| s.parse().ok()).unwrap_or(-1.0);
    if !r.is_finite() || !g.is_finite() || !b.is_finite() {
        return None;
    }
    let is_byte = r > 1.0 || g > 1.0 || b > 1.0 || a > 1.0;
    let scale = if is_byte { 1.0 / 255.0 } else { 1.0 };
    let alpha = if a < 0.0 || !a.is_finite() {
        1.0
    } else {
        (a * scale) as f32
    };
    Some([
        ((r * scale) as f32).clamp(0.0, 1.0),
        ((g * scale) as f32).clamp(0.0, 1.0),
        ((b * scale) as f32).clamp(0.0, 1.0),
        alpha.clamp(0.0, 1.0),
    ])
}
