//! The faces of a mesh that lie on the same exact cylinder.

use crate::analytic::AnalyticSurface;
use crate::fasthash::FastMap;
use crate::math::Vec3;
use crate::mesh::PolyMesh;

/// Faces of one oriented analytic cylinder, in face order.
pub struct CylinderFaces {
    pub surf: AnalyticSurface,
    pub same_sense: bool,
    pub faces: Vec<usize>,
}

/// Group faces by canonical oriented analytic cylinder (merges CSG-split pieces of the same
/// bore/boss).
pub fn group_cylinder_faces(
    mesh: &PolyMesh,
    face_ok: &dyn Fn(usize) -> bool,
    merge_tol: f64,
) -> Vec<CylinderFaces> {
    let mut groups: Vec<CylinderFaces> = Vec::new();
    // Many faces share one surface record: match each record against the groups only once.
    let mut group_of: FastMap<(u32, bool), usize> = FastMap::default();
    for (fi, f) in mesh.faces.iter().enumerate() {
        let Some(sr) = f.surface.filter(|_| face_ok(fi)) else {
            continue;
        };
        if let Some(&gi) = group_of.get(&(sr.id, sr.same_sense)) {
            groups[gi].faces.push(fi);
            continue;
        }
        let Some(&surf) = mesh.surfaces.get(sr.id as usize) else {
            continue;
        };
        if !matches!(surf, AnalyticSurface::Cylinder { .. }) || !surf.is_valid() {
            continue;
        }
        let gi = groups
            .iter()
            .position(|g| {
                g.surf
                    .same_oriented_quadric(g.same_sense, &surf, sr.same_sense, merge_tol)
            })
            .unwrap_or(groups.len());
        if gi == groups.len() {
            groups.push(CylinderFaces {
                surf,
                same_sense: sr.same_sense,
                faces: Vec::new(),
            });
        }
        groups[gi].faces.push(fi);
        group_of.insert((sr.id, sr.same_sense), gi);
    }
    groups
}

/// Extent of `faces` along `axis`. `None` with fewer than 6 vertices or when a vertex left the
/// cylinder (guards against deformed meshes).
pub fn cylinder_axial_span(
    mesh: &PolyMesh,
    faces: &[usize],
    origin: Vec3,
    axis: Vec3,
    radius: f64,
    diag: f64,
) -> Option<(f64, f64)> {
    let mut vert_ids: Vec<usize> = Vec::new();
    for &fi in faces {
        vert_ids.extend_from_slice(&mesh.faces[fi].verts);
    }
    vert_ids.sort_unstable();
    vert_ids.dedup();
    if vert_ids.len() < 6 {
        return None;
    }
    let max_tol = (0.04 * radius).max(1e-4 * diag);
    let mut t_min = f64::INFINITY;
    let mut t_max = f64::NEG_INFINITY;
    for &vi in &vert_ids {
        let p = mesh.verts[vi];
        let d = p - origin;
        let t = p.dot(axis);
        let radial = (d - axis * d.dot(axis)).len();
        if (radial - radius).abs() > max_tol {
            return None;
        }
        t_min = t_min.min(t);
        t_max = t_max.max(t);
    }
    Some((t_min, t_max))
}
