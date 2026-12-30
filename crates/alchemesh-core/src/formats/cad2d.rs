//! Pure-Rust 2D ↔ 3D CAD codecs and ASCII STL writer:
//! - ASCII `.stl` writer (`write_stl_ascii_bytes`)
//! - 3D `.dxf` (`3DFACE`) writer (`write_dxf_mesh_bytes`)
//! - 3D → 2D cross-section slicer to `.dxf` (`LWPOLYLINE`) and `.svg` cut paths
//! - 2D `.dxf` (`LINE`, `LWPOLYLINE`, `POLYLINE`, `CIRCLE`, `ARC`) → 3D watertight extrude
//! - 2D `.svg` (`<rect>`, `<circle>`, `<ellipse>`, `<polygon>`, `<polyline>`, `<path>`) → 3D watertight extrude

use super::stroke2d::{outline, Cap, Join, Pen};
use super::svg_cut::{self, has_cuts, Cut, Cutter};
use super::svg_paint::{amount, declared, Defs, Rgba, BLACK};
use super::svg_use::{Copies, Index};
use super::{fmt_coord, scan_xml_events, unit_from_meters, XmlEvent, XmlTag};
use crate::limits::check_file_size;
use crate::curves::{check_extrude_2d_with_holes, make_extrude_2d_with_holes};
use crate::import::{short_name, Counted, GlbImportWarnings, LeftOut};
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use crate::painted::{do_meet, extrude_painted, has_too_many_pairs, nest, uncross, Flat, Painted};
use crate::primitives::make_extrude_2d;
use crate::sketch2d::cover_2d;
use crate::units::Unit;
use std::borrow::Cow;
use std::cell::Cell;
use std::f64::consts::{PI, SQRT_2};
use std::fmt::Write;

// ===========================================================================
// 1. ASCII STL writer
// ===========================================================================

/// Export a `PolyMesh` to standard ASCII `.stl` bytes.
pub fn write_stl_ascii_bytes(mesh: &PolyMesh, name: &str) -> Result<Vec<u8>, String> {
    if mesh.verts.is_empty() || mesh.faces.is_empty() {
        return Err("cannot export empty mesh to ASCII STL".into());
    }
    let clean: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let solid_name = if clean.is_empty() { "alchemesh" } else { &clean };
    let mut out = String::with_capacity(mesh.faces.len() * 200 + 64);
    let _ = writeln!(out, "solid {solid_name}");
    for fi in 0..mesh.faces.len() {
        let n = mesh.face_normal(fi);
        for [ia, ib, ic] in mesh.triangulate_face(fi) {
            let a = mesh.verts[ia];
            let b = mesh.verts[ib];
            let c = mesh.verts[ic];
            let _ = writeln!(out, "  facet normal {:.6} {:.6} {:.6}", n.x, n.y, n.z);
            let _ = writeln!(out, "    outer loop");
            let _ = writeln!(
                out,
                "      vertex {} {} {}",
                fmt_coord(a.x),
                fmt_coord(a.y),
                fmt_coord(a.z)
            );
            let _ = writeln!(
                out,
                "      vertex {} {} {}",
                fmt_coord(b.x),
                fmt_coord(b.y),
                fmt_coord(b.z)
            );
            let _ = writeln!(
                out,
                "      vertex {} {} {}",
                fmt_coord(c.x),
                fmt_coord(c.y),
                fmt_coord(c.z)
            );
            let _ = writeln!(out, "    endloop");
            let _ = writeln!(out, "  endfacet");
        }
    }
    let _ = writeln!(out, "endsolid {solid_name}");
    Ok(out.into_bytes())
}

// ===========================================================================
// 2. 3D DXF (3DFACE) and 3D -> 2D Cross-Section DXF / SVG
// ===========================================================================

/// Export a multi-part 3D scene to ASCII R12 `.dxf` using `3DFACE` entities (one layer per part).
pub fn write_dxf_mesh_bytes(parts: &[(&str, &PolyMesh)]) -> Result<Vec<u8>, String> {
    let non_empty: Vec<(&str, &PolyMesh)> = parts
        .iter()
        .copied()
        .filter(|(_, m)| !m.verts.is_empty() && !m.faces.is_empty())
        .collect();
    if non_empty.is_empty() {
        return Err("cannot export empty scene to DXF".into());
    }
    let mut out = String::with_capacity(4096);
    let _ = writeln!(
        out,
        "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC"
    );
    let _ = writeln!(out, "0\nSECTION\n2\nENTITIES");
    for &(name, mesh) in &non_empty {
        let layer: String = name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let layer = if layer.is_empty() { "0" } else { &layer };
        for fi in 0..mesh.faces.len() {
            let f = &mesh.faces[fi];
            if f.verts.len() == 4 {
                let p = [
                    mesh.verts[f.verts[0]],
                    mesh.verts[f.verts[1]],
                    mesh.verts[f.verts[2]],
                    mesh.verts[f.verts[3]],
                ];
                emit_dxf_3dface(&mut out, layer, p);
            } else {
                for [ia, ib, ic] in mesh.triangulate_face(fi) {
                    let a = mesh.verts[ia];
                    let b = mesh.verts[ib];
                    let c = mesh.verts[ic];
                    emit_dxf_3dface(&mut out, layer, [a, b, c, c]);
                }
            }
        }
    }
    let _ = writeln!(out, "0\nENDSEC\n0\nEOF");
    Ok(out.into_bytes())
}

fn emit_dxf_3dface(out: &mut String, layer: &str, p: [Vec3; 4]) {
    let _ = writeln!(out, "0\n3DFACE\n8\n{layer}");
    for (idx, v) in p.iter().enumerate() {
        let _ = writeln!(
            out,
            "{}\n{}\n{}\n{}\n{}\n{}",
            10 + idx,
            fmt_coord(v.x),
            20 + idx,
            fmt_coord(v.y),
            30 + idx,
            fmt_coord(v.z)
        );
    }
}

