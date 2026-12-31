//! Catmull-Clark subdivision, with sharp creases kept.

use alchemesh_geometry::boolean::{check_self_intersections, self_intersection_budget, OverlapCheck};
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::{Face, PolyMesh};
use alchemesh_geometry::spatial::closest_barycentric_on_tri;
use smallvec::smallvec;

use crate::flat_faces::{even_out, with_whole_lids, SAME_WAY, TURNS};
use crate::sdf_blend::SdfMesh;

/// Exact Catmull-Clark subdivision (`levels` iterations) on closed manifold polyhedral meshes.
pub fn subsurf_catmull_clark(mesh: &PolyMesh, levels: usize, op_id: u32) -> PolyMesh {
    subsurf_catmull_clark_creased(mesh, levels, None, op_id)
}

/// Crease-aware Catmull-Clark subdivision: when `crease_deg` is `Some(deg)` (e.g. `Some(55.0)`),
/// edges with dihedral angle >= `deg` act as sharp Hoppe/DeRose semi-sharp creases (preventing
/// rim/dimension shrinkage on bowls, housings, and mechanical solids).
pub fn subsurf_catmull_clark_creased(
    mesh: &PolyMesh,
    levels: usize,
    crease_deg: Option<f64>,
    op_id: u32,
) -> PolyMesh {
    subsurf_catmull_clark_with_seam_creases(mesh, levels, crease_deg, false, op_id)
}

/// Like [`subsurf_catmull_clark_creased`], optionally also creasing concave / cross-surface
/// boolean seam edges (`>= 20°`) when `crease_seams` is true (`subsurf(..., crease=true)` in #764).
pub fn subsurf_catmull_clark_with_seam_creases(
    mesh: &PolyMesh,
    levels: usize,
    crease_deg: Option<f64>,
    crease_seams: bool,
    op_id: u32,
) -> PolyMesh {
    match smooth_within(mesh, levels, crease_deg, crease_seams, op_id, usize::MAX) {
        Ok((smooth, _)) => smooth,
        Err(_) => mesh.clone(),
    }
}

/// What became of the flat faces before smoothing. Without creases they are made again where a boolean left them in
/// uneven pieces.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum FlatFaces {
    /// Nothing had to be done.
    AsTheyWere,
    MadeAgain,
    /// The surface would have crossed itself, or had a gap, so the mesh was smoothed as it was.
    GivenUp,
}

/// The smooth mesh, and what became of its flat faces first.
/// With creases, the points inside flat sides stay where they are when they would fold a narrow one.
/// The error is how many faces there would be, when they are more than `max_faces`.
pub fn smooth_within(
    mesh: &PolyMesh,
    levels: usize,
    crease_deg: Option<f64>,
    crease_seams: bool,
    op_id: u32,
    max_faces: usize,
) -> Result<(PolyMesh, FlatFaces), usize> {
    smooth_as(mesh, levels, crease_deg, crease_seams, op_id, max_faces, None)
}

