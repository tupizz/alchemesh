//! Simplification: fewer triangles for nearly the same shape.

use alchemesh_geometry::boolean::{
    check_self_intersections, self_intersection_budget, CollapseIndex, OverlapCheck,
};
use alchemesh_geometry::fasthash::set_with_capacity;
use alchemesh_geometry::math::Vec3;
use alchemesh_geometry::mesh::{PolyMesh, Tag};
use smallvec::SmallVec;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

/// Topology-preserving Quadric Error Metric (QEM) mesh decimation with Edelsbrunner Link-Condition.
/// Reduces face count toward `target_ratio` (in `(0, 1]`, with a 5% floor) or `target_faces` while keeping
/// watertight manifold solids watertight (`NM=0`) and preventing normal flips. On inputs
/// cleared by the strict self-intersection check, only return a cleared simplification.
pub fn decimate_mesh(
    mesh: &PolyMesh,
    target_ratio: f64,
    target_faces: Option<usize>,
    op_id: u32,
) -> Result<PolyMesh, String> {
    if mesh.faces.is_empty() || mesh.verts.is_empty() {
        return Err("decimate: empty mesh".into());
    }
    if !target_ratio.is_finite() || target_ratio <= 0.0 || target_ratio > 1.0 {
        return Err(format!(
            "decimate: ratio must be finite and in (0, 1] (got {target_ratio}). Use faces= for an absolute target."
        ));
    }
    let ratio = target_ratio.max(0.05);
    let mut tris = decimation_triangles(mesh);
    let orig_tris = tris.len();
    let mut goal = target_faces
        .map(|tf| tf.max(4))
        .unwrap_or_else(|| ((orig_tris as f64) * ratio).round().max(4.0) as usize);
    if orig_tris <= goal {
        return Ok(mesh.clone());
    }

    let clean = check_self_intersections(mesh, self_intersection_budget(mesh)) == OverlapCheck::Clear;
    loop {
        let index = if clean {
            CollapseIndex::new(mesh.aabb(), &mesh.verts, tris.iter().map(|t| t.0))
        } else {
            None
        };
        let mut out = decimate_to_goal(mesh, tris, goal, op_id, index);
        if !clean {
            return Ok(out);
        }
        if check_self_intersections(&out, self_intersection_budget(&out)) == OverlapCheck::Clear {
            out.add_certificates(true, false);
            return Ok(out);
        }
        // Compaction can change the validator's normalization, choice of frame or
        // candidate budget. In that rare case try a shorter prefix of safe collapses.
        let collapses = (orig_tris - out.faces.len()) / 2;
        if collapses <= 1 {
            let mut original = mesh.clone();
            original.add_certificates(true, false);
            return Ok(original);
        }
        goal = orig_tris - 2 * (collapses / 2);
        tris = decimation_triangles(mesh);
    }
}

type DecimationTri = ([usize; 3], u16, SmallVec<[Tag; 2]>);

fn decimation_triangles(mesh: &PolyMesh) -> Vec<DecimationTri> {
    let mut tris = Vec::new();
    for (fi, f) in mesh.faces.iter().enumerate() {
        for tri in mesh.triangulate_face(fi) {
            if tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0] {
                tris.push((tri, f.mat_id, f.tags.clone()));
            }
        }
    }
    tris
}

fn has_corner(t: [usize; 3], v: usize) -> bool {
    t[0] == v || t[1] == v || t[2] == v
}

fn preserves_incident_normal(t: [usize; 3], verts: &[Vec3], u: usize, v: usize, p: Vec3) -> bool {
    if has_corner(t, u) && has_corner(t, v) {
        return true; // This triangle disappears.
    }
    let [a, b, c] = t.map(|i| verts[i]);
    let old = (b - a).cross(c - a);
    let old_len = old.len();
    if old_len < 1e-12 {
        return true;
    }
    let [a, b, c] = t.map(|i| if i == u || i == v { p } else { verts[i] });
    let new = (b - a).cross(c - a);
    let new_len = new.len();
    new_len >= 1e-12 && old.dot(new) / (old_len * new_len) >= 0.25
}