/// Extract ordered closed 2D cross-section loops at elevation `Z = z` from `mesh`.
fn extract_section_loops(mesh: &PolyMesh, z: f64) -> Vec<Vec<(f64, f64)>> {
    let mesh_bb = mesh.aabb();
    let mesh_scale = if mesh_bb.is_valid() {
        (mesh_bb.max.x - mesh_bb.min.x)
            .hypot(mesh_bb.max.y - mesh_bb.min.y)
            .max(1e-12)
    } else {
        1.0
    };
    let min_seg_len = (mesh_scale * 1e-9).max(f64::EPSILON * 1e3);
    let mut segs: Vec<((f64, f64), (f64, f64))> = Vec::new();
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    for fi in 0..mesh.faces.len() {
        for [ia, ib, ic] in mesh.triangulate_face(fi) {
            let v = [mesh.verts[ia], mesh.verts[ib], mesh.verts[ic]];
            let d = [v[0].z - z, v[1].z - z, v[2].z - z];
            let above = [d[0] >= 0.0, d[1] >= 0.0, d[2] >= 0.0];
            let cnt = above.iter().filter(|&&b| b).count();
            if cnt == 0 || cnt == 3 {
                continue;
            }
            let mut pts = [(0.0, 0.0); 2];
            let mut k = 0usize;
            for i in 0..3 {
                let j = (i + 1) % 3;
                if above[i] != above[j] {
                    let t = d[i] / (d[i] - d[j]);
                    let p = v[i].lerp(v[j], t);
                    if k < 2 {
                        pts[k] = (p.x, p.y);
                        k += 1;
                    }
                }
            }
            if k == 2 && (pts[1].0 - pts[0].0).hypot(pts[1].1 - pts[0].1) > min_seg_len {
                let n = (v[1] - v[0]).cross(v[2] - v[0]);
                let dx = pts[1].0 - pts[0].0;
                let dy = pts[1].1 - pts[0].1;
                let oriented = if dy * n.x - dx * n.y >= 0.0 {
                    (pts[0], pts[1])
                } else {
                    (pts[1], pts[0])
                };
                for &(x, y) in &[oriented.0, oriented.1] {
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
                segs.push(oriented);
            }
        }
    }

    if segs.is_empty() {
        return Vec::new();
    }
    let diag = (max_x - min_x).hypot(max_y - min_y).max(mesh_scale);
    let min_len = segs
        .iter()
        .map(|&(a, b)| (b.0 - a.0).hypot(b.1 - a.1))
        .fold(f64::INFINITY, f64::min);
    let close_tol = (diag * 1e-5).min(min_len * 0.25).max(diag * 1e-9);
    let tol2 = close_tol * close_tol;
    let match_tol = (diag * 1e-4).max(close_tol * 4.0);
    let match_tol2 = match_tol * match_tol;

    let mut used = vec![false; segs.len()];
    let mut loops = Vec::new();
    for start in 0..segs.len() {
        if used[start] {
            continue;
        }
        used[start] = true;
        let mut pts = vec![segs[start].0, segs[start].1];
        let origin = segs[start].0;
        let mut cur = segs[start].1;
        for _ in 0..segs.len() {
            if pts.len() >= 3 && (cur.0 - origin.0).powi(2) + (cur.1 - origin.1).powi(2) < tol2 {
                pts.pop(); // close back to origin without duplicating endpoint
                break;
            }
            let mut next_idx = None;
            let mut best_d2 = match_tol2;
            for j in 0..segs.len() {
                if used[j] {
                    continue;
                }
                let d2 = (segs[j].0 .0 - cur.0).powi(2) + (segs[j].0 .1 - cur.1).powi(2);
                if d2 < best_d2 {
                    best_d2 = d2;
                    next_idx = Some(j);
                }
            }
            if let Some(ni) = next_idx {
                used[ni] = true;
                cur = segs[ni].1;
                pts.push(cur);
            } else {
                break;
            }
        }
        if pts.len() >= 3 {
            loops.push(pts);
        }
    }
    loops
}

/// Slice a 3D `PolyMesh` at `Z = z` and export closed 2D `LWPOLYLINE` contours to `.dxf`.
pub fn write_dxf_section_bytes(mesh: &PolyMesh, z: f64) -> Result<Vec<u8>, String> {
    if !z.is_finite() {
        return Err("section elevation z must be finite".into());
    }
    let loops = extract_section_loops(mesh, z);
    if loops.is_empty() {
        return Err(format!("no 2D cross-section loops found at z={z}"));
    }
    let mut out = String::with_capacity(2048);
    let _ = writeln!(
        out,
        "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n0\nENDSEC"
    );
    let _ = writeln!(out, "0\nSECTION\n2\nENTITIES");
    for lp in &loops {
        let _ = writeln!(out, "0\nLWPOLYLINE\n8\nSECTION\n90\n{}\n70\n1", lp.len());
        for &(x, y) in lp {
            let _ = writeln!(out, "10\n{}\n20\n{}", fmt_coord(x), fmt_coord(y));
        }
    }
    let _ = writeln!(out, "0\nENDSEC\n0\nEOF");
    Ok(out.into_bytes())
}

/// Slice a 3D `PolyMesh` at `Z = z` and export a 2D cut-path `.svg` (Y flipped for SVG viewBox).
pub fn write_svg_section_bytes(mesh: &PolyMesh, z: f64) -> Result<Vec<u8>, String> {
    if !z.is_finite() {
        return Err("section elevation z must be finite".into());
    }
    let loops = extract_section_loops(mesh, z);
    if loops.is_empty() {
        return Err(format!("no 2D cross-section loops found at z={z}"));
    }
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for lp in &loops {
        for &(x, y) in lp {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
    }
    let w = (max_x - min_x).max(1e-6);
    let h = (max_y - min_y).max(1e-6);
    let pad = w.max(h) * 0.05;
    let stroke = w.max(h) * 0.004;

    let mut out = String::with_capacity(2048);
    let _ = writeln!(out, r#"<?xml version="1.0" encoding="UTF-8"?>"#);
    let _ = writeln!(
        out,
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="{} {} {} {}">"#,
        fmt_coord(min_x - pad),
        fmt_coord(-(max_y + pad)),
        fmt_coord(w + 2.0 * pad),
        fmt_coord(h + 2.0 * pad),
    );
    let _ = writeln!(
        out,
        r#"  <g fill="none" stroke="black" stroke-width="{stroke:.6}">"#
    );
    for lp in &loops {
        let _ = write!(out, "    <path d=\"");
        for (i, &(x, y)) in lp.iter().enumerate() {
            let cmd = if i == 0 { "M" } else { "L" };
            let _ = write!(out, "{cmd}{} {} ", fmt_coord(x), fmt_coord(-y));
        }
        let _ = writeln!(out, "Z\"/>");
    }
    let _ = writeln!(out, "  </g>");
    let _ = writeln!(out, "</svg>");
    Ok(out.into_bytes())
}

// ===========================================================================
// 3. Shared 2D loops -> watertight 3D extrusion with automatic hole nesting
// ===========================================================================

fn signed_area_2d(poly: &[(f64, f64)]) -> f64 {
    let mut a2 = 0.0;
    for i in 0..poly.len() {
        let (x0, y0) = poly[i];
        let (x1, y1) = poly[(i + 1) % poly.len()];
        a2 += x0 * y1 - x1 * y0;
    }
    0.5 * a2
}

fn point_in_poly_2d(p: (f64, f64), poly: &[(f64, f64)]) -> bool {
    let mut inside = false;
    let mut j = poly.len().saturating_sub(1);
    for i in 0..poly.len() {
        let (xi, yi) = poly[i];
        let (xj, yj) = poly[j];
        let crosses = (yi > p.1) != (yj > p.1);
        if crosses {
            let x_int = (xj - xi) * (p.1 - yi) / (yj - yi) + xi;
            if p.0 < x_int {
                inside = !inside;
            }
        }
        j = i;
    }
    inside
}

fn dedup_loop(pts: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::with_capacity(pts.len());
    for &(x, y) in pts {
        if !x.is_finite() || !y.is_finite() {
            continue;
        }
        if let Some(&(px, py)) = out.last() {
            if (x - px).hypot(y - py) < 1e-9 {
                continue;
            }
        }
        out.push((x, y));
    }
    while out.len() >= 2 {
        let a = out[0];
        let b = out[out.len() - 1];
        if (a.0 - b.0).hypot(a.1 - b.1) < 1e-9 {
            out.pop();
        } else {
            break;
        }
    }
    out
}

fn extrude_2d_loops(loops: &[Vec<(f64, f64)>], depth: f64) -> Result<PolyMesh, String> {
    if !depth.is_finite() || depth.abs() <= 1e-9 {
        return Err(format!(
            "extrude depth must be non-zero finite (got {depth})"
        ));
    }
    let (z0, z1) = if depth > 0.0 {
        (0.0, depth)
    } else {
        (depth, 0.0)
    };
    let mut merged: Option<PolyMesh> = None;
    for (number, outer, holes) in with_holes(loops)? {
        let solid = if holes.is_empty() {
            make_extrude_2d(&outer, z0, z1, number)?
        } else {
            make_extrude_2d_with_holes(&outer, &holes, z0, z1, number)?
        };
        match &mut merged {
            None => merged = Some(solid),
            Some(acc) => acc.append_mesh(&solid),
        }
    }

    merged.ok_or_else(|| "no valid outer 2D contours found to extrude".into())
}

type Outline = Vec<(f64, f64)>;

/// An outline, the holes in it, and its number for the faces that come from it.
type WithHoles = (u32, Outline, Vec<Outline>);

/// Each outline that is not a hole, with the holes directly inside it.
fn with_holes(loops: &[Vec<(f64, f64)>]) -> Result<Vec<WithHoles>, String> {
    let clean: Vec<Vec<(f64, f64)>> = loops
        .iter()
        .map(|l| dedup_loop(l))
        .filter(|l| l.len() >= 3 && signed_area_2d(l).abs() > 1e-10)
        .collect();
    if clean.is_empty() {
        return Err("no closed non-degenerate 2D contours found to extrude".into());
    }

    // Determine containment depth of each loop so even-depth loops are outer shells
    // and immediate odd-depth children are their holes!
    let n = clean.len();
    let areas: Vec<f64> = clean.iter().map(|l| signed_area_2d(l).abs()).collect();
    let mut parent: Vec<Option<usize>> = vec![None; n];
    for i in 0..n {
        let probe = clean[i][0];
        let mut best_p = None;
        let mut best_area = f64::INFINITY;
        for j in 0..n {
            if i != j
                && areas[j] > areas[i]
                && areas[j] < best_area
                && point_in_poly_2d(probe, &clean[j])
            {
                best_area = areas[j];
                best_p = Some(j);
            }
        }
        parent[i] = best_p;
    }

    let mut depth_of = vec![0usize; n];
    for i in 0..n {
        let mut d = 0usize;
        let mut cur = parent[i];
        while let Some(p) = cur {
            d += 1;
            if d > n {
                break;
            }
            cur = parent[p];
        }
        depth_of[i] = d;
    }

    let mut all = Vec::new();
    for i in 0..n {
        if depth_of[i] % 2 != 0 {
            continue; // hole loop; extruded with its outer parent
        }
        let mut outer = clean[i].clone();
        if signed_area_2d(&outer) < 0.0 {
            outer.reverse();
        }
        let holes: Vec<Vec<(f64, f64)>> = (0..n)
            .filter(|&j| parent[j] == Some(i))
            .map(|j| {
                let mut h = clean[j].clone();
                if signed_area_2d(&h) > 0.0 {
                    h.reverse();
                }
                h
            })
            .collect();
        all.push(((i + 1) as u32, outer, holes));
    }
    Ok(all)
}

fn append_dxf_bulge_segment(out: &mut Vec<(f64, f64)>, p0: (f64, f64), p1: (f64, f64), bulge: f64) {
    if !bulge.is_finite() || bulge.abs() < 1e-6 {
        out.push(p1);
        return;
    }
    let dx = p1.0 - p0.0;
    let dy = p1.1 - p0.1;
    let chord = dx.hypot(dy);
    if chord < 1e-12 {
        return;
    }
    let theta = 4.0 * bulge.atan();
    let r = chord * (1.0 + bulge * bulge) / (4.0 * bulge.abs());
    let d = chord * (1.0 - bulge * bulge) / (4.0 * bulge);
    let mx = 0.5 * (p0.0 + p1.0);
    let my = 0.5 * (p0.1 + p1.1);
    let nx = -dy / chord;
    let ny = dx / chord;
    let cx = mx + nx * d;
    let cy = my + ny * d;
    let a0 = (p0.1 - cy).atan2(p0.0 - cx);
    let steps = ((theta.abs().to_degrees() / 10.0).ceil() as usize).clamp(2, 48);
    for k in 1..steps {
        let a = a0 + theta * (k as f64) / (steps as f64);
        out.push((cx + r * a.cos(), cy + r * a.sin()));
    }
    out.push(p1);
}

fn expand_bulge_polyline(verts: &[((f64, f64), f64)], closed: bool) -> Vec<(f64, f64)> {
    if verts.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(verts.len() * 2);
    out.push(verts[0].0);
    for i in 0..verts.len() - 1 {
        append_dxf_bulge_segment(&mut out, verts[i].0, verts[i + 1].0, verts[i].1);
    }
    if closed && verts.len() >= 2 {
        let last = verts[verts.len() - 1];
        append_dxf_bulge_segment(&mut out, last.0, verts[0].0, last.1);
    }
    out
}

type Seg2 = ((f64, f64), (f64, f64));

/// The closed loops, and whether some segments close none.
fn chain_segments_into_loops(segs: &[Seg2]) -> (Vec<Vec<(f64, f64)>>, bool) {
    if segs.is_empty() {
        return (Vec::new(), false);
    }
    let mut open = false;
    let tol = 1e-4;
    let tol2 = tol * tol;
    let mut used = vec![false; segs.len()];
    let mut loops = Vec::new();

    for start in 0..segs.len() {
        if used[start] {
            continue;
        }
        used[start] = true;
        let mut pts = vec![segs[start].0, segs[start].1];
        let origin = segs[start].0;
        let mut cur = segs[start].1;
        for _ in 0..segs.len() {
            if pts.len() >= 3 && (cur.0 - origin.0).powi(2) + (cur.1 - origin.1).powi(2) <= tol2 {
                pts.pop();
                loops.push(pts);
                break;
            }
            let mut found = None;
            for j in 0..segs.len() {
                if used[j] {
                    continue;
                }
                let (a, b) = segs[j];
                if (a.0 - cur.0).powi(2) + (a.1 - cur.1).powi(2) <= tol2 {
                    found = Some((j, b));
                    break;
                }
                if (b.0 - cur.0).powi(2) + (b.1 - cur.1).powi(2) <= tol2 {
                    found = Some((j, a));
                    break;
                }
            }
            if let Some((ni, next_pt)) = found {
                used[ni] = true;
                cur = next_pt;
                pts.push(cur);
            } else {
                open = true;
                break;
            }
        }
    }
    (loops, open)
}

// ===========================================================================
// 4. 2D DXF importer -> 3D extruded solid
// ===========================================================================

const DXF_LEFT_OUT: &LeftOut = &[
    ("SPLINE", "splines and ellipses"),
    ("ELLIPSE", "splines and ellipses"),
    ("INSERT", "blocks"),
    ("TEXT", "texts and dimensions"),
    ("MTEXT", "texts and dimensions"),
    ("DIMENSION", "texts and dimensions"),
    ("LEADER", "texts and dimensions"),
    ("HATCH", "filled areas"),
    ("SOLID", "filled areas"),
    ("3DFACE", "3D faces and solids"),
    ("MESH", "3D faces and solids"),
    ("3DSOLID", "3D faces and solids"),
];

/// What the DXF reader makes a part from.
const DXF_DRAWN: [&str; 5] = ["LINE", "LWPOLYLINE", "POLYLINE", "CIRCLE", "ARC"];

/// What draws nothing: the window of a sheet to print, and the points and the end of a polyline.
const DXF_NOTHING: [&str; 3] = ["VIEWPORT", "VERTEX", "SEQEND"];

const SVG_LEFT_OUT: &LeftOut = &[
    ("style", "CSS style sheets"),
    ("text", "texts"),
    ("image", "images"),
    ("use", "shapes repeated with use"),
    ("pattern", "patterns"),
    ("marker", "markers"),
    ("foreignObject", "pieces of a web page"),
    ("animate", "animations"),
    ("animateColor", "animations"),
    ("animateMotion", "animations"),
    ("animateTransform", "animations"),
    ("set", "animations"),
];

/// What draws nothing by itself. The kinds of `SVG_LEFT_OUT` are not here.
const SVG_NOTHING: [&str; 20] = [
    "defs", "symbol", "switch", "view", "script", "title", "desc", "metadata", "stop", "linearGradient", "radialGradient", "filter", "tspan", "textPath", "font",
    "font-face", "glyph", "missing-glyph", "cursor", "color-profile",
];

/// An outline is read up to the first mistake in it, as a browser does.
const CUT_SHORT: &str = "outlines from a mistake in them on";

/// Metres in each unit of `$INSUNITS`, by its code in the DXF reference. The code 0 has no unit.
const DXF_UNITS_IN_METERS: [f64; 25] = [
    0.0, 0.0254, 0.3048, 1609.344, 0.001, 0.01, 1.0, 1000.0, // none, in, ft, mi, mm, cm, m, km
    2.54e-8, 2.54e-5, 0.9144, 1e-10, 1e-9, 1e-6, 0.1, 10.0, // microinch, mil, yd, angstrom, nm, um, dm, dam
    100.0, 1e9, 1.495978707e11, 9.4607304725808e15, 3.0857e16, // hm, Gm, au, light year, parsec
    1200.0 / 3937.0, 100.0 / 3937.0, 3600.0 / 3937.0, 6336000.0 / 3937.0, // US survey foot, inch, yard, mile
];

/// Import 2D contours from an ASCII `.dxf` (`LINE`, `LWPOLYLINE`, `POLYLINE`, `CIRCLE`, `ARC`)
/// and extrude them along Z by `depth` into a watertight 3D `PolyMesh`.
///
/// The coordinates and `depth` are in the unit of the file. Metres replace a unit that [`Unit`] does not have.
pub fn read_dxf_extruded(bytes: &[u8], depth: f64) -> Result<PolyMesh, String> {
    Ok(read_dxf(bytes, depth, &mut GlbImportWarnings::default())?.1)
}

/// The groups that hold words of the person who drew: labels, comments and names of layers, blocks, styles and line types.
fn is_dxf_label(code: i32) -> bool {
    matches!(code, 1..=9 | 100..=102 | 300..=309 | 410..=419 | 430..=439 | 470..=479 | 999..=1009)
}

/// Old programs write labels in the encoding of their country. The shape does not use them, so a label
/// that is not UTF-8 is left out whole: replacing its letters could make two names equal.
fn dxf_pairs(bytes: &[u8]) -> Result<Vec<(i32, &str)>, String> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    if bytes.starts_with(b"AutoCAD Binary DXF") {
        return Err("Binary DXF is unsupported. Please save it again as ASCII DXF.".into());
    }

    let mut lines = bytes.split(|&b| b == b'\n').enumerate();
    let mut pairs = Vec::new();
    while let Some((i, line)) = lines.next() {
        let line = line.trim_ascii();
        if line.is_empty() {
            continue;
        }
        let code = std::str::from_utf8(line)
            .ok()
            .and_then(|s| s.parse::<i32>().ok())
            .ok_or_else(|| format!("Invalid DXF group code on line {}", i + 1))?;
        let (_, raw) = lines.next().ok_or_else(|| format!("Missing DXF value for group {code} on line {}", i + 1))?;
        if raw.iter().any(|&b| b.is_ascii_control() && !matches!(b, b'\t' | b'\r')) {
            return Err(format!("DXF contains control bytes on line {}. Please save it again as ASCII DXF.", i + 2));
        }
        let value = match std::str::from_utf8(raw) {
            Ok(value) => value.trim(),
            Err(_) if is_dxf_label(code) => continue,
            Err(_) => return Err(format!("Invalid DXF text in group {code} on line {}", i + 2)),
        };
        // DOS programs add Ctrl-Z after the end, and some disks pad it with zeros.
        if code == 0 && value.eq_ignore_ascii_case("EOF") {
            break;
        }
        let valid = match code {
            10..=59 => value.parse::<f64>().is_ok_and(f64::is_finite),
            70 | 90 => value.parse::<i32>().is_ok(),
            _ => true,
        };
        if !valid {
            return Err(format!("Invalid DXF number in group {code} on line {}", i + 2));
        }
        pairs.push((code, value));
    }
    Ok(pairs)
}

/// The layers that the program hides, as it writes them. One with letters that are not UTF-8 is not here:
/// nothing tells it from the other ones that cannot be read.
fn hidden_layers<'a>(pairs: &[(i32, &'a str)]) -> Vec<&'a str> {
    let mut hidden = Vec::new();
    for (i, pair) in pairs.iter().enumerate() {
        if *pair != (0, "LAYER") {
            continue;
        }
        let (mut name, mut is_hidden) = (None, false);
        for &(code, value) in pairs[i + 1..].iter().take_while(|(code, _)| *code != 0) {
            match code {
                2 => name = Some(value),
                // A layer that is off has a color below zero, and one that is frozen has the first flag.
                62 => is_hidden |= value.starts_with('-'),
                70 => is_hidden |= value.parse::<i32>().is_ok_and(|flags| flags & 1 != 0),
                _ => {}
            }
        }
        hidden.extend(name.filter(|_| is_hidden));
    }
    hidden
}