/// [`smooth_within`]. With a `plate`, a box with a hole through it is no tube, and `plate` becomes the same mesh with
/// every point where it was before smoothing moved it.
#[inline(never)]
fn smooth_as(
    mesh: &PolyMesh,
    levels: usize,
    crease_deg: Option<f64>,
    crease_seams: bool,
    op_id: u32,
    max_faces: usize,
    mut plate: Option<&mut PolyMesh>,
) -> Result<(PolyMesh, FlatFaces), usize> {
    let levels = levels.min(4);
    if levels == 0 {
        return Ok((mesh.clone(), FlatFaces::AsTheyWere));
    }
    let half_edges = sorted_half_edges(mesh);
    // Each corner becomes a face, and then each face four.
    let faces = |half_edges: &[HalfEdge]| half_edges.len().saturating_mul(1 << (2 * (levels - 1)));
    let is_clear = |mesh: &PolyMesh| check_self_intersections(mesh, self_intersection_budget(mesh)) == OverlapCheck::Clear;
    let mut faces_became = FlatFaces::AsTheyWere;
    if crease_deg.is_none() {
        let lids = with_whole_lids(mesh).map(|whole| (sorted_half_edges(&whole), whole));
        let (half_edges, whole) = lids.as_ref().map_or((&half_edges, mesh), |(half_edges, whole)| (half_edges, whole));
        for is_retry in [false, true] {
            let Some((mut even, first_fixed, part)) = even_out(whole, half_edges, is_retry, plate.is_some(), &mut faces_became) else { break };
            let half_edges = sorted_half_edges(&even);
            if faces(&half_edges) <= max_faces {
                let mut first_smooth = first_fixed;
                let mut smooth = steps(&even, half_edges, levels, None, false, false, &mut first_smooth, op_id);
                if let Some(plate) = &mut plate {
                    **plate = unmoved(&even, levels, op_id);
                }
                if part > 0.0 {
                    // The mesh of the plate, so that nothing changes where the tube is one. With a thin wall
                    // beside a thick one, only the mesh of the tube is as fine on the inside as on the outside.
                    let mut flat = PolyMesh::new();
                    let (plate, _) = smooth_as(mesh, levels, None, false, op_id, max_faces, Some(&mut flat))?;
                    let before = unmoved(&even, levels, op_id);
                    let mut between = plate.clone();
                    go_over(&mut between, &flat, &smooth, &before, 1.0 - part);
                    if is_clear(&between) {
                        between.add_certificates(true, false);
                        return Ok((between, FlatFaces::MadeAgain));
                    }
                    go_over(&mut smooth, &before, &plate, &flat, part);
                }
                // The fixed faces are the same surface before and after they were divided, and their
                // points kept their numbers. Whole, they take much less time to look at.
                even.faces.drain(..first_fixed);
                even.faces.extend_from_slice(&smooth.faces[..first_smooth]);
                even.verts.clone_from(&smooth.verts);
                let mut is_done = is_clear(&even);
                if !is_done && even.faces.len() == smooth.faces.len() && 2 * smooth.faces.len() <= max_faces {
                    // No fixed face: a box. The two sides of a thin wall may touch where a face is bent
                    // one way outside and the other way inside.
                    bend_alike(&mut smooth);
                    is_done = is_clear(&smooth);
                }
                if is_done {
                    smooth.add_certificates(true, false);
                    return Ok((smooth, FlatFaces::MadeAgain));
                }
                faces_became = FlatFaces::GivenUp;
            }
        }
    }
    let faces = faces(&half_edges);
    if faces > max_faces {
        return Err(faces);
    }
    if let Some(plate) = plate {
        *plate = unmoved(mesh, levels, op_id);
    }
    let crease_cos = crease_deg.map(|d| d.to_radians().cos());
    let mut first_fixed = usize::MAX;
    let mut smooth = steps(mesh, half_edges, levels, crease_cos, crease_seams, false, &mut first_fixed, op_id);
    if crease_cos.is_some() && is_folded(mesh, &smooth) {
        let still = steps(mesh, sorted_half_edges(mesh), levels, crease_cos, crease_seams, true, &mut first_fixed, op_id);
        if !is_folded(mesh, &still) {
            smooth = still;
        }
    }
    Ok((smooth, faces_became))
}

/// A mesh divided as often as a smooth one, with every point still on the faces that it comes from.
#[inline(never)]
fn unmoved(mesh: &PolyMesh, levels: usize, op_id: u32) -> PolyMesh {
    steps(mesh, sorted_half_edges(mesh), levels, None, false, false, &mut 0, op_id)
}

/// Move the points of a smooth mesh a `part` of the way to where another way to smooth the same solid takes
/// them. Where they were on the solid says which point of the one is which of the other.
#[inline(never)]
fn go_over(smooth: &mut PolyMesh, before: &PolyMesh, other: &PolyMesh, before_other: &PolyMesh, part: f64) {
    // In triangles that have the symmetry of the solid.
    let mut places = before_other.clone();
    bend_alike(&mut places);
    let Ok(nearest) = SdfMesh::build(&places) else { return };
    for (p, from) in smooth.verts.iter_mut().zip(&before.verts) {
        let corners = &places.faces[nearest.nearest_face(*from)].verts;
        let triangle = [0, 1, 2].map(|k| places.verts[corners[k]]);
        if let Some((_, share)) = closest_barycentric_on_tri(*from, &triangle) {
            let there = other.verts[corners[0]] * share[0] + other.verts[corners[1]] * share[1] + other.verts[corners[2]] * share[2];
            *p += (there - *p) * part;
        }
    }
}

