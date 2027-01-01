//! Pure-Rust, zero-external-crate 3D & 2D asset importers. `formats/table.rs` lists the formats.
//! Designed for fast, deterministic headless processing & CAD round-tripping.

use crate::fasthash::FastMap;
use crate::formats::table::{Format, Loaded, ReadInput};
use crate::formats::weld::VertexWeld;
use crate::formats::words::words;
use crate::limits::{check_file_size, limits, set_limits, too_many_faces, Limits, ADVICE};
use crate::math::{Aabb, Vec3};
use crate::recording::{index, Piece, Recording};
use crate::mesh::{AlphaRule, FileBytes, Material, PolyMesh, Texture};
use crate::units::Unit;
use serde_json::Value;
use smallvec::SmallVec;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// How many bytes a file can have now.
pub fn max_import_bytes() -> usize {
    limits().file_bytes
}

/// How many faces a file and a part can have now.
pub fn max_import_faces() -> usize {
    limits().faces
}

/// Override process-wide import byte and/or face budgets (intended for local CLI / MCP startup
/// flags such as `--max-faces` / `--max-import-bytes`; `alchemesh-server` keeps defaults).
pub fn set_import_limits(max_bytes: Option<usize>, max_faces: Option<usize>) {
    let now = limits();
    set_limits(Limits { faces: max_faces.unwrap_or(now.faces), file_bytes: max_bytes.unwrap_or(now.file_bytes) });
}

/// Apply `ALCHEMESH_MAX_IMPORT_BYTES` and `ALCHEMESH_MAX_FACES` environment overrides if present.
pub fn apply_env_import_limits() {
    let given = |name| std::env::var(name).ok()?.trim().parse().ok().filter(|limit| *limit > 0);
    set_import_limits(given("ALCHEMESH_MAX_IMPORT_BYTES"), given("ALCHEMESH_MAX_FACES"));
}

fn ensure_outward_winding_if_closed(mesh: &mut PolyMesh) {
    let inv = crate::invariants::MeshInvariants::compute(mesh);
    if inv.boundary_edges == 0 && inv.signed_volume < 0.0 {
        mesh.flip_winding();
    }
}

/// Compute a scale-adaptive quantization multiplier from mesh bounds so micro-scale (`um`) imports
/// never collapse vertices while normal/large meshes keep the `1e5` quantization grid.
fn weld_quant_from_aabb(bb: &Aabb) -> f64 {
    if !bb.is_valid() {
        return 1e5;
    }
    let extent = bb.size().len();
    if !extent.is_finite() || extent <= 0.0 {
        return 1e5;
    }
    let scale = extent.clamp(1e-12, 1.0);
    (1e5 / scale).min(1e12)
}

fn weld_key_q(v: Vec3, quant: f64) -> (i64, i64, i64) {
    (
        (v.x * quant).round() as i64,
        (v.y * quant).round() as i64,
        (v.z * quant).round() as i64,
    )
}

/// Iterate Wavefront OBJ physical lines separated by `\r\n`, `\n`, or standalone `\r` (#845).
pub(crate) fn obj_lines(text: &str) -> impl Iterator<Item = &str> {
    struct ObjLines<'a>(&'a str);
    impl<'a> Iterator for ObjLines<'a> {
        type Item = &'a str;
        fn next(&mut self) -> Option<&'a str> {
            if self.0.is_empty() {
                return None;
            }
            let bytes = self.0.as_bytes();
            for (i, &b) in bytes.iter().enumerate() {
                if b == b'\n' || b == b'\r' {
                    let line = &self.0[..i];
                    let skip = if b == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
                        2
                    } else {
                        1
                    };
                    self.0 = &self.0[i + skip..];
                    return Some(line);
                }
            }
            let line = self.0;
            self.0 = "";
            Some(line)
        }
    }
    ObjLines(text)
}

/// Detect an explicit `# up: Y` or `# up: Z` comment directive in Wavefront OBJ text.
pub(crate) fn detect_obj_yup_header(text: &str) -> Option<bool> {
    for line in obj_lines(text).take(32) {
        let trimmed = line.trim();
        let Some(comment) = trimmed.strip_prefix('#') else {
            if !trimmed.is_empty() {
                break;
            }
            continue;
        };
        let lower = comment.trim().to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("up:") {
            match rest.trim() {
                "y" | "+y" | "y-up" | "yup" => return Some(true),
                "z" | "+z" | "z-up" | "zup" => return Some(false),
                _ => {}
            }
        }
    }
    None
}

/// The program that wrote an OBJ, when it puts Y up unless the person changes that. None of them says the axis in the file.
pub(crate) fn obj_maker_with_y_up(text: &str) -> Option<&'static str> {
    const MAKERS: [(&str, &str); 2] = [
        ("# Blender ", "Blender"),
        ("# This file uses centimeters as units for non-parametric coordinates", "Maya"),
    ];
    let first = text.lines().map(str::trim).find(|line| !line.is_empty())?;
    MAKERS.iter().find(|(start, _)| first.starts_with(start)).map(|(_, maker)| *maker)
}

/// Each material is one more piece to draw, in the page and in a GLB.
const MOST_OBJ_MATERIALS: usize = 256;

/// Both OBJ readers weld positions, but the RGB extension belongs to the original
/// corners. Two colours at one vertex must stay separate across a paint boundary.
#[derive(Default)]
pub(crate) struct ObjVertices {
    pub(crate) points: Vec<Vec3>,
    colors: Vec<[f32; 4]>,
    has_rgb: bool,
}

impl ObjVertices {
    pub(crate) fn push<'a>(&mut self, mut words: impl Iterator<Item = &'a str>, yup: bool) -> Result<(), String> {
        let mut coordinate = |axis| -> Result<f64, String> {
            words.next().ok_or_else(|| format!("OBJ v missing {axis}"))?.parse().map_err(|e| format!("OBJ v {axis}: {e}"))
        };
        let (x, y, z) = (coordinate('x')?, coordinate('y')?, coordinate('z')?);
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            return Err("OBJ contains non-finite vertex coordinate".into());
        }
        // A fourth field alone is the homogeneous weight.
        if let (Some(r), Some(g)) = (words.next(), words.next()) {
            self.has_rgb = true;
            if let Some(b) = words.next().filter(|_| self.colors.len() == self.points.len()) {
                let channel = |v: &str| v.parse::<f32>().ok().filter(|x| (0.0..=1.0).contains(x));
                if let [Some(r), Some(g), Some(b)] = [r, g, b].map(channel) {
                    self.colors.push([r, g, b, 1.0]);
                }
            }
        }
        self.points.push(if yup { Vec3::new(x, -z, y) } else { Vec3::new(x, y, z) });
        Ok(())
    }

    // Faces may precede the last vertex. Only trust the colours once the entire file is known.
    pub(crate) fn paint(&self, mesh: &mut PolyMesh, left_out: &mut GlbImportWarnings) {
        if !self.has_rgb {
            return;
        }
        if self.colors.len() != self.points.len() {
            left_out.record("vertex colors");
            for face in &mut mesh.faces {
                face.colors.clear();
            }
            return;
        }
        // Flat paint becomes materials, which color() and mat() replace. With a gradient or too many
        // colours the whole part keeps its corners, so a later paint changes every face in the same way.
        let mut looks: Vec<[f32; 4]> = Vec::new();
        let mut slots = FastMap::default();
        let mut of_faces = Vec::with_capacity(mesh.faces.len());
        for face in &mesh.faces {
            let first = face.colors[0];
            if looks.len() > MOST_OBJ_MATERIALS || face.colors.iter().any(|&c| c != first) {
                break;
            }
            let [r, g, b, _] = first.map(|v| i64::from(v.to_bits()));
            of_faces.push(*slots.entry((r, g, b)).or_insert_with(|| {
                looks.push(first);
                looks.len() - 1
            }) as u16);
        }
        let is_flat = of_faces.len() == mesh.faces.len() && looks.len() <= MOST_OBJ_MATERIALS;
        if is_flat {
            for (face, look) in mesh.faces.iter_mut().zip(of_faces) {
                face.colors = Vec::new();
                face.mat_id = look;
            }
        } else {
            looks = vec![[1.0; 4]];
        }
        mesh.materials = looks.into_iter().map(|color| Material { color, ..Default::default() }).collect();
    }

    pub(crate) fn face(&self, raw: SmallVec<[usize; 4]>, mesh: &mut PolyMesh, weld: &mut VertexWeld, tags: &[crate::mesh::Tag]) {
        let mut mapped = SmallVec::<[usize; 4]>::with_capacity(raw.len());
        let mut colors = Vec::new();
        for index in raw {
            let vi = weld.vertex(mesh, self.points[index]);
            if mapped.last() != Some(&vi) {
                mapped.push(vi);
                if let Some(&color) = self.colors.get(index) {
                    colors.push(color);
                }
            }
        }
        if mapped.len() >= 3 && mapped.first() == mapped.last() {
            mapped.pop();
            colors.pop();
        }
        if mapped.len() >= 3 {
            let fi = mesh.add_face_with_tags(mapped, 0, None, tags);
            mesh.faces[fi].colors = colors;
        }
    }
}

/// Import a Wavefront `.obj` mesh from bytes (supports `v`, `f`, `v/vt/vn`, negative indices, n-gons).
pub fn read_obj_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    read_obj_bytes_with_opts(bytes, None)
}

/// Import a Wavefront `.obj` mesh from bytes with an optional `yup` axis override.
///
/// Defaults to Z-up (`false`) unless `# up: Y` appears in the header comments or `yup = Some(true)`.
/// When Y-up conversion is active, coordinates are mapped `(x, y, z) -> (x, -z, y)` to match GLB import.
pub fn read_obj_bytes_with_opts(bytes: &[u8], yup: Option<bool>) -> Result<PolyMesh, String> {
    read_obj_mesh(bytes, yup, &mut GlbImportWarnings::of("OBJ"))
}

pub(crate) fn read_obj_mesh(bytes: &[u8], yup: Option<bool>, left_out: &mut GlbImportWarnings) -> Result<PolyMesh, String> {
    let max_faces = max_import_faces();
    check_file_size("OBJ", bytes)?;
    let text = std::str::from_utf8(bytes).map_err(|e| format!("OBJ invalid UTF-8: {e}"))?;
    let convert_yup = yup
        .or_else(|| detect_obj_yup_header(text))
        .unwrap_or(false);
    let mut vertices = ObjVertices::default();
    let mut mesh = PolyMesh::new();
    let mut weld = VertexWeld::default();
    let imported_tag = [crate::mesh::Tag::from("imported")];

    let mut face_count = 0;
    let mut lines = obj_lines(text);
    let mut continued = String::new();
    while let Some(line) = lines.next() {
        // OBJ records can span physical lines. Only copy records that actually wrap.
        let mut l = obj_line(line);
        continued.clear();
        while let Some(prefix) = l.strip_suffix('\\') {
            continued.push_str(prefix);
            continued.push(' ');
            l = obj_line(lines.next().ok_or("OBJ unfinished line continuation")?);
        }
        if !continued.is_empty() {
            continued.push_str(l);
            l = &continued;
        }
        let mut parts = words(l);
        let Some(tag) = parts.next() else { continue };
        if tag == "v" {
            vertices.push(parts, convert_yup)?;
        } else if tag == "f" {
            if face_count >= max_faces {
                return Err(too_many_faces("OBJ"));
            }
            let mut raw_face: SmallVec<[usize; 4]> = SmallVec::new();
            for tok in parts {
                let idx_str = tok.split('/').next().unwrap_or("");
                if idx_str.is_empty() {
                    continue;
                }
                let raw_idx: isize = idx_str
                    .parse()
                    .map_err(|e| format!("OBJ face index '{tok}': {e}"))?;
                let vi = if raw_idx > 0 {
                    (raw_idx - 1) as usize
                } else if raw_idx < 0 {
                    let abs = raw_idx.unsigned_abs();
                    if abs > vertices.points.len() {
                        return Err(format!("OBJ negative vertex index {raw_idx} out of range"));
                    }
                    vertices.points.len() - abs
                } else {
                    return Err("OBJ vertex index 0 is invalid".into());
                };
                if vi >= vertices.points.len() {
                    return Err(format!("OBJ vertex index {raw_idx} out of range"));
                }
                raw_face.push(vi);
            }
            if raw_face.len() < 3 {
                continue;
            }
            face_count += 1;
            vertices.face(raw_face, &mut mesh, &mut weld, &imported_tag);
        }
    }
    if mesh.faces.is_empty() {
        return Err("OBJ contained no valid faces".into());
    }
    vertices.paint(&mut mesh, left_out);
    ensure_outward_winding_if_closed(&mut mesh);
    Ok(mesh)
}

fn obj_line(line: &str) -> &str {
    line.split('#').next().unwrap_or("").trim_end()
}

/// What the STL reader leaves out.
pub(crate) fn stl_left_out(bytes: &[u8], left_out: &mut GlbImportWarnings) {
    let Some((header, triangles)) = bytes.split_at_checked(84) else { return };
    let count = u32::from_le_bytes([header[80], header[81], header[82], header[83]]);
    if count == 0 || u64::from(count) * 50 != triangles.len() as u64 {
        return;
    }
    // Two programs write a color in the last two bytes of a triangle: one marks it with the highest bit, the other
    // says so in the header. Without either, the bytes can be anything.
    if header[..80].windows(6).any(|word| word == b"COLOR=") || triangles.chunks_exact(50).any(|triangle| triangle[49] & 0x80 != 0) {
        left_out.record("colors");
    }
}