/// [`read_dxf_extruded`], which also gives the unit that the file declares and says what it leaves out.
pub(super) fn read_dxf(bytes: &[u8], depth: f64, left_out: &mut GlbImportWarnings) -> Result<(Option<Unit>, PolyMesh), String> {
    check_file_size("DXF", bytes)?;
    let pairs = dxf_pairs(bytes)?;
    let hidden = hidden_layers(&pairs);
    let mut came_too = Counted::default();

    let mut loops: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut open_segs: Vec<((f64, f64), (f64, f64))> = Vec::new();
    let mut in_entities = false;
    let mut idx = 0usize;

    while idx < pairs.len() {
        let (code, val) = pairs[idx];
        if code == 2 && val.eq_ignore_ascii_case("ENTITIES") {
            in_entities = true;
            idx += 1;
            continue;
        }
        if code == 0 && val.eq_ignore_ascii_case("ENDSEC") {
            in_entities = false;
            idx += 1;
            continue;
        }
        if !in_entities || code != 0 {
            idx += 1;
            continue;
        }

        let entity = val.to_ascii_uppercase();
        left_out.seen(&entity, DXF_LEFT_OUT);
        idx += 1;
        let start = idx;
        while idx < pairs.len() && pairs[idx].0 != 0 {
            idx += 1;
        }
        let body = &pairs[start..idx];
        if DXF_DRAWN.contains(&entity.as_str()) {
            let layer = body.iter().find(|(code, _)| *code == 8).map(|(_, name)| *name);
            let name = |layer| format!("layer \"{}\"", short_name(layer));
            if let Some(layer) = layer.and_then(|layer| hidden.iter().find(|hidden| hidden.to_lowercase() == layer.to_lowercase())) {
                came_too.add(&name(layer));
            } else if body.contains(&(60, "1")) {
                came_too.add(&layer.map_or("hidden shapes".into(), |layer| format!("hidden shapes on {}", name(layer))));
            }
        } else if !DXF_NOTHING.contains(&entity.as_str()) && DXF_LEFT_OUT.iter().all(|(left, _)| *left != entity) {
            left_out.unknown(&short_name(&entity));
        }

        match entity.as_str() {
            "LINE" => {
                let (mut x0, mut y0, mut x1, mut y1) = (0.0, 0.0, 0.0, 0.0);
                for &(c, v) in body {
                    if let Ok(f) = v.parse::<f64>() {
                        match c {
                            10 => x0 = f,
                            20 => y0 = f,
                            11 => x1 = f,
                            21 => y1 = f,
                            _ => {}
                        }
                    }
                }
                open_segs.push(((x0, y0), (x1, y1)));
            }
            "LWPOLYLINE" => {
                let mut raw_verts: Vec<((f64, f64), f64)> = Vec::new();
                let mut pending_x: Option<f64> = None;
                let mut closed = false;
                for &(c, v) in body {
                    match c {
                        70 => {
                            if let Ok(flags) = v.parse::<i32>() {
                                closed = (flags & 1) != 0;
                            }
                        }
                        10 => {
                            if let Ok(x) = v.parse::<f64>() {
                                pending_x = Some(x);
                            }
                        }
                        20 => {
                            if let (Some(x), Ok(y)) = (pending_x.take(), v.parse::<f64>()) {
                                raw_verts.push(((x, y), 0.0));
                            }
                        }
                        42 => {
                            if let (Some(last), Ok(b)) = (raw_verts.last_mut(), v.parse::<f64>()) {
                                if b.is_finite() {
                                    last.1 = b;
                                }
                            }
                        }
                        _ => {}
                    }
                }
                let is_ring = closed
                    || (raw_verts.len() >= 4
                        && (raw_verts[0].0 .0 - raw_verts[raw_verts.len() - 1].0 .0)
                            .hypot(raw_verts[0].0 .1 - raw_verts[raw_verts.len() - 1].0 .1)
                            < 1e-4);
                let pts = expand_bulge_polyline(&raw_verts, closed);
                if is_ring && pts.len() >= 3 {
                    loops.push(pts);
                } else {
                    for w in pts.windows(2) {
                        open_segs.push((w[0], w[1]));
                    }
                }
            }
            "POLYLINE" => {
                let mut closed = false;
                for &(c, v) in body {
                    if c == 70 {
                        if let Ok(flags) = v.parse::<i32>() {
                            closed = (flags & 1) != 0;
                        }
                    }
                }
                let mut raw_verts: Vec<((f64, f64), f64)> = Vec::new();
                while idx < pairs.len() {
                    if pairs[idx].0 == 0 && pairs[idx].1.eq_ignore_ascii_case("VERTEX") {
                        idx += 1;
                        let (mut x, mut y, mut bulge) = (0.0, 0.0, 0.0);
                        while idx < pairs.len() && pairs[idx].0 != 0 {
                            if let Ok(f) = pairs[idx].1.parse::<f64>() {
                                match pairs[idx].0 {
                                    10 => x = f,
                                    20 => y = f,
                                    42 if f.is_finite() => bulge = f,
                                    _ => {}
                                }
                            }
                            idx += 1;
                        }
                        raw_verts.push(((x, y), bulge));
                    } else if pairs[idx].0 == 0 && pairs[idx].1.eq_ignore_ascii_case("SEQEND") {
                        idx += 1;
                        break;
                    } else {
                        break;
                    }
                }
                let pts = expand_bulge_polyline(&raw_verts, closed);
                if closed && pts.len() >= 3 {
                    loops.push(pts);
                } else {
                    for w in pts.windows(2) {
                        open_segs.push((w[0], w[1]));
                    }
                }
            }
            "CIRCLE" => {
                let (mut cx, mut cy, mut r) = (0.0, 0.0, 0.0);
                for &(c, v) in body {
                    if let Ok(f) = v.parse::<f64>() {
                        match c {
                            10 => cx = f,
                            20 => cy = f,
                            40 => r = f,
                            _ => {}
                        }
                    }
                }
                if r.is_finite() && r > 1e-9 {
                    let segs = 32usize;
                    let pts: Vec<(f64, f64)> = (0..segs)
                        .map(|k| {
                            let a = 2.0 * PI * (k as f64) / (segs as f64);
                            (cx + r * a.cos(), cy + r * a.sin())
                        })
                        .collect();
                    loops.push(pts);
                }
            }
            "ARC" => {
                let (mut cx, mut cy, mut r, mut a0, mut a1) = (0.0, 0.0, 0.0, 0.0, 0.0);
                for &(c, v) in body {
                    if let Ok(f) = v.parse::<f64>() {
                        match c {
                            10 => cx = f,
                            20 => cy = f,
                            40 => r = f,
                            50 => a0 = f,
                            51 => a1 = f,
                            _ => {}
                        }
                    }
                }
                if r.is_finite() && r > 1e-9 {
                    let mut span = a1 - a0;
                    if span <= 0.0 {
                        span += 360.0;
                    }
                    let steps = ((span / 10.0).ceil() as usize).clamp(4, 64);
                    let mut prev = (
                        cx + r * a0.to_radians().cos(),
                        cy + r * a0.to_radians().sin(),
                    );
                    for k in 1..=steps {
                        let ang = (a0 + span * (k as f64) / (steps as f64)).to_radians();
                        let next = (cx + r * ang.cos(), cy + r * ang.sin());
                        open_segs.push((prev, next));
                        prev = next;
                    }
                }
            }
            _ => {}
        }
    }

    let (closed, open) = chain_segments_into_loops(&open_segs);
    if open {
        left_out.record("open contours");
    }
    let came_too: Vec<String> = came_too.said().collect();
    if !came_too.is_empty() {
        left_out.note(&format!("hides these shapes, and they came in too: {}", came_too.join(", ")));
    }
    loops.extend(closed);
    let mut mesh = extrude_2d_loops(&loops, depth)?;
    let code = pairs.windows(2).find(|pair| pair[0] == (9, "$INSUNITS")).and_then(|pair| pair[1].1.parse::<usize>().ok());
    let meters = code.and_then(|code| DXF_UNITS_IN_METERS.get(code)).filter(|meters| **meters > 0.0);
    let Some((unit, scale)) = meters.map(|meters| unit_from_meters(*meters)) else {
        return Ok((None, mesh));
    };
    if scale != 1.0 {
        mesh.scale(Vec3::new(scale, scale, scale));
    }
    Ok((Some(unit), mesh))
}

// ===========================================================================
// 5. 2D SVG importer -> 3D extruded solid
// ===========================================================================

fn parse_svg_f64_list(s: &str) -> Vec<f64> {
    let mut out = Vec::new();
    let bytes = s.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b',') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let start = i;
        if matches!(bytes[i], b'+' | b'-') {
            i += 1;
        }
        let mut saw_dot = false;
        while i < bytes.len() && (bytes[i].is_ascii_digit() || (bytes[i] == b'.' && !saw_dot)) {
            if bytes[i] == b'.' {
                saw_dot = true;
            }
            i += 1;
        }
        if i < bytes.len() && matches!(bytes[i], b'e' | b'E') {
            i += 1;
            if i < bytes.len() && matches!(bytes[i], b'+' | b'-') {
                i += 1;
            }
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
        }
        if i > start {
            if let Ok(v) = s[start..i].parse::<f64>() {
                if v.is_finite() {
                    out.push(v);
                }
            }
        } else {
            i += 1;
        }
    }
    out
}