// Per-vertex 4x4 symmetric Quadric Error Matrix stored as 10 upper-triangular floats
#[derive(Clone, Copy, Default)]
struct Quadric([f64; 10]);
impl Quadric {
    #[inline]
    fn from_plane(a: f64, b: f64, c: f64, d: f64) -> Self {
        Self([
            a * a,
            a * b,
            a * c,
            a * d,
            b * b,
            b * c,
            b * d,
            c * c,
            c * d,
            d * d,
        ])
    }
    #[inline]
    fn add_assign(&mut self, o: &Quadric) {
        for i in 0..10 {
            self.0[i] += o.0[i];
        }
    }
    #[inline]
    fn add(&self, o: &Quadric) -> Quadric {
        let mut r = Quadric::default();
        for i in 0..10 {
            r.0[i] = self.0[i] + o.0[i];
        }
        r
    }
    #[inline]
    fn eval(&self, p: Vec3) -> f64 {
        let (x, y, z) = (p.x, p.y, p.z);
        let q = &self.0;
        (x * (q[0] * x + 2.0 * (q[1] * y + q[2] * z + q[3]))
            + y * (q[4] * y + 2.0 * (q[5] * z + q[6]))
            + z * (q[7] * z + 2.0 * q[8])
            + q[9])
            .max(0.0)
    }
}

#[derive(Clone, Copy)]
struct EdgeItem {
    cost: f64,
    u: usize,
    v: usize,
    ver_u: u32,
    ver_v: u32,
    best_pt: Vec3,
}
impl PartialEq for EdgeItem {
    fn eq(&self, other: &Self) -> bool {
        self.cost.total_cmp(&other.cost) == Ordering::Equal
            && self.u == other.u
            && self.v == other.v
    }
}
impl Eq for EdgeItem {}
impl PartialOrd for EdgeItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for EdgeItem {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .cost
            .total_cmp(&self.cost)
            .then_with(|| self.u.cmp(&other.u))
            .then_with(|| self.v.cmp(&other.v))
    }
}

/// The cost of collapsing the edge `u`-`v`, and the point where it costs least.
fn score_edge(u: usize, v: usize, verts: &[Vec3], quadrics: &[Quadric]) -> (f64, Vec3) {
    let qem_aabb_pad: f64 = 0.25;
    let qem_det_eps: f64 = 1e-8;
    let q = quadrics[u].add(&quadrics[v]);
    let pu = verts[u];
    let pv = verts[v];
    let pm = (pu + pv) * 0.5;
    let mut best = (q.eval(pm), pm);
    let eu = q.eval(pu);
    if eu < best.0 {
        best = (eu, pu);
    }
    let ev = q.eval(pv);
    if ev < best.0 {
        best = (ev, pv);
    }

    // Exact Garland-Heckbert 3x3 symmetric QEM optimal point: A * x = -b
    let a00 = q.0[0];
    let a01 = q.0[1];
    let a02 = q.0[2];
    let b0 = -q.0[3];
    let a11 = q.0[4];
    let a12 = q.0[5];
    let b1 = -q.0[6];
    let a22 = q.0[7];
    let b2 = -q.0[8];
    let c00 = a11 * a22 - a12 * a12;
    let c01 = a02 * a12 - a01 * a22;
    let c02 = a01 * a12 - a02 * a11;
    let det = a00 * c00 + a01 * c01 + a02 * c02;
    if det.abs() > qem_det_eps {
        let inv_d = 1.0 / det;
        let c11 = a00 * a22 - a02 * a02;
        let c12 = a01 * a02 - a00 * a12;
        let c22 = a00 * a11 - a01 * a01;
        let opt = Vec3::new(
            (c00 * b0 + c01 * b1 + c02 * b2) * inv_d,
            (c01 * b0 + c11 * b1 + c12 * b2) * inv_d,
            (c02 * b0 + c12 * b1 + c22 * b2) * inv_d,
        );
        let elen = (pu - pv).len() * qem_aabb_pad;
        let mn = Vec3::new(
            pu.x.min(pv.x) - elen,
            pu.y.min(pv.y) - elen,
            pu.z.min(pv.z) - elen,
        );
        let mx = Vec3::new(
            pu.x.max(pv.x) + elen,
            pu.y.max(pv.y) + elen,
            pu.z.max(pv.z) + elen,
        );
        if opt.x.is_finite()
            && opt.y.is_finite()
            && opt.z.is_finite()
            && opt.x >= mn.x
            && opt.x <= mx.x
            && opt.y >= mn.y
            && opt.y <= mx.y
            && opt.z >= mn.z
            && opt.z <= mx.z
        {
            let eo = q.eval(opt);
            if eo < best.0 {
                best = (eo, opt);
            }
        }
    }
    let len_pen = (pu - pv).len_sq() * 1e-10;
    (best.0 + len_pen, best.1)
}

/// A mesh while its edges collapse, one at a time.
struct Collapse {
    verts: Vec<Vec3>,
    tris: Vec<DecimationTri>,
    alive_tri: Vec<bool>,
    alive_vert: Vec<bool>,
    live_count: usize,
    quadrics: Vec<Quadric>,
    v_tris: Vec<Vec<usize>>,
    /// Grows each time a vertex moves, so that the older entries of `heap` are recognised.
    vert_ver: Vec<u32>,
    heap: BinaryHeap<EdgeItem>,
    index: Option<CollapseIndex>,
    /// The last question about neighbours that each vertex was part of, by its number.
    asked: Vec<u64>,
    question: u64,
    nbrs: Vec<usize>,
    incident: Vec<(usize, [usize; 3])>,
}