/// Import a binary or ASCII `.stl` mesh from bytes with automatic vertex welding.
pub fn read_stl_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    let max_faces = max_import_faces();
    check_file_size("STL", bytes)?;
    // Check binary STL exact length match
    if bytes.len() >= 84 {
        let n_tris = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize;
        // A header count can overflow a 32-bit byte length. Verify the exact
        // binary layout before reporting the face limit or allocating a mesh.
        if n_tris > 0 && 84 + (n_tris as u64) * 50 == bytes.len() as u64 {
            if n_tris > max_faces {
                return Err(format!("{}. It has {n_tris} triangles", too_many_faces("STL")));
            }
            let est_verts = n_tris / 2 + 2;
            let mut mesh = PolyMesh::new();
            mesh.verts.reserve(est_verts);
            mesh.faces.reserve(n_tris);
            let mut weld = VertexWeld::with_capacity(est_verts);
            let imported_tag = [crate::mesh::Tag::from("imported")];
            for i in 0..n_tris {
                let base = 84 + i * 50 + 12; // skip normal (12 bytes)
                let mut tri = [0usize; 3];
                for (k, slot) in tri.iter_mut().enumerate() {
                    let off = base + k * 12;
                    let xf = f32::from_le_bytes([
                        bytes[off],
                        bytes[off + 1],
                        bytes[off + 2],
                        bytes[off + 3],
                    ]);
                    let yf = f32::from_le_bytes([
                        bytes[off + 4],
                        bytes[off + 5],
                        bytes[off + 6],
                        bytes[off + 7],
                    ]);
                    let zf = f32::from_le_bytes([
                        bytes[off + 8],
                        bytes[off + 9],
                        bytes[off + 10],
                        bytes[off + 11],
                    ]);
                    if !xf.is_finite() || !yf.is_finite() || !zf.is_finite() {
                        return Err("STL contains non-finite vertex".into());
                    }
                    let p = Vec3::new(f64::from(xf), f64::from(yf), f64::from(zf));
                    *slot = weld.vertex(&mut mesh, p);
                }
                if tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
                    mesh.add_face_with_tags(SmallVec::from_slice(&tri), 0, None, &imported_tag);
                }
            }
            if mesh.faces.is_empty() {
                return Err("binary STL contained no valid triangles".into());
            }
            ensure_outward_winding_if_closed(&mut mesh);
            return Ok(mesh);
        }
    }

    // Fallback: ASCII STL (#827: byte-level record fast path + repeated vertex-line cache,
    // falling back to `split_whitespace` for exotic whitespace/lines).
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "STL is neither valid binary nor UTF-8 ASCII".to_string())?;
    const CACHE_LEN: usize = 4096;
    const CACHE_MASK: usize = CACHE_LEN - 1;
    #[inline]
    fn hash_bytes(s: &[u8]) -> usize {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for &b in s {
            h ^= b as u64;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
        ((h ^ (h >> 32)) as usize) & CACHE_MASK
    }
    #[inline]
    fn ascii_space_or_tab(b: u8) -> bool {
        b == b' ' || b == b'\t'
    }
    #[inline]
    fn starts_with_kw(line: &[u8], kw: &[u8]) -> Option<usize> {
        if line.len() < kw.len() || !line[..kw.len()].eq_ignore_ascii_case(kw) {
            return None;
        }
        if line.len() == kw.len() || ascii_space_or_tab(line[kw.len()]) {
            Some(kw.len())
        } else {
            None
        }
    }
    #[inline]
    fn parse_ascii_vertex_coords(rest: &[u8]) -> Option<Result<Vec3, String>> {
        // Only handle pure printable ASCII + spaces/tabs on the fast path; anything else
        // (vertical tab, form feed, Unicode whitespace) falls back to `split_whitespace`.
        if rest.iter().any(|&b| b >= 0x80 || (b < 0x20 && b != b'\t')) {
            return None;
        }
        let mut i = 0;
        let len = rest.len();
        let mut next_tok = || -> Option<&str> {
            while i < len && ascii_space_or_tab(rest[i]) {
                i += 1;
            }
            if i >= len {
                return None;
            }
            let s = i;
            while i < len && !ascii_space_or_tab(rest[i]) {
                i += 1;
            }
            // SAFETY: checked `rest` is pure ASCII above.
            std::str::from_utf8(&rest[s..i]).ok()
        };
        let sx = match next_tok() {
            Some(t) => t,
            None => return Some(Err("ASCII STL vertex x".into())),
        };
        let x: f64 = match sx.parse() {
            Ok(v) => v,
            Err(e) => return Some(Err(format!("STL x: {e}"))),
        };
        let sy = match next_tok() {
            Some(t) => t,
            None => return Some(Err("ASCII STL vertex y".into())),
        };
        let y: f64 = match sy.parse() {
            Ok(v) => v,
            Err(e) => return Some(Err(format!("STL y: {e}"))),
        };
        let sz = match next_tok() {
            Some(t) => t,
            None => return Some(Err("ASCII STL vertex z".into())),
        };
        let z: f64 = match sz.parse() {
            Ok(v) => v,
            Err(e) => return Some(Err(format!("STL z: {e}"))),
        };
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            return Some(Err("ASCII STL contains non-finite vertex".into()));
        }
        Some(Ok(Vec3::new(x, y, z)))
    }

    let mut mesh = PolyMesh::new();
    let mut weld = VertexWeld::default();
    // Cache parsed Vec3 by raw coordinate slice `(start, end)` in `bytes`.
    let mut line_cache: Vec<(usize, usize, Vec3)> = vec![(0, 0, Vec3::ZERO); CACHE_LEN];
    let imported_tag = [crate::mesh::Tag::from("imported")];
    // Defer welding until a complete facet closes. Never borrow vertices
    // from the next facet to complete a truncated triangle.
    let mut facet: Option<SmallVec<[Vec3; 3]>> = None;
    let mut face_count = 0usize;
    let tb = text.as_bytes();
    let mut pos = 0usize;
    while pos < tb.len() {
        let line_start = pos;
        let line_end = match tb[pos..].iter().position(|&b| b == b'\n') {
            Some(rel) => {
                pos = line_start + rel + 1;
                if rel > 0 && tb[line_start + rel - 1] == b'\r' {
                    line_start + rel - 1
                } else {
                    line_start + rel
                }
            }
            None => {
                pos = tb.len();
                tb.len()
            }
        };
        let mut s = line_start;
        while s < line_end && ascii_space_or_tab(tb[s]) {
            s += 1;
        }
        if s == line_end {
            continue;
        }
        let trimmed = &tb[s..line_end];
        let b0 = trimmed[0];
        // Fast ASCII dispatch on the 5 hot STL keywords; anything non-ASCII or unusual falls
        // through to the exact `split_whitespace` grammar.
        let handled = if b0 == b'v' || b0 == b'V' {
            if let Some(kw_end) = starts_with_kw(trimmed, b"vertex") {
                let mut cs = s + kw_end;
                let mut ce = line_end;
                while cs < ce && ascii_space_or_tab(tb[cs]) {
                    cs += 1;
                }
                while ce > cs && ascii_space_or_tab(tb[ce - 1]) {
                    ce -= 1;
                }
                let coords_slice = &tb[cs..ce];
                let h = hash_bytes(coords_slice);
                let (ls, le, lp) = line_cache[h];
                let pt_opt = if le > ls && &tb[ls..le] == coords_slice {
                    Some(Ok(lp))
                } else {
                    parse_ascii_vertex_coords(coords_slice)
                };
                if let Some(pt_res) = pt_opt {
                    let vertices = facet.as_mut().ok_or("ASCII STL vertex outside facet")?;
                    if vertices.len() == 3 {
                        return Err("ASCII STL facet must contain three vertices".into());
                    }
                    let pt = pt_res?;
                    if !coords_slice.is_empty() {
                        line_cache[h] = (cs, ce, pt);
                    }
                    vertices.push(pt);
                    true
                } else {
                    false
                }
            } else {
                false
            }
        } else if b0 == b'f' || b0 == b'F' {
            if starts_with_kw(trimmed, b"facet").is_some() {
                if facet.is_some() {
                    return Err("ASCII STL facet is missing endfacet".into());
                }
                facet = Some(SmallVec::new());
                true
            } else {
                false
            }
        } else if b0 == b'e' || b0 == b'E' {
            if starts_with_kw(trimmed, b"endfacet").is_some() {
                let vertices = facet.take().ok_or("ASCII STL endfacet without facet")?;
                if vertices.len() != 3 {
                    return Err("ASCII STL facet must contain three vertices".into());
                }
                if face_count >= max_import_faces() {
                    return Err(too_many_faces("STL"));
                }
                face_count += 1;
                let mut tri = [0usize; 3];
                for (slot, &p) in tri.iter_mut().zip(&vertices) {
                    *slot = weld.vertex(&mut mesh, p);
                }
                if tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
                    mesh.add_face_with_tags(SmallVec::from_slice(&tri), 0, None, &imported_tag);
                }
                true
            } else if starts_with_kw(trimmed, b"endloop").is_some() {
                true
            } else if starts_with_kw(trimmed, b"endsolid").is_some() {
                if facet.is_some() {
                    return Err("ASCII STL facet is missing endfacet".into());
                }
                true
            } else {
                false
            }
        } else if b0 == b'o' || b0 == b'O' {
            starts_with_kw(trimmed, b"outer").is_some()
        } else if b0 == b's' || b0 == b'S' {
            if starts_with_kw(trimmed, b"solid").is_some() {
                if facet.is_some() {
                    return Err("ASCII STL facet is missing endfacet".into());
                }
                true
            } else {
                false
            }
        } else {
            false
        };
        if handled {
            continue;
        }

        // Exact fallback grammar for non-ASCII whitespace, vertical tabs, or uncommon lines.
        let line = &text[line_start..line_end];
        let mut nums = line.split_whitespace();
        let Some(keyword) = nums.next() else { continue };
        if keyword.eq_ignore_ascii_case("facet") {
            if facet.is_some() {
                return Err("ASCII STL facet is missing endfacet".into());
            }
            facet = Some(SmallVec::new());
        } else if keyword.eq_ignore_ascii_case("vertex") {
            let vertices = facet.as_mut().ok_or("ASCII STL vertex outside facet")?;
            if vertices.len() == 3 {
                return Err("ASCII STL facet must contain three vertices".into());
            }
            let x: f64 = nums
                .next()
                .ok_or("ASCII STL vertex x")?
                .parse()
                .map_err(|e| format!("STL x: {e}"))?;
            let y: f64 = nums
                .next()
                .ok_or("ASCII STL vertex y")?
                .parse()
                .map_err(|e| format!("STL y: {e}"))?;
            let z: f64 = nums
                .next()
                .ok_or("ASCII STL vertex z")?
                .parse()
                .map_err(|e| format!("STL z: {e}"))?;
            if !x.is_finite() || !y.is_finite() || !z.is_finite() {
                return Err("ASCII STL contains non-finite vertex".into());
            }
            vertices.push(Vec3::new(x, y, z));
        } else if keyword.eq_ignore_ascii_case("endfacet") {
            let vertices = facet.take().ok_or("ASCII STL endfacet without facet")?;
            if vertices.len() != 3 {
                return Err("ASCII STL facet must contain three vertices".into());
            }
            if face_count >= max_import_faces() {
                return Err(too_many_faces("STL"));
            }
            face_count += 1;
            let mut tri = [0usize; 3];
            for (slot, &p) in tri.iter_mut().zip(&vertices) {
                *slot = weld.vertex(&mut mesh, p);
            }
            if tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
                mesh.add_face_with_tags(SmallVec::from_slice(&tri), 0, None, &imported_tag);
            }
        } else if facet.is_some()
            && (keyword.eq_ignore_ascii_case("solid") || keyword.eq_ignore_ascii_case("endsolid"))
        {
            return Err("ASCII STL facet is missing endfacet".into());
        }
    }
    if facet.is_some() {
        return Err("ASCII STL facet is missing endfacet".into());
    }
    if mesh.faces.is_empty() {
        return Err("STL contained no valid triangles".into());
    }
    ensure_outward_winding_if_closed(&mut mesh);
    Ok(mesh)
}

fn mat4_identity() -> [[f64; 4]; 4] {
    [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, 1.0, 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]
}

fn mat4_mul(a: &[[f64; 4]; 4], b: &[[f64; 4]; 4]) -> [[f64; 4]; 4] {
    let mut out = [[0.0; 4]; 4];
    for r in 0..4 {
        for c in 0..4 {
            out[r][c] =
                a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c] + a[r][3] * b[3][c];
        }
    }
    out
}

fn mat4_transform_pt(m: &[[f64; 4]; 4], p: Vec3) -> Vec3 {
    Vec3::new(
        m[0][0] * p.x + m[0][1] * p.y + m[0][2] * p.z + m[0][3],
        m[1][0] * p.x + m[1][1] * p.y + m[1][2] * p.z + m[1][3],
        m[2][0] * p.x + m[2][1] * p.y + m[2][2] * p.z + m[2][3],
    )
}

fn mat4_transform_dir(m: &[[f64; 4]; 4], d: Vec3) -> Vec3 {
    Vec3::new(
        m[0][0] * d.x + m[0][1] * d.y + m[0][2] * d.z,
        m[1][0] * d.x + m[1][1] * d.y + m[1][2] * d.z,
        m[2][0] * d.x + m[2][1] * d.y + m[2][2] * d.z,
    )
}

fn parse_glb_vec3(v: Option<&Value>) -> Option<Vec3> {
    let arr = v?.as_array()?;
    if arr.len() < 3 {
        return None;
    }
    let x = arr[0].as_f64()?;
    let y = arr[1].as_f64()?;
    let z = arr[2].as_f64()?;
    if x.is_finite() && y.is_finite() && z.is_finite() {
        Some(Vec3::new(x, y, z))
    } else {
        None
    }
}

/// What our own exporter wrote in `extras` under this name. Files from before the rename to
/// Alchemesh have the prefix `sculta_`.
fn own_extra<'v>(extras: &'v Value, name: &str) -> Option<&'v Value> {
    ["alchemesh", "sculta"].iter().find_map(|prefix| extras.get(format!("{prefix}_{name}")))
}