/// 2D SVG affine transform `[a, b, c, d, e, f]`:
/// `x' = a*x + c*y + e`, `y' = b*x + d*y + f`.
pub(super) type SvgXf = [f64; 6];

const SVG_XF_ID: SvgXf = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

pub(super) fn svg_xf_mul(m1: SvgXf, m2: SvgXf) -> SvgXf {
    [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ]
}

pub(super) fn svg_xf_apply(m: SvgXf, x: f64, y: f64) -> (f64, f64) {
    let sx = m[0] * x + m[2] * y + m[4];
    let sy = m[1] * x + m[3] * y + m[5];
    // Flip SVG Y-down to CAD Y-up at final output.
    (sx, -sy)
}

pub(super) fn parse_svg_transform(attr: &str) -> SvgXf {
    let mut xf = SVG_XF_ID;
    let mut rest = attr;
    while let Some(lp) = rest.find('(') {
        let Some(rp) = rest[lp + 1..].find(')') else {
            break;
        };
        let name = rest[..lp]
            .trim()
            .trim_start_matches(',')
            .trim()
            .to_ascii_lowercase();
        let args = parse_svg_f64_list(&rest[lp + 1..lp + 1 + rp]);
        let step = match name.as_str() {
            "translate" if !args.is_empty() => {
                let tx = args[0];
                let ty = args.get(1).copied().unwrap_or(0.0);
                [1.0, 0.0, 0.0, 1.0, tx, ty]
            }
            "scale" if !args.is_empty() => {
                let sx = args[0];
                let sy = args.get(1).copied().unwrap_or(sx);
                [sx, 0.0, 0.0, sy, 0.0, 0.0]
            }
            "rotate" if !args.is_empty() => {
                let a = args[0].to_radians();
                let (s, c) = a.sin_cos();
                let rot = [c, s, -s, c, 0.0, 0.0];
                if args.len() >= 3 {
                    let (cx, cy) = (args[1], args[2]);
                    svg_xf_mul(
                        [1.0, 0.0, 0.0, 1.0, cx, cy],
                        svg_xf_mul(rot, [1.0, 0.0, 0.0, 1.0, -cx, -cy]),
                    )
                } else {
                    rot
                }
            }
            "matrix" if args.len() >= 6 => [args[0], args[1], args[2], args[3], args[4], args[5]],
            _ => SVG_XF_ID,
        };
        xf = svg_xf_mul(xf, step);
        rest = &rest[lp + 1 + rp + 1..];
    }
    xf
}

struct SvgArcParams {
    rx: f64,
    ry: f64,
    x_rot_deg: f64,
    large_arc: bool,
    sweep: bool,
}

fn sample_svg_arc(
    p0: (f64, f64),
    p1: (f64, f64),
    arc: SvgArcParams,
    xf: SvgXf,
    out: &mut Vec<(f64, f64)>,
) {
    let mut rx = arc.rx.abs();
    let mut ry = arc.ry.abs();
    if rx < 1e-9 || ry < 1e-9 || (p1.0 - p0.0).hypot(p1.1 - p0.1) < 1e-9 {
        out.push(svg_xf_apply(xf, p1.0, p1.1));
        return;
    }
    let phi = arc.x_rot_deg.to_radians();
    let (sin_p, cos_p) = phi.sin_cos();
    let dx2 = 0.5 * (p0.0 - p1.0);
    let dy2 = 0.5 * (p0.1 - p1.1);
    let x1p = cos_p * dx2 + sin_p * dy2;
    let y1p = -sin_p * dx2 + cos_p * dy2;

    let lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lam > 1.0 {
        let s = lam.sqrt();
        rx *= s;
        ry *= s;
    }
    let rx2 = rx * rx;
    let ry2 = ry * ry;
    let x1p2 = x1p * x1p;
    let y1p2 = y1p * y1p;
    let num = (rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2).max(0.0);
    let den = (rx2 * y1p2 + ry2 * x1p2).max(1e-18);
    let sign = if arc.large_arc == arc.sweep {
        -1.0
    } else {
        1.0
    };
    let coef = sign * (num / den).sqrt();
    let cxp = coef * (rx * y1p / ry);
    let cyp = coef * -(ry * x1p / rx);
    let cx = cos_p * cxp - sin_p * cyp + 0.5 * (p0.0 + p1.0);
    let cy = sin_p * cxp + cos_p * cyp + 0.5 * (p0.1 + p1.1);

    let vec_angle = |ux: f64, uy: f64, vx: f64, vy: f64| -> f64 {
        let dot = ux * vx + uy * vy;
        let len = (ux * ux + uy * uy).sqrt() * (vx * vx + vy * vy).sqrt();
        if len < 1e-18 {
            return 0.0;
        }
        let ang = (dot / len).clamp(-1.0, 1.0).acos();
        if ux * vy - uy * vx < 0.0 {
            -ang
        } else {
            ang
        }
    };
    let ux = (x1p - cxp) / rx;
    let uy = (y1p - cyp) / ry;
    let vx = (-x1p - cxp) / rx;
    let vy = (-y1p - cyp) / ry;
    let theta1 = vec_angle(1.0, 0.0, ux, uy);
    let mut dtheta = vec_angle(ux, uy, vx, vy);
    if !arc.sweep && dtheta > 0.0 {
        dtheta -= 2.0 * PI;
    } else if arc.sweep && dtheta < 0.0 {
        dtheta += 2.0 * PI;
    }

    let steps = ((dtheta.abs().to_degrees() / 10.0).ceil() as usize).clamp(4, 64);
    for k in 1..=steps {
        let t = theta1 + dtheta * (k as f64) / (steps as f64);
        let (st, ct) = t.sin_cos();
        let px = cos_p * rx * ct - sin_p * ry * st + cx;
        let py = sin_p * rx * ct + cos_p * ry * st + cy;
        out.push(svg_xf_apply(xf, px, py));
    }
}

/// The points of a line, and whether it ends where it starts.
type SvgLine = (Vec<(f64, f64)>, bool);