/// Whether smoothing turned over a part of a flat side that is in pieces. Its faces are in the order of
/// those they came from, as many for each corner.
#[inline(never)]
fn is_folded(mesh: &PolyMesh, smooth: &PolyMesh) -> bool {
    let normals = face_normals(mesh);
    let mut in_pieces = vec![false; normals.len()];
    let half_edges = sorted_half_edges(mesh);
    for run in edge_runs(&half_edges) {
        if let [a, b] = run {
            let (a, b) = (a.1 as usize, b.1 as usize);
            if normals[a].dot(normals[b]) > SAME_WAY {
                in_pieces[a] = true;
                in_pieces[b] = true;
            }
        }
    }
    let for_each = smooth.faces.len() / half_edges.len().max(1);
    let mut first = 0;
    for (fi, face) in mesh.faces.iter().enumerate() {
        let last = first + for_each * face.verts.len();
        for made in first..last.min(smooth.faces.len()) {
            if in_pieces[fi]
                && smooth.triangulate_face(made).iter().any(|t| {
                    let [a, b, c] = t.map(|v| smooth.verts[v]);
                    (b - a).cross(c - a).dot(normals[fi]) < 0.0
                })
            {
                return true;
            }
        }
        first = last;
    }
    false
}

/// Divide each face of a smooth mesh from the point it was made at to the middle of the face before. Without
/// that, the shorter diagonal bends it, and two faces of nearly the same shape may differ in which that is.
#[inline(never)]
fn bend_alike(smooth: &mut PolyMesh) {
    for face in std::mem::take(&mut smooth.faces) {
        for corners in [[0, 1, 2], [0, 2, 3]] {
            let mut half = face.clone();
            half.verts = corners.iter().map(|&i| face.verts[i]).collect();
            half.colors = corners.iter().filter_map(|&i| face.colors.get(i).copied()).collect();
            smooth.faces.push(half);
        }
    }
}

#[inline(never)]
#[expect(clippy::too_many_arguments, reason = "the arguments of one step, and how many of them")]
fn steps(
    mesh: &PolyMesh,
    mut half_edges: Vec<HalfEdge>,
    levels: usize,
    crease_cos: Option<f64>,
    crease_seams: bool,
    flats_stay: bool,
    first_fixed: &mut usize,
    op_id: u32,
) -> PolyMesh {
    let mut smooth = catmull_clark_step(mesh, &half_edges, crease_cos, crease_seams, flats_stay, first_fixed, op_id);
    for _ in 1..levels {
        half_edges = sorted_half_edges(&smooth);
        smooth = catmull_clark_step(&smooth, &half_edges, crease_cos, crease_seams, flats_stay, first_fixed, op_id);
    }
    smooth
}

/// One side of an edge: its two points, the lower one in the high bits, then the face, and twice the
/// corner where the edge starts, counted over all faces, plus one when it goes to the higher point.
pub(crate) type HalfEdge = (u64, u32, u32);

/// The edges of a mesh from both sides, in the order of their points.
fn sorted_half_edges(mesh: &PolyMesh) -> Vec<HalfEdge> {
    let mut half_edges = Vec::with_capacity(mesh.faces.iter().map(|f| f.verts.len()).sum());
    let mut corner = 0;
    for (fi, f) in mesh.faces.iter().enumerate() {
        for (i, &vi) in f.verts.iter().enumerate() {
            let vj = f.verts[if i + 1 < f.verts.len() { i + 1 } else { 0 }];
            if vi != vj {
                let (u, v) = if vi < vj { (vi, vj) } else { (vj, vi) };
                half_edges.push((((u as u64) << 32) | (v as u64), fi as u32, 2 * corner + u32::from(vi < vj)));
            }
            corner += 1;
        }
    }
    sort_edges(&mut half_edges);
    half_edges
}