fn parse_glb_alchemesh_surfaces(
    mobj: &Value,
    world_m: &[[f64; 4]; 4],
    convert_yup: bool,
) -> Vec<Option<crate::analytic::AnalyticSurface>> {
    use crate::analytic::{ortho_ref_dir, AnalyticSurface};

    let Some(arr) = mobj
        .get("extras")
        .and_then(|e| own_extra(e, "surfaces"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    let to_zup = |v: Vec3| -> Vec3 {
        if convert_yup {
            Vec3::new(v.x, -v.z, v.y)
        } else {
            v
        }
    };

    let c0 = Vec3::new(world_m[0][0], world_m[1][0], world_m[2][0]);
    let c1 = Vec3::new(world_m[0][1], world_m[1][1], world_m[2][1]);
    let c2 = Vec3::new(world_m[0][2], world_m[1][2], world_m[2][2]);
    let s0 = c0.len();
    let s1 = c1.len();
    let s2 = c2.len();
    let det3 = mat4_det3(world_m);
    let is_invertible = det3.abs() > 1e-18;
    let is_uniform_ortho = is_invertible
        && s0 > 1e-9
        && (s1 - s0).abs() <= 1e-4 * s0
        && (s2 - s0).abs() <= 1e-4 * s0
        && c0.dot(c1).abs() <= 1e-4 * s0 * s1
        && c0.dot(c2).abs() <= 1e-4 * s0 * s2
        && c1.dot(c2).abs() <= 1e-4 * s1 * s2;
    let uniform_scale = (s0 + s1 + s2) / 3.0;
    let det_sign = if det3 < 0.0 { -1.0 } else { 1.0 };

    let cof = [
        [
            world_m[1][1] * world_m[2][2] - world_m[1][2] * world_m[2][1],
            world_m[1][2] * world_m[2][0] - world_m[1][0] * world_m[2][2],
            world_m[1][0] * world_m[2][1] - world_m[1][1] * world_m[2][0],
        ],
        [
            world_m[0][2] * world_m[2][1] - world_m[0][1] * world_m[2][2],
            world_m[0][0] * world_m[2][2] - world_m[0][2] * world_m[2][0],
            world_m[0][1] * world_m[2][0] - world_m[0][0] * world_m[2][1],
        ],
        [
            world_m[0][1] * world_m[1][2] - world_m[0][2] * world_m[1][1],
            world_m[0][2] * world_m[1][0] - world_m[0][0] * world_m[1][2],
            world_m[0][0] * world_m[1][1] - world_m[0][1] * world_m[1][0],
        ],
    ];

    let xform_pt = |p: Vec3| -> Vec3 { to_zup(mat4_transform_pt(world_m, p)) };
    let xform_dir = |d: Vec3| -> Option<Vec3> {
        let w = to_zup(mat4_transform_dir(world_m, d));
        if w.len_sq() > 1e-18 {
            Some(w.normalized())
        } else {
            None
        }
    };

    arr.iter()
        .take(65_536)
        .map(|item| {
            if !is_invertible {
                return None;
            }
            let kind = item.get("k")?.as_str()?;
            let surf = match kind {
                "plane" => {
                    let o = xform_pt(parse_glb_vec3(item.get("o"))?);
                    let nl = parse_glb_vec3(item.get("n"))?;
                    let nw = Vec3::new(
                        cof[0][0] * nl.x + cof[0][1] * nl.y + cof[0][2] * nl.z,
                        cof[1][0] * nl.x + cof[1][1] * nl.y + cof[1][2] * nl.z,
                        cof[2][0] * nl.x + cof[2][1] * nl.y + cof[2][2] * nl.z,
                    ) * det_sign;
                    let nz = to_zup(nw);
                    if nz.len_sq() <= 1e-18 {
                        return None;
                    }
                    let n = nz.normalized();
                    let rx = parse_glb_vec3(item.get("x")).and_then(xform_dir);
                    AnalyticSurface::Plane {
                        origin: o,
                        normal: n,
                        ref_dir: ortho_ref_dir(n, rx),
                    }
                }
                "cyl" if is_uniform_ortho => {
                    let o = xform_pt(parse_glb_vec3(item.get("o"))?);
                    let a = xform_dir(parse_glb_vec3(item.get("a"))?)?;
                    let rx = parse_glb_vec3(item.get("x")).and_then(xform_dir);
                    let r = item.get("r")?.as_f64()? * uniform_scale;
                    AnalyticSurface::Cylinder {
                        origin: o,
                        axis: a,
                        ref_dir: ortho_ref_dir(a, rx),
                        radius: r,
                    }
                }
                "cone" if is_uniform_ortho => {
                    let o = xform_pt(parse_glb_vec3(item.get("o"))?);
                    let a = xform_dir(parse_glb_vec3(item.get("a"))?)?;
                    let rx = parse_glb_vec3(item.get("x")).and_then(xform_dir);
                    let r = item.get("r")?.as_f64()? * uniform_scale;
                    let sa = item.get("sa")?.as_f64()?;
                    AnalyticSurface::Cone {
                        origin: o,
                        axis: a,
                        ref_dir: ortho_ref_dir(a, rx),
                        base_radius: r,
                        semi_angle: sa,
                    }
                }
                "sphere" if is_uniform_ortho => {
                    let c = xform_pt(parse_glb_vec3(item.get("c"))?);
                    let a = parse_glb_vec3(item.get("a"))
                        .and_then(xform_dir)
                        .unwrap_or(Vec3::Z);
                    let rx = parse_glb_vec3(item.get("x")).and_then(xform_dir);
                    let r = item.get("r")?.as_f64()? * uniform_scale;
                    AnalyticSurface::Sphere {
                        center: c,
                        axis: a,
                        ref_dir: ortho_ref_dir(a, rx),
                        radius: r,
                    }
                }
                "torus" if is_uniform_ortho => {
                    let c = xform_pt(parse_glb_vec3(item.get("c"))?);
                    let a = xform_dir(parse_glb_vec3(item.get("a"))?)?;
                    let rx = parse_glb_vec3(item.get("x")).and_then(xform_dir);
                    let r = item.get("r")?.as_f64()? * uniform_scale;
                    let r2 = item.get("r2")?.as_f64()? * uniform_scale;
                    AnalyticSurface::Torus {
                        center: c,
                        axis: a,
                        ref_dir: ortho_ref_dir(a, rx),
                        major_radius: r,
                        minor_radius: r2,
                    }
                }
                _ => return None,
            };
            surf.is_valid().then_some(surf)
        })
        .collect()
}

fn mat4_det3(m: &[[f64; 4]; 4]) -> f64 {
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
}

pub(crate) fn node_local_matrix(node: &Value) -> [[f64; 4]; 4] {
    if let Some(arr) = node.get("matrix").and_then(|v| v.as_array()) {
        if arr.len() == 16 {
            // glTF column-major matrix
            let mut m = mat4_identity();
            for c in 0..4 {
                for r in 0..4 {
                    m[r][c] = arr[c * 4 + r]
                        .as_f64()
                        .unwrap_or(if r == c { 1.0 } else { 0.0 });
                }
            }
            return m;
        }
    }
    matrix_of(&parts_of(node))
}

/// The shift, the turn and the size of a node.
pub(crate) fn parts_of(node: &Value) -> [f64; 10] {
    let mut parts = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0];
    for (name, start, count) in [("translation", 0, 3), ("rotation", 3, 4), ("scale", 7, 3)] {
        if let Some(given) = node[name].as_array().filter(|given| given.len() == count) {
            for (side, given) in given.iter().enumerate() {
                if let Some(given) = given.as_f64() {
                    parts[start + side] = given;
                }
            }
        }
    }
    parts
}

pub(crate) fn matrix_of(parts: &[f64; 10]) -> [[f64; 4]; 4] {
    let [a, b, c, x, y, z, w, sx, sy, sz] = *parts;
    trs_matrix([a, b, c], [x, y, z, w], [sx, sy, sz])
}

fn trs_matrix(t: [f64; 3], q: [f64; 4], s: [f64; 3]) -> [[f64; 4]; 4] {
    let qlen = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    let (qx, qy, qz, qw) = if qlen > 1e-12 {
        (q[0] / qlen, q[1] / qlen, q[2] / qlen, q[3] / qlen)
    } else {
        (0.0, 0.0, 0.0, 1.0)
    };
    let r00 = 1.0 - 2.0 * (qy * qy + qz * qz);
    let r01 = 2.0 * (qx * qy - qz * qw);
    let r02 = 2.0 * (qx * qz + qy * qw);
    let r10 = 2.0 * (qx * qy + qz * qw);
    let r11 = 1.0 - 2.0 * (qx * qx + qz * qz);
    let r12 = 2.0 * (qy * qz - qx * qw);
    let r20 = 2.0 * (qx * qz - qy * qw);
    let r21 = 2.0 * (qy * qz + qx * qw);
    let r22 = 1.0 - 2.0 * (qx * qx + qy * qy);
    [
        [r00 * s[0], r01 * s[1], r02 * s[2], t[0]],
        [r10 * s[0], r11 * s[1], r12 * s[2], t[1]],
        [r20 * s[0], r21 * s[1], r22 * s[2], t[2]],
        [0.0, 0.0, 0.0, 1.0],
    ]
}

/// The numbers of an accessor, or of a part of one, where the file has them.
pub(crate) struct Rows<'a> {
    bytes: &'a [u8],
    stride: usize,
    kind: usize,
    size: usize,
    is_share: bool,
}

impl<'a> Rows<'a> {
    /// `None` when they do not fit in their buffer. `is_share` is for whole numbers that stand for -1 to 1.
    pub fn of(views: &[Value], buffers: &[&'a [u8]], of: &Value, kind: &Value, is_share: bool, count: usize, width: usize) -> Option<Self> {
        let given = |value: &Value, usual: usize| if value.is_null() { Some(usual) } else { index(value) };
        let view = views.get(index(&of["bufferView"])?)?;
        let kind = index(kind)?;
        let size = match kind { 5120 | 5121 => 1, 5122 | 5123 => 2, 5125 | 5126 => 4, _ => return None };
        let stride = given(&view["byteStride"], size * width)?;
        let start = given(&view["byteOffset"], 0)?.checked_add(given(&of["byteOffset"], 0)?)?;
        let bytes = buffers.get(given(&view["buffer"], 0)?)?.get(start..)?;
        let end = count.checked_sub(1)?.checked_mul(stride)?.checked_add(size * width)?;
        // One row has nothing to step to.
        ((count == 1 || stride >= size * width) && end <= bytes.len()).then_some(Self { bytes, stride, kind, size, is_share })
    }

    /// Reads the numbers of a row, from one of them on. Each call costs time, and a file has millions of numbers.
    pub fn fill(&self, row: usize, from: usize, all: &mut [f64]) {
        let mut at = row * self.stride + from * self.size;
        for value in all {
            let raw = &self.bytes[at..at + self.size];
            at += self.size;
            let (number, whole) = match self.kind {
                5120 => (f64::from(raw[0] as i8), 127.0),
                5121 => (f64::from(raw[0]), 255.0),
                5122 => (f64::from(i16::from_le_bytes([raw[0], raw[1]])), 32767.0),
                5123 => (f64::from(u16::from_le_bytes([raw[0], raw[1]])), 65535.0),
                kind => {
                    let four = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]);
                    *value = if kind == 5126 { f64::from(f32::from_bits(four)) } else { f64::from(four) };
                    continue;
                }
            };
            *value = if self.is_share { (number / whole).max(-1.0) } else { number };
        }
    }
}

/// Expand a GPU batch before the ordinary world-space mesh import and welding steps.
fn gpu_instance_matrices(
    extension: &Value,
    accessors: &[Value],
    views: &[Value],
    buffers: &[&[u8]],
    remaining: usize,
) -> Result<Vec<[[f64; 4]; 4]>, String> {
    let attrs = extension["attributes"]
        .as_object()
        .ok_or("missing GPU instance attributes")?;
    let mut transforms = Vec::new();
    for (semantic, at) in attrs {
        let acc = accessors.get(index(at).ok_or("invalid instance accessor")?).ok_or("missing instance accessor")?;
        let count = index(&acc["count"]).ok_or("invalid instance count")?;
        if count == 0 || count > remaining {
            return Err("GLB instance count outside import budget".into());
        }
        if transforms.is_empty() {
            transforms.resize(count, ([0.0; 3], [0.0, 0.0, 0.0, 1.0], [1.0; 3]));
        } else if transforms.len() != count {
            return Err("inconsistent GPU instance counts".into());
        }
        let rotation = semantic == "ROTATION";
        if !rotation && semantic != "TRANSLATION" && semantic != "SCALE" {
            continue; // Custom attributes still determine the batch count.
        }
        let component = acc["componentType"]
            .as_u64()
            .ok_or("missing instance component type")?;
        if component != 5126 && !(rotation && matches!(component, 5120 | 5122) && acc["normalized"] == true) {
            return Err(format!("unsupported {semantic} component type"));
        }
        let lanes = if rotation { 4 } else { 3 };
        if acc["type"] != (if rotation { "VEC4" } else { "VEC3" }) || acc.get("sparse").is_some() {
            return Err(format!("unsupported {semantic} accessor layout"));
        }
        let rows = Rows::of(views, buffers, acc, &acc["componentType"], true, count, lanes).ok_or("instance accessor out of bounds")?;
        for (i, (translation, quaternion, scale)) in transforms.iter_mut().enumerate() {
            let values: &mut [f64] = match semantic.as_str() {
                "TRANSLATION" => translation,
                "ROTATION" => quaternion,
                _ => scale,
            };
            rows.fill(i, 0, values);
            if values.iter().any(|value| !value.is_finite()) {
                return Err("non-finite GPU instance transform".into());
            }
        }
    }
    if transforms.is_empty() {
        return Err("empty GPU instance attributes".into());
    }
    Ok(transforms
        .into_iter()
        .map(|(t, q, s)| trs_matrix(t, q, s))
        .collect())
}