/// The lines of a path, and whether it has no mistake.
fn parse_svg_path(d: &str, xf: SvgXf) -> (Vec<SvgLine>, bool) {
    let mut loops = Vec::new();
    let mut is_whole = true;
    let mut cur_loop: Vec<(f64, f64)> = Vec::new();
    let mut cur = (0.0f64, 0.0f64);
    let mut start_pt = (0.0f64, 0.0f64);
    let mut prev_cubic_ctrl: Option<(f64, f64)> = None;
    let mut prev_quad_ctrl: Option<(f64, f64)> = None;

    let bytes = d.as_bytes();
    let mut i = 0usize;
    let mut cmd = b'M';

    let next_num = |i: &mut usize| -> Option<f64> {
        while *i < bytes.len() && (bytes[*i].is_ascii_whitespace() || bytes[*i] == b',') {
            *i += 1;
        }
        if *i >= bytes.len() || bytes[*i].is_ascii_alphabetic() {
            return None;
        }
        let start = *i;
        if matches!(bytes[*i], b'+' | b'-') {
            *i += 1;
        }
        let mut dot = false;
        while *i < bytes.len() && (bytes[*i].is_ascii_digit() || (bytes[*i] == b'.' && !dot)) {
            if bytes[*i] == b'.' {
                dot = true;
            }
            *i += 1;
        }
        if *i < bytes.len() && matches!(bytes[*i], b'e' | b'E') {
            *i += 1;
            if *i < bytes.len() && matches!(bytes[*i], b'+' | b'-') {
                *i += 1;
            }
            while *i < bytes.len() && bytes[*i].is_ascii_digit() {
                *i += 1;
            }
        }
        if *i == start {
            return None;
        }
        d[start..*i].parse::<f64>().ok().filter(|v| v.is_finite())
    };

    let next_flag = |i: &mut usize| -> Option<bool> {
        while *i < bytes.len() && (bytes[*i].is_ascii_whitespace() || bytes[*i] == b',') {
            *i += 1;
        }
        if *i >= bytes.len() {
            return None;
        }
        match bytes[*i] {
            b'0' => {
                *i += 1;
                Some(false)
            }
            b'1' => {
                *i += 1;
                Some(true)
            }
            _ => None,
        }
    };

    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b',') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        if bytes[i].is_ascii_alphabetic() {
            cmd = bytes[i];
            i += 1;
        } else if matches!(cmd, b'Z' | b'z') {
            // The end of an outline takes no number.
            is_whole = false;
            break;
        }
        match cmd {
            b'M' | b'm' => {
                if let (Some(x), Some(y)) = (next_num(&mut i), next_num(&mut i)) {
                    if cur_loop.len() >= 2 {
                        loops.push((std::mem::take(&mut cur_loop), false));
                    } else {
                        cur_loop.clear();
                    }
                    cur = if cmd == b'm' {
                        (cur.0 + x, cur.1 + y)
                    } else {
                        (x, y)
                    };
                    start_pt = cur;
                    prev_cubic_ctrl = None;
                    prev_quad_ctrl = None;
                    cur_loop.push(svg_xf_apply(xf, cur.0, cur.1));
                    // Subsequent pairs after M/m are implicit L/l.
                    cmd = if cmd == b'm' { b'l' } else { b'L' };
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'L' | b'l' => {
                if let (Some(x), Some(y)) = (next_num(&mut i), next_num(&mut i)) {
                    cur = if cmd == b'l' {
                        (cur.0 + x, cur.1 + y)
                    } else {
                        (x, y)
                    };
                    prev_cubic_ctrl = None;
                    prev_quad_ctrl = None;
                    cur_loop.push(svg_xf_apply(xf, cur.0, cur.1));
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'H' | b'h' => {
                if let Some(x) = next_num(&mut i) {
                    cur.0 = if cmd == b'h' { cur.0 + x } else { x };
                    prev_cubic_ctrl = None;
                    prev_quad_ctrl = None;
                    cur_loop.push(svg_xf_apply(xf, cur.0, cur.1));
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'V' | b'v' => {
                if let Some(y) = next_num(&mut i) {
                    cur.1 = if cmd == b'v' { cur.1 + y } else { y };
                    prev_cubic_ctrl = None;
                    prev_quad_ctrl = None;
                    cur_loop.push(svg_xf_apply(xf, cur.0, cur.1));
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'C' | b'c' => {
                if let (Some(x1), Some(y1), Some(x2), Some(y2), Some(x3), Some(y3)) = (
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                ) {
                    let p0 = cur;
                    let (p1, p2, p3) = if cmd == b'c' {
                        (
                            (cur.0 + x1, cur.1 + y1),
                            (cur.0 + x2, cur.1 + y2),
                            (cur.0 + x3, cur.1 + y3),
                        )
                    } else {
                        ((x1, y1), (x2, y2), (x3, y3))
                    };
                    const STEPS: usize = 12;
                    for s in 1..=STEPS {
                        let t = (s as f64) / (STEPS as f64);
                        let u = 1.0 - t;
                        let x = u * u * u * p0.0
                            + 3.0 * u * u * t * p1.0
                            + 3.0 * u * t * t * p2.0
                            + t * t * t * p3.0;
                        let y = u * u * u * p0.1
                            + 3.0 * u * u * t * p1.1
                            + 3.0 * u * t * t * p2.1
                            + t * t * t * p3.1;
                        cur_loop.push(svg_xf_apply(xf, x, y));
                    }
                    prev_cubic_ctrl = Some(p2);
                    prev_quad_ctrl = None;
                    cur = p3;
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'S' | b's' => {
                if let (Some(x2), Some(y2), Some(x3), Some(y3)) = (
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                ) {
                    let p0 = cur;
                    let p1 = match prev_cubic_ctrl {
                        Some(c) => (2.0 * p0.0 - c.0, 2.0 * p0.1 - c.1),
                        None => p0,
                    };
                    let (p2, p3) = if cmd == b's' {
                        ((cur.0 + x2, cur.1 + y2), (cur.0 + x3, cur.1 + y3))
                    } else {
                        ((x2, y2), (x3, y3))
                    };
                    const STEPS: usize = 12;
                    for s in 1..=STEPS {
                        let t = (s as f64) / (STEPS as f64);
                        let u = 1.0 - t;
                        let x = u * u * u * p0.0
                            + 3.0 * u * u * t * p1.0
                            + 3.0 * u * t * t * p2.0
                            + t * t * t * p3.0;
                        let y = u * u * u * p0.1
                            + 3.0 * u * u * t * p1.1
                            + 3.0 * u * t * t * p2.1
                            + t * t * t * p3.1;
                        cur_loop.push(svg_xf_apply(xf, x, y));
                    }
                    prev_cubic_ctrl = Some(p2);
                    prev_quad_ctrl = None;
                    cur = p3;
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'Q' | b'q' => {
                if let (Some(x1), Some(y1), Some(x2), Some(y2)) = (
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                ) {
                    let p0 = cur;
                    let (p1, p2) = if cmd == b'q' {
                        ((cur.0 + x1, cur.1 + y1), (cur.0 + x2, cur.1 + y2))
                    } else {
                        ((x1, y1), (x2, y2))
                    };
                    const STEPS: usize = 10;
                    for s in 1..=STEPS {
                        let t = (s as f64) / (STEPS as f64);
                        let u = 1.0 - t;
                        let x = u * u * p0.0 + 2.0 * u * t * p1.0 + t * t * p2.0;
                        let y = u * u * p0.1 + 2.0 * u * t * p1.1 + t * t * p2.1;
                        cur_loop.push(svg_xf_apply(xf, x, y));
                    }
                    prev_quad_ctrl = Some(p1);
                    prev_cubic_ctrl = None;
                    cur = p2;
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'T' | b't' => {
                if let (Some(x2), Some(y2)) = (next_num(&mut i), next_num(&mut i)) {
                    let p0 = cur;
                    let p1 = match prev_quad_ctrl {
                        Some(c) => (2.0 * p0.0 - c.0, 2.0 * p0.1 - c.1),
                        None => p0,
                    };
                    let p2 = if cmd == b't' {
                        (cur.0 + x2, cur.1 + y2)
                    } else {
                        (x2, y2)
                    };
                    const STEPS: usize = 10;
                    for s in 1..=STEPS {
                        let t = (s as f64) / (STEPS as f64);
                        let u = 1.0 - t;
                        let x = u * u * p0.0 + 2.0 * u * t * p1.0 + t * t * p2.0;
                        let y = u * u * p0.1 + 2.0 * u * t * p1.1 + t * t * p2.1;
                        cur_loop.push(svg_xf_apply(xf, x, y));
                    }
                    prev_quad_ctrl = Some(p1);
                    prev_cubic_ctrl = None;
                    cur = p2;
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'A' | b'a' => {
                if let (Some(rx), Some(ry), Some(rot), Some(la), Some(sw), Some(x), Some(y)) = (
                    next_num(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                    next_flag(&mut i),
                    next_flag(&mut i),
                    next_num(&mut i),
                    next_num(&mut i),
                ) {
                    let p1 = if cmd == b'a' {
                        (cur.0 + x, cur.1 + y)
                    } else {
                        (x, y)
                    };
                    sample_svg_arc(
                        cur,
                        p1,
                        SvgArcParams {
                            rx,
                            ry,
                            x_rot_deg: rot,
                            large_arc: la,
                            sweep: sw,
                        },
                        xf,
                        &mut cur_loop,
                    );
                    prev_cubic_ctrl = None;
                    prev_quad_ctrl = None;
                    cur = p1;
                } else {
                    is_whole = false;
                    break;
                }
            }
            b'Z' | b'z' => {
                cur = start_pt;
                prev_cubic_ctrl = None;
                prev_quad_ctrl = None;
                if !cur_loop.is_empty() {
                    loops.push((std::mem::take(&mut cur_loop), true));
                }
            }
            _ => {
                is_whole = false;
                while i < bytes.len() && !bytes[i].is_ascii_alphabetic() {
                    i += 1;
                }
            }
        }
    }
    if cur_loop.len() >= 2 {
        loops.push((cur_loop, false));
    }
    (loops, is_whole)
}

/// Import 2D shapes from an `.svg` (`<rect>`, `<circle>`, `<ellipse>`, `<polygon>`, `<polyline>`, `<path>`,
/// including `<g transform="...">` hierarchies and `A`/`S`/`T` path commands) and extrude them along Z
/// by `depth` into a watertight 3D `PolyMesh`.
///
/// The coordinates and `depth` are in the unit of the page, when its `width` or `height` has one.
pub fn read_svg_extruded(bytes: &[u8], depth: f64) -> Result<PolyMesh, String> {
    Ok(read_svg(bytes, depth, None, &mut GlbImportWarnings::default())?.1)
}

/// The unit of a page with a size on paper, and the scale that takes the drawing to it.
fn svg_page_unit(page: &XmlTag) -> Option<(Unit, f64)> {
    let view_box = page.attr("viewBox").map(parse_svg_f64_list);
    let side = |name, at: usize| {
        let text = page.attr(name)?.trim().to_ascii_lowercase();
        // The unit is what comes after the last digit.
        let unit_start = text.rfind(|c: char| c.is_ascii_digit() || c == '.')? + 1;
        let (unit, in_unit) = match &text[unit_start..] {
            "mm" => (Unit::Millimeter, 1.0),
            "q" => (Unit::Millimeter, 0.25),
            "cm" => (Unit::Centimeter, 1.0),
            "in" => (Unit::Inch, 1.0),
            "pc" => (Unit::Inch, 1.0 / 6.0),
            "pt" => (Unit::Inch, 1.0 / 72.0),
            _ => return None,
        };
        let length = text[..unit_start].parse::<f64>().ok()? * in_unit;
        let scale = match &view_box {
            Some(view_box) => length / view_box.get(at)?,
            // Without a view box, the drawing is in CSS pixels, and 96 of them are an inch.
            None => Unit::Inch.meters_per_unit() / unit.meters_per_unit() / 96.0,
        };
        (length > 0.0 && scale > 0.0 && scale.is_finite()).then_some((unit, scale))
    };
    let meters = |(unit, scale): (Unit, f64)| unit.meters_per_unit() * scale;
    // The drawing keeps its proportions, so the side that leaves less room decides.
    [side("width", 2), side("height", 3)].into_iter().flatten().min_by(|a, b| meters(*a).total_cmp(&meters(*b)))
}

/// A length in the units of the drawing, where `whole` is 100%.
pub(super) fn svg_length(text: &str, whole: Option<f64>) -> Option<f64> {
    let text = text.trim().to_ascii_lowercase();
    let unit_start = text.rfind(|c: char| c.is_ascii_digit() || c == '.')? + 1;
    let in_unit = match &text[unit_start..] {
        "" | "px" => 1.0,
        "%" => whole? / 100.0,
        "mm" => 96.0 / 25.4,
        "q" => 96.0 / 101.6,
        "cm" => 96.0 / 2.54,
        "in" => 96.0,
        "pc" => 16.0,
        "pt" => 96.0 / 72.0,
        _ => return None,
    };
    Some(text[..unit_start].parse::<f64>().ok()? * in_unit).filter(|length| length.is_finite())
}

struct SvgRoom {
    /// How wide and how high it is, in the units in it.
    own: [f64; 2],
    /// Left, top, right and bottom, in the units around it. The page cuts nothing.
    cut: Option<[f64; 4]>,
}

/// The room of an `svg`, and what puts it in the units around it, where the room is `around`.
/// The first one has nothing around it, and its size on paper is not for here.
fn svg_room(tag: &XmlTag, around: Option<[f64; 2]>) -> (SvgRoom, SvgXf) {
    let view_box = tag.attr("viewBox").map(parse_svg_f64_list).filter(|v| v.len() == 4 && v[2] > 0.0 && v[3] > 0.0);
    let length = |name: &str, axis: usize| svg_length(tag.attr(name)?, around.map(|around| around[axis]));
    let sides = [length("width", 0), length("height", 1)];
    let Some(around) = around else {
        // What a browser gives to a drawing that says nothing.
        let own = view_box.map_or([sides[0].unwrap_or(300.0), sides[1].unwrap_or(150.0)], |v| [v[2], v[3]]);
        return (SvgRoom { own, cut: None }, SVG_XF_ID);
    };
    let start = [length("x", 0).unwrap_or(0.0), length("y", 1).unwrap_or(0.0)];
    let room = [sides[0].unwrap_or(around[0]), sides[1].unwrap_or(around[1])];
    let shows_all = tag.attr("overflow").is_some_and(|v| matches!(v.trim(), "visible" | "auto"));
    let cut = (!shows_all).then_some([start[0], start[1], start[0] + room[0], start[1] + room[1]]);
    let Some(view_box) = view_box else { return (SvgRoom { own: room, cut }, [1.0, 0.0, 0.0, 1.0, start[0], start[1]]) };
    let own = [view_box[2], view_box[3]];
    let keeps = tag.attr("preserveAspectRatio").unwrap_or_default();
    let mut scale = [room[0] / own[0], room[1] / own[1]];
    if !keeps.contains("none") {
        scale = [if keeps.contains("slice") { scale[0].max(scale[1]) } else { scale[0].min(scale[1]) }; 2];
    }
    let [x, y] = [("xMin", "xMax", 0), ("YMin", "YMax", 1)].map(|(first, last, axis)| {
        let left = room[axis] - own[axis] * scale[axis];
        let before = if keeps.contains(first) { 0.0 } else if keeps.contains(last) { left } else { left / 2.0 };
        start[axis] + before - view_box[axis] * scale[axis]
    });
    (SvgRoom { own, cut }, [scale[0], 0.0, 0.0, scale[1], x, y])
}

/// Whether a line leaves the room of the `svg` that it is in, which cuts it off there.
fn leaves(lines: &[SvgLine], [left, top, right, bottom]: [f64; 4]) -> bool {
    let slack = 1e-6 * (right - left).max(bottom - top);
    lines.iter().flat_map(|(points, _)| points).any(|p| p.0 < left - slack || p.0 > right + slack || p.1 < top - slack || p.1 > bottom + slack)
}

/// An SVG fills shapes in black and draws no stroke unless the drawing says otherwise.
#[derive(Clone, Copy)]
pub(super) struct SvgPaint {
    fill: bool,
    stroke: bool,
    fill_shows: bool,
    stroke_shows: bool,
    visible: bool,
    pub pen: Pen,
    pub dashed: bool,
    /// Of the element alone, as a group is told once.
    filtered: bool,
    blended: bool,
    /// The color, and whether it stands for a gradient.
    pub fill_color: (Rgba, bool),
    pub stroke_color: (Rgba, bool),
    fill_opacity: f32,
    stroke_opacity: f32,
    /// Of the element and of every group around it.
    opacity: f32,
    /// What `currentColor` stands for.
    current: Rgba,
    pub even_odd: bool,
    /// The same, for a shape in a clip.
    pub clip_even_odd: bool,
    /// It has no place in the drawing, and neither has anything inside.
    off: bool,
    /// Nothing inside can show itself again.
    hidden: bool,
}

impl SvgPaint {
    pub const INITIAL: Self = Self {
        fill: true,
        stroke: false,
        fill_shows: true,
        stroke_shows: true,
        visible: true,
        pen: Pen { width: 1.0, cap: Cap::Butt, join: Join::Miter },
        dashed: false,
        filtered: false,
        blended: false,
        fill_color: (BLACK, false),
        stroke_color: (BLACK, false),
        fill_opacity: 1.0,
        stroke_opacity: 1.0,
        opacity: 1.0,
        current: BLACK,
        even_odd: false,
        clip_even_odd: false,
        off: false,
        hidden: false,
    };

    /// What it gives to a clip or a mask in it, which works also in a layer that is off.
    pub fn shown(self) -> Self {
        Self { off: false, hidden: false, opacity: 1.0, ..self }
    }

    pub fn on(self, tag: &XmlTag, has_style_sheet: bool, defs: Option<&Defs>) -> Self {
        // A style sheet can paint this element. Without `defs` its rules are not read, so the shape stays.
        let css = defs.is_none() && has_style_sheet && (tag.attr("class").is_some() || tag.attr("id").is_some());
        // Declarations take precedence over presentation attributes.
        let style = defs.map_or_else(|| tag.attr("style").unwrap_or_default().into(), |defs| defs.style(tag));
        let inline = |name: &str| declared(&style, name);
        let paints = |name: &str, inherited: bool, initial: bool| {
            match inline(name).or_else(|| tag.attr(name).map(str::trim).filter(|_| !css)) {
                None => inherited || (css && initial),
                Some(v) if v.eq_ignore_ascii_case("inherit") || v.eq_ignore_ascii_case("unset") => inherited,
                Some(v) if v.eq_ignore_ascii_case("initial") => initial,
                Some(v) => !v.eq_ignore_ascii_case("none") && !v.eq_ignore_ascii_case("transparent"),
            }
        };
        // A style sheet hides things and seldom shows them, so what the element says about that counts.
        let says = |name: &str| inline(name).or_else(|| tag.attr(name).map(str::trim));
        let shows = |name: &str| Some(says(name)?.trim_end_matches('%').parse::<f64>().ok()? > 0.0);
        let visible = says("visibility").and_then(|v| match v.to_ascii_lowercase().as_str() {
            "hidden" | "collapse" => Some(false),
            "visible" | "initial" => Some(true),
            _ => None,
        });
        let mut pen = self.pen;
        if let Some(width) = says("stroke-width").and_then(|v| v.trim_end_matches("px").parse::<f64>().ok()) {
            pen.width = width;
        }
        match says("stroke-linecap") {
            Some("butt") => pen.cap = Cap::Butt,
            Some("round") => pen.cap = Cap::Round,
            Some("square") => pen.cap = Cap::Square,
            _ => {}
        }
        match says("stroke-linejoin") {
            Some("round") => pen.join = Join::Round,
            Some("bevel") => pen.join = Join::Bevel,
            Some("miter" | "miter-clip" | "arcs") => pen.join = Join::Miter,
            _ => {}
        }
        let part = |name: &str| says(name).and_then(amount);
        let color = |name: &str, inherited: (Rgba, bool), current: Rgba| says(name).zip(defs).and_then(|(value, defs)| defs.paint(value, current)).unwrap_or(inherited);
        let (current, _) = color("color", (self.current, false), self.current);
        let (fill_color, stroke_color) = (color("fill", self.fill_color, current), color("stroke", self.stroke_color, current));
        let rule = |name: &str, inherited: bool| says(name).map_or(inherited, |rule| rule.eq_ignore_ascii_case("evenodd"));
        let off = self.off || says("display").is_some_and(|v| v.eq_ignore_ascii_case("none"));
        Self {
            fill_color,
            stroke_color,
            fill_opacity: part("fill-opacity").unwrap_or(self.fill_opacity),
            stroke_opacity: part("stroke-opacity").unwrap_or(self.stroke_opacity),
            opacity: self.opacity * part("opacity").unwrap_or(1.0),
            current,
            even_odd: rule("fill-rule", self.even_odd),
            clip_even_odd: rule("clip-rule", self.clip_even_odd),
            fill: paints("fill", self.fill, Self::INITIAL.fill),
            stroke: paints("stroke", self.stroke, Self::INITIAL.stroke),
            fill_shows: shows("fill-opacity").unwrap_or(self.fill_shows),
            stroke_shows: shows("stroke-opacity").unwrap_or(self.stroke_shows),
            visible: visible.unwrap_or(self.visible),
            pen,
            filtered: says("filter").is_some_and(|v| !v.eq_ignore_ascii_case("none")),
            blended: says("mix-blend-mode").is_some_and(|v| !v.eq_ignore_ascii_case("normal")),
            dashed: says("stroke-dasharray").map_or(self.dashed, |v| !v.eq_ignore_ascii_case("none")),
            off,
            hidden: self.hidden || off || shows("opacity") == Some(false),
        }
    }

    fn fills(&self) -> bool {
        self.fill && self.fill_shows
    }

    pub fn strokes(&self) -> bool {
        self.stroke && self.stroke_shows
    }

    /// The color of its fill and of its stroke, and how much each one covers.
    pub fn colors(&self) -> [Rgba; 2] {
        [(self.fill_color, self.fill_opacity), (self.stroke_color, self.stroke_opacity)].map(|(([r, g, b, a], _), part)| [r, g, b, a * part * self.opacity])
    }
}

/// Elements with shapes that SVG uses for something else and never draws where they are.
/// [`Copies`] takes out what only waits in `defs` and `symbol`.
pub(super) const SVG_NOT_DRAWN: [&str; 4] = ["clipPath", "mask", "pattern", "marker"];

/// A shape of an SVG, and how it is painted.
pub(super) struct SvgShape {
    pub lines: Vec<SvgLine>,
    pub paint: SvgPaint,
    pub cut: Cut,
}

impl SvgShape {
    /// A fill has nothing to cover between two points.
    pub fn is_filled(&self) -> bool {
        self.paint.fills() && self.lines.iter().any(|(points, _)| points.len() >= 3)
    }

    /// What its stroke covers.
    pub fn ink(&self) -> Vec<Vec<(f64, f64)>> {
        let mut ink = Vec::new();
        if self.paint.strokes() && self.paint.pen.width > 0.0 {
            for (points, closed) in &self.lines {
                ink.extend(outline(points, *closed, self.paint.pen));
            }
        }
        ink
    }

    /// The box around all of its points.
    fn edge(&self) -> [f64; 4] {
        box_of(points_of(&self.lines).iter())
    }
}

/// With more faces than this, a drawing comes in without the copies that `use` makes.
const MOST_FACES_WITH_COPIES: usize = 200_000;

/// [`read_svg_extruded`], which also gives the unit that the file declares and says what it leaves out.
///
/// With `colors`, the part is what a person sees. Without, a shape inside another one is its hole,
/// whatever their colors. `None` is as without, so that a script keeps its part, and reads in colors
/// what cannot be read so.
///
/// When the copies that `use` makes are too much for a part, the drawing comes in without them.
pub(super) fn read_svg(bytes: &[u8], depth: f64, colors: Option<bool>, left_out: &mut GlbImportWarnings) -> Result<(Option<Unit>, PolyMesh), String> {
    check_file_size("SVG", bytes)?;
    if !depth.is_finite() || depth.abs() <= 1e-9 {
        return Err(format!("the thickness of a drawing must be a number other than 0 (got {depth})"));
    }
    let xml = std::str::from_utf8(bytes).map_err(|e| format!("SVG invalid UTF-8: {e}"))?;
    let events = scan_xml_events(xml)?;
    let (index, defs, has_style_sheet) = (Index::of(&events), Defs::read(&events), xml.contains("<style"));
    let cutter = Cutter::new(&index, &defs, has_style_sheet);
    let drawing = SvgDrawing { has_style_sheet, defs: &defs, cutter: &cutter, has_cuts: has_cuts(xml), depth, colors };
    let copies = Copies::of(&index, &defs);
    let whole = drawing.read(&copies, left_out);
    if cutter.gave_up.get() {
        return Err("the clips and masks of the drawing have too many parts to work out. Simplify them".into());
    }
    let why = match &whole {
        _ if !copies.has_any => return whole,
        Ok((_, mesh)) if mesh.faces.len() <= MOST_FACES_WITH_COPIES => return whole,
        Ok((_, mesh)) => format!("the part has {} faces, and {MOST_FACES_WITH_COPIES} is the most", mesh.faces.len()),
        Err(why) => why.clone(),
    };
    let mut of_plain = GlbImportWarnings::of("SVG");
    match drawing.read(&Copies::none(&events), &mut of_plain) {
        Ok(plain) if plain.1.faces.len() <= MOST_FACES_WITH_COPIES => {
            of_plain.note(&format!("came in without the copies that it makes with use, because with them {why}"));
            *left_out = of_plain;
            Ok(plain)
        }
        _ => whole,
    }
}

/// An SVG, and how to read it.
struct SvgDrawing<'a> {
    has_style_sheet: bool,
    defs: &'a Defs,
    cutter: &'a Cutter<'a>,
    has_cuts: bool,
    depth: f64,
    colors: Option<bool>,
}

impl SvgDrawing<'_> {
    fn read(&self, copies: &Copies, left_out: &mut GlbImportWarnings) -> Result<(Option<Unit>, PolyMesh), String> {
        let &Self { has_style_sheet, defs, cutter, has_cuts, depth, colors } = self;
        let read = |defs, left_out: &mut GlbImportWarnings| {
            let how = SvgReading { has_style_sheet, defs, cutter: has_cuts.then_some(cutter), seek: Seek::Page };
            svg_shapes(&copies.events, SvgFrame::PAGE, &how, left_out)
        };
        let mut of_colors = GlbImportWarnings::of("SVG");
        if copies.all_wait {
            for warnings in [&mut of_colors, &mut *left_out] {
                warnings.note("has only shapes in defs or symbol, which no browser draws until something repeats them. All of them came in");
            }
        }
        let SvgShapes { shapes: painted, page, .. } = read(Some(defs), &mut of_colors);
        let is_cut = painted.iter().any(|shape| !shape.cut.is_whole());
        // Why the shapes cannot be a part in one color.
        let mut why = None;
        if colors != Some(true) {
            let inked = with_strokes(read(None, left_out).shapes, cutter, left_out);
            match inked.solid(depth, page, colors == Some(false)) {
                Ok(mesh) => {
                    if colors.is_none() && (shows_more_in_colors(&painted, cutter) || left_out.has(LENGTHS)) {
                        left_out.note("was read in one color, and a shape inside another one is its hole. In load(), colors=true keeps each color in its place, and colors=false keeps the part as it is without this warning");
                    }
                    return Ok((page.map(|(unit, _)| unit), mesh));
                }
                Err(error) => why = Some(error),
            }
        }
        let has_shapes = !painted.is_empty();
        let mut layers = in_colors(painted, cutter, &mut of_colors);
        fit_page(layers.iter_mut().flat_map(|layer| &mut layer.outlines).flatten(), page);
        // When both fail, this one says what is wrong, or that nothing is.
        let mesh = extrude_painted(&layers, 0.0, depth).map_err(|why| if layers.is_empty() { nothing_in(has_shapes, is_cut, &of_colors) } else { why })?;
        if let Some(why) = why.filter(|_| colors == Some(false)) {
            return Err(format!("in one color, {why}. Use colors=true to keep each color in its place"));
        }
        *left_out = of_colors;
        if colors.is_none() {
            left_out.note("has shapes that cross or touch, so each color was kept in its place. Write colors=true in load() to say so");
        }
        Ok((page.map(|(unit, _)| unit), mesh))
    }
}

/// A clip can leave more corners than this in one outline, and `extrude_2d_loops` takes minutes for ten times as many.
const LONG_OUTLINE: usize = 4_000;

/// A drawing in one color.
struct Inked {
    /// What its fills cover. An outline inside another one is its hole.
    filled: Vec<Vec<(f64, f64)>>,
    /// How many of those outlines each shape has, and whether its rule is `evenodd`.
    shapes: Vec<(usize, bool)>,
    /// What its strokes cover, holes or not.
    lines: Vec<Vec<(f64, f64)>>,
    /// Whether a clip or a mask took a part of it.
    is_cut: bool,
}

impl Inked {
    /// The outlines of its fills when those of a shape cross, so that each shape covers what its rule says.
    fn uncrossed(&self) -> Result<Option<Vec<Outline>>, String> {
        let (mut rest, mut all, mut any) = (&self.filled[..], Vec::new(), false);
        for &(count, even_odd) in &self.shapes {
            let (own, others) = rest.split_at(count);
            let better = uncross(own, even_odd)?;
            any |= better.is_some();
            all.extend(better.unwrap_or_else(|| own.to_vec()));
            rest = others;
        }
        Ok(any.then_some(all))
    }

    /// The outlines of all of it on paper, when those of its fills are these.
    fn outlines(&self, filled: &[Vec<(f64, f64)>], page: Option<(Unit, f64)>) -> Vec<Vec<(f64, f64)>> {
        let mut outlines = if self.lines.is_empty() { filled.to_vec() } else { cover_2d(filled, &self.lines) };
        fit_page(outlines.iter_mut().flatten(), page);
        outlines
    }

    /// The solid, where what two shapes cover together counts once.
    /// Without `every_way`, an error says that the drawing is better read in its colors.
    fn solid(&self, depth: f64, page: Option<(Unit, f64)>, every_way: bool) -> Result<PolyMesh, String> {
        let mut outlines = self.outlines(&self.filled, page);
        if outlines.is_empty() {
            return Err("no closed shape is left".into());
        }
        if has_too_many_pairs(&outlines) {
            return Err("the drawing has too many long lines side by side".into());
        }
        let is_long = self.is_cut && outlines.iter().any(|line| line.len() > LONG_OUTLINE);
        // One that has too many sides to compare them is as its corners say.
        let uncrossed = self.uncrossed().unwrap_or(None);
        let plain = match &uncrossed {
            Some(filled) => {
                if !every_way && !is_long {
                    for (_, outer, holes) in with_holes(&outlines)? {
                        check_extrude_2d_with_holes(&outer, &holes)?;
                    }
                }
                outlines = self.outlines(filled, page);
                // The outlines as they are would count twice what one shape covers twice.
                Err(String::new())
            }
            None if is_long => Err(String::new()),
            None => extrude_2d_loops(&outlines, depth),
        };
        let filled = uncrossed.as_ref().unwrap_or(&self.filled);
        let is_enough = if plain.is_ok() { !do_meet(filled) } else { !every_way && !is_long && uncrossed.is_none() };
        if is_enough {
            return plain;
        }
        let solid = |flat: Flat| flat.extrude(0.0, depth).ok_or_else(|| "no closed shape is left".to_string());
        let has_lines = !self.lines.is_empty();
        let (flat, do_cross) = match nest(if has_lines { filled } else { &outlines }) {
            Ok(nested) => nested,
            Err(why) => return plain.map_err(|_| why),
        };
        // Outlines that only touch are as they were, unless a clip made them so.
        if plain.is_ok() && !do_cross && (has_lines || !self.is_cut) {
            return plain;
        }
        if !has_lines {
            return solid(flat);
        }
        let outlines = self.outlines(&flat.outlines(), page);
        let drawn = if is_long { Err(String::new()) } else { extrude_2d_loops(&outlines, depth) };
        drawn.or_else(|_| solid(nest(&outlines)?.0))
    }
}

/// Why nothing of the drawing can be a part, and what its author can do.
fn nothing_in(has_shapes: bool, is_cut: bool, left_out: &GlbImportWarnings) -> String {
    let needs = "A part needs closed shapes with a fill, or lines with a width";
    if is_cut {
        return "the clips and masks of the drawing leave nothing of its shapes. Release them in the program that made it".into();
    }
    if has_shapes {
        return format!("the drawing has no closed shape with a fill, and no line with a width. {needs}");
    }
    for (kind, how) in [
        ("texts", "Turn its texts into outlines (in Inkscape: Path > Object to Path; in Illustrator: Type > Create Outlines) and save it again"),
        ("images", "An image has no shapes to make a part from. Trace it in the program that made the drawing (in Inkscape: Path > Trace Bitmap), or put it on a part with mat(texture=)"),
        ("shapes repeated with use", "Turn its symbols and clones into shapes (in Inkscape: Edit > Clone > Unlink Clone; in Illustrator: Object > Expand) and save it again"),
    ] {
        if left_out.has(kind) {
            return format!("the drawing has {kind} and no other shapes. {how}");
        }
    }
    format!("the drawing has no shapes that show. {needs}")
}

/// The points on paper, when the page has a size there.
fn fit_page<'a>(points: impl Iterator<Item = &'a mut (f64, f64)>, page: Option<(Unit, f64)>) {
    let Some((_, scale)) = page else { return };
    for (x, y) in points {
        (*x, *y) = (*x * scale, *y * scale);
    }
}

/// Whether the drawing, seen in its colors, is another thing than its outline.
fn shows_more_in_colors(shapes: &[SvgShape], cutter: &Cutter) -> bool {
    let thinnest = thinnest_ink(shapes, cutter);
    let (mut seen, mut boxes) = (Vec::new(), Vec::new());
    for shape in shapes {
        let around = cutter.edge(shape.cut, shape.edge());
        if !shape.cut.is_whole() && (around[0] > around[2] || around[1] > around[3]) {
            continue;
        }
        let [fill, stroke] = shape.paint.colors();
        let is_ink = shape.paint.strokes() && shape.paint.pen.width > thinnest;
        for (color, shows) in [(fill, shape.is_filled()), (stroke, is_ink)] {
            if shows && color[3] > 0.0 && !seen.contains(&color) {
                seen.push(color);
            }
        }
        if shape.is_filled() || is_ink {
            boxes.push(around);
        }
    }
    let [color] = seen[..] else { return seen.len() > 1 };
    // In one color, a shape over another one can be the hole that somebody drew there.
    let is_apart = |(i, a): (usize, &[f64; 4])| boxes[..i].iter().all(|b| a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
    color != BLACK && boxes.iter().enumerate().all(is_apart)
}

/// The least and the most of x and y, as `[x, y, x, y]`.
pub(super) fn box_of<'a>(points: impl Iterator<Item = &'a (f64, f64)>) -> [f64; 4] {
    points.fold([f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY], |[a, b, c, d], &(x, y)| [a.min(x), b.min(y), c.max(x), d.max(y)])
}

/// What each shape paints, from the lowest to the highest. A stroke lies over the fill of its shape.
fn in_colors(shapes: Vec<SvgShape>, cutter: &Cutter, left_out: &mut GlbImportWarnings) -> Vec<Painted> {
    let mut layers = Vec::new();
    let mut add = |outlines, even_odd, color, cut, left_out: &mut GlbImportWarnings| {
        let (outlines, is_cut) = cut_or_tell(cutter, outlines, even_odd, cut, left_out);
        if !outlines.is_empty() {
            layers.push(Painted { outlines, even_odd: even_odd && !is_cut, color });
        }
    };
    for shape in shapes {
        let paint = shape.paint;
        let [fill, stroke] = paint.colors();
        if (shape.is_filled() && paint.fill_color.1) || (paint.strokes() && paint.stroke_color.1) {
            left_out.record("gradients (each one is its mean color)");
        }
        if paint.strokes() && stroke[3] > 0.0 && paint.pen.width > 0.0 && paint.dashed {
            left_out.record("dashes (the line is whole)");
        }
        let outlines = shape.ink();
        if shape.is_filled() && fill[3] > 0.0 {
            add(contours(shape.lines).collect(), paint.even_odd, fill, shape.cut, left_out);
        }
        if !outlines.is_empty() && stroke[3] > 0.0 {
            add(outlines, false, stroke, shape.cut, left_out);
        }
    }
    layers
}

/// What its clips and masks leave of a shape, and whether that is less. When they take too long, the drawing is refused later.
fn cut_or_tell(cutter: &Cutter, outlines: Vec<Vec<(f64, f64)>>, even_odd: bool, cut: Cut, left_out: &mut GlbImportWarnings) -> (Vec<Vec<(f64, f64)>>, bool) {
    if cut.is_whole() {
        return (outlines, false);
    }
    cutter.cut(outlines.clone(), even_odd, cut).unwrap_or_else(|missing| {
        Cut::missing(missing).tell(left_out);
        (outlines, false)
    })
}

/// Lengths that a reading does not know, so their shape is not there, or not in its place.
const LENGTHS: &str = "lengths with a unit";

/// What an open element gives to those in it.
#[derive(Clone, Copy)]
pub(super) struct SvgFrame {
    pub xf: SvgXf,
    pub paint: SvgPaint,
    /// How wide and how high the `svg` is, in the units in it.
    pub room: Option<[f64; 2]>,
    /// Where a drawing inside another one ends, on the page.
    pub edge: Option<[f64; 4]>,
    pub cut: Cut,
}

impl SvgFrame {
    const PAGE: Self = Self { xf: SVG_XF_ID, paint: SvgPaint::INITIAL, room: None, edge: None, cut: Cut::NONE };
}

/// Which shapes count, and for what.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Seek {
    /// Those that a person sees.
    Page,
    Mask,
    /// Those that are there, however they are painted.
    Clip,
    /// The boxes of all that have a place, seen or not.
    Size,
}

/// How to read a drawing or a part of it. With `defs`, the rules of its style sheets count, and each shape has its
/// color. Without `cutter`, nothing is cut.
#[derive(Clone, Copy)]
pub(super) struct SvgReading<'a> {
    pub has_style_sheet: bool,
    pub defs: Option<&'a Defs>,
    pub cutter: Option<&'a Cutter<'a>>,
    pub seek: Seek,
}

/// The shapes, from the lowest to the highest.
pub(super) struct SvgShapes {
    pub shapes: Vec<SvgShape>,
    /// The size of the page on paper.
    page: Option<(Unit, f64)>,
    /// What a clip or a mask has and this reading does not know, as in [`Cut::missing`].
    pub missing: u16,
}

fn points_of(lines: &[SvgLine]) -> Vec<(f64, f64)> {
    let mut all = Vec::new();
    for (points, _) in lines {
        all.extend_from_slice(points);
    }
    all
}

/// The box of these points of the page, in the units of the place that `xf` puts there.
fn box_in(xf: SvgXf, mut points: Vec<(f64, f64)>) -> [f64; 4] {
    let by = xf[0] * xf[3] - xf[1] * xf[2];
    for point in &mut points {
        let (x, y) = (point.0 - xf[4], -point.1 - xf[5]);
        *point = ((xf[3] * x - xf[2] * y) / by, (xf[0] * y - xf[1] * x) / by);
    }
    // What has no area has no box either, and then nothing of it shows.
    if by == 0.0 || points.is_empty() { [0.0; 4] } else { box_of(points.iter()) }
}

/// Where the element ends whose content starts at `from`.
fn end_from(events: &[Cow<XmlEvent>], from: usize) -> usize {
    let mut depth = 1;
    let mut at = from;
    while let Some(event) = events.get(at) {
        if let XmlEvent::Tag(tag) = event.as_ref() {
            depth += if tag.is_end { -1 } else { i32::from(!tag.is_self_closing) };
        }
        if depth == 0 {
            break;
        }
        at += 1;
    }
    at
}

pub(super) fn svg_shapes(events: &[Cow<XmlEvent>], root: SvgFrame, how: &SvgReading, left_out: &mut GlbImportWarnings) -> SvgShapes {
    let &SvgReading { has_style_sheet, defs, cutter, seek } = how;
    let mut missing = 0;
    let mut stack = vec![root];
    let mut shapes = Vec::new();
    // How many elements of `SVG_NOT_DRAWN` are open.
    let mut not_drawn = 0usize;
    let mut page = None;
    for (number, ev) in events.iter().enumerate() {
        let XmlEvent::Tag(tag) = ev.as_ref() else { continue };
        let local = tag.local_name();
        if SVG_NOT_DRAWN.contains(&local) {
            left_out.seen(local, SVG_LEFT_OUT);
            if tag.is_end {
                not_drawn = not_drawn.saturating_sub(1);
            } else if !tag.is_self_closing {
                not_drawn += 1;
            }
            continue;
        }
        if not_drawn > 0 {
            continue;
        }
        if local == "svg" && page.is_none() {
            page = Some(svg_page_unit(tag));
        }
        if tag.is_end {
            if matches!(local, "g" | "a" | "svg") && stack.len() > 1 {
                stack.pop();
            }
            continue;
        }
        let around = *stack.last().unwrap_or(&root);
        let mut paint = around.paint.on(tag, has_style_sheet, defs);
        let local_xf = tag
            .attr("transform")
            .map(parse_svg_transform)
            .unwrap_or(SVG_XF_ID);
        let mut cur_xf = svg_xf_mul(around.xf, local_xf);
        if !paint.hidden && paint.filtered {
            left_out.record("filters, such as shadows and blur");
        }
        if !paint.hidden && paint.blended {
            left_out.record("blend modes");
        }
        if seek == Seek::Mask && !paint.hidden {
            if paint.filtered || paint.blended {
                missing |= svg_cut::EFFECT;
            }
            if defs.is_some_and(|defs| defs.has_other_paint(tag)) {
                missing |= svg_cut::PATTERN;
            }
        }

        if matches!(local, "g" | "a" | "svg") {
            let mut frame = SvgFrame { xf: cur_xf, paint, ..around };
            if local == "svg" {
                let (room, own_xf) = svg_room(tag, around.room);
                if let Some(cut) = room.cut {
                    let corners = [(cut[0], cut[1]), (cut[2], cut[1]), (cut[2], cut[3]), (cut[0], cut[3])].map(|(x, y)| svg_xf_apply(cur_xf, x, y));
                    frame.edge = Some(box_of(corners.iter()));
                }
                cur_xf = svg_xf_mul(cur_xf, own_xf);
                (frame.xf, frame.room) = (cur_xf, Some(room.own));
            }
            if let Some(cutter) = cutter.filter(|_| !paint.off && !tag.is_self_closing) {
                let size = || {
                    let inside = &events[number + 1..end_from(events, number + 1)];
                    cutter.spend(3 * inside.len())?;
                    let read = svg_shapes(inside, frame, &SvgReading { cutter: None, seek: Seek::Size, ..*how }, &mut GlbImportWarnings::default());
                    let lines: Vec<SvgLine> = read.shapes.into_iter().flat_map(|shape| shape.lines).collect();
                    if read.missing == 0 { Ok(box_in(cur_xf, points_of(&lines))) } else { Err(read.missing) }
                };
                frame.cut = cutter.on(tag, around.cut, cur_xf, frame.room.unwrap_or_default(), seek == Seek::Clip, &size);
            }
            if !tag.is_self_closing {
                stack.push(frame);
            }
            continue;
        }
        if match seek {
            Seek::Page | Seek::Mask => paint.hidden || !paint.visible,
            Seek::Clip => paint.off || !paint.visible,
            Seek::Size => paint.off,
        } {
            continue;
        }
        missing |= match (local, seek) {
            ("text" | "image" | "foreignObject", Seek::Size) => svg_cut::SIZE,
            ("image" | "foreignObject", _) => svg_cut::IMAGE,
            ("text", _) => svg_cut::TEXT,
            _ => 0,
        };
        if local == "image" && cutter.is_some_and(|cutter| cutter.has_name_for(tag)) {
            left_out.record("clips and masks");
        }
        if local != "style" || defs.is_none_or(|defs| defs.has_other_rules) {
            left_out.seen(local, SVG_LEFT_OUT);
        }
        // Programs keep notes of their own in elements with a prefix.
        let is_drawn = matches!(local, "rect" | "circle" | "ellipse" | "polygon" | "polyline" | "path" | "line");
        let is_known = is_drawn || SVG_NOTHING.contains(&local) || local.starts_with("fe") || SVG_LEFT_OUT.iter().any(|(left, _)| *left == local);
        if !is_known && (tag.name == local || tag.name.starts_with("svg:")) {
            left_out.unknown(&format!("{} elements", short_name(local)));
        }
        if matches!(seek, Seek::Page | Seek::Mask) && !paint.fills() && !paint.strokes() {
            continue;
        }
        let mut lines: Vec<SvgLine> = Vec::new();
        // 100% is the width of the room, its height, or for a radius what is between them.
        let [width, height] = around.room.unwrap_or_default();
        let (across, up, both) = (width, height, (width.hypot(height)) / SQRT_2);
        let is_lost = Cell::new(false);
        let at = |name: &str, whole: f64| {
            let Some(text) = tag.attr(name).filter(|text| text.trim() != "auto") else { return 0.0 };
            let length = text.trim().parse::<f64>().ok().or_else(|| defs.and_then(|_| svg_length(text, Some(whole))));
            is_lost.set(is_lost.get() || length.is_none());
            length.unwrap_or(0.0)
        };
        match local {
            "rect" => {
                let radius = |name, whole| {
                    let text = tag.attr(name).filter(|v| v.trim() != "auto")?;
                    Some(text.trim().parse::<f64>().ok().or_else(|| defs.and_then(|_| svg_length(text, Some(whole)))).filter(|r| *r >= 0.0))
                };
                let (rx, ry) = (radius("rx", across), radius("ry", up));
                if [rx, ry].contains(&Some(None)) {
                    left_out.record("rounded corners of rectangles in percent or units");
                }
                // One of them stands for both.
                let (rx, ry) = (rx.flatten(), ry.flatten());
                let (rx, ry) = (rx.or(ry).unwrap_or(0.0), ry.or(rx).unwrap_or(0.0));
                let x = at("x", across);
                let y = at("y", up);
                let w = at("width", across);
                let h = at("height", up);
                if w > 1e-9 && h > 1e-9 && x.is_finite() && y.is_finite() {
                    let corners = [(x, y + h), (x + w, y + h), (x + w, y), (x, y)];
                    let (rx, ry) = (rx.min(w / 2.0), ry.min(h / 2.0));
                    // As many sides as a circle has
                    let steps = if rx > 1e-9 && ry > 1e-9 { 8 } else { 0 };
                    let mut points: Vec<(f64, f64)> = Vec::with_capacity(4 * (steps + 1));
                    for (corner, (x, y)) in corners.into_iter().enumerate() {
                        let [right, down] = [[1.0, -1.0], [-1.0, -1.0], [-1.0, 1.0], [1.0, 1.0]][corner];
                        for step in 0..=steps {
                            if steps == 0 {
                                points.push((x, y));
                                continue;
                            }
                            let angle = PI * (1.0 + corner as f64 / 2.0 + step as f64 / (2 * steps) as f64);
                            let point = (x + rx * (right + angle.cos()), y + ry * (down - angle.sin()));
                            // Where two corners meet, there is one point.
                            if points.iter().all(|p| (p.0 - point.0).abs() > 1e-9 * w || (p.1 - point.1).abs() > 1e-9 * h) {
                                points.push(point);
                            }
                        }
                    }
                    lines.push((points.into_iter().map(|(x, y)| svg_xf_apply(cur_xf, x, y)).collect(), true));
                }
            }
            "circle" => {
                let cx = at("cx", across);
                let cy = at("cy", up);
                let r = at("r", both);
                if r > 1e-9 && cx.is_finite() && cy.is_finite() {
                    let segs = 32usize;
                    lines.push((
                        (0..segs)
                            .map(|k| {
                                let a = 2.0 * PI * (k as f64) / (segs as f64);
                                svg_xf_apply(cur_xf, cx + r * a.cos(), cy - r * a.sin())
                            })
                            .collect(),
                        true,
                    ));
                }
            }
            "ellipse" => {
                let cx = at("cx", across);
                let cy = at("cy", up);
                let rx = at("rx", across);
                let ry = at("ry", up);
                if rx > 1e-9 && ry > 1e-9 && cx.is_finite() && cy.is_finite() {
                    let segs = 32usize;
                    lines.push((
                        (0..segs)
                            .map(|k| {
                                let a = 2.0 * PI * (k as f64) / (segs as f64);
                                svg_xf_apply(cur_xf, cx + rx * a.cos(), cy - ry * a.sin())
                            })
                            .collect(),
                        true,
                    ));
                }
            }
            "polygon" | "polyline" => {
                if let Some(pts_attr) = tag.attr("points") {
                    let nums = parse_svg_f64_list(pts_attr);
                    if nums.len() % 2 != 0 {
                        left_out.record(CUT_SHORT);
                    }
                    let pts: Vec<(f64, f64)> = nums
                        .chunks_exact(2)
                        .map(|c| svg_xf_apply(cur_xf, c[0], c[1]))
                        .collect();
                    lines.push((pts, local == "polygon"));
                }
            }
            "path" => {
                if let Some(d) = tag.attr("d").filter(|d| d.trim() != "none") {
                    let is_whole;
                    (lines, is_whole) = parse_svg_path(d, cur_xf);
                    if !is_whole {
                        left_out.record(CUT_SHORT);
                    }
                }
            }
            "line" => {
                let ends = [(at("x1", across), at("y1", up)), (at("x2", across), at("y2", up))];
                lines.push((ends.map(|(x, y)| svg_xf_apply(cur_xf, x, y)).to_vec(), false));
            }
            _ => continue,
        }
        if is_lost.get() {
            left_out.record(LENGTHS);
            missing |= svg_cut::SIZE;
        }
        if around.edge.is_some_and(|edge| leaves(&lines, edge)) {
            left_out.record("clips and masks");
            missing |= svg_cut::EDGE;
        }
        if seek == Seek::Size {
            // As in a browser, the box of a group goes around the boxes of what is in it, also where they are turned.
            let [left, top, right, bottom] = box_in(cur_xf, points_of(&lines));
            let corners = [(left, top), (right, top), (right, bottom), (left, bottom)].map(|(x, y)| svg_xf_apply(cur_xf, x, y));
            lines = if lines.is_empty() { lines } else { vec![(corners.to_vec(), true)] };
        }
        let mut cut = around.cut;
        if let Some(cutter) = cutter {
            let size = || Ok(box_in(cur_xf, points_of(&lines)));
            cut = cutter.on(tag, cut, cur_xf, around.room.unwrap_or_default(), seek == Seek::Clip, &size);
        }
        if seek == Seek::Page {
            cut.tell(left_out);
        }
        paint.pen.width *= (cur_xf[0] * cur_xf[3] - cur_xf[1] * cur_xf[2]).abs().sqrt();
        let shape = SvgShape { lines, paint, cut };
        if defs.is_none() && shape.is_filled() && paint.strokes() {
            left_out.record("the stroke of filled shapes");
        }
        shapes.push(shape);
    }
    SvgShapes { shapes, page: page.flatten(), missing }
}

/// What a fill covers.
pub(super) fn contours(lines: Vec<SvgLine>) -> impl Iterator<Item = Vec<(f64, f64)>> {
    lines.into_iter().map(|(points, _)| points).filter(|points| points.len() >= 3)
}

/// A line thinner than this part of the drawing shows where to cut, as in a section that this program
/// writes, and its contour is the shape. A wider one is ink, as in an icon, and its outline is the shape.
const THINNEST_INK: f64 = 0.015;

fn thinnest_ink(shapes: &[SvgShape], cutter: &Cutter) -> f64 {
    let mut corners = Vec::new();
    for shape in shapes {
        let mut drawn = Vec::new();
        for (points, _) in &shape.lines {
            let is_drawn = if shape.is_filled() { points.len() >= 3 } else { shape.paint.strokes() };
            if is_drawn {
                drawn.extend_from_slice(points);
            }
        }
        let [left, bottom, right, top] = cutter.edge(shape.cut, box_of(drawn.iter()));
        // What a clip hides whole has no box.
        if left <= right && bottom <= top {
            corners.extend([(left, bottom), (right, top)]);
        }
    }
    let [left, bottom, right, top] = box_of(corners.iter());
    (right - left).max(top - bottom) * THINNEST_INK
}

/// What the fills cover, and what the shapes without a fill draw.
fn with_strokes(shapes: Vec<SvgShape>, cutter: &Cutter, left_out: &mut GlbImportWarnings) -> Inked {
    let mut any_cut = false;
    let mut cut = |outlines, even_odd, by, left_out: &mut GlbImportWarnings| {
        let (outlines, is_cut) = cut_or_tell(cutter, outlines, even_odd, by, left_out);
        any_cut |= is_cut;
        outlines
    };
    let thinnest = thinnest_ink(&shapes, cutter);
    let mut loops = Vec::new();
    let mut owners = Vec::new();
    let mut fill = |outlines: Vec<Vec<(f64, f64)>>, even_odd| {
        owners.push((outlines.len(), even_odd));
        loops.extend(outlines);
    };
    let mut strokes = Vec::new();
    for shape in shapes {
        if shape.is_filled() {
            fill(cut(contours(shape.lines).collect(), shape.paint.even_odd, shape.cut, left_out), shape.paint.even_odd);
        } else if shape.paint.strokes() {
            strokes.push(shape);
        }
    }
    let is_ink = |paint: &SvgPaint| paint.pen.width > thinnest;
    let mut ink = Vec::new();
    for shape in &strokes {
        if is_ink(&shape.paint) {
            ink.extend(cut(shape.ink(), false, shape.cut, left_out));
            if shape.paint.dashed {
                left_out.record("dashes (the line is whole)");
            }
        }
    }
    // More corners than this take longer than a person waits.
    let is_drawn = ink.iter().map(Vec::len).sum::<usize>() < 12_000;
    for SvgShape { lines, paint, cut: by } in strokes {
        if is_ink(&paint) && is_drawn {
            left_out.note("strokes wider than 1.5% of the drawing were read as drawn lines: what their width covers is solid");
            continue;
        }
        left_out.note(if is_ink(&paint) {
            "has too many strokes to outline: what they enclose is solid, and their width and open lines are left out"
        } else {
            "strokes up to 1.5% of the drawing were read as cut lines: what they enclose is solid, and their width and open lines are left out"
        });
        fill(cut(contours(lines).collect(), paint.even_odd, by, left_out), paint.even_odd);
    }
    Inked { filled: loops, shapes: owners, lines: if is_drawn { ink } else { Vec::new() }, is_cut: any_cut }
}
