//! Cuts a mesh with one plane and closes the opening.

use crate::boolean::ColorSrc;
use crate::invariants::MeshInvariants;
use crate::math::Vec3;
use crate::mesh::PolyMesh;
use crate::polygon2d::{poly_area_2d, pt_in_poly_2d, triangulate_polygon_with_holes_2d, HoleLoop2d};
use crate::spatial::nearest_corners;
use smallvec::smallvec;

/// Direct half-space clipping with a planar cap when no original boundary survives the cut.
/// Shares exact boundary vertex indices between the clipped shell and cap without 3D CSG splitting.
pub fn bisect_plane_direct(
    mesh: &PolyMesh,
    dir: Vec3,
    d_plane: f64,
    op_id: u32,
) -> Option<PolyMesh> {
    if mesh.verts.is_empty() || mesh.faces.is_empty() {
        return None;
    }
    let bb = mesh.aabb();
    let scale = bb.size().len().max(1e-6);
    let eps = 1e-9 * scale;

    // Signed distance along `dir`: keep `sd <= eps`, cut `sd > eps`.
    let sd: Vec<f64> = mesh.verts.iter().map(|v| v.dot(dir) - d_plane).collect();
    let any_cut = sd.iter().any(|&d| d > eps);
    let any_keep = sd.iter().any(|&d| d < -eps);
    if !any_cut {
        return Some(mesh.clone());
    }
    if !any_keep {
        return Some(PolyMesh::new());
    }

    // A retained source boundary can join the cut contour. Clip that surface without a cap
    // so triangulation cannot stitch across the original opening.
    let has_retained_boundary = !mesh.manifold_certified()
        && mesh.build_adjacency().edge_faces.iter().any(|(&(u, v), faces)| {
            faces.len() == 1
                && (sd[u].min(sd[v]) < -eps || sd[u].abs().max(sd[v].abs()) <= eps)
        });

    let mut out = PolyMesh::new();
    out.materials = mesh.materials.clone();
    out.smooth_angle_deg = mesh.smooth_angle_deg;
    out.weighted_normals = mesh.weighted_normals;
    out.pivot = mesh.pivot;
    out.render_meta = mesh.render_meta.clone();
    out.surfaces = mesh.surfaces.clone();
    let mut vert_map: Vec<Option<usize>> = vec![None; mesh.verts.len()];
    let mut edge_cut: std::collections::BTreeMap<(usize, usize), usize> =
        std::collections::BTreeMap::new();

    let get_kept_v = |vi: usize,
                      vert_map: &mut [Option<usize>],
                      out: &mut PolyMesh|
     -> usize {
        if let Some(mapped) = vert_map[vi] {
            return mapped;
        }
        let p = if sd[vi].abs() <= eps {
            // Project on-plane vertices onto the exact mathematical plane
            mesh.verts[vi] - dir * sd[vi]
        } else {
            mesh.verts[vi]
        };
        let idx = out.add_vert(p);
        vert_map[vi] = Some(idx);
        idx
    };

    let get_cut_v = |u: usize,
                     v: usize,
                     edge_cut: &mut std::collections::BTreeMap<(usize, usize), usize>,
                     vert_map: &mut [Option<usize>],
                     out: &mut PolyMesh|
     -> usize {
        if sd[u].abs() <= eps {
            return get_kept_v(u, vert_map, out);
        }
        if sd[v].abs() <= eps {
            return get_kept_v(v, vert_map, out);
        }
        let key = if u < v { (u, v) } else { (v, u) };
        if let Some(&idx) = edge_cut.get(&key) {
            return idx;
        }
        let (a, b) = key;
        let t = (-sd[a] / (sd[b] - sd[a])).clamp(0.0, 1.0);
        let p = mesh.verts[a] + (mesh.verts[b] - mesh.verts[a]) * t;
        let idx = out.add_vert(p);
        edge_cut.insert(key, idx);
        idx
    };

    // Clip every triangulated face of `mesh`, preserving original material, surface, lineage, tags, corner colors & places in an image.
    // The color of each vertex of `out` on the first face that gives it one.
    let mut colors: Vec<Option<[f32; 4]>> = Vec::new();
    for fi in 0..mesh.faces.len() {
        let first = out.faces.len();
        let mat_id = mesh.faces[fi].mat_id;
        let tags = mesh.faces[fi].tags.clone();
        let face_op = mesh.faces[fi].op_id;
        let face_lineage = mesh.faces[fi].lineage;
        let face_surface = mesh.faces[fi].surface;
        let emit = |out: &mut PolyMesh, a: usize, b: usize, c: usize| {
            if a != b && b != c && c != a {
                let id = out.add_face(smallvec![a, b, c], face_op, None);
                out.faces[id].mat_id = mat_id;
                out.faces[id].tags = tags.clone();
                out.faces[id].lineage = face_lineage;
                out.faces[id].surface = face_surface;
            }
        };
        for tri in mesh.triangulate_face(fi) {
            let kept = [sd[tri[0]] <= eps, sd[tri[1]] <= eps, sd[tri[2]] <= eps];
            let n_kept = kept.iter().filter(|&&k| k).count();
            match n_kept {
                0 => {}
                3 => {
                    // Keep coplanar source faces when no cap will replace them.
                    if has_retained_boundary || tri.iter().any(|&vi| sd[vi] < -eps) {
                        let a = get_kept_v(tri[0], &mut vert_map, &mut out);
                        let b = get_kept_v(tri[1], &mut vert_map, &mut out);
                        let c = get_kept_v(tri[2], &mut vert_map, &mut out);
                        emit(&mut out, a, b, c);
                    }
                }
                1 => {
                    let k = if kept[0] { 0 } else if kept[1] { 1 } else { 2 };
                    let a_orig = tri[k];
                    let b_orig = tri[(k + 1) % 3];
                    let c_orig = tri[(k + 2) % 3];
                    if sd[a_orig] < -eps {
                        let a = get_kept_v(a_orig, &mut vert_map, &mut out);
                        let p_ab = get_cut_v(a_orig, b_orig, &mut edge_cut, &mut vert_map, &mut out);
                        let p_ac = get_cut_v(a_orig, c_orig, &mut edge_cut, &mut vert_map, &mut out);
                        emit(&mut out, a, p_ab, p_ac);
                    }
                }
                2 => {
                    let c_pos = if !kept[0] { 0 } else if !kept[1] { 1 } else { 2 };
                    let a_orig = tri[(c_pos + 1) % 3];
                    let b_orig = tri[(c_pos + 2) % 3];
                    let c_orig = tri[c_pos];
                    let a_on = sd[a_orig].abs() <= eps;
                    let b_on = sd[b_orig].abs() <= eps;
                    if a_on && b_on {
                        continue;
                    }
                    let a = get_kept_v(a_orig, &mut vert_map, &mut out);
                    let b = get_kept_v(b_orig, &mut vert_map, &mut out);
                    let p_bc = get_cut_v(b_orig, c_orig, &mut edge_cut, &mut vert_map, &mut out);
                    let p_ac = get_cut_v(a_orig, c_orig, &mut edge_cut, &mut vert_map, &mut out);
                    emit(&mut out, a, b, p_bc);
                    emit(&mut out, a, p_bc, p_ac);
                }
                _ => unreachable!(),
            }
        }
        if let Some(source) = ColorSrc::of(mesh, fi) {
            colors.resize(out.verts.len(), None);
            for face in &mut out.faces[first..] {
                for &vi in &face.verts {
                    let color = source.color_at(out.verts[vi]);
                    colors[vi].get_or_insert(color);
                    face.colors.push(color);
                }
            }
        }
        let source = &mesh.faces[fi];
        if !source.uvs.is_empty() && source.uvs.len() == source.verts.len() && first < out.faces.len() {
            let tris: Vec<_> = mesh.triangulate_face_corners(fi).into_iter()
                .map(|t| (t.map(|ci| mesh.verts[source.verts[ci]]), t.map(|ci| source.uvs[ci])))
                .collect();
            for face in &mut out.faces[first..] {
                face.uvs = face.verts.iter()
                    .map(|&vi| nearest_corners(out.verts[vi], tris.iter().map(|(v, uv)| (v, uv))))
                    .collect::<Option<_>>()
                    .unwrap_or_default();
            }
        }
    }

    if out.faces.is_empty() {
        return Some(PolyMesh::new());
    }
    if has_retained_boundary {
        return Some(out);
    }

    // Extract open directed boundary half-edges from `out`: every unpaired `(u -> v)` needs
    // a matching cap half-edge `(v -> u)` so the cap seals the cut plane with outward normal `+dir`.
    // Use BTreeMap so loop extraction and cap triangulation are 100% deterministic across native & WASM.
    let mut directed: std::collections::BTreeMap<(usize, usize), usize> =
        std::collections::BTreeMap::new();
    for f in &out.faces {
        let n = f.verts.len();
        for i in 0..n {
            let u = f.verts[i];
            let v = f.verts[(i + 1) % n];
            *directed.entry((u, v)).or_insert(0) += 1;
        }
    }
    let mut next_map: std::collections::BTreeMap<usize, Vec<usize>> =
        std::collections::BTreeMap::new();
    let mut boundary_count = 0usize;
    for (&(u, v), &cnt) in &directed {
        let rev_cnt = directed.get(&(v, u)).copied().unwrap_or(0);
        if cnt > rev_cnt {
            if cnt - rev_cnt != 1
                || [u, v]
                    .iter()
                    .any(|&vi| (out.verts[vi].dot(dir) - d_plane).abs() > eps)
            {
                return None;
            }
            // Cap uses reversed direction `(v -> u)` so cap normal aligns with `+dir`.
            next_map.entry(v).or_default().push(u);
            boundary_count += 1;
        }
    }
    if boundary_count == 0 {
        let inv = MeshInvariants::compute(&out);
        return if inv.watertight && inv.non_manifold_edges == 0 {
            Some(out)
        } else {
            None
        };
    }

    // Orthonormal 2D basis `(bu, bv)` on the cut plane with `bu × bv = +dir`.
    let up = if dir.z.abs() < 0.9 { Vec3::Z } else { Vec3::X };
    let bu = up.cross(dir).normalized();
    let bv = dir.cross(bu).normalized();
    let origin = dir * d_plane;
    let proj2d = |vi: usize| -> (f64, f64) {
        let d = out.verts[vi] - origin;
        (d.dot(bu), d.dot(bv))
    };

    // Stitch boundary half-edges into closed loops (if a vertex has degree > 1, turn sharpest right).
    let mut loops: Vec<Vec<usize>> = Vec::new();
    while let Some((&start, nexts)) = next_map.iter().find(|(_, vs)| !vs.is_empty()) {
        let first_next = nexts[0];
        let mut loop_v = vec![start];
        if let Some(vs) = next_map.get_mut(&start) {
            vs.remove(0);
        }
        let mut prev = start;
        let mut cur = first_next;
        let mut guard = boundary_count + 2;
        while cur != start && guard > 0 {
            guard -= 1;
            loop_v.push(cur);
            let cands = next_map.get_mut(&cur)?;
            if cands.is_empty() {
                return None;
            }
            let pick = if cands.len() == 1 {
                0
            } else {
                // Choose outgoing edge making the smallest CCW turn to keep simple loops disjoint.
                let p_prev = proj2d(prev);
                let p_cur = proj2d(cur);
                let in_dx = p_cur.0 - p_prev.0;
                let in_dy = p_cur.1 - p_prev.1;
                let in_ang = (-in_dy).atan2(-in_dx);
                let mut best_i = 0usize;
                let mut best_ang = f64::INFINITY;
                for (ci, &nv) in cands.iter().enumerate() {
                    let pn = proj2d(nv);
                    let ang = (pn.1 - p_cur.1).atan2(pn.0 - p_cur.0);
                    let mut diff = ang - in_ang;
                    while diff <= 0.0 {
                        diff += std::f64::consts::TAU;
                    }
                    if diff < best_ang {
                        best_ang = diff;
                        best_i = ci;
                    }
                }
                best_i
            };
            let nxt = cands.remove(pick);
            prev = cur;
            cur = nxt;
        }
        if cur != start || loop_v.len() < 3 {
            return None;
        }
        loops.push(loop_v);
    }

    // Partition loops by signed 2D area: positive => CCW outer loop, negative => CW inner hole.
    type OuterLoop2d = (Vec<(f64, f64)>, Vec<usize>, f64);
    let mut outers: Vec<OuterLoop2d> = Vec::new();
    let mut holes: Vec<HoleLoop2d> = Vec::new();
    for lv in loops {
        let pts: Vec<(f64, f64)> = lv.iter().map(|&vi| proj2d(vi)).collect();
        let area = poly_area_2d(&pts);
        if area > 1e-12 {
            outers.push((pts, lv, area));
        } else if area < -1e-12 {
            holes.push((pts, lv));
        }
    }
    if outers.is_empty() {
        return None;
    }

    // Assign each hole to its smallest enclosing outer loop.
    let mut assigned_holes: Vec<Vec<HoleLoop2d>> = vec![Vec::new(); outers.len()];
    for (h_pts, h_idx) in holes {
        let probe = h_pts[0];
        let mut best_outer: Option<(usize, f64)> = None;
        for (oi, (o_pts, _, o_area)) in outers.iter().enumerate() {
            if pt_in_poly_2d(probe, o_pts)
                && best_outer.is_none_or(|(_, ba)| *o_area < ba)
            {
                best_outer = Some((oi, *o_area));
            }
        }
        let oi = best_outer?.0;
        assigned_holes[oi].push((h_pts, h_idx));
    }

    for ((o_pts, o_idx, _), o_holes) in outers.into_iter().zip(assigned_holes) {
        let cap_tris = triangulate_polygon_with_holes_2d(&o_pts, &o_idx, &o_holes);
        if cap_tris.is_empty() {
            return None;
        }
        for [a, b, c] in cap_tris {
            let cap = out.add_face(smallvec![a, b, c], op_id, Some("bisect_cap"));
            // It has no point of its own, so its colors are the ones of the cut.
            if let [Some(a), Some(b), Some(c)] = [a, b, c].map(|vi| colors.get(vi).copied().flatten()) {
                out.faces[cap].colors = vec![a, b, c];
            }
        }
    }

    let inv = MeshInvariants::compute(&out);
    if inv.watertight && inv.consistent_winding && inv.non_manifold_edges == 0 && inv.boundary_edges == 0 {
        Some(out)
    } else {
        None
    }
}