/// Import a glTF 2.0 binary `.glb` mesh from bytes (positions, triangle indices, node transforms, PBR materials).
/// By default (`yup_override = None`), converts glTF 2.0 Y-up coordinates into Alchemesh's Z-up convention
/// `(x, y, z) -> (x, -z, y)`, while auto-detecting legacy `sculta-core 0.2`/`0.4` Z-up exports.
pub fn read_glb_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    read_glb_bytes_with_opts(bytes, None)
}

/// Import a glTF 2.0 binary `.glb` mesh from bytes with an optional explicit `yup` axis override.
pub fn read_glb_bytes_with_opts(
    bytes: &[u8],
    yup_override: Option<bool>,
) -> Result<PolyMesh, String> {
    read_glb_with_warnings(bytes, yup_override, &mut GlbImportWarnings::default())
}

pub(crate) fn read_glb_with_warnings(
    bytes: &[u8],
    yup_override: Option<bool>,
    warnings: &mut GlbImportWarnings,
) -> Result<PolyMesh, String> {
    read_glb_geometry(bytes, yup_override, false, None, warnings)?
        .pop()
        .map(|(_, _, mesh)| mesh)
        .ok_or_else(|| "GLB contained no triangle meshes".into())
}

/// Read the active glTF scene as named static geometry in world coordinates.
/// Collision and lower-detail nodes are excluded from the CAD view.
pub fn read_glb_parts(
    bytes: &[u8],
    yup_override: Option<bool>,
) -> Result<Vec<(String, PolyMesh)>, String> {
    Ok(read_glb_parts_with_groups(bytes, yup_override)?
        .into_iter()
        .map(|(name, _, mesh)| (name, mesh))
        .collect())
}

/// Like [`read_glb_parts`], but skips quad reconstruction so emitted triangle boundaries
/// from the GLB primitives are preserved.
pub fn read_glb_triangle_parts(
    bytes: &[u8],
    yup_override: Option<bool>,
) -> Result<Vec<(String, PolyMesh)>, String> {
    Ok(read_glb_geometry_with_quads(
        bytes,
        yup_override,
        true,
        None,
        &mut GlbImportWarnings::default(),
        false,
        None,
    )?
    .into_iter()
    .map(|(name, _, mesh)| (name, mesh))
    .collect())
}

/// Like [`read_glb_parts`], plus each part's group path: the names of its ancestor nodes joined
/// with `/` (empty at the scene root; unnamed ancestors are skipped), as `Scene::set_part_group` takes it.
pub fn read_glb_parts_with_groups(
    bytes: &[u8],
    yup_override: Option<bool>,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    read_glb_geometry(
        bytes,
        yup_override,
        true,
        None,
        &mut GlbImportWarnings::default(),
    )
}

fn is_helper_node(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    name.starts_with("UCX_")
        || name.rsplit('_').next().is_some_and(|suffix| {
            suffix
                .strip_prefix("LOD")
                .and_then(|level| level.parse::<u32>().ok())
                .is_some_and(|level| level > 0)
        })
}

/// Rows of a 2D affine UV transform: `u' = r[0]*u + r[1]*v + r[2]` for each row `r`.
type UvTransform = [[f64; 3]; 2];

/// `KHR_texture_transform` on a glTF `textureInfo` as `offset * rotation * scale` in the file's
/// UV space (V down); the identity without the extension.
fn texture_transform(info: Option<&Value>) -> UvTransform {
    let ext = info.map_or(&Value::Null, |i| &i["extensions"]["KHR_texture_transform"]);
    let pair =
        |key: &str, default: f64| [0usize, 1].map(|i| ext[key][i].as_f64().unwrap_or(default));
    let (offset, scale) = (pair("offset", 0.0), pair("scale", 1.0));
    let (sin, cos) = ext["rotation"].as_f64().unwrap_or(0.0).sin_cos();
    [
        [cos * scale[0], sin * scale[1], offset[0]],
        [-sin * scale[0], cos * scale[1], offset[1]],
    ]
}

/// Optional per-vertex `TEXCOORD_0` (glTF 2.0 "Vertex Attributes": VEC2 as float32, unorm8 or unorm16),
/// moved by `xf` (the `KHR_texture_transform` the material's images sample it through) and
/// flipped to Alchemesh's V-up convention so the GLB writer's `1 - v` gives back the transformed values.
/// A layout this reader does not handle (another type, a count that is not POSITION's, no bufferView) drops the UVs.
fn read_texcoord0(
    prim: &Value,
    accessors: &[Value],
    buffer_views: &[Value],
    buffers: &[&[u8]],
    pos_count: usize,
    xf: &UvTransform,
) -> Result<Option<Vec<[f32; 2]>>, String> {
    let Some(acc_i) = prim
        .get("attributes")
        .and_then(|a| a.get("TEXCOORD_0"))
        .and_then(|v| v.as_u64())
    else {
        return Ok(None);
    };
    let acc = accessors
        .get(acc_i as usize)
        .ok_or("GLB TEXCOORD_0 accessor OOB")?;
    // No bufferView means zeros or sparse data (glTF 2.0 "Accessors"): nothing worth keeping.
    let Some(bv_i) = acc.get("bufferView").and_then(|v| v.as_u64()) else {
        return Ok(None);
    };
    buffer_views.get(bv_i as usize).ok_or("GLB TEXCOORD_0 bufferView OOB")?;
    let is_share = acc["normalized"] == true;
    let is_known = matches!((index(&acc["componentType"]), is_share), (Some(5126), _) | (Some(5121 | 5123), true));
    if !is_known || index(&acc["count"]) != Some(pos_count) || acc["type"].as_str() != Some("VEC2") {
        return Ok(None);
    }
    let Some(rows) = Rows::of(buffer_views, buffers, acc, &acc["componentType"], true, pos_count, 2) else {
        return Ok(None);
    };
    let comp = |value: f64| f64::from(if (value as f32).is_finite() { value as f32 } else { 0.0 });
    Ok(Some(
        (0..pos_count)
            .map(|i| {
                let mut own = [0.0; 2];
                rows.fill(i, 0, &mut own);
                let [u, v] = own.map(comp);
                let [u, v] = xf.map(|r| {
                    let t = (r[0] * u + r[1] * v + r[2]) as f32;
                    if t.is_finite() {
                        t
                    } else {
                        0.0
                    }
                });
                [u, 1.0 - v]
            })
            .collect(),
    ))
}

/// An image's media type and encoded bytes.
type ImageBytes = (&'static str, FileBytes);

/// The glTF images read so far (media type and bytes, or None when one cannot be kept), and
/// how many more image bytes may be copied: never more than the binary chunk holds, however
/// many images point at the same bytes.
struct ImageCache {
    images: FastMap<usize, Option<ImageBytes>>,
    budget: usize,
}

// An extension can override the UV set on the textureInfo.
fn texture_uv_set(info: &Value) -> u64 {
    info["extensions"]["KHR_texture_transform"]
        .get("texCoord")
        .or_else(|| info.get("texCoord"))
        .and_then(Value::as_u64)
        .unwrap_or(0)
}

/// The image a glTF `textureInfo` points at, kept as its PNG or JPEG bytes with its sampler.
/// Dropped (None) when it samples another UV set than `TEXCOORD_0`, lives outside the GLB
/// binary chunk, or is not PNG or JPEG. `images` keeps one shared copy per glTF image.
fn read_texture(
    info: Option<&Value>,
    gltf: &Value,
    buffer_views: &[Value],
    buffers: &[&[u8]],
    folder: Option<Folder>,
    cache: &mut ImageCache,
) -> Option<Texture> {
    let info = info?;
    if texture_uv_set(info) != 0 {
        return None;
    }
    let tex = gltf
        .get("textures")?
        .get(usize::try_from(info.get("index")?.as_u64()?).ok()?)?;
    let src = usize::try_from(tex.get("source")?.as_u64()?).ok()?;
    let img = gltf.get("images")?.get(src)?;
    let budget = &mut cache.budget;
    let (mime, data) = cache
        .images
        .entry(src)
        .or_insert_with(|| {
            let owned: Vec<u8>;
            let bytes: &[u8] = if let Some(bv_idx) = img.get("bufferView").and_then(Value::as_u64) {
                let bv = buffer_views.get(usize::try_from(bv_idx).ok()?)?;
                let bin = buffer_slice(bv, buffers).ok()?;
                let off =
                    usize::try_from(bv.get("byteOffset").and_then(Value::as_u64).unwrap_or(0))
                        .ok()?;
                let len = usize::try_from(bv.get("byteLength")?.as_u64()?).ok()?;
                bin.get(off..off.checked_add(len)?)?
            } else {
                let uri = img.get("uri").and_then(Value::as_str)?;
                owned = resolve_gltf_uri_bytes(uri, folder, *budget).ok()?;
                &owned
            };
            // glTF 2.0 "Images": the first bytes identify the format.
            let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "image/png"
            } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
                "image/jpeg"
            } else {
                return None;
            };
            *budget = budget.checked_sub(bytes.len())?;
            Some((mime, Arc::new(bytes.to_vec())))
        })
        .clone()?;
    let sampler = tex
        .get("sampler")
        .and_then(Value::as_u64)
        .and_then(|i| gltf.get("samplers")?.get(usize::try_from(i).ok()?))
        .map(|s| {
            ["magFilter", "minFilter", "wrapS", "wrapT"].map(|k| {
                s.get(k)
                    .and_then(Value::as_u64)
                    .and_then(|v| u16::try_from(v).ok())
                    .unwrap_or(0)
            })
        })
        .unwrap_or([0; 4]);
    let name = img
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Some(Texture {
        under: None,
        name,
        mime,
        data,
        sampler,
    })
}

pub(crate) type GroupFrames = HashMap<String, crate::instancing::Trs>;

fn rigid_frame(m: [[f64; 4]; 4], yup: bool) -> Option<crate::instancing::Trs> {
    if m[3] != [0., 0., 0., 1.] {
        return None;
    }
    let linear = std::array::from_fn(|i| [m[i][0], m[i][1], m[i][2]]);
    let t = Vec3::new(m[0][3], m[1][3], m[2][3]);
    let mut frame = crate::instancing::Trs::from_mat3_translation(linear, t)?;
    // Check the original columns before accepting the orthonormalized rotation.
    if linear
        .iter()
        .flatten()
        .zip(frame.rotation_mat3().iter().flatten())
        .any(|(a, b)| (a - b).abs() > 1e-6)
    {
        return None;
    }
    frame.scale = [1.; 3];
    if yup {
        // Inverse of Trs::to_gltf_space, including the quaternion vector part.
        let [x, y, z, w] = frame.rotation;
        frame.rotation = [x, -z, y, w];
        frame.translation = [t.x, -t.z, t.y];
    }
    Some(frame)
}

/// Names that a format gives to what its reader leaves out, each with the kind that the message says.
pub(crate) type LeftOut = [(&'static str, &'static str)];

/// Names that a file gives, each once and with how often it comes. A file can have any number of them, of any length.
#[derive(Default)]
pub(crate) struct Counted {
    names: Vec<(String, usize)>,
    has_others: bool,
}

impl Counted {
    const MOST: usize = 8;

    pub(crate) fn add(&mut self, name: &str) {
        if let Some((_, times)) = self.names.iter_mut().find(|(said, _)| said == name) {
            *times += 1;
        } else if self.names.len() < Self::MOST {
            self.names.push((name.into(), 1));
        } else {
            self.has_others = true;
        }
    }

    /// Such as `REGION (3)`.
    pub(crate) fn said(&self) -> impl Iterator<Item = String> + '_ {
        let names = self.names.iter().map(|(name, times)| if *times > 1 { format!("{name} ({times})") } else { name.clone() });
        names.chain(self.has_others.then(|| "and others".into()))
    }
}

/// A name of a file, short enough for a message and on one line.
pub(crate) fn short_name(name: &str) -> String {
    name.chars().filter(|c| !c.is_control() && *c != '"').take(40).collect()
}

/// What a file has and its import does not, each kind once and in encounter order.
#[derive(Default)]
pub struct GlbImportWarnings {
    /// Such as `DAE`. Empty stands for `GLB`.
    format: &'static str,
    kinds: Vec<&'static str>,
    /// What the reader does not know, by the name that the file gives it.
    unknown: Counted,
    /// How the reader took something that the file leaves open.
    notes: Vec<String>,
    /// The clips of a glTF file, as `clip=` calls them
    pub(crate) clips: Vec<String>,
}

impl GlbImportWarnings {
    pub(crate) const fn of(format: &'static str) -> Self {
        Self { format, kinds: Vec::new(), unknown: Counted { names: Vec::new(), has_others: false }, notes: Vec::new(), clips: Vec::new() }
    }

    /// Say once how something that the file leaves open was read, and why.
    pub(crate) fn note(&mut self, note: &str) {
        if !self.notes.iter().any(|said| said == note) {
            self.notes.push(note.into());
        }
    }

    /// Whether the file has this kind, which the part does not keep.
    pub(crate) fn has(&self, kind: &str) -> bool {
        self.kinds.contains(&kind)
    }

    pub(crate) fn record(&mut self, kind: &'static str) {
        if !self.kinds.contains(&kind) {
            self.kinds.push(kind);
        }
    }

    /// Record something that the reader does not know.
    pub(crate) fn unknown(&mut self, name: &str) {
        self.unknown.add(name);
    }

    /// Record the kind of `name` when the reader leaves it out.
    pub(crate) fn seen(&mut self, name: &str, left_out: &LeftOut) {
        if let Some((_, kind)) = left_out.iter().find(|(left, _)| *left == name) {
            self.record(kind);
        }
    }

    fn material(&mut self, mat: &Value, kept_finish: bool) {
        if mat.get("normalTexture").is_some() {
            self.record("normal maps");
        }
        if mat.get("occlusionTexture").is_some() {
            self.record("occlusion maps");
        }
        if !kept_finish && mat["pbrMetallicRoughness"]
            .get("metallicRoughnessTexture")
            .is_some()
        {
            self.record("metallic-roughness maps");
        }
    }