impl Collapse {
    fn new(mesh: &PolyMesh, tris: Vec<DecimationTri>, index: Option<CollapseIndex>) -> Self {
        let verts = mesh.verts.clone();
        let mut quadrics = vec![Quadric::default(); verts.len()];
        let mut v_tris: Vec<Vec<usize>> = vec![Vec::new(); verts.len()];
        let alive_tri = vec![true; tris.len()];
        let alive_vert = vec![true; verts.len()];

        for (ti, (t, _, _)) in tris.iter().enumerate() {
            let p0 = verts[t[0]];
            let p1 = verts[t[1]];
            let p2 = verts[t[2]];
            let cr = (p1 - p0).cross(p2 - p0);
            let area2 = cr.len();
            if area2 > 1e-12 {
                let scale = (area2 * 0.5).sqrt().max(1e-4) / area2;
                let nw = cr * scale;
                let dw = -nw.dot(p0);
                let pq = Quadric::from_plane(nw.x, nw.y, nw.z, dw);
                for &vi in t {
                    quadrics[vi].add_assign(&pq);
                }
            }
            for &vi in t {
                v_tris[vi].push(ti);
            }
        }

        let vert_ver = vec![0u32; verts.len()];
        let asked = vec![0u64; verts.len()];
        let mut seen_edges = set_with_capacity::<(usize, usize)>(tris.len() * 2);
        let mut heap: BinaryHeap<EdgeItem> = BinaryHeap::with_capacity(tris.len() * 2);

        for (t, _, _) in &tris {
            for &(a, b) in &[(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let e = if a < b { (a, b) } else { (b, a) };
                if seen_edges.insert(e) {
                    let (cost, best_pt) = score_edge(e.0, e.1, &verts, &quadrics);
                    heap.push(EdgeItem {
                        cost,
                        u: e.0,
                        v: e.1,
                        ver_u: 0,
                        ver_v: 0,
                        best_pt,
                    });
                }
            }
        }

        Self {
            live_count: tris.len(),
            verts,
            tris,
            alive_tri,
            alive_vert,
            quadrics,
            v_tris,
            vert_ver,
            heap,
            index,
            asked,
            question: 0,
            nbrs: Vec::with_capacity(16),
            incident: Vec::with_capacity(16),
        }
    }

    /// Takes the cheapest edge and collapses it if the mesh stays sound. False when none is left.
    ///
    /// A function of its own, because a WebAssembly engine only changes to its optimized code when a
    /// function is called again, and never in the middle of a loop.
    #[inline(never)]
    fn collapse_next(&mut self) -> bool {
        let Self {
            verts,
            tris,
            alive_tri,
            alive_vert,
            live_count,
            quadrics,
            v_tris,
            vert_ver,
            heap,
            index,
            asked,
            question,
            nbrs,
            incident,
        } = self;
        let Some(item) = heap.pop() else { return false };
        let (u, v) = (item.u, item.v);
        if !alive_vert[u]
            || !alive_vert[v]
            || vert_ver[u] != item.ver_u
            || vert_ver[v] != item.ver_v
        {
            return true;
        }

        // Gather the neighbors of u across live incident triangles, then mark those that v shares
        *question += 2;
        let (of_u, of_both) = (*question - 1, *question);
        nbrs.clear();
        let mut shared_tris = 0usize;
        for &ti in &v_tris[u] {
            if !alive_tri[ti] {
                continue;
            }
            let t = tris[ti].0;
            if has_corner(t, v) {
                shared_tris += 1;
            }
            for &w in &t {
                if w != u && asked[w] != of_u {
                    asked[w] = of_u;
                    nbrs.push(w);
                }
            }
        }
        if shared_tris != 2 {
            // Skip boundary or non-2-manifold edges to guarantee closed manifold preservation
            return true;
        }
        for &ti in &v_tris[v] {
            if !alive_tri[ti] {
                continue;
            }
            for &w in &tris[ti].0 {
                if w != v && asked[w] == of_u {
                    asked[w] = of_both;
                }
            }
        }

        // Full Edelsbrunner Link-Condition:
        // 0-simplex: lk(u) ∩ lk(v) must equal the 2 opposite vertices (c0, c1) of the shared tris.
        // 1-simplex: (c0, c1) cannot simultaneously form surviving triangles with both u and v
        // (which collapses a 4-tri tetrahedron component into two zero-volume opposing triangles).
        let mut common_verts = [0usize; 2];
        let mut common = 0usize;
        for &w in nbrs.iter() {
            if asked[w] == of_both {
                if common < 2 {
                    common_verts[common] = w;
                }
                common += 1;
            }
        }
        if common != 2 {
            return true;
        }
        let (c0, c1) = (common_verts[0], common_verts[1]);
        let has_c0c1 = |around: &[usize]| {
            around.iter().any(|&ti| {
                alive_tri[ti] && has_corner(tris[ti].0, c0) && has_corner(tris[ti].0, c1)
            })
        };
        if has_c0c1(&v_tris[u]) && has_c0c1(&v_tris[v]) {
            return true;
        }

        incident.clear();
        for around in [&v_tris[u], &v_tris[v]] {
            for &ti in around {
                if alive_tri[ti] {
                    incident.push((ti, tris[ti].0));
                }
            }
        }
        // On a guarded edge an endpoint may keep a thin wall intact even when
        // the QEM optimum crosses it. Apply the same normal check to each point.
        let endpoints = [verts[u], verts[v]];
        let fallback = if index.is_some() { &endpoints[..] } else { &[] };
        let mut candidates = std::iter::once(item.best_pt)
            .chain(fallback.iter().copied().filter(|&p| p != item.best_pt));
        let Some(new_p) = candidates.find(|&p| {
            p.is_finite()
                && incident.iter().all(|&(_, t)| preserves_incident_normal(t, verts, u, v, p))
                && index.as_mut().is_none_or(|idx| idx.try_collapse(u, v, p, verts, incident))
        }) else {
            return true;
        };

        // Perform collapse: merge v into u at new_p
        verts[u] = new_p;
        quadrics[u] = quadrics[u].add(&quadrics[v]);
        alive_vert[v] = false;
        vert_ver[u] = vert_ver[u].wrapping_add(1);

        let moved = std::mem::take(&mut v_tris[v]);
        for ti in moved {
            if !alive_tri[ti] {
                continue;
            }
            let t = &mut tris[ti].0;
            if t[0] == u || t[1] == u || t[2] == u {
                alive_tri[ti] = false;
                *live_count = live_count.saturating_sub(1);
            } else {
                for slot in t.iter_mut() {
                    if *slot == v {
                        *slot = u;
                    }
                }
                v_tris[u].push(ti);
            }
        }
        v_tris[u].retain(|&ti| alive_tri[ti]);

        // Re-score incident edges of u
        *question += 1;
        nbrs.clear();
        for &ti in &v_tris[u] {
            for &w in &tris[ti].0 {
                if w != u && alive_vert[w] && asked[w] != *question {
                    asked[w] = *question;
                    nbrs.push(w);
                }
            }
        }
        for &w in nbrs.iter() {
            let (a, b) = if u < w { (u, w) } else { (w, u) };
            let (cost, best_pt) = score_edge(a, b, verts, quadrics);
            heap.push(EdgeItem {
                cost,
                u: a,
                v: b,
                ver_u: vert_ver[a],
                ver_v: vert_ver[b],
                best_pt,
            });
        }
        true
    }
}

fn decimate_to_goal(
    mesh: &PolyMesh,
    tris: Vec<DecimationTri>,
    goal: usize,
    op_id: u32,
    index: Option<CollapseIndex>,
) -> PolyMesh {
    let mut work = Collapse::new(mesh, tris, index);
    while work.live_count > goal && work.collapse_next() {}
    let Collapse { verts, tris, alive_tri, .. } = work;

    // Compact live vertices and triangles into output PolyMesh
    let mut out = PolyMesh::new();
    out.materials = mesh.materials.clone();
    out.surfaces = mesh.surfaces.clone();
    out.smooth_angle_deg = mesh.smooth_angle_deg;
    out.weighted_normals = mesh.weighted_normals;
    out.pivot = mesh.pivot;
    out.render_meta = mesh.render_meta.clone();
    let mut remap: Vec<Option<usize>> = vec![None; verts.len()];
    for (ti, (t, mat_id, tags)) in tris.into_iter().enumerate() {
        if !alive_tri[ti] {
            continue;
        }
        let mut nv = SmallVec::<[usize; 4]>::new();
        for vi in t {
            let mapped = match remap[vi] {
                Some(id) => id,
                None => {
                    let id = out.add_vert(verts[vi]);
                    remap[vi] = Some(id);
                    id
                }
            };
            nv.push(mapped);
        }
        let fi = out.add_face(nv, op_id, None);
        out.faces[fi].mat_id = mat_id;
        out.faces[fi].tags = tags;
    }
    if let Some(field) = alchemesh_geometry::spatial::CornerColorField::of(mesh) {
        field.paint(&mut out);
    }
    out.ensure_outward_winding();
    out
}