#[inline(never)]
pub(crate) fn sort_edges(half_edges: &mut [HalfEdge]) {
    half_edges.sort_unstable_by_key(|&(key, _, _)| key);
}

/// The sides of each edge together.
pub(crate) fn edge_runs(half_edges: &[HalfEdge]) -> impl Iterator<Item = &[HalfEdge]> {
    half_edges.chunk_by(|a, b| a.0 == b.0)
}

/// Count manifold edges whose adjacent face normals differ by more than `deg` degrees, split into
/// `(convex_count, concave_count)` using exact directed half-edge orientation (#764).
pub fn count_sharp_dihedral_edges(mesh: &PolyMesh, deg: f64) -> (usize, usize) {
    let n_faces = mesh.faces.len();
    if n_faces < 2 {
        return (0, 0);
    }
    let cos_thresh = deg.to_radians().cos();
    let face_normals = face_normals(mesh);
    let half_edges = sorted_half_edges(mesh);
    let mut convex = 0usize;
    let mut concave = 0usize;
    let mut i = 0usize;
    while i < half_edges.len() {
        let key = half_edges[i].0;
        let mut j = i + 1;
        while j < half_edges.len() && half_edges[j].0 == key {
            j += 1;
        }
        if j - i == 2 {
            let f0 = half_edges[i].1 as usize;
            let f1 = half_edges[i + 1].1 as usize;
            let n0 = face_normals[f0];
            let n1 = face_normals[f1];
            if n0.len_sq() > 1e-18 && n1.len_sq() > 1e-18 && n0.dot(n1) < cos_thresh {
                let u = (key >> 32) as usize;
                let v = (key & 0xFFFF_FFFF) as usize;
                let e = if half_edges[i].2 & 1 == 1 {
                    mesh.verts[v] - mesh.verts[u]
                } else {
                    mesh.verts[u] - mesh.verts[v]
                };
                if n0.cross(n1).dot(e) < 0.0 {
                    concave += 1;
                } else {
                    convex += 1;
                }
            }
        }
        i = j;
    }
    (convex, concave)
}

/// Whether the part is a box, hollow or not, whose sides are one face each: all its edges are sharp, and no
/// face has more than four corners. No seam of a cut runs through a side, and what turns after smoothing
/// is the round shape itself.
pub fn has_whole_sides(mesh: &PolyMesh) -> bool {
    let normals = face_normals(mesh);
    mesh.faces.iter().all(|f| f.verts.len() <= 4)
        && edge_runs(&sorted_half_edges(mesh))
            .all(|run| run.len() == 2 && normals[run[0].1 as usize].dot(normals[run[1].1 as usize]) < TURNS)
}

#[inline(never)]
pub(crate) fn face_normals(mesh: &PolyMesh) -> Vec<Vec3> {
    (0..mesh.faces.len()).map(|fi| mesh.face_normal(fi)).collect()
}