    fn dropped_image(&mut self, info: &Value, kind: &'static str) {
        if texture_uv_set(info) != 0 {
            self.record("textures sampled from TEXCOORD_1+");
        } else {
            self.record(kind);
        }
    }

    /// Says which word of `load()` keeps the clips.
    pub(crate) fn offer_clips(&mut self) {
        if let [first, others @ ..] = &self.clips[..] {
            let others = if others.is_empty() { String::new() } else { format!(". It also has {}", crate::recording::quoted(others, 8)) };
            self.note(&format!("has a movement, which clip=\"{first}\" in load() keeps{others}"));
        }
    }

    /// The same for a file whose clips and skeleton stay. What else it has is in a `.glb` again, and nowhere else.
    pub(crate) fn message_of_clip(&mut self) -> Option<String> {
        let (mut gone, mut only) = (Vec::new(), String::new());
        for kind in std::mem::take(&mut self.kinds) {
            match kind {
                "animations" | "skeletons and skin weights" | "morph targets" => {}
                "cameras" | "lights" => gone.push(kind),
                kind => {
                    only += if only.is_empty() { "" } else { ", " };
                    only += kind;
                }
            }
        }
        self.kinds = gone;
        if !only.is_empty() {
            self.note(&format!("features that only a .glb keeps, and nothing here shows: {only}"));
        }
        self.message()
    }

    /// Format one diagnostic after a successful import.
    pub fn message(&self) -> Option<String> {
        let format = if self.format.is_empty() { "GLB" } else { self.format };
        let kinds: Vec<String> = self.kinds.iter().map(|kind| (*kind).into()).chain(self.unknown.said()).collect();
        let left_out = (!kinds.is_empty()).then(|| format!("{format} features not kept on import: {}", kinds.join(", ")));
        let said: Vec<String> = self.notes.iter().map(|note| format!("{format} {note}")).chain(left_out).collect();
        (!said.is_empty()).then(|| said.join(". "))
    }
}

fn buffer_slice<'a>(bv: &Value, buffers: &'a [&'a [u8]]) -> Result<&'a [u8], String> {
    let idx = bv
        .get("buffer")
        .and_then(Value::as_u64)
        .and_then(|v| usize::try_from(v).ok())
        .unwrap_or(0);
    buffers
        .get(idx)
        .copied()
        .ok_or_else(|| format!("glTF bufferView references missing buffer {idx}"))
}

/// Where a file was read from, for the files that it names.
#[derive(Clone, Copy)]
pub(crate) struct Folder<'a> {
    pub dir: &'a Path,
    /// The folders that may be read. Empty means every folder.
    pub roots: &'a [PathBuf],
}

fn resolve_gltf_uri_bytes(
    uri: &str,
    folder: Option<Folder>,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    if let Some(rest) = uri.strip_prefix("data:") {
        let Some((_, payload)) = rest.split_once(";base64,") else {
            return Err("glTF data URI must use base64 encoding".into());
        };
        return crate::codecs::base64_decode(payload, max_bytes);
    }
    let Some(Folder { dir, roots }) = folder else {
        return Err(format!(
            "glTF external URI '{uri}' cannot be loaded from raw bytes; embed as a data URI or load from a file path"
        ));
    };
    let rel = Path::new(uri);
    if rel.is_absolute()
        || !rel.components().all(|c| {
            matches!(
                c,
                std::path::Component::Normal(_) | std::path::Component::CurDir
            )
        })
    {
        return Err(format!(
            "glTF external URI '{uri}' must be a safe relative path"
        ));
    }
    let full = dir.join(rel);
    // The path has no `..`, and a link can still lead out of the folder.
    crate::fs_roots::check_inside_roots(roots, &full.to_string_lossy(), "glTF external file")?;
    use std::io::Read;
    let file = std::fs::File::open(&full)
        .map_err(|e| format!("read glTF buffer '{}': {e}", full.display()))?;
    let mut out = Vec::new();
    file.take(max_bytes as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|e| format!("read glTF buffer '{}': {e}", full.display()))?;
    if out.len() > max_bytes {
        return Err(format!(
            "glTF external buffer '{uri}' exceeds max import size ({max_bytes} bytes)"
        ));
    }
    Ok(out)
}

struct GltfSources<'a> {
    buffers: &'a [&'a [u8]],
    folder: Option<Folder<'a>>,
    image_budget: usize,
    restore_quads: bool,
}

pub(crate) fn read_glb_geometry(
    bytes: &[u8],
    yup_override: Option<bool>,
    separate_parts: bool,
    frames: Option<&mut GroupFrames>,
    warnings: &mut GlbImportWarnings,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    read_glb_geometry_with_quads(bytes, yup_override, separate_parts, frames, warnings, true, None)
}

/// Reads a `.glb` at one of its clips. Each point is where it is in its mesh, and the recording knows what it follows.
pub(crate) fn read_glb_that_moves(bytes: &[u8], yup: Option<bool>, recording: &mut Recording, warnings: &mut GlbImportWarnings) -> Result<PolyMesh, String> {
    let parts = read_glb_geometry_with_quads(bytes, yup, false, None, warnings, true, Some(recording))?;
    parts.into_iter().next().map(|(_, _, mesh)| mesh).ok_or_else(|| "it has no triangles".to_string())
}

/// The text and the numbers of a `.glb`.
pub(crate) fn glb_chunks(bytes: &[u8]) -> Result<(&[u8], &[u8]), String> {
    if bytes.len() < 20 {
        return Err("GLB too short".into());
    }
    let word = |at: usize| u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    if word(0) != 0x4654_6C67 {
        return Err("GLB invalid magic header (expected 'glTF')".into());
    }
    if word(4) != 2 {
        return Err(format!("unsupported GLB version {} (expected 2)", word(4)));
    }
    let mut off = 12usize;
    let (mut json, mut bin) = (None, None);
    while bytes.len().saturating_sub(off) >= 8 {
        let (length, kind) = (word(off) as usize, word(off + 4));
        off += 8;
        let end = off.checked_add(length).ok_or("GLB chunk length overflow")?;
        let chunk = bytes.get(off..end).ok_or("GLB chunk length out of bounds")?;
        match kind {
            0x4E4F_534A => json = Some(chunk),
            0x004E_4942 => bin = Some(chunk),
            _ => {}
        }
        off = end;
    }
    Ok((json.ok_or("GLB missing JSON chunk")?, bin.ok_or("GLB missing BIN chunk")?))
}

fn read_glb_geometry_with_quads(
    bytes: &[u8],
    yup_override: Option<bool>,
    separate_parts: bool,
    frames: Option<&mut GroupFrames>,
    warnings: &mut GlbImportWarnings,
    restore_quads: bool,
    moving: Option<&mut Recording>,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    check_file_size("GLB", bytes)?;
    let (json_bytes, bin) = glb_chunks(bytes)?;
    let gltf: Value =
        serde_json::from_slice(json_bytes).map_err(|e| format!("GLB JSON parse: {e}"))?;
    let mut moving = moving;
    if let Some(recording) = moving.as_deref_mut() {
        recording.read(&gltf, bin)?;
    }
    let buffers = [bin];
    let sources = GltfSources {
        buffers: &buffers,
        folder: None,
        image_budget: bin.len(),
        restore_quads,
    };
    read_gltf_document(
        &gltf,
        &sources,
        yup_override,
        separate_parts,
        frames,
        warnings,
        moving,
    )
}

pub(crate) fn read_gltf_geometry(
    bytes: &[u8],
    folder: Option<Folder>,
    yup_override: Option<bool>,
    separate_parts: bool,
    frames: Option<&mut GroupFrames>,
    warnings: &mut GlbImportWarnings,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    let max_bytes = max_import_bytes();
    if bytes.len() > max_bytes.saturating_mul(2) {
        return Err(format!(
            "glTF JSON exceeds max size ({} bytes)",
            max_bytes.saturating_mul(2)
        ));
    }
    let gltf: Value = serde_json::from_slice(bytes).map_err(|e| format!("glTF JSON parse: {e}"))?;
    let mut owned_buffers: Vec<Vec<u8>> = Vec::new();
    let mut remaining = max_bytes;
    if let Some(buf_arr) = gltf.get("buffers").and_then(Value::as_array) {
        for (i, buf) in buf_arr.iter().enumerate() {
            let uri = buf
                .get("uri")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("glTF buffer[{i}] missing 'uri'"))?;
            let decoded = resolve_gltf_uri_bytes(uri, folder, remaining)?;
            remaining = remaining.saturating_sub(decoded.len());
            owned_buffers.push(decoded);
        }
    }
    let refs: Vec<&[u8]> = owned_buffers.iter().map(Vec::as_slice).collect();
    let total_bufs: usize = refs.iter().map(|b| b.len()).sum();
    let sources = GltfSources {
        buffers: &refs,
        folder,
        image_budget: total_bufs.max(bytes.len()).min(max_bytes),
        restore_quads: true,
    };
    read_gltf_document(
        &gltf,
        &sources,
        yup_override,
        separate_parts,
        frames,
        warnings,
        None,
    )
}

