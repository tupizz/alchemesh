//! `| pull(right, 10, from=0)`: the side goes out by 10, or in when it is negative, with all that is
//! beyond the cut at x=0. What crosses the cut has to be straight along the way, and gets longer.

use crate::arguments::short;
use crate::operations::{args, step, Operation};
use alchemesh_core::math::Vec3;
use alchemesh_core::{AnalyticSurface, PolyMesh, SurfaceRef, TangentMode};

/// The way of each side, in the order of the words in the row.
const SIDES: &[(&str, Vec3)] = &[
    ("right", Vec3::X),
    ("left", Vec3::new(-1.0, 0.0, 0.0)),
    ("back", Vec3::Y),
    ("front", Vec3::new(0.0, -1.0, 0.0)),
    ("top", Vec3::Z),
    ("bottom", Vec3::new(0.0, 0.0, -1.0)),
];
/// How much a side may lean and still count as straight, as the sine of the angle.
const LEAN: f64 = 1e-6;
/// The share of the part that counts as no distance.
const NOISE: f64 = 1e-9;

pub(super) const ROW: Operation = step(&["pull"], args(2, &["side: right/left/back/front/top/bottom", "by: number", "from: number"]))
    .topic("deform")
    .usage("pull(side, by, from=)")
    .refines()
    .yields()
    .change(|_, part, given| {
        let side: String = given.get("side");
        let way = SIDES.iter().find(|(name, _)| *name == side).expect("the row has the same words").1;
        pull(part, way, given.get("by"), given.get("from"))
    });

fn pull(mut part: PolyMesh, way: Vec3, by: f64, from: f64) -> Result<PolyMesh, String> {
    let sign = way.x + way.y + way.z;
    let axis = if way.x != 0.0 { 'x' } else if way.y != 0.0 { 'y' } else { 'z' };
    let cut = from * sign;
    let bounds = part.aabb();
    let near = NOISE * (bounds.max - bounds.min).len();
    let goes: Vec<bool> = part.verts.iter().map(|v| v.dot(way) > cut + near).collect();

    // Where the part ends before the cut, and where it goes on after it.
    let (mut before, mut after) = (f64::NEG_INFINITY, f64::INFINITY);
    for (v, goes) in part.verts.iter().zip(&goes) {
        let at = v.dot(way);
        if *goes {
            after = after.min(at);
        } else {
            before = before.max(at);
        }
    }
    let from = short(from);
    if !before.is_finite() || !after.is_finite() {
        let [low, high] = [bounds.min, bounds.max].map(|corner| short(corner.dot(way * sign)));
        return Err(format!("from={from} is not inside of the part, which goes from {axis}={low} to {high}"));
    }

    let crosses = |verts: &[usize]| verts.iter().any(|&v| goes[v]) && !verts.iter().all(|&v| goes[v]);
    for fi in 0..part.faces.len() {
        let verts = &part.faces[fi].verts;
        if !crosses(verts) {
            continue;
        }
        let normal = part.face_normal(fi);
        let first = part.verts[verts[0]];
        let is_flat = verts.iter().all(|&v| (part.verts[v] - first).dot(normal).abs() <= near.max(LEAN * (part.verts[v] - first).len()));
        if normal.dot(way).abs() > LEAN || !is_flat {
            return Err(format!(
                "the part is not straight along {axis} at from={from}. Take another place for the cut, where all of its sides go along {axis}"
            ));
        }
    }
    let room = after - before;
    if by <= -room + near {
        return Err(format!("from={from} lets this side go in by less than {}", short(room)));
    }

    let delta = way * by;
    for (v, goes) in part.verts.iter_mut().zip(&goes) {
        if *goes {
            *v += delta;
        }
    }
    move_surfaces(&mut part, &goes, way, delta);
    let is_beyond = |point: Vec3| point.dot(way) > cut + near;
    if let Some(meta) = &mut part.render_meta {
        if let Some(TangentMode::Radial { origin, .. }) = &mut meta.tangent_mode {
            if is_beyond(*origin) {
                *origin += delta;
            }
        }
        for anchor in &mut meta.decal_anchors {
            if is_beyond(anchor.origin) {
                *anchor = anchor.translated(delta);
            }
        }
    }
    Ok(part)
}

/// The exact surfaces of the faces that went. A face on both sides of the cut keeps its own only when
/// that one goes on forever along the way.
fn move_surfaces(part: &mut PolyMesh, goes: &[bool], way: Vec3, delta: Vec3) {
    let mut moved = vec![None; part.surfaces.len()];
    for face in &mut part.faces {
        let Some(surface) = face.surface else { continue };
        let old = surface.id as usize;
        let Some(&known) = part.surfaces.get(old) else { continue };
        if face.verts.iter().all(|&v| goes[v]) {
            let id = *moved[old].get_or_insert_with(|| {
                part.surfaces.push(known.translated(delta));
                (part.surfaces.len() - 1) as u32
            });
            face.surface = Some(SurfaceRef { id, ..surface });
        } else if face.verts.iter().any(|&v| goes[v]) {
            let is_endless = match known {
                AnalyticSurface::Plane { normal, .. } => normal.dot(way).abs() <= LEAN,
                AnalyticSurface::Cylinder { axis, .. } => axis.cross(way).len() <= LEAN,
                _ => false,
            };
            if !is_endless {
                face.surface = None;
            }
        }
    }
}
