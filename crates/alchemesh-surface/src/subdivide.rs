//! Catmull-Clark subdivision, with sharp creases kept.

use alchemesh_geometry::boolean::{check_self_intersections, OverlapCheck, SELF_INTERSECTION_BUDGET};
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::{Face, PolyMesh};
use smallvec::smallvec;

use crate::flat_faces::even_out;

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
    Subdivision::new(mesh, levels, crease_deg, crease_seams).run(op_id).0
}

/// A subdivision that is ready to run. Without creases, making it evens out the flat faces that a
/// boolean left, so that [`Self::mesh`] tells how many faces will come out before they exist.
pub struct Subdivision<'a> {
    mesh: &'a PolyMesh,
    half_edges: Vec<HalfEdge>,
    /// The mesh with its flat faces made again, when smoothing would dent them, and the first of its
    /// faces that stay as they are.
    even: Option<(PolyMesh, usize)>,
    crease_cos: Option<f64>,
    crease_seams: bool,
    levels: usize,
}

impl<'a> Subdivision<'a> {
    pub fn new(mesh: &'a PolyMesh, levels: usize, crease_deg: Option<f64>, crease_seams: bool) -> Self {
        let levels = levels.min(4);
        let half_edges = if levels > 0 { sorted_half_edges(mesh) } else { Vec::new() };
        let even = if crease_deg.is_none() { even_out(mesh, &half_edges) } else { None };
        Self { mesh, half_edges, even, crease_cos: crease_deg.map(|d| d.to_radians().cos()), crease_seams, levels }
    }

    /// The mesh that is subdivided.
    pub fn mesh(&self) -> &PolyMesh {
        self.even.as_ref().map_or(self.mesh, |(mesh, _)| mesh)
    }

    /// The smooth mesh, and whether its flat faces were made again. When that gives a surface that
    /// crosses itself, the mesh is smoothed as it was.
    pub fn run(mut self, op_id: u32) -> (PolyMesh, bool) {
        if let Some((even, first_fixed)) = self.even.take() {
            let half_edges = sorted_half_edges(&even);
            let mut smooth = self.steps(&even, half_edges, first_fixed, op_id);
            if check_self_intersections(&smooth, SELF_INTERSECTION_BUDGET) == OverlapCheck::Clear {
                smooth.add_certificates(true, false);
                return (smooth, true);
            }
        }
        let half_edges = std::mem::take(&mut self.half_edges);
        (self.steps(self.mesh, half_edges, usize::MAX, op_id), false)
    }

    fn steps(&self, mesh: &PolyMesh, mut half_edges: Vec<HalfEdge>, mut first_fixed: usize, op_id: u32) -> PolyMesh {
        let mut smooth = None;
        for level in 0..self.levels {
            let from = smooth.as_ref().unwrap_or(mesh);
            if level > 0 {
                half_edges = sorted_half_edges(from);
            }
            let next = catmull_clark_step(from, &half_edges, self.crease_cos, self.crease_seams, first_fixed, op_id);
            // Each corner becomes a face, in the same order.
            first_fixed = from.faces.iter().take(first_fixed).map(|f| f.verts.len()).sum();
            smooth = Some(next);
        }
        smooth.unwrap_or_else(|| mesh.clone())
    }
}

/// One side of an edge: its two points, the lower one in the high bits, then the face and the corner
/// where the edge starts, counted over all faces.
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
                half_edges.push((((u as u64) << 32) | (v as u64), fi as u32, corner));
            }
            corner += 1;
        }
    }
    sort_by_edge(&mut half_edges);
    half_edges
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
    let face_normals: Vec<Vec3> = (0..n_faces).map(|fi| mesh.face_normal(fi)).collect();
    // (key=(lo<<32)|hi, fi, 1 when it goes from lo to hi)
    let mut half_edges: Vec<(u64, u32, u32)> = Vec::with_capacity(n_faces * 4);
    for (fi, f) in mesh.faces.iter().enumerate() {
        let k = f.verts.len();
        for i in 0..k {
            let a = f.verts[i];
            let b = f.verts[(i + 1) % k];
            if a != b {
                let (u, v, fwd) = if a < b { (a, b, true) } else { (b, a, false) };
                half_edges.push((((u as u64) << 32) | (v as u64), fi as u32, u32::from(fwd)));
            }
        }
    }
    sort_by_edge(&mut half_edges);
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
                let e = if half_edges[i].2 == 1 {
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

fn sort_by_edge(half_edges: &mut [(u64, u32, u32)]) {
    half_edges.sort_unstable_by_key(|&(key, _, _)| key);
}

/// Zero-HashMap, sort-based Catmull-Clark subdivision step (with optional sharp-crease preservation).
///
/// The faces from `first_fixed` on stay as they are: they are flat, and long and thin, so moving their
/// points would only fold them over each other.
fn catmull_clark_step(
    mesh: &PolyMesh,
    half_edges: &[HalfEdge],
    crease_cos: Option<f64>,
    crease_seams: bool,
    first_fixed: usize,
    op_id: u32,
) -> PolyMesh {
    let n_verts = mesh.verts.len();
    let n_faces = mesh.faces.len();
    let seam_cos = 20.0_f64.to_radians().cos();

    let face_normals: Vec<Vec3> = if crease_cos.is_some() || crease_seams {
        (0..n_faces).map(|fi| mesh.face_normal(fi)).collect()
    } else {
        Vec::new()
    };

    let mut stays = vec![false; n_verts];
    for &v in mesh.faces.iter().skip(first_fixed).flat_map(|f| &f.verts) {
        stays[v] = true;
    }

    // 1. Face points & vertex-face accumulation in a single pass
    let mut face_pts: Vec<Vec3> = Vec::with_capacity(n_faces);
    let mut v_face_sum = vec![Vec3::ZERO; n_verts];
    let mut v_face_cnt = vec![0u32; n_verts];
    let mut corner_offsets: Vec<usize> = Vec::with_capacity(n_faces + 1);
    corner_offsets.push(0);
    for f in &mesh.faces {
        corner_offsets.push(corner_offsets.last().copied().unwrap_or(0) + f.verts.len());
    }
    let total_corners = *corner_offsets.last().unwrap_or(&0);

    for f in &mesh.faces {
        let k = f.verts.len();
        let mut sum = Vec3::ZERO;
        for &vi in &f.verts {
            sum += mesh.verts[vi];
        }
        let fp = if k > 0 { sum / (k as f64) } else { Vec3::ZERO };
        face_pts.push(fp);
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
                    let cross_surface = mesh.faces[f0].surface != mesh.faces[f1].surface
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
        let ep = if run == 2 && !is_sharp_crease && !(stays[u] && stays[v]) {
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
            corner_edge[item.2 as usize] = edge_id;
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
        let np = if v_bnd_cnt[vi] >= 3 || stays[vi] {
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