fn read_gltf_document(
    gltf: &Value,
    sources: &GltfSources<'_>,
    yup_override: Option<bool>,
    separate_parts: bool,
    mut frames: Option<&mut GroupFrames>,
    warnings: &mut GlbImportWarnings,
    mut moving: Option<&mut Recording>,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    let buffers = sources.buffers;
    let folder = sources.folder;
    let image_budget = sources.image_budget;
    // Optional compression can coexist with uncompressed fallback data.
    if let Some(required) = gltf.get("extensionsRequired").and_then(Value::as_array) {
        for name in required.iter().filter_map(Value::as_str) {
            let hint = match name {
                "KHR_draco_mesh_compression" | "EXT_meshopt_compression" => {
                    "Write an uncompressed copy first with `gltf-transform copy in.glb out.glb`."
                }
                "KHR_meshopt_compression" => {
                    "Write an uncompressed, optimized copy with `gltfpack -i in.glb -o out.glb -noq`."
                }
                _ => continue,
            };
            return Err(format!(
                "GLB requires glTF extension '{name}', which this importer cannot decode. {hint}"
            ));
        }
    }

    // Determine whether to convert glTF Y-up -> Alchemesh Z-up: (x, y, z) -> (x, -z, y).
    // Standard glTF 2.0 is strictly Y-up; legacy sculta-core 0.2/0.4 GLBs without the `yup` flag in `asset.extras`
    // were emitted Z-up and are preserved transparently for backwards compatibility.
    let convert_yup = if let Some(explicit) = yup_override {
        explicit
    } else if let Some(flag) = gltf
        .get("asset")
        .and_then(|a| a.get("extras"))
        .and_then(|e| own_extra(e, "yup"))
        .and_then(|v| v.as_bool())
    {
        flag
    } else {
        let gen = gltf
            .get("asset")
            .and_then(|a| a.get("generator"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        // `alchemesh-core 0.4` is the renamed `sculta-core 0.4` and is read the same way.
        !["sculta-core 0.2", "sculta-core 0.4", "alchemesh-core 0.4"]
            .iter()
            .any(|old| gen.starts_with(old))
    };

    if let Some(recording) = moving.as_deref_mut() {
        recording.is_yup = convert_yup;
    }

    let accessors = gltf
        .get("accessors")
        .and_then(|v| v.as_array())
        .ok_or("GLB missing accessors")?;
    let buffer_views = gltf
        .get("bufferViews")
        .and_then(|v| v.as_array())
        .ok_or("GLB missing bufferViews")?;
    let meshes_arr = gltf
        .get("meshes")
        .and_then(|v| v.as_array())
        .ok_or("GLB missing meshes")?;
    let mats_arr = gltf.get("materials").and_then(|v| v.as_array());

    if gltf["animations"].as_array().is_some_and(|all| !all.is_empty()) {
        warnings.record("animations");
        warnings.clips = crate::recording::names_of(gltf);
    }

    // Build node world transforms -> (mesh_idx, world_matrix) starting from active scene roots
    let mut mesh_instances = Vec::new();
    // Share parent links across siblings and GPU instances. Only build a path
    // string when we actually return a named part.
    let mut ancestors: Vec<(&str, Option<usize>)> = Vec::new();
    // Indexed by the same parent links as ancestors, allocated only on opt-in.
    let mut frame_paths: Vec<String> = Vec::new();
    let mut path_budget = max_import_bytes();
    let active_scene_idx = gltf.get("scene").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let active_scene = gltf
        .get("scenes")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.get(active_scene_idx).or_else(|| arr.first()));
    if let Some(nodes) = gltf.get("nodes").and_then(|v| v.as_array()) {
        // (node, parent world matrix, depth, nearest named ancestor)
        let mut stack = Vec::new();
        if let Some(root_nodes) = active_scene
            .and_then(|sc| sc.get("nodes"))
            .and_then(|v| v.as_array())
        {
            for rn in root_nodes.iter().rev() {
                if let Some(ri) = rn.as_u64().map(|x| x as usize) {
                    if ri < nodes.len() {
                        stack.push((ri, mat4_identity(), 0, None));
                    }
                }
            }
        }
        if active_scene.is_none() {
            let mut has_parent = vec![false; nodes.len()];
            for n in nodes {
                if let Some(ch) = n.get("children").and_then(|v| v.as_array()) {
                    for c in ch {
                        if let Some(ci) = c.as_u64().map(|x| x as usize) {
                            if ci < has_parent.len() {
                                has_parent[ci] = true;
                            }
                        }
                    }
                }
            }
            for (i, &hp) in has_parent.iter().enumerate() {
                if !hp {
                    stack.push((i, mat4_identity(), 0, None));
                }
            }
        }
        const MAX_GLB_NODE_VISITS: usize = 16_384;
        const MAX_GLB_MESH_INSTANCES: usize = 4_096;
        let mut visits = 0usize;
        while let Some((ni, parent_m, depth, group)) = stack.pop() {
            if frames.is_some() && depth > 64 {
                return Err("group frame nesting exceeds 64".into());
            }
            if depth > 64 || ni >= nodes.len() {
                continue;
            }
            visits += 1;
            if visits > MAX_GLB_NODE_VISITS {
                return Err(format!(
                    "GLB node hierarchy exceeds max traversal budget ({MAX_GLB_NODE_VISITS}; possible cycle or DAG blowup)"
                ));
            }
            if frames.is_some()
                && nodes[ni]["extensions"]
                    .get("EXT_mesh_gpu_instancing")
                    .is_some()
            {
                return Err("frames=true does not support GPU instancing".into());
            }
            if nodes[ni].get("camera").is_some() {
                warnings.record("cameras");
            }
            if nodes[ni].get("skin").is_some() {
                warnings.record("skeletons and skin weights");
            }
            if nodes[ni]["extensions"].get("KHR_lights_punctual").is_some() {
                warnings.record("lights");
            }
            let local = node_local_matrix(&nodes[ni]);
            let world = mat4_mul(&parent_m, &local);
            if let Some(mi) = nodes[ni].get("mesh").and_then(|v| v.as_u64()) {
                if mesh_instances.len() >= MAX_GLB_MESH_INSTANCES {
                    return Err(format!(
                        "GLB exceeds max mesh instance budget ({MAX_GLB_MESH_INSTANCES})"
                    ));
                }
                let mesh_idx = mi as usize;
                let name = nodes[ni]
                    .get("name")
                    .and_then(Value::as_str)
                    .or_else(|| meshes_arr.get(mesh_idx)?.get("name")?.as_str());
                if let Some(ext) = nodes[ni]["extensions"].get("EXT_mesh_gpu_instancing") {
                    let remaining = MAX_GLB_MESH_INSTANCES - mesh_instances.len();
                    for transform in
                        gpu_instance_matrices(ext, accessors, buffer_views, buffers, remaining)?
                    {
                        mesh_instances.push((mesh_idx, mat4_mul(&world, &transform), name, group, ni));
                    }
                } else {
                    mesh_instances.push((mesh_idx, world, name, group, ni));
                }
            }
            if let Some(ch) = nodes[ni].get("children").and_then(|v| v.as_array()) {
                if ch.is_empty() {
                    continue;
                }
                if let Some(map) = frames.as_deref_mut() {
                    let segment = nodes[ni]["name"]
                        .as_str()
                        .map(str::trim)
                        .filter(|n| !n.is_empty() && !n.contains('/'))
                        .ok_or("frames=true needs named parents without '/'")?;
                    if nodes[ni].get("mesh").is_some() {
                        return Err("frames=true needs mesh-free parents".into());
                    }
                    let prefix = group.map_or("", |i: usize| frame_paths[i].as_str());
                    path_budget = path_budget
                        .checked_sub(prefix.len() + 1 + segment.len())
                        .ok_or("GLB group frames exceed the import size budget")?;
                    let path = if prefix.is_empty() {
                        segment.to_owned()
                    } else {
                        format!("{prefix}/{segment}")
                    };
                    let frame = rigid_frame(world, convert_yup).ok_or_else(|| {
                        format!("frames=true requires a rigid transform on '{path}'")
                    })?;
                    if map.insert(path.clone(), frame).is_some() {
                        return Err(format!("ambiguous group frame '{path}'"));
                    }
                    frame_paths.push(path);
                }
                let child_group = match nodes[ni].get("name").and_then(Value::as_str).map(str::trim)
                {
                    Some(own) if separate_parts && !own.is_empty() => {
                        ancestors.push((own, group));
                        Some(ancestors.len() - 1)
                    }
                    _ => group,
                };
                for c in ch {
                    if let Some(ci) = c.as_u64() {
                        if let Ok(ci_usize) = usize::try_from(ci) {
                            stack.push((ci_usize, world, depth + 1, child_group));
                        }
                    }
                }
            }
        }
    }
    if mesh_instances.is_empty() {
        if active_scene.is_some() {
            return Err("selected GLB scene contains no triangle meshes".into());
        }
        for (i, mesh) in meshes_arr.iter().enumerate() {
            mesh_instances.push((
                i,
                mat4_identity(),
                mesh.get("name").and_then(Value::as_str),
                None,
                0,
            ));
        }
    }

    let mut out = PolyMesh::new();
    let mut weld: FastMap<(i64, i64, i64), usize> = FastMap::default();
    let mut weld_quant: Option<f64> = None;
    let mut mat_map: FastMap<usize, (u16, UvTransform)> = FastMap::default();
    let mut images = ImageCache {
        images: FastMap::default(),
        budget: image_budget,
    };

    let mut parts = Vec::new();
    let mut names = HashSet::new();
    let mut face_count = 0;
    let mut vertex_count = 0;
    for (mesh_idx, world_m, name, group, node) in mesh_instances {
        if separate_parts && name.is_some_and(is_helper_node) {
            continue;
        }
        let Some(mobj) = meshes_arr.get(mesh_idx) else {
            continue;
        };
        let Some(prims) = mobj.get("primitives").and_then(|v| v.as_array()) else {
            continue;
        };
        let is_mirrored = mat4_det3(&world_m) < 0.0;
        // What bends is no plane or cylinder any more.
        let parsed_surfs = if moving.is_some() { Vec::new() } else { parse_glb_alchemesh_surfaces(mobj, &world_m, convert_yup) };
        let mut surf_id_map: Vec<Option<u32>> = vec![None; parsed_surfs.len()];
        for (prim_idx, prim) in prims.iter().enumerate() {
            let mut flip_winding = is_mirrored;
            // TRIANGLES (default), TRIANGLE_STRIP or TRIANGLE_FAN.
            let mode = prim.get("mode").and_then(|v| v.as_u64()).unwrap_or(4);
            if !matches!(mode, 4..=6) {
                warnings.record("lines and points");
                continue;
            }
            if prim["targets"].as_array().is_some_and(|all| !all.is_empty()) {
                warnings.record("morph targets");
            }
            let Some(pos_acc_i) = prim
                .get("attributes")
                .and_then(|a| a.get("POSITION"))
                .and_then(|v| v.as_u64())
            else {
                continue;
            };
            let pos_acc = accessors
                .get(pos_acc_i as usize)
                .ok_or("GLB POSITION accessor OOB")?;
            // What has more points than a list can have has no place in the buffer either.
            let pos_count = index(&pos_acc["count"]).unwrap_or(0);
            // KHR_mesh_quantization stores positions as (normalized) 8- or 16-bit integers.
            let pos_ctype = pos_acc
                .get("componentType")
                .and_then(|v| v.as_u64())
                .unwrap_or(5126);
            if !matches!(pos_ctype, 5120..=5123 | 5126) {
                return Err(format!("GLB unsupported POSITION componentType {pos_ctype}"));
            }
            let is_share = pos_acc["normalized"] == true;
            let rows = Rows::of(buffer_views, buffers, pos_acc, &pos_ctype.into(), is_share, pos_count, 3).ok_or("GLB POSITION buffer slice out of bounds")?;
            let max_faces = max_import_faces();
            let max_verts = max_faces.saturating_mul(3);
            if pos_count > max_verts {
                return Err(format!(
                    "GLB POSITION vertex count ({pos_count}) exceeds vertex budget ({max_verts}, derived from max face budget {max_faces}). {ADVICE}"
                ));
            }

            if separate_parts {
                vertex_count += pos_count;
                if vertex_count > max_verts {
                    return Err(format!(
                        "GLB scene exceeds total position budget ({max_verts} vertices from max face budget {max_faces}). {ADVICE}"
                    ));
                }
            }

            let mut world_pts: Vec<Vec3> = Vec::with_capacity(pos_count);
            let mut prim_bb = Aabb::empty();
            for i in 0..pos_count {
                let mut own = [0.0; 3];
                rows.fill(i, 0, &mut own);
                let [x, y, z] = own;
                if !x.is_finite() || !y.is_finite() || !z.is_finite() {
                    return Err("GLB contains non-finite vertex".into());
                }
                // What moves is read as it is in its mesh.
                let wp_raw = if moving.is_some() { Vec3::new(x, y, z) } else { mat4_transform_pt(&world_m, Vec3::new(x, y, z)) };
                let wp = if convert_yup && moving.is_none() {
                    Vec3::new(wp_raw.x, -wp_raw.z, wp_raw.y)
                } else {
                    wp_raw
                };
                prim_bb.include(wp);
                world_pts.push(wp);
            }
            let quant = *weld_quant.get_or_insert_with(|| weld_quant_from_aabb(&prim_bb));
            let mut local_v: Vec<usize> = Vec::with_capacity(pos_count);
            if let Some(recording) = moving.as_deref_mut() {
                let bound = recording.bind(gltf, buffers[0], node, prim, &world_pts)?;
                flip_winding = bound.is_mirrored;
                let mut new = Vec::new();
                for (at, wp) in world_pts.iter().enumerate() {
                    local_v.push(*weld.entry(bound.names[at]).or_insert_with(|| {
                        new.push(at);
                        out.add_vert(*wp)
                    }));
                }
                recording.keep(&bound, &world_pts, &new);
            } else {
                for wp in world_pts {
                    let vi = *weld
                        .entry(weld_key_q(wp, quant))
                        .or_insert_with(|| out.add_vert(wp));
                    local_v.push(vi);
                }
            }
            let first_face = out.faces.len();

            // Optional per-vertex COLOR_0 (glTF 2.0 linear VEC3/VEC4 in FLOAT/UNSIGNED_SHORT/UNSIGNED_BYTE)
            let mut local_colors: Option<Vec<[f32; 4]>> = if let Some(col_acc_i) = prim
                .get("attributes")
                .and_then(|a| a.get("COLOR_0"))
                .and_then(|v| v.as_u64())
            {
                let col_acc = accessors
                    .get(col_acc_i as usize)
                    .ok_or("GLB COLOR_0 accessor OOB")?;
                if col_acc["bufferView"].is_null() {
                    return Err("GLB COLOR_0 missing bufferView".into());
                }
                let col_count =
                    usize::try_from(col_acc.get("count").and_then(|v| v.as_u64()).unwrap_or(0))
                        .map_err(|_| "GLB COLOR_0 count overflow")?;
                let ctype = col_acc
                    .get("componentType")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(5126);
                let num_comps: usize = match col_acc.get("type").and_then(|v| v.as_str()) {
                    Some("VEC3") => 3,
                    Some("VEC4") => 4,
                    _ => 0,
                };
                let is_known = col_count == pos_count && num_comps >= 3 && matches!(ctype, 5121 | 5123 | 5126);
                let rows = if is_known { Rows::of(buffer_views, buffers, col_acc, &ctype.into(), true, col_count, num_comps) } else { None };
                rows.map(|rows| {
                    let mut cols = Vec::with_capacity(col_count);
                    for i in 0..col_count {
                        // Most files with colors have one for each point, so this reads them without a step between.
                        let raw = &rows.bytes[i * rows.stride..];
                        let mut lin = [1.0f32; 4];
                        for (side, channel) in lin.iter_mut().enumerate().take(num_comps) {
                            *channel = match ctype {
                                5121 => f32::from(raw[side]) / 255.0,
                                5123 => f32::from(u16::from_le_bytes([raw[2 * side], raw[2 * side + 1]])) / 65535.0,
                                _ => {
                                    let value = f32::from_le_bytes([raw[4 * side], raw[4 * side + 1], raw[4 * side + 2], raw[4 * side + 3]]);
                                    if value.is_finite() { value.clamp(0.0, 1.0) } else { 1.0 }
                                }
                            };
                        }
                        cols.push(crate::export::linear_rgba_to_srgb(lin));
                    }
                    cols
                })
            } else {
                None
            };

            // Optional PBR material, with the UV transform its images sample TEXCOORD_0 through
            let mat: Option<(u16, UvTransform)> = prim
                .get("material")
                .and_then(|v| v.as_u64())
                .map(|mi| mi as usize)
                .and_then(|mi| {
                    if let Some(&cached) = mat_map.get(&mi) {
                        return Some(cached);
                    }
                    let mval = mats_arr?.get(mi)?;
                    let pbr = mval.get("pbrMetallicRoughness");
                    // glTF 2.0: alpha is ignored unless alphaMode is BLEND or MASK (default OPAQUE).
                    let alpha_rule = match mval.get("alphaMode").and_then(|v| v.as_str()) {
                        Some("BLEND") => Some(AlphaRule::Blend),
                        Some("MASK") => Some(AlphaRule::Mask(
                            mval.get("alphaCutoff").and_then(|v| v.as_f64()).unwrap_or(0.5) as f32,
                        )),
                        _ => None,
                    };
                    let col = pbr
                        .and_then(|p| p.get("baseColorFactor"))
                        .and_then(|v| v.as_array())
                        .filter(|a| a.len() >= 3)
                        .map(|a| {
                            crate::export::linear_rgba_to_srgb([
                                a[0].as_f64().unwrap_or(0.7) as f32,
                                a[1].as_f64().unwrap_or(0.7) as f32,
                                a[2].as_f64().unwrap_or(0.7) as f32,
                                a.get(3)
                                    .and_then(|x| x.as_f64())
                                    .filter(|_| alpha_rule.is_some())
                                    .unwrap_or(1.0) as f32,
                            ])
                        })
                        .unwrap_or([1.0; 4]);
                    let metallic = pbr
                        .and_then(|p| p.get("metallicFactor"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(1.0) as f32;
                    let roughness = pbr
                        .and_then(|p| p.get("roughnessFactor"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(1.0) as f32;
                    let emissive = mval
                        .get("emissiveFactor")
                        .and_then(|v| v.as_array())
                        .filter(|a| a.len() >= 3)
                        .map(|a| {
                            [
                                crate::export::linear_to_srgb(a[0].as_f64().unwrap_or(0.0) as f32),
                                crate::export::linear_to_srgb(a[1].as_f64().unwrap_or(0.0) as f32),
                                crate::export::linear_to_srgb(a[2].as_f64().unwrap_or(0.0) as f32),
                            ]
                        })
                        .unwrap_or([0.0, 0.0, 0.0]);
                    let exts = mval.get("extensions");
                    let emissive_strength = exts
                        .and_then(|e| e.get("KHR_materials_emissive_strength"))
                        .and_then(|e| e.get("emissiveStrength"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(1.0) as f32;
                    let transmission = exts
                        .and_then(|e| e.get("KHR_materials_transmission"))
                        .and_then(|e| e.get("transmissionFactor"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0) as f32;
                    let ior = exts
                        .and_then(|e| e.get("KHR_materials_ior"))
                        .and_then(|e| e.get("ior"))
                        .and_then(|v| v.as_f64())
                        .unwrap_or(1.5) as f32;
                    let double_sided = mval
                        .get("doubleSided")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    let name = mval
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("imported_mat")
                        .to_string();
                    // Slot 0 stays the default material so primitives without one keep it (#187).
                    if out.materials.is_empty() {
                        out.materials.push(Material::default());
                    }
                    let base_info = pbr.and_then(|p| p.get("baseColorTexture"));
                    let emissive_info = mval.get("emissiveTexture");
                    let base_color_tex = read_texture(
                        base_info,
                        gltf,
                        buffer_views,
                        buffers,
                        folder,
                        &mut images,
                    );
                    // Faces hold one UV set, so it takes the transform of the first image kept;
                    // an emissive image that needs a different one is dropped.
                    let base_xf = base_color_tex
                        .as_ref()
                        .map(|_| texture_transform(base_info));
                    // A label exports one finish map on the colour image's coordinates.
                    // Do not read unrelated maps as a shared mask for glass.
                    let finish_info = pbr.and_then(|p| p.get("metallicRoughnessTexture"));
                    let glass_info = mval["extensions"]["KHR_materials_transmission"].get("transmissionTexture");
                    let gaps = finish_info.and_then(|info| info["extras"][crate::export::INK_MAP].as_f64());
                    let finish_tex = if gaps.is_some()
                        && roughness == 1.0 && (transmission == 0.0 || glass_info == finish_info)
                        && base_xf == Some(texture_transform(finish_info)) {
                        read_texture(finish_info, gltf, buffer_views, buffers, folder, &mut images)
                            .filter(|t| t.mime == "image/png" && base_color_tex.as_ref().is_some_and(|base| base.sampler == t.sampler))
                            .map(Arc::new)
                    } else {
                        None
                    };
                    warnings.material(mval, finish_tex.is_some());
                    let roughness = gaps.filter(|_| finish_tex.is_some()).map_or(roughness, |gaps| gaps.clamp(0.0, 1.0) as f32);
                    let emissive_xf = texture_transform(emissive_info);
                    let emissive_tex = if base_xf.is_none_or(|xf| xf == emissive_xf) {
                        read_texture(
                            emissive_info,
                            gltf,
                            buffer_views,
                            buffers,
                            folder,
                            &mut images,
                        )
                    } else {
                        None
                    };
                    if let Some(info) = base_info.filter(|_| base_color_tex.is_none()) {
                        warnings.dropped_image(info, "base-color images");
                    }
                    if let Some(info) = emissive_info.filter(|_| emissive_tex.is_none()) {
                        warnings.dropped_image(info, "emissive images");
                    }
                    let uv_xf = base_xf
                        .or_else(|| emissive_tex.as_ref().map(|_| emissive_xf))
                        .unwrap_or_else(|| texture_transform(None));
                    let slot = out.materials.len() as u16;
                    out.materials.push(Material {
                        name,
                        color: col,
                        metallic,
                        roughness,
                        emissive,
                        emissive_strength,
                        transmission,
                        ior,
                        double_sided,
                        alpha_rule,
                        base_color_tex,
                        emissive_tex,
                        finish_tex,
                        pattern: None,
                        label: false,
                    });
                    mat_map.insert(mi, (slot, uv_xf));
                    Some((slot, uv_xf))
                });
            let mat_slot = mat.map(|(slot, _)| slot);
            // glTF 2.0: an opaque material, or none at all, ignores the alpha of the vertices too.
            if mat_slot.is_none_or(|slot| out.materials[usize::from(slot)].alpha_rule.is_none()) {
                local_colors.iter_mut().flatten().for_each(|color| color[3] = 1.0);
            }
            let uv_xf = mat.map_or(texture_transform(None), |(_, xf)| xf);
            if prim["attributes"].as_object().is_some_and(|attrs| {
                attrs
                    .keys()
                    .any(|key| key.starts_with("TEXCOORD_") && key != "TEXCOORD_0")
            }) {
                warnings.record("extra UV sets TEXCOORD_1+");
            }
            let local_uvs =
                read_texcoord0(prim, accessors, buffer_views, buffers, pos_count, &uv_xf)?;

            // Read triangle local indices (0..pos_count) so both vertices and COLOR_0 align.
            let local_indices: Vec<usize> = if let Some(idx_acc_i) =
                prim.get("indices").and_then(|v| v.as_u64())
            {
                let idx_acc = accessors
                    .get(idx_acc_i as usize)
                    .ok_or("GLB indices accessor OOB")?;
                let count = index(&idx_acc["count"]).unwrap_or(0);
                let ctype = idx_acc
                    .get("componentType")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(5123);
                if !matches!(ctype, 5121 | 5123 | 5125) {
                    return Err(format!("GLB unsupported index componentType {ctype}"));
                }
                // They stand one after the other, so all of them are one row.
                let rows = Rows::of(buffer_views, buffers, idx_acc, &ctype.into(), false, 1, count).ok_or("GLB indices buffer out of bounds")?;
                if count > max_faces.saturating_mul(3).saturating_add(3) {
                    return Err(too_many_faces("GLB"));
                }
                let mut v = Vec::with_capacity(count);
                let mut some = [0.0; 64];
                while v.len() < count {
                    let next = (count - v.len()).min(some.len());
                    rows.fill(0, v.len(), &mut some[..next]);
                    for ix in &some[..next] {
                        let ix = *ix as usize;
                        if ix >= local_v.len() {
                            return Err("GLB index exceeds POSITION count".into());
                        }
                        v.push(ix);
                    }
                }
                v
            } else {
                (0..local_v.len()).collect()
            };

            let local_indices = match local_indices.split_first() {
                Some((&hub, rim)) if mode == 6 => rim.windows(2).flat_map(|edge| [hub, edge[0], edge[1]]).collect(),
                _ => local_indices,
            };

            // Strip parity advances even across degenerate connector triangles.
            let stride = if mode == 5 { 1 } else { 3 };
            let num_raw_tris = if mode == 5 {
                local_indices.len().saturating_sub(2)
            } else {
                local_indices.len() / 3
            };
            let prim_extras = prim.get("extras");
            let mut tri_surfs: Vec<Option<crate::analytic::SurfaceRef>> = Vec::new();
            if mode == 4 && !parsed_surfs.is_empty() {
                if let Some(rle_arr) = prim_extras
                    .and_then(|e| own_extra(e, "tri_surfaces"))
                    .and_then(Value::as_array)
                {
                    tri_surfs.reserve(num_raw_tris);
                    for pair in rle_arr {
                        if tri_surfs.len() >= num_raw_tris {
                            break;
                        }
                        let Some(pair_arr) = pair.as_array().filter(|a| a.len() >= 2) else {
                            continue;
                        };
                        let run = pair_arr[0]
                            .as_u64()
                            .and_then(|n| usize::try_from(n).ok())
                            .unwrap_or(0)
                            .min(num_raw_tris - tri_surfs.len());
                        let code = pair_arr[1].as_i64().unwrap_or(0);
                        let sr_opt = if code != 0 {
                            let same_sense = code > 0;
                            let idx = (code.unsigned_abs() as usize).saturating_sub(1);
                            if idx < parsed_surfs.len() {
                                let sid = match surf_id_map[idx] {
                                    Some(existing) => Some(existing),
                                    None => parsed_surfs[idx].map(|s| {
                                        let id = out.add_surface(s);
                                        surf_id_map[idx] = Some(id);
                                        id
                                    }),
                                };
                                sid.map(|id| crate::analytic::SurfaceRef::new(id, same_sense))
                            } else {
                                None
                            }
                        } else {
                            None
                        };
                        tri_surfs.extend(std::iter::repeat_n(sr_opt, run));
                    }
                }
            }

            let mut quad_partner: Vec<usize> = Vec::new();
            if sources.restore_quads && mode == 4 {
                if let Some(qruns) = prim_extras
                    .and_then(|e| e.get("quad_tris"))
                    .and_then(Value::as_array)
                {
                    quad_partner.resize(num_raw_tris, usize::MAX);
                    for run in qruns {
                        let Some(ra) = run.as_array().filter(|a| a.len() >= 2) else {
                            continue;
                        };
                        let Some(start) = ra[0].as_u64().and_then(|n| usize::try_from(n).ok())
                        else {
                            continue;
                        };
                        let Some(cnt) = ra[1].as_u64().and_then(|n| usize::try_from(n).ok()) else {
                            continue;
                        };
                        for q in 0..cnt {
                            let Some(t0) = start.checked_add(q.saturating_mul(2)) else {
                                break;
                            };
                            let t1 = t0 + 1;
                            if t1 >= num_raw_tris {
                                break;
                            }
                            if quad_partner[t0] == usize::MAX && quad_partner[t1] == usize::MAX {
                                quad_partner[t0] = t1;
                                quad_partner[t1] = t0;
                            }
                        }
                    }
                }
                if let Some(qpairs) = prim_extras
                    .and_then(|e| e.get("quad_pairs"))
                    .and_then(Value::as_array)
                {
                    if quad_partner.is_empty() {
                        quad_partner.resize(num_raw_tris, usize::MAX);
                    }
                    for pair in qpairs {
                        let Some(pa) = pair.as_array().filter(|a| a.len() >= 2) else {
                            continue;
                        };
                        let Some(t0) = pa[0].as_u64().and_then(|n| usize::try_from(n).ok()) else {
                            continue;
                        };
                        let Some(t1) = pa[1].as_u64().and_then(|n| usize::try_from(n).ok()) else {
                            continue;
                        };
                        if t0 < num_raw_tris
                            && t1 < num_raw_tris
                            && t0 != t1
                            && quad_partner[t0] == usize::MAX
                            && quad_partner[t1] == usize::MAX
                        {
                            quad_partner[t0] = t1;
                            quad_partner[t1] = t0;
                        }
                    }
                }
            }

            let imported_tag = [crate::mesh::Tag::from("imported")];
            if quad_partner.is_empty() {
                for (i, tri_local) in local_indices.windows(3).step_by(stride).enumerate() {
                    if face_count >= max_faces {
                        return Err(too_many_faces("GLB"));
                    }
                    let tri = [
                        local_v[tri_local[0]],
                        local_v[tri_local[1]],
                        local_v[tri_local[2]],
                    ];
                    if tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
                        let (ordered, col_ord) = if flip_winding ^ (mode == 5 && i % 2 != 0) {
                            (
                                [tri[0], tri[2], tri[1]],
                                [tri_local[0], tri_local[2], tri_local[1]],
                            )
                        } else {
                            (
                                [tri[0], tri[1], tri[2]],
                                [tri_local[0], tri_local[1], tri_local[2]],
                            )
                        };
                        face_count += 1;
                        let fi = out.add_face_with_tags(
                            SmallVec::from_slice(&ordered),
                            0,
                            None,
                            &imported_tag,
                        );
                        if let Some(slot) = mat_slot {
                            out.faces[fi].mat_id = slot;
                        }
                        if let Some(sr) = tri_surfs.get(i).copied().flatten() {
                            out.faces[fi].surface = Some(sr);
                        }
                        if let Some(ref cols) = local_colors {
                            out.faces[fi].colors =
                                vec![cols[col_ord[0]], cols[col_ord[1]], cols[col_ord[2]]];
                        }
                        if let Some(ref uvs) = local_uvs {
                            out.faces[fi].uvs =
                                vec![uvs[col_ord[0]], uvs[col_ord[1]], uvs[col_ord[2]]];
                        }
                    }
                }
            } else {
                let mut raw_tris: Vec<Option<([usize; 3], [usize; 3])>> =
                    Vec::with_capacity(num_raw_tris);
                for tri_local in local_indices.chunks_exact(3) {
                    let tri = [
                        local_v[tri_local[0]],
                        local_v[tri_local[1]],
                        local_v[tri_local[2]],
                    ];
                    if tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
                        let (ordered, col_ord) = if flip_winding {
                            (
                                [tri[0], tri[2], tri[1]],
                                [tri_local[0], tri_local[2], tri_local[1]],
                            )
                        } else {
                            (
                                [tri[0], tri[1], tri[2]],
                                [tri_local[0], tri_local[1], tri_local[2]],
                            )
                        };
                        raw_tris.push(Some((ordered, col_ord)));
                    } else {
                        raw_tris.push(None);
                    }
                }
                let mut consumed = vec![false; num_raw_tris];
                for ti in 0..num_raw_tris {
                    if consumed[ti] {
                        continue;
                    }
                    let Some((t0, c0)) = raw_tris[ti] else {
                        continue;
                    };
                    if face_count >= max_faces {
                        return Err(too_many_faces("GLB"));
                    }
                    let s0 = tri_surfs.get(ti).copied().flatten();
                    let partner = quad_partner[ti];
                    if partner > ti && partner < num_raw_tris && !consumed[partner] {
                        let s1 = tri_surfs.get(partner).copied().flatten();
                        if s0 == s1 {
                            if let Some((t1, c1)) = raw_tris[partner] {
                                if let Some((qv, qc)) = crate::mesh::merge_glb_quad_tris(
                                    &out.verts,
                                    local_uvs.as_deref(),
                                    t0,
                                    c0,
                                    t1,
                                    c1,
                                ) {
                                    consumed[partner] = true;
                                    face_count += 1;
                                    let fi = out.add_face_with_tags(
                                        SmallVec::from_slice(&qv),
                                        0,
                                        None,
                                        &imported_tag,
                                    );
                                    if let Some(slot) = mat_slot {
                                        out.faces[fi].mat_id = slot;
                                    }
                                    out.faces[fi].surface = s0;
                                    if let Some(ref cols) = local_colors {
                                        out.faces[fi].colors = vec![
                                            cols[qc[0]],
                                            cols[qc[1]],
                                            cols[qc[2]],
                                            cols[qc[3]],
                                        ];
                                    }
                                    if let Some(ref uvs) = local_uvs {
                                        out.faces[fi].uvs =
                                            vec![uvs[qc[0]], uvs[qc[1]], uvs[qc[2]], uvs[qc[3]]];
                                    }
                                    continue;
                                }
                            }
                        }
                    }
                    face_count += 1;
                    let fi = out.add_face_with_tags(
                        SmallVec::from_slice(&t0),
                        0,
                        None,
                        &imported_tag,
                    );
                    if let Some(slot) = mat_slot {
                        out.faces[fi].mat_id = slot;
                    }
                    out.faces[fi].surface = s0;
                    if let Some(ref cols) = local_colors {
                        out.faces[fi].colors = vec![cols[c0[0]], cols[c0[1]], cols[c0[2]]];
                    }
                    if let Some(ref uvs) = local_uvs {
                        out.faces[fi].uvs = vec![uvs[c0[0]], uvs[c0[1]], uvs[c0[2]]];
                    }
                }
            }
            if let Some(recording) = moving.as_deref_mut() {
                recording.pieces.push(Piece { mesh: mesh_idx, primitive: prim_idx, faces: first_face..out.faces.len(), look: None, face: None });
            }
        }
        if separate_parts {
            if !out.faces.is_empty() {
                let fallback = format!("part_{}", parts.len() + 1);
                let base = name.filter(|name| !name.is_empty()).unwrap_or(&fallback);
                let mut unique = base.to_owned();
                let mut suffix = 2;
                while !names.insert(unique.clone()) {
                    unique = format!("{base}_{suffix}");
                    suffix += 1;
                }
                drop_unused_default_slot(&mut out);
                ensure_outward_winding_if_closed(&mut out);
                let mut segments = Vec::new();
                let mut parent = group;
                while let Some(i) = parent {
                    let (segment, next) = ancestors[i];
                    path_budget = path_budget
                        .checked_sub(segment.len() + 1)
                        .ok_or("GLB group paths exceed the import size budget")?;
                    segments.push(segment);
                    parent = next;
                }
                segments.reverse();
                parts.push((unique, segments.join("/"), std::mem::take(&mut out)));
            } else {
                out = PolyMesh::new();
            }
            weld.clear();
            weld_quant = None;
            mat_map.clear();
        }
    }
    if !separate_parts && !out.faces.is_empty() {
        drop_unused_default_slot(&mut out);
        if moving.is_none() {
            ensure_outward_winding_if_closed(&mut out);
        }
        parts.push((String::new(), String::new(), out));
    }
    if parts.is_empty() {
        return Err(if separate_parts {
            "GLB contained no visual triangle meshes"
        } else {
            "GLB contained no triangle meshes"
        }
        .into());
    }
    Ok(parts)
}

/// Drop the reserved default material slot (#187) when every face has a real material.
fn drop_unused_default_slot(out: &mut PolyMesh) {
    if !out.materials.is_empty() && out.faces.iter().all(|f| f.mat_id != 0) {
        out.materials.remove(0);
        for f in &mut out.faces {
            f.mat_id -= 1;
        }
    }
}

/// Load the active scene as named CAD parts from a binary glTF file.
pub fn read_glb_parts_file(
    path: &Path,
    yup: Option<bool>,
) -> Result<Vec<(String, PolyMesh)>, String> {
    Ok(read_glb_parts_with_groups_file(path, yup)?
        .into_iter()
        .map(|(name, _, mesh)| (name, mesh))
        .collect())
}

/// File form of [`read_glb_parts_with_groups`], with the same bounded read as single-part imports.
pub fn read_glb_parts_with_groups_file(
    path: &Path,
    yup: Option<bool>,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    read_glb_parts_with_groups(&read_glb_file(path)?, yup)
}

pub(crate) fn read_glb_file(path: &Path) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(max_import_bytes() as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("read {}: {e}", path.display()))?;
    Ok(bytes)
}

/// Convert named static geometry into the explicit boolean union of its solids.
/// Verified multi-shell parts (including cavities) can be used as a single operand.
pub fn union_glb_parts(parts: Vec<(String, PolyMesh)>) -> Result<PolyMesh, String> {
    use crate::boolean::{boolean_op, check_overlapping_components, BoolOp, OverlapCheck};
    use crate::invariants::MeshInvariants;

    const MAX_OPERANDS: usize = 128;
    let mut operands = Vec::new();
    for (name, mesh) in parts {
        match check_overlapping_components(&mesh) {
            OverlapCheck::Clear => operands.push(mesh),
            OverlapCheck::Unverified => return Err(format!("cannot verify shells in '{name}'")),
            OverlapCheck::Overlap => {
                let groups = crate::boolean::connected_face_groups(&mesh);
                if operands.len() + groups.len() > MAX_OPERANDS {
                    return Err(format!("solid conversion exceeds {MAX_OPERANDS} operands"));
                }
                let imported_tag = [crate::mesh::Tag::from("imported")];
                for group in groups {
                    let mut shell = PolyMesh::new();
                    let mut indices = HashMap::new();
                    for fi in group {
                        let src = &mesh.faces[fi];
                        let ring = src
                            .verts
                            .iter()
                            .map(|&v| {
                                *indices
                                    .entry(v)
                                    .or_insert_with(|| shell.add_vert(mesh.verts[v]))
                            })
                            .collect::<SmallVec<[usize; 4]>>();
                        let fi = shell.add_face_with_tags(ring, src.op_id, None, &imported_tag);
                        shell.faces[fi].mat_id = src.mat_id;
                    }
                    if shell.signed_volume() <= 0.0 {
                        return Err(format!(
                            "cannot union inward or volume-less shell in '{name}'"
                        ));
                    }
                    shell.materials.clone_from(&mesh.materials);
                    operands.push(shell);
                }
            }
        }
        if operands.len() > MAX_OPERANDS {
            return Err(format!("solid conversion exceeds {MAX_OPERANDS} operands"));
        }
    }
    for operand in &operands {
        let inv = MeshInvariants::compute(operand);
        if !inv.watertight || !inv.consistent_winding || inv.has_negligible_volume() {
            return Err("solid conversion requires closed, consistently wound operands".into());
        }
    }
    let mut operands = operands.into_iter();
    let first = operands.next().ok_or("no visual solids to union")?;
    operands.try_fold(first, |out, shell| {
        boolean_op(&out, &shell, BoolOp::Union, None, 0)
    })
}

/// How to bring in a file that this crate does not read by itself.
pub(crate) fn import_route(ext: &str) -> Option<String> {
    let ext = ext.to_ascii_lowercase();
    match ext.as_str() {
        "step" | "stp" => Some(format!(
            "Convert STEP with the optional CLI `alchemesh-cad import-step part.{ext} --out part.glb`"
        )),
        // A script that loads a file must not start another program.
        "blend" => Some(
            "Convert it with `alchemesh convert part.blend part.glb`, which needs Blender".into(),
        ),
        _ => None,
    }
}

/// Import a glTF 2.0 JSON (`.gltf`) mesh from bytes (with embedded `data:` URIs).
pub fn read_gltf_bytes(bytes: &[u8]) -> Result<PolyMesh, String> {
    read_gltf_bytes_with_opts(bytes, None)
}

/// Import a glTF 2.0 JSON (`.gltf`) mesh from bytes with an optional explicit `yup` axis override.
pub fn read_gltf_bytes_with_opts(
    bytes: &[u8],
    yup_override: Option<bool>,
) -> Result<PolyMesh, String> {
    read_gltf_with_warnings(bytes, None, yup_override, &mut GlbImportWarnings::default())
}

pub(crate) fn read_gltf_with_warnings(
    bytes: &[u8],
    folder: Option<Folder>,
    yup_override: Option<bool>,
    warnings: &mut GlbImportWarnings,
) -> Result<PolyMesh, String> {
    read_gltf_geometry(bytes, folder, yup_override, false, None, warnings)?
        .pop()
        .map(|(_, _, mesh)| mesh)
        .ok_or_else(|| "glTF contained no triangle meshes".into())
}

/// Read a glTF 2.0 JSON (`.gltf`) scene as named parts with ancestor group paths.
pub fn read_gltf_parts_with_groups(
    bytes: &[u8],
    base_dir: Option<&Path>,
    yup_override: Option<bool>,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    read_gltf_geometry(
        bytes,
        base_dir.map(|dir| Folder { dir, roots: &[] }),
        yup_override,
        true,
        None,
        &mut GlbImportWarnings::default(),
    )
}

/// Read a glTF 2.0 JSON (`.gltf`) file from disk as named parts with ancestor group paths,
/// resolving external relative `.bin` buffers and images against the `.gltf` file's parent directory.
pub fn read_gltf_parts_with_groups_file(
    path: &Path,
    yup_override: Option<bool>,
) -> Result<Vec<(String, String, PolyMesh)>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    read_gltf_parts_with_groups(&bytes, path.parent(), yup_override)
}

pub use crate::formats::{
    read_3mf_bytes, read_3mf_parts, read_amf_bytes, read_amf_parts, read_dae_bytes, read_dae_parts,
    read_dxf_extruded, read_fbx_bytes, read_fbx_parts, read_obj_parts, read_obj_parts_with_opts,
    read_off_bytes,
    read_ply_bytes, read_svg_extruded, read_usda_bytes, read_usda_parts, read_usdz_bytes,
    read_usdz_parts, read_vox_bytes, read_vox_parts, read_wrl_bytes, read_wrl_parts,
    read_x3d_bytes, read_x3d_parts,
};

/// Import mesh bytes by format extension (any of [`Format::LOAD_EXTENSIONS`]), with an optional
/// `yup` override of the axis of the file.
pub fn import_mesh_bytes_with_opts(
    bytes: &[u8],
    ext: &str,
    yup: Option<bool>,
) -> Result<PolyMesh, String> {
    Ok(import_mesh_bytes_with_unit(bytes, ext, yup)?.0)
}

/// Like [`import_mesh_bytes_with_opts`], plus the unit of the coordinates when the file declares it.
pub fn import_mesh_bytes_with_unit(
    bytes: &[u8],
    ext: &str,
    yup: Option<bool>,
) -> Result<(PolyMesh, Option<Unit>), String> {
    let loaded = read_format(bytes, ext, None, yup, false, None)?;
    let unit = loaded.unit;
    Ok((loaded.into_mesh()?, unit))
}

thread_local! {
    static FILES_READ: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// How many times this thread turned the bytes of a file into a shape.
#[doc(hidden)]
pub fn files_read() -> usize {
    FILES_READ.get()
}

/// Read a file with the extension `ext`, with its parts apart when `split` asks for it, and
/// a drawing in its colors when `colors` does.
pub(crate) fn read_format(
    bytes: &[u8],
    ext: &str,
    folder: Option<Folder>,
    yup: Option<bool>,
    split: bool,
    colors: Option<bool>,
) -> Result<Loaded, String> {
    FILES_READ.set(FILES_READ.get() + 1);
    if colors.is_some() && !ext.trim_start_matches('.').eq_ignore_ascii_case("svg") {
        return Err("colors= is for a drawing (.svg). A model keeps its materials without it".into());
    }
    let input = ReadInput {
        bytes,
        folder,
        name: "",
        split,
        yup,
        extrude_depth: 1.0,
        colors,
    };
    if let Some(loaded) = Format::find(ext).and_then(|format| format.plugin().load(&input)) {
        return loaded;
    }
    let ext = ext.trim_start_matches('.').to_lowercase();
    let supported = Format::LOAD_EXTENSIONS.join(", .");
    let mut error = format!("unsupported import extension '.{ext}' (supported: .{supported})");
    if let Some(hint) = import_route(&ext) {
        error.push_str(&format!(". {hint}, then use load(\"part.glb\")"));
    }
    Err(error)
}

/// Import mesh bytes by format extension (any of [`Format::LOAD_EXTENSIONS`]).
pub fn import_mesh_bytes(bytes: &[u8], ext: &str) -> Result<PolyMesh, String> {
    import_mesh_bytes_with_opts(bytes, ext, None)
}

/// Import mesh file from disk by any supported extension, with an optional `yup` override of the
/// axis of the file.
pub fn import_mesh_with_opts(path: &Path, yup: Option<bool>) -> Result<PolyMesh, String> {
    Ok(import_mesh_with_unit(path, yup)?.0)
}

/// Like [`import_mesh_with_opts`], plus the unit of the coordinates when the file declares it.
pub fn import_mesh_with_unit(
    path: &Path,
    yup: Option<bool>,
) -> Result<(PolyMesh, Option<Unit>), String> {
    import_mesh_inside(&[], path, yup)
}

/// Like [`import_mesh_with_unit`], for a file that must be inside one of `roots`, as every file that
/// it names. No `roots` means no limit.
pub fn import_mesh_inside(
    roots: &[PathBuf],
    path: &Path,
    yup: Option<bool>,
) -> Result<(PolyMesh, Option<Unit>), String> {
    crate::fs_roots::check_inside_roots(roots, &path.to_string_lossy(), "input path")?;
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    let bytes = std::fs::read(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    let loaded = read_format(&bytes, ext, path.parent().map(|dir| Folder { dir, roots }), yup, false, None)?;
    let unit = loaded.unit;
    Ok((loaded.into_mesh()?, unit))
}

/// Import mesh file from disk by any supported format extension.
pub fn import_mesh(path: &Path) -> Result<PolyMesh, String> {
    import_mesh_with_opts(path, None)
}