/// Zero-HashMap, sort-based Catmull-Clark subdivision step (with optional sharp-crease preservation).
///
/// The faces from `first_fixed` on stay as they are: they are flat, and long and thin, so moving their
/// points would only fold them over each other. With `flats_stay` that holds inside every flat side: with
/// creases around it, a side keeps its outline, and the pieces of a narrow rim would be pulled out of it.
fn catmull_clark_step(
    mesh: &PolyMesh,
    half_edges: &[HalfEdge],
    crease_cos: Option<f64>,
    crease_seams: bool,
    flats_stay: bool,
    first_fixed: &mut usize,
    op_id: u32,
) -> PolyMesh {
    let n_verts = mesh.verts.len();
    let n_faces = mesh.faces.len();
    let seam_cos = 20.0_f64.to_radians().cos();

    let face_normals = if crease_cos.is_some() || crease_seams || flats_stay { face_normals(mesh) } else { Vec::new() };

    let mut stays = vec![false; n_verts];
    for f in mesh.faces.get(*first_fixed..).unwrap_or_default() {
        for &v in &f.verts {
            stays[v] = true;
        }
    }

    // 1. Face points & vertex-face accumulation in a single pass
    let mut face_pts: Vec<Vec3> = Vec::with_capacity(n_faces);
    let mut v_face_sum = vec![Vec3::ZERO; n_verts];
    let mut v_face_cnt = vec![0u32; n_verts];
    let mut corner_offsets: Vec<usize> = Vec::with_capacity(n_faces + 1);
    let mut total_corners = 0;
    corner_offsets.push(0);
    for f in &mesh.faces {
        let k = f.verts.len();
        let mut sum = Vec3::ZERO;
        for &vi in &f.verts {
            sum += mesh.verts[vi];
        }
        let fp = if k > 0 { sum / (k as f64) } else { Vec3::ZERO };
        face_pts.push(fp);
        total_corners += k;
        corner_offsets.push(total_corners);
        for &vi in &f.verts {
            v_face_sum[vi] += fp;
            v_face_cnt[vi] += 1;
        }
    }

    // 2. Unique edges, edge points, and O(1) corner->edge table (zero HashMaps/binary searches!)
    let mut v_edge_sum = vec![Vec3::ZERO; n_verts];
    let mut v_edge_cnt = vec![0u32; n_verts];
    let mut v_bnd_sum = vec![Vec3::ZERO; n_verts];
    let mut v_bnd_cnt = vec![0u32; n_verts];
    let mut v_flat_cnt = vec![0u32; n_verts];

    let mut corner_edge: Vec<u32> = vec![u32::MAX; total_corners];
    let mut edge_pts: Vec<Vec3> = Vec::with_capacity(half_edges.len() / 2 + 1);

    let mut i = 0;
    let m = half_edges.len();
    while i < m {
        let key = half_edges[i].0;
        let u = (key >> 32) as usize;
        let v = (key & 0xFFFF_FFFF) as usize;
        let mut j = i + 1;
        while j < m && half_edges[j].0 == key {
            j += 1;
        }
        let run = j - i;
        let mid = (mesh.verts[u] + mesh.verts[v]) * 0.5;
        let is_sharp_crease = if run == 2 {
            if let Some(ct) = crease_cos {
                let f0 = half_edges[i].1 as usize;
                let f1 = half_edges[i + 1].1 as usize;
                let dot = face_normals[f0].dot(face_normals[f1]);
                if dot < ct {
                    true
                } else if crease_seams && dot < seam_cos {
                    let df = face_pts[f1] - face_pts[f0];
                    let is_concave = df.dot(face_normals[f0]) > 1e-6 * df.len();
                    let on = |f: &Face| mesh.surface_of(f).and(f.surface);
                    let cross_surface = on(&mesh.faces[f0]) != on(&mesh.faces[f1])
                        || mesh.faces[f0].tags != mesh.faces[f1].tags;
                    is_concave || cross_surface
                } else {
                    false
                }
            } else {
                false
            }
        } else {
            true
        };
        let is_flat = run == 2
            && flats_stay
            && face_normals[half_edges[i].1 as usize].dot(face_normals[half_edges[i + 1].1 as usize]) > SAME_WAY;
        v_flat_cnt[u] += u32::from(is_flat);
        v_flat_cnt[v] += u32::from(is_flat);
        let ep = if run == 2 && !is_sharp_crease && !is_flat && !(stays[u] && stays[v]) {
            (mesh.verts[u]
                + mesh.verts[v]
                + face_pts[half_edges[i].1 as usize]
                + face_pts[half_edges[i + 1].1 as usize])
                * 0.25
        } else {
            mid
        };
        let edge_id = edge_pts.len() as u32;
        edge_pts.push(ep);
        for item in &half_edges[i..j] {
            corner_edge[(item.2 / 2) as usize] = edge_id;
        }

        v_edge_sum[u] += mid;
        v_edge_cnt[u] += 1;
        v_edge_sum[v] += mid;
        v_edge_cnt[v] += 1;
        if run == 1 || is_sharp_crease {
            v_bnd_sum[u] += mid;
            v_bnd_cnt[u] += 1;
            v_bnd_sum[v] += mid;
            v_bnd_cnt[v] += 1;
        }
        i = j;
    }

    // Each corner becomes a face, in the same order.
    *first_fixed = corner_offsets.get(*first_fixed).copied().unwrap_or(usize::MAX);

    let n_edges = edge_pts.len();
    let mut out = PolyMesh::new();
    out.materials = mesh.materials.clone();
    out.surfaces = mesh.surfaces.clone();
    out.smooth_angle_deg = mesh.smooth_angle_deg;
    out.weighted_normals = mesh.weighted_normals;
    out.pivot = mesh.pivot;
    out.render_meta = mesh.render_meta.clone();
    out.verts.reserve(n_verts + n_faces + n_edges);
    out.faces.reserve(n_faces * 4);

    // 3. Updated original vertices at indices 0..n_verts (DeRose crease/corner rules!)
    for vi in 0..n_verts {
        let p = mesh.verts[vi];
        let np = if v_bnd_cnt[vi] >= 3 || stays[vi] || (v_flat_cnt[vi] > 0 && v_flat_cnt[vi] == v_edge_cnt[vi]) {
            // Sharp corner (3+ crease edges meet) or the middle of a flat face: pin exact vertex position!
            p
        } else if v_bnd_cnt[vi] == 2 {
            // Smooth crease curve: (6*P + v_prev + v_next)/8 = 0.5*P + 0.25*(mid0 + mid1)
            v_bnd_sum[vi] * 0.25 + p * 0.5
        } else if v_bnd_cnt[vi] == 1 {
            (v_bnd_sum[vi] + p) * 0.5
        } else if v_face_cnt[vi] > 0 && v_edge_cnt[vi] == v_face_cnt[vi] {
            let n = v_face_cnt[vi] as f64;
            let inv_n = 1.0 / n;
            let inv_n2 = inv_n * inv_n;
            (v_face_sum[vi] + v_edge_sum[vi] * 2.0) * inv_n2 + p * ((n - 3.0) * inv_n)
        } else {
            p
        };
        out.verts.push(np);
    }

    // 4. Face points at n_verts..n_verts+n_faces
    let face_pt_base = out.verts.len();
    out.verts.extend_from_slice(&face_pts);

    // 5. Edge points at edge_pt_base..edge_pt_base+n_edges (already sorted by edge_key!)
    let edge_pt_base = out.verts.len();
    out.verts.extend_from_slice(&edge_pts);

    // 6. Emit one quad per face corner via O(1) direct `corner_edge` table lookup
    for (fi, f) in mesh.faces.iter().enumerate() {
        let fp_idx = face_pt_base + fi;
        let base = corner_offsets[fi];
        let k = f.verts.len();
        for ci in 0..k {
            let v_curr = f.verts[ci];
            let idx_next = corner_edge[base + ci];
            let idx_prev = corner_edge[base + (ci + k - 1) % k];
            if idx_next == u32::MAX || idx_prev == u32::MAX {
                continue;
            }
            let e_next = edge_pt_base + idx_next as usize;
            let e_prev = edge_pt_base + idx_prev as usize;
            let mut nf = Face::new(smallvec![v_curr, e_next, fp_idx, e_prev], f.lineage, op_id);
            nf.tags = f.tags.clone();
            // A smooth face is on no exact surface any more. What gives a round wall its light stays.
            nf.surface = mesh.light_of(f);
            nf.mat_id = f.mat_id;
            nf.colors = colors_around(&f.colors, ci);
            out.faces.push(nf);
        }
    }
    out
}

/// The colors of the new face around corner `ci` of a face with these colors: the corner, the middle
/// of the next edge, the middle of the face and the middle of the edge before.
fn colors_around(colors: &[[f32; 4]], ci: usize) -> Vec<[f32; 4]> {
    let k = colors.len();
    if k == 0 {
        return Vec::new();
    }
    let mean = |some: &[[f32; 4]]| std::array::from_fn(|c| some.iter().map(|color| color[c]).sum::<f32>() / some.len() as f32);
    let (before, at, next) = (colors[(ci + k - 1) % k], colors[ci % k], colors[(ci + 1) % k]);
    vec![at, mean(&[at, next]), mean(colors), mean(&[before, at])]
}
